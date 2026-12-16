import { randomUUID } from 'node:crypto';
import { getDb } from './db.ts';
import { jobEngine } from './engine.ts';
import { realtimeBus } from './ws.ts';
import type {
  JobPriority,
  SimulationConfig,
  SimulationSessionRecord,
  TaskType,
} from './types.ts';

const SIM_TASK_CATALOG: Array<{ taskType: TaskType; names: string[]; queueSuffix: string }> = [
  {
    taskType: 'send_email',
    names: ['Send Transactional Receipt', 'Dispatch Verification OTP', 'Weekly Digest Delivery'],
    queueSuffix: 'emails',
  },
  {
    taskType: 'process_payment',
    names: ['Capture Card Authorization', 'Settle Merchant Payout', 'Reconcile Invoice Charge'],
    queueSuffix: 'payments',
  },
  {
    taskType: 'generate_report',
    names: ['Build Monthly Ledger PDF', 'Compile Usage Rollup CSV', 'Export Audit Snapshot'],
    queueSuffix: 'reports',
  },
  {
    taskType: 'process_image',
    names: ['Generate Responsive Thumbnails', 'Strip EXIF & Compress WebP', 'Apply Watermark Layer'],
    queueSuffix: 'media',
  },
  {
    taskType: 'upload_file',
    names: ['Sync Object Archive S3', 'Stream Multipart Backup', 'Index Document Blob'],
    queueSuffix: 'storage',
  },
  {
    taskType: 'data_sync',
    names: ['Replicate CRM Contacts', 'Refresh Warehouse Materialized View', 'Emit Webhook Batch'],
    queueSuffix: 'sync',
  },
];

function pickPriority(dist: SimulationConfig['priorityDistribution']): JobPriority {
  const r = Math.random();
  if (dist === 'burst_critical') {
    if (r < 0.45) return 'critical';
    if (r < 0.75) return 'high';
    if (r < 0.92) return 'normal';
    return 'low';
  }
  if (dist === 'heavy_high') {
    if (r < 0.15) return 'critical';
    if (r < 0.55) return 'high';
    if (r < 0.85) return 'normal';
    return 'low';
  }
  // balanced
  if (r < 0.1) return 'critical';
  if (r < 0.35) return 'high';
  if (r < 0.8) return 'normal';
  return 'low';
}

class SimulationController {
  private activeSessionId: string | null = null;
  private activeConfig: SimulationConfig | null = null;
  private status: 'Idle' | 'Running' | 'Paused' | 'Stopped' | 'Completed' = 'Idle';
  private timer: NodeJS.Timeout | null = null;
  private progressTimer: NodeJS.Timeout | null = null;
  private enqueuedCount = 0;
  private spawnedWorkerIds: string[] = [];
  private simQueueNames: string[] = [];

  getStatus(): {
    status: string;
    session: SimulationSessionRecord | null;
  } {
    const db = getDb();
    let session: SimulationSessionRecord | null = null;
    if (this.activeSessionId) {
      session = this.getSessionById(this.activeSessionId);
    } else {
      const latest = db
        .prepare('SELECT * FROM simulation_sessions ORDER BY started_at DESC LIMIT 1')
        .get() as Record<string, unknown> | undefined;
      if (latest) {
        session = this.rowToSession(latest);
      }
    }
    return {
      status: session ? session.status : this.status,
      session,
    };
  }

  private rowToSession(row: Record<string, unknown>): SimulationSessionRecord {
    const db = getDb();
    const id = String(row.id);
    const stats = db
      .prepare(
        `SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
          SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed
         FROM jobs WHERE simulation_session_id = ?`
      )
      .get(id) as { total: number; completed: number; failed: number };

    return {
      id,
      workspace_id: String(row.workspace_id),
      status: String(row.status) as SimulationSessionRecord['status'],
      config: JSON.parse(String(row.config_json)),
      jobs_enqueued: Number(row.jobs_enqueued || stats.total || 0),
      jobs_completed: Number(stats.completed || 0),
      jobs_failed: Number(stats.failed || 0),
      started_at: String(row.started_at),
      ended_at: row.ended_at ? String(row.ended_at) : null,
    };
  }

