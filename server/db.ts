import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

let dbInstance: DatabaseSync | null = null;
let activeDbPath: string | null = null;

export function getDbPath(): string {
  return process.env.FLOWSTATE_DB_PATH || path.resolve(process.cwd(), 'flowstate.db');
}

export function initDatabase(customPath?: string): DatabaseSync {
  const targetPath = customPath || getDbPath();
  if (dbInstance && activeDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // Ignore close error on re-init
    }
  }

  const db = new DatabaseSync(targetPath);
  activeDbPath = targetPath;
  dbInstance = db;

  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS queues (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority INTEGER NOT NULL DEFAULT 5,
      concurrency_limit INTEGER NOT NULL DEFAULT 4,
      is_paused INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_simulation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      UNIQUE(workspace_id, name)
    );

    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Idle',
      current_job_id TEXT NULL,
      jobs_completed INTEGER NOT NULL DEFAULT 0,
      jobs_failed INTEGER NOT NULL DEFAULT 0,
      active_workload INTEGER NOT NULL DEFAULT 0,
      capacity INTEGER NOT NULL DEFAULT 1,
      last_heartbeat TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_simulation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      queue_id TEXT NOT NULL,
      queue_name TEXT NOT NULL,
      name TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'custom_task',
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'Pending',
      priority TEXT NOT NULL DEFAULT 'normal',
      priority_weight INTEGER NOT NULL DEFAULT 2,
      created_at TEXT NOT NULL,
      queued_at TEXT NULL,
      started_at TEXT NULL,
      completed_at TEXT NULL,
      execution_duration_ms INTEGER NULL,
      wait_duration_ms INTEGER NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      retry_delay_ms INTEGER NOT NULL DEFAULT 1000,
      next_retry_at TEXT NULL,
      worker_id TEXT NULL,
      error_type TEXT NULL,
      error_message TEXT NULL,
      error_details_json TEXT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_simulation INTEGER NOT NULL DEFAULT 0,
      simulation_session_id TEXT NULL,
      workflow_execution_id TEXT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
      FOREIGN KEY (queue_id) REFERENCES queues(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS job_events (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL,
      queue_name TEXT NOT NULL,
      worker_id TEXT NULL,
      event_type TEXT NOT NULL,
      message TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      is_demo INTEGER NOT NULL DEFAULT 0,
      is_simulation INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS retry_history (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      attempt_number INTEGER NOT NULL,
      error_type TEXT NOT NULL,
      error_message TEXT NOT NULL,
      backoff_delay_ms INTEGER NOT NULL,
      scheduled_for TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      nodes_json TEXT NOT NULL,
      edges_json TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS workflow_executions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NULL,
      execution_path_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NULL,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS simulation_sessions (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      status TEXT NOT NULL,
      config_json TEXT NOT NULL,
      jobs_enqueued INTEGER NOT NULL DEFAULT 0,
      jobs_completed INTEGER NOT NULL DEFAULT 0,
      jobs_failed INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      ended_at TEXT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      workspace_id TEXT PRIMARY KEY,
      default_max_retries INTEGER NOT NULL DEFAULT 3,
      default_retry_delay_ms INTEGER NOT NULL DEFAULT 1000,
      worker_heartbeat_interval_ms INTEGER NOT NULL DEFAULT 5000,
      default_queue_concurrency INTEGER NOT NULL DEFAULT 4,
      auto_recover_stale_jobs INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_workspace_status ON jobs(workspace_id, status);
    CREATE INDEX IF NOT EXISTS idx_jobs_queue ON jobs(queue_id, status);
    CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_next_retry ON jobs(status, next_retry_at);
    CREATE INDEX IF NOT EXISTS idx_events_workspace_created ON job_events(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_job ON job_events(job_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_retry_job ON retry_history(job_id, attempt_number ASC);
    CREATE INDEX IF NOT EXISTS idx_workers_workspace ON workers(workspace_id, status);
  `);

  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDbPath = null;
  }
}