  getSessionById(id: string): SimulationSessionRecord | null {
    const db = getDb();
    const row = db.prepare('SELECT * FROM simulation_sessions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToSession(row) : null;
  }

  start(config: SimulationConfig): SimulationSessionRecord {
    this.stop();

    const db = getDb();
    const id = `sim-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    this.activeSessionId = id;
    this.activeConfig = config;
    this.status = 'Running';
    this.enqueuedCount = 0;
    this.spawnedWorkerIds = [];
    this.simQueueNames = [];

    db.prepare(
      `INSERT INTO simulation_sessions (
        id, workspace_id, status, config_json, jobs_enqueued, jobs_completed, jobs_failed, started_at
      ) VALUES (?, ?, 'Running', ?, 0, 0, 0, ?)`
    ).run(id, config.workspaceId, JSON.stringify(config), now);

    // Ensure simulation queues exist
    for (let i = 0; i < config.queueCount; i++) {
      const cat = SIM_TASK_CATALOG[i % SIM_TASK_CATALOG.length];
      const qName = `sim-${cat.queueSuffix}-${i + 1}`;
      jobEngine.ensureQueue(config.workspaceId, qName, {
        priority: Math.max(1, 10 - i * 2),
        concurrencyLimit: Math.max(2, Math.ceil(config.workerCount / config.queueCount) + 1),
        isSimulation: true,
      });
      this.simQueueNames.push(qName);
    }

    // Register simulation workers
    for (let i = 0; i < config.workerCount; i++) {
      const w = jobEngine.registerWorker({
        workspaceId: config.workspaceId,
        name: `sim-worker-${String(i + 1).padStart(2, '0')}`,
        capacity: 1,
        isSimulation: true,
      });
      this.spawnedWorkerIds.push(w.id);
    }

    const session = this.getSessionById(id)!;
    realtimeBus.emit('simulation:started', config.workspaceId, session);

    this.scheduleNextTick();
    this.startProgressMonitor();
    return session;
  }

  private startProgressMonitor(): void {
    if (this.progressTimer) clearInterval(this.progressTimer);
    this.progressTimer = setInterval(() => {
      if (!this.activeSessionId || !this.activeConfig) return;
      const db = getDb();
      const session = this.getSessionById(this.activeSessionId);
      if (!session) return;

      db.prepare(
        'UPDATE simulation_sessions SET jobs_completed = ?, jobs_failed = ? WHERE id = ?'
      ).run(session.jobs_completed, session.jobs_failed, session.id);

      realtimeBus.emit('simulation:progress', this.activeConfig.workspaceId, session);

      // Check if all jobs finished
      if (this.enqueuedCount >= this.activeConfig.jobCount) {
        const pendingOrActive = db
          .prepare(
            "SELECT COUNT(*) as cnt FROM jobs WHERE simulation_session_id = ? AND status IN ('Pending', 'Queued', 'Running', 'Retrying')"
          )
          .get(this.activeSessionId) as { cnt: number };

        if (Number(pendingOrActive.cnt) === 0 && this.status === 'Running') {
          this.completeSession();
        }
      }
    }, 350);
  }

  private scheduleNextTick(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.status !== 'Running' || !this.activeConfig) return;

    if (this.enqueuedCount >= this.activeConfig.jobCount) {
      return;
    }

    const intervalMs = Math.max(40, Math.round(280 / (this.activeConfig.speedMultiplier || 1)));
    this.timer = setTimeout(() => {
      this.enqueueOne();
      this.scheduleNextTick();
    }, intervalMs);
  }

  private enqueueOne(): void {
    if (this.status !== 'Running' || !this.activeConfig || !this.activeSessionId) return;
    if (this.enqueuedCount >= this.activeConfig.jobCount) return;

    const cfg = this.activeConfig;
    const idx = this.enqueuedCount;
    const queueIndex = idx % this.simQueueNames.length;
    const queueName = this.simQueueNames[queueIndex];
    const cat = SIM_TASK_CATALOG[queueIndex % SIM_TASK_CATALOG.length];
    const jobTitle = cat.names[idx % cat.names.length];

    const minD = Math.min(cfg.durationMinMs, cfg.durationMaxMs);
    const maxD = Math.max(cfg.durationMinMs, cfg.durationMaxMs);
    const rawDuration = minD + Math.floor(Math.random() * (maxD - minD + 1));
    const scaledDuration = Math.max(30, Math.round(rawDuration / (cfg.speedMultiplier || 1)));

    const priority = pickPriority(cfg.priorityDistribution);

    jobEngine.createJob({
      workspaceId: cfg.workspaceId,
      queueName,
      name: `${jobTitle} #${idx + 1}`,
      taskType: cat.taskType,
      priority,
      maxRetries: cfg.retryLimit,
      retryDelayMs: Math.max(150, Math.round(600 / (cfg.speedMultiplier || 1))),
      isSimulation: true,
      simulationSessionId: this.activeSessionId,
      payload: {
        simulation: true,
        batch_index: idx + 1,
        duration_ms: scaledDuration,
        failure_probability: cfg.failureProbability,
      },
    });

    this.enqueuedCount += 1;
    const db = getDb();
    db.prepare('UPDATE simulation_sessions SET jobs_enqueued = ? WHERE id = ?').run(
      this.enqueuedCount,
      this.activeSessionId
    );
  }

  pause(): SimulationSessionRecord | null {
    if (!this.activeSessionId || this.status !== 'Running') return this.getStatus().session;
    this.status = 'Paused';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const db = getDb();
    db.prepare("UPDATE simulation_sessions SET status = 'Paused' WHERE id = ?").run(
      this.activeSessionId
    );
    const session = this.getSessionById(this.activeSessionId);
    if (session) {
      realtimeBus.emit('simulation:paused', session.workspace_id, session);
    }
    return session;
  }

  resume(): SimulationSessionRecord | null {
    if (!this.activeSessionId || this.status !== 'Paused') return this.getStatus().session;
    this.status = 'Running';
    const db = getDb();
    db.prepare("UPDATE simulation_sessions SET status = 'Running' WHERE id = ?").run(
      this.activeSessionId
    );
    const session = this.getSessionById(this.activeSessionId);
    if (session) {
      realtimeBus.emit('simulation:resumed', session.workspace_id, session);
    }
    this.scheduleNextTick();
    return session;
  }

  private completeSession(): void {
    if (!this.activeSessionId) return;
    this.status = 'Completed';
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    const now = new Date().toISOString();
    const db = getDb();
    db.prepare("UPDATE simulation_sessions SET status = 'Completed', ended_at = ? WHERE id = ?").run(
      now,
      this.activeSessionId
    );
    const session = this.getSessionById(this.activeSessionId);
    if (session) {
      realtimeBus.emit('simulation:progress', session.workspace_id, session);
    }
  }

  stop(): SimulationSessionRecord | null {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }

    const sessionId = this.activeSessionId;
    if (sessionId && (this.status === 'Running' || this.status === 'Paused')) {
      this.status = 'Stopped';
      const now = new Date().toISOString();
      const db = getDb();
      db.prepare("UPDATE simulation_sessions SET status = 'Stopped', ended_at = ? WHERE id = ?").run(
        now,
        sessionId
      );

      for (const wId of this.spawnedWorkerIds) {
        jobEngine.shutdownWorker(wId);
      }

      const session = this.getSessionById(sessionId);
      if (session) {
        realtimeBus.emit('simulation:stopped', session.workspace_id, session);
      }
      return session;
    }

    this.status = 'Idle';
    return sessionId ? this.getSessionById(sessionId) : null;
  }

  reset(workspaceId: string): void {
    this.stop();
    const db = getDb();
    db.prepare('DELETE FROM job_events WHERE workspace_id = ? AND is_simulation = 1').run(
      workspaceId
    );
    db.prepare('DELETE FROM jobs WHERE workspace_id = ? AND is_simulation = 1').run(workspaceId);
    db.prepare('DELETE FROM workers WHERE workspace_id = ? AND is_simulation = 1').run(workspaceId);
    db.prepare('DELETE FROM queues WHERE workspace_id = ? AND is_simulation = 1').run(workspaceId);
    db.prepare('DELETE FROM simulation_sessions WHERE workspace_id = ?').run(workspaceId);
    this.activeSessionId = null;
    this.activeConfig = null;
    this.status = 'Idle';
    this.enqueuedCount = 0;
    this.spawnedWorkerIds = [];
    this.simQueueNames = [];
    realtimeBus.emit('simulation:stopped', workspaceId, { reset: true });
  }
}

export const simulationController = new SimulationController();
