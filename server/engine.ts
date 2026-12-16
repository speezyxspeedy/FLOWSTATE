import { randomUUID } from 'node:crypto';
import { getDb } from './db.ts';
import { realtimeBus } from './ws.ts';
import {
  PRIORITY_WEIGHT,
  type JobEventRecord,
  type JobPriority,
  type JobRecord,
  type JobStatus,
  type QueueRecord,
  type RetryHistoryRecord,
  type TaskType,
  type WorkerRecord,
} from './types.ts';

export interface EnqueueJobInput {
  workspaceId: string;
  queueName: string;
  name: string;
  taskType?: TaskType;
  payload?: Record<string, unknown>;
  priority?: JobPriority;
  maxRetries?: number;
  retryDelayMs?: number;
  delayMs?: number;
  isDemo?: boolean;
  isSimulation?: boolean;
  simulationSessionId?: string | null;
  workflowExecutionId?: string | null;
}

const FAILURE_CATALOG = [
  {
    type: 'UpstreamTimeoutError',
    message: 'Downstream gateway exceeded 5000ms SLA waiting for response headers',
    code: 'ETIMEDOUT',
  },
  {
    type: 'RateLimitExceeded',
    message: 'Provider API returned HTTP 429 Too Many Requests (burst quota exhausted)',
    code: 'HTTP_429',
  },
  {
    type: 'ConnectionResetError',
    message: 'TCP connection reset by peer during TLS payload stream',
    code: 'ECONNRESET',
  },
  {
    type: 'PayloadValidationError',
    message: 'Schema assertion failed: required target identifier missing or malformed',
    code: 'ERR_SCHEMA',
  },
  {
    type: 'StorageWriteConflict',
    message: 'Optimistic lock conflict while committing batch artifact checksum',
    code: 'ERR_CONFLICT',
  },
];

export function calculateExponentialBackoff(
  baseDelayMs: number,
  retryAttempt: number,
  maxCapMs = 60000
): number {
  const safeAttempt = Math.max(1, retryAttempt);
  const raw = baseDelayMs * Math.pow(2, safeAttempt - 1);
  return Math.min(Math.round(raw), maxCapMs);
}

function rowToJob(row: Record<string, unknown>): JobRecord {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    queue_id: String(row.queue_id),
    queue_name: String(row.queue_name),
    name: String(row.name),
    task_type: String(row.task_type) as TaskType,
    payload: JSON.parse(String(row.payload_json || '{}')),
    status: String(row.status) as JobStatus,
    priority: String(row.priority) as JobPriority,
    priority_weight: Number(row.priority_weight),
    created_at: String(row.created_at),
    queued_at: row.queued_at ? String(row.queued_at) : null,
    started_at: row.started_at ? String(row.started_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    execution_duration_ms:
      row.execution_duration_ms !== null && row.execution_duration_ms !== undefined
        ? Number(row.execution_duration_ms)
        : null,
    wait_duration_ms:
      row.wait_duration_ms !== null && row.wait_duration_ms !== undefined
        ? Number(row.wait_duration_ms)
        : null,
    retry_count: Number(row.retry_count),
    max_retries: Number(row.max_retries),
    retry_delay_ms: Number(row.retry_delay_ms),
    next_retry_at: row.next_retry_at ? String(row.next_retry_at) : null,
    worker_id: row.worker_id ? String(row.worker_id) : null,
    error_type: row.error_type ? String(row.error_type) : null,
    error_message: row.error_message ? String(row.error_message) : null,
    error_details: row.error_details_json ? JSON.parse(String(row.error_details_json)) : null,
    is_demo: Boolean(row.is_demo),
    is_simulation: Boolean(row.is_simulation),
    simulation_session_id: row.simulation_session_id ? String(row.simulation_session_id) : null,
    workflow_execution_id: row.workflow_execution_id ? String(row.workflow_execution_id) : null,
  };
}

function rowToEvent(row: Record<string, unknown>): JobEventRecord {
  return {
    id: String(row.id),
    workspace_id: String(row.workspace_id),
    job_id: String(row.job_id),
    job_name: String(row.job_name),
    queue_name: String(row.queue_name),
    worker_id: row.worker_id ? String(row.worker_id) : null,
    event_type: String(row.event_type) as JobEventRecord['event_type'],
    message: String(row.message),
    metadata: JSON.parse(String(row.metadata_json || '{}')),
    is_demo: Boolean(row.is_demo),
    is_simulation: Boolean(row.is_simulation),
    created_at: String(row.created_at),
  };
}

class JobProcessingEngine {
  private running = false;
  private schedulerInterval: NodeJS.Timeout | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private activeExecutions = new Map<string, { cancelled: boolean; timer?: NodeJS.Timeout }>();
  private delayedQueueTimers = new Map<string, NodeJS.Timeout>();
  private jobCompletionListeners = new Map<string, Array<(job: JobRecord) => void>>();

  start(): void {
    if (this.running) return;
    this.running = true;

    // Recover any stale Running jobs left from prior crash/restart
    this.recoverStaleJobs();

    // Poll for ready retries & pending dispatches every 150ms
    this.schedulerInterval = setInterval(() => {
      this.promoteDueRetries();
      this.dispatch();
    }, 150);

    // Emit worker heartbeats every 5s
    this.heartbeatInterval = setInterval(() => {
      this.pulseWorkerHeartbeats();
    }, 5000);

    this.dispatch();
  }

  stop(): void {
    this.running = false;
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    for (const [, exec] of this.activeExecutions) {
      exec.cancelled = true;
      if (exec.timer) clearTimeout(exec.timer);
    }
    this.activeExecutions.clear();
    for (const [, timer] of this.delayedQueueTimers) {
      clearTimeout(timer);
    }
    this.delayedQueueTimers.clear();
  }

  private recoverStaleJobs(): void {
    const db = getDb();
    const now = new Date().toISOString();
    const staleJobs = db
      .prepare("SELECT * FROM jobs WHERE status = 'Running'")
      .all() as Record<string, unknown>[];

    for (const raw of staleJobs) {
      const job = rowToJob(raw);
      db.prepare(
        "UPDATE jobs SET status = 'Queued', worker_id = NULL, started_at = NULL WHERE id = ? AND status = 'Running'"
      ).run(job.id);
      this.recordEvent({
        workspaceId: job.workspace_id,
        jobId: job.id,
        jobName: job.name,
        queueName: job.queue_name,
        workerId: job.worker_id,
        eventType: 'system_recovered',
        message: `Recovered interrupted running job back to Queued after engine startup`,
        metadata: { previous_worker_id: job.worker_id, recovered_at: now },
        isDemo: job.is_demo,
        isSimulation: job.is_simulation,
      });
    }

    // Reset busy workers with no active execution
    db.prepare(
      "UPDATE workers SET status = 'Idle', current_job_id = NULL, active_workload = 0 WHERE status = 'Busy'"
    ).run();
  }

  recordEvent(params: {
    workspaceId: string;
    jobId: string;
    jobName: string;
    queueName: string;
    workerId?: string | null;
    eventType: JobEventRecord['event_type'];
    message: string;
    metadata?: Record<string, unknown>;
    isDemo?: boolean;
    isSimulation?: boolean;
    createdAt?: string;
  }): JobEventRecord {
    const db = getDb();
    const id = `evt-${randomUUID().slice(0, 12)}`;
    const createdAt = params.createdAt || new Date().toISOString();
    const metadataJson = JSON.stringify(params.metadata || {});

    db.prepare(
      `INSERT INTO job_events (
        id, workspace_id, job_id, job_name, queue_name, worker_id,
        event_type, message, metadata_json, is_demo, is_simulation, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.workspaceId,
      params.jobId,
      params.jobName,
      params.queueName,
      params.workerId || null,
      params.eventType,
      params.message,
      metadataJson,
      params.isDemo ? 1 : 0,
      params.isSimulation ? 1 : 0,
      createdAt
    );

    const record: JobEventRecord = {
      id,
      workspace_id: params.workspaceId,
      job_id: params.jobId,
      job_name: params.jobName,
      queue_name: params.queueName,
      worker_id: params.workerId || null,
      event_type: params.eventType,
      message: params.message,
      metadata: params.metadata || {},
      is_demo: Boolean(params.isDemo),
      is_simulation: Boolean(params.isSimulation),
      created_at: createdAt,
    };

    realtimeBus.emit('event:recorded', params.workspaceId, record);
    return record;
  }

  ensureQueue(
    workspaceId: string,
    queueName: string,
    opts?: { priority?: number; concurrencyLimit?: number; isDemo?: boolean; isSimulation?: boolean }
  ): QueueRecord {
    const db = getDb();
    const existing = db
      .prepare('SELECT * FROM queues WHERE workspace_id = ? AND name = ?')
      .get(workspaceId, queueName) as Record<string, unknown> | undefined;

    if (existing) {
      return {
        id: String(existing.id),
        workspace_id: String(existing.workspace_id),
        name: String(existing.name),
        description: String(existing.description || ''),
        priority: Number(existing.priority),
        concurrency_limit: Number(existing.concurrency_limit),
        is_paused: Boolean(existing.is_paused),
        is_demo: Boolean(existing.is_demo),
        is_simulation: Boolean(existing.is_simulation),
        created_at: String(existing.created_at),
        updated_at: String(existing.updated_at),
      };
    }

    const now = new Date().toISOString();
    const id = `q-${randomUUID().slice(0, 10)}`;
    const priority = opts?.priority ?? 5;
    const concurrencyLimit = opts?.concurrencyLimit ?? 4;

    db.prepare(
      `INSERT INTO queues (
        id, workspace_id, name, description, priority, concurrency_limit,
        is_paused, is_demo, is_simulation, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    ).run(
      id,
      workspaceId,
      queueName,
      '',
      priority,
      concurrencyLimit,
      opts?.isDemo ? 1 : 0,
      opts?.isSimulation ? 1 : 0,
      now,
      now
    );

    const created: QueueRecord = {
      id,
      workspace_id: workspaceId,
      name: queueName,
      description: '',
      priority,
      concurrency_limit: concurrencyLimit,
      is_paused: false,
      is_demo: Boolean(opts?.isDemo),
      is_simulation: Boolean(opts?.isSimulation),
      created_at: now,
      updated_at: now,
    };
    realtimeBus.emit('queue:created', workspaceId, created);
    return created;
  }

  createJob(input: EnqueueJobInput): JobRecord {
    const db = getDb();
    const queue = this.ensureQueue(input.workspaceId, input.queueName, {
      isDemo: input.isDemo,
      isSimulation: input.isSimulation,
    });

    const now = new Date().toISOString();
    const id = `job-${randomUUID().slice(0, 12)}`;
    const priority: JobPriority = input.priority || 'normal';
    const priorityWeight = PRIORITY_WEIGHT[priority];
    const delayMs = input.delayMs ?? 0;
    const initialStatus: JobStatus = delayMs > 0 ? 'Pending' : 'Queued';
    const queuedAt = delayMs > 0 ? null : now;

    db.prepare(
      `INSERT INTO jobs (
        id, workspace_id, queue_id, queue_name, name, task_type, payload_json,
        status, priority, priority_weight, created_at, queued_at,
        retry_count, max_retries, retry_delay_ms, is_demo, is_simulation,
        simulation_session_id, workflow_execution_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.workspaceId,
      queue.id,
      queue.name,
      input.name,
      input.taskType || 'custom_task',
      JSON.stringify(input.payload || {}),
      initialStatus,
      priority,
      priorityWeight,
      now,
      queuedAt,
      input.maxRetries ?? 3,
      input.retryDelayMs ?? 1000,
      input.isDemo ? 1 : 0,
      input.isSimulation ? 1 : 0,
      input.simulationSessionId || null,
      input.workflowExecutionId || null
    );

    const job = this.getJobById(id)!;

    this.recordEvent({
      workspaceId: job.workspace_id,
      jobId: job.id,
      jobName: job.name,
      queueName: job.queue_name,
      eventType: 'job_created',
      message: `Job "${job.name}" created with ${priority} priority`,
      metadata: { task_type: job.task_type, max_retries: job.max_retries, delay_ms: delayMs },
      isDemo: job.is_demo,
      isSimulation: job.is_simulation,
    });
    realtimeBus.emit('job:created', job.workspace_id, job);

    if (initialStatus === 'Queued') {
      this.recordEvent({
        workspaceId: job.workspace_id,
        jobId: job.id,
        jobName: job.name,
        queueName: job.queue_name,
        eventType: 'job_queued',
        message: `Enqueued into "${job.queue_name}"`,
        metadata: { queue_id: queue.id },
        isDemo: job.is_demo,
        isSimulation: job.is_simulation,
      });
      realtimeBus.emit('job:queued', job.workspace_id, job);
      if (this.running) {
        queueMicrotask(() => this.dispatch());
      }
    } else {
      const timer = setTimeout(() => {
        this.delayedQueueTimers.delete(job.id);
        this.promotePendingToQueued(job.id);
      }, delayMs);
      this.delayedQueueTimers.set(job.id, timer);
    }

    return job;
  }

  private promotePendingToQueued(jobId: string): void {
    const db = getDb();
    const now = new Date().toISOString();
    const res = db
      .prepare("UPDATE jobs SET status = 'Queued', queued_at = ? WHERE id = ? AND status = 'Pending'")
      .run(now, jobId);

    if (Number(res.changes) > 0) {
      const job = this.getJobById(jobId);
      if (job) {
        this.recordEvent({
          workspaceId: job.workspace_id,
          jobId: job.id,
          jobName: job.name,
          queueName: job.queue_name,
          eventType: 'job_queued',
          message: `Scheduled delay elapsed; job moved to Queued in "${job.queue_name}"`,
          metadata: {},
          isDemo: job.is_demo,
          isSimulation: job.is_simulation,
        });
        realtimeBus.emit('job:queued', job.workspace_id, job);
        if (this.running) this.dispatch();
      }
    }
  }

  getJobById(jobId: string): JobRecord | null {
    const db = getDb();
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as
      | Record<string, unknown>
      | undefined;
    return row ? rowToJob(row) : null;
  }

  registerWorker(params: {
    workspaceId: string;
    name: string;
    capacity?: number;
    isDemo?: boolean;
    isSimulation?: boolean;
  }): WorkerRecord {
    const db = getDb();
    const now = new Date().toISOString();
    const id = `wrk-${randomUUID().slice(0, 10)}`;
    const capacity = params.capacity ?? 1;

    db.prepare(
      `INSERT INTO workers (
        id, workspace_id, name, status, current_job_id,
        jobs_completed, jobs_failed, active_workload, capacity,
        last_heartbeat, is_demo, is_simulation, created_at
      ) VALUES (?, ?, ?, 'Idle', NULL, 0, 0, 0, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.workspaceId,
      params.name,
      capacity,
      now,
      params.isDemo ? 1 : 0,
      params.isSimulation ? 1 : 0,
      now
    );

    const worker: WorkerRecord = {
      id,
      workspace_id: params.workspaceId,
      name: params.name,
      status: 'Idle',
      current_job_id: null,
      jobs_completed: 0,
      jobs_failed: 0,
      active_workload: 0,
      capacity,
      last_heartbeat: now,
      is_demo: Boolean(params.isDemo),
      is_simulation: Boolean(params.isSimulation),
      created_at: now,
    };

    realtimeBus.emit('worker:registered', params.workspaceId, worker);
    if (this.running) this.dispatch();
    return worker;
  }

  shutdownWorker(workerId: string): WorkerRecord | null {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return null;

    db.prepare(
      "UPDATE workers SET status = 'Offline', active_workload = 0, current_job_id = NULL WHERE id = ?"
    ).run(workerId);

    const updated = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as Record<
      string,
      unknown
    >;
    const worker: WorkerRecord = {
      id: String(updated.id),
      workspace_id: String(updated.workspace_id),
      name: String(updated.name),
      status: 'Offline',
      current_job_id: null,
      jobs_completed: Number(updated.jobs_completed),
      jobs_failed: Number(updated.jobs_failed),
      active_workload: 0,
      capacity: Number(updated.capacity),
      last_heartbeat: String(updated.last_heartbeat),
      is_demo: Boolean(updated.is_demo),
      is_simulation: Boolean(updated.is_simulation),
      created_at: String(updated.created_at),
    };
    realtimeBus.emit('worker:offline', worker.workspace_id, worker);
    return worker;
  }

  heartbeatWorker(workerId: string): WorkerRecord | null {
    const db = getDb();
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return null;

    const nextStatus =
      existing.status === 'Offline'
        ? 'Idle'
        : String(existing.status);

    db.prepare('UPDATE workers SET last_heartbeat = ?, status = ? WHERE id = ?').run(
      now,
      nextStatus,
      workerId
    );
    const updated = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as Record<
      string,
      unknown
    >;
    const worker: WorkerRecord = {
      id: String(updated.id),
      workspace_id: String(updated.workspace_id),
      name: String(updated.name),
      status: String(updated.status) as WorkerRecord['status'],
      current_job_id: updated.current_job_id ? String(updated.current_job_id) : null,
      jobs_completed: Number(updated.jobs_completed),
      jobs_failed: Number(updated.jobs_failed),
      active_workload: Number(updated.active_workload),
      capacity: Number(updated.capacity),
      last_heartbeat: now,
      is_demo: Boolean(updated.is_demo),
      is_simulation: Boolean(updated.is_simulation),
      created_at: String(updated.created_at),
    };
    realtimeBus.emit('worker:heartbeat', worker.workspace_id, worker);
    return worker;
  }

  private pulseWorkerHeartbeats(): void {
    const db = getDb();
    const now = new Date().toISOString();
    const activeWorkers = db
      .prepare("SELECT id, workspace_id, status, current_job_id, active_workload, capacity, jobs_completed, jobs_failed, name, is_demo, is_simulation, created_at FROM workers WHERE status != 'Offline'")
      .all() as Record<string, unknown>[];

    const stmt = db.prepare('UPDATE workers SET last_heartbeat = ? WHERE id = ?');
    for (const w of activeWorkers) {
      stmt.run(now, String(w.id));
    }

    if (activeWorkers.length > 0) {
      const byWs = new Map<string, number>();
      for (const w of activeWorkers) {
        const ws = String(w.workspace_id);
        byWs.set(ws, (byWs.get(ws) || 0) + 1);
      }
      for (const [wsId, count] of byWs) {
        realtimeBus.emit('worker:heartbeat', wsId, { activeCount: count, timestamp: now });
      }
    }
  }

  promoteDueRetries(): number {
    const db = getDb();
    const now = new Date().toISOString();
    const due = db
      .prepare(
        "SELECT * FROM jobs WHERE status = 'Retrying' AND next_retry_at IS NOT NULL AND next_retry_at <= ?"
      )
      .all(now) as Record<string, unknown>[];

    let promoted = 0;
    for (const raw of due) {
      const res = db
        .prepare(
          "UPDATE jobs SET status = 'Queued', queued_at = ?, next_retry_at = NULL WHERE id = ? AND status = 'Retrying'"
        )
        .run(now, String(raw.id));
      if (Number(res.changes) > 0) {
        promoted += 1;
        const job = this.getJobById(String(raw.id));
        if (job) {
          this.recordEvent({
            workspaceId: job.workspace_id,
            jobId: job.id,
            jobName: job.name,
            queueName: job.queue_name,
            eventType: 'job_queued',
            message: `Retry backoff completed; attempt ${job.retry_count + 1} queued`,
            metadata: { retry_count: job.retry_count },
            isDemo: job.is_demo,
            isSimulation: job.is_simulation,
          });
          realtimeBus.emit('job:queued', job.workspace_id, job);
        }
      }
    }
    return promoted;
  }

  dispatch(): void {
    const db = getDb();
    // Fetch queued jobs in unpaused queues, ordered by queue priority DESC, job priority DESC, created_at ASC
    const candidates = db
      .prepare(
        `SELECT j.*, q.priority as queue_priority, q.concurrency_limit as queue_concurrency
         FROM jobs j
         JOIN queues q ON q.id = j.queue_id
         WHERE j.status = 'Queued' AND q.is_paused = 0
         ORDER BY q.priority DESC, j.priority_weight DESC, j.created_at ASC
         LIMIT 25`
      )
      .all() as Record<string, unknown>[];

    for (const row of candidates) {
      const jobId = String(row.id);
      if (this.activeExecutions.has(jobId)) continue;

      const queueId = String(row.queue_id);
      const workspaceId = String(row.workspace_id);
      const queueConcurrency = Number(row.queue_concurrency || 4);

      const runningInQueueRow = db
        .prepare("SELECT COUNT(*) as cnt FROM jobs WHERE queue_id = ? AND status = 'Running'")
        .get(queueId) as { cnt: number };

      if (Number(runningInQueueRow.cnt) >= queueConcurrency) {
        continue;
      }

      // Find an available worker in the workspace
      const worker = db
        .prepare(
          `SELECT * FROM workers
           WHERE workspace_id = ?
             AND status IN ('Idle', 'Online', 'Busy')
             AND active_workload < capacity
           ORDER BY active_workload ASC, last_heartbeat DESC
           LIMIT 1`
        )
        .get(workspaceId) as Record<string, unknown> | undefined;

      if (!worker) {
        continue;
      }

      this.assignAndExecute(jobId, String(worker.id));
    }
  }

  private assignAndExecute(jobId: string, workerId: string): void {
    if (this.activeExecutions.has(jobId)) return;
    const db = getDb();
    const now = new Date().toISOString();

    // Atomic state transition guard against duplicate execution
    const updateRes = db
      .prepare(
        "UPDATE jobs SET status = 'Running', worker_id = ?, started_at = ? WHERE id = ? AND status = 'Queued'"
      )
      .run(workerId, now, jobId);

    if (Number(updateRes.changes) === 0) {
      return;
    }

    const job = this.getJobById(jobId);
    if (!job) return;

    const waitMs = job.queued_at
      ? Math.max(0, new Date(now).getTime() - new Date(job.queued_at).getTime())
      : 0;
    db.prepare('UPDATE jobs SET wait_duration_ms = ? WHERE id = ?').run(waitMs, job.id);
    job.wait_duration_ms = waitMs;

    // Update worker status
    db.prepare(
      `UPDATE workers
       SET active_workload = active_workload + 1,
           current_job_id = ?,
           status = 'Busy',
           last_heartbeat = ?
       WHERE id = ?`
    ).run(job.id, now, workerId);

    this.recordEvent({
      workspaceId: job.workspace_id,
      jobId: job.id,
      jobName: job.name,
      queueName: job.queue_name,
      workerId,
      eventType: 'worker_assigned',
      message: `Assigned to worker ${workerId}`,
      metadata: { wait_duration_ms: waitMs },
      isDemo: job.is_demo,
      isSimulation: job.is_simulation,
    });

    this.recordEvent({
      workspaceId: job.workspace_id,
      jobId: job.id,
      jobName: job.name,
      queueName: job.queue_name,
      workerId,
      eventType: 'execution_started',
      message: `Started executing "${job.name}" (${job.task_type})`,
      metadata: { attempt: job.retry_count + 1 },
      isDemo: job.is_demo,
      isSimulation: job.is_simulation,
    });

    realtimeBus.emit('job:started', job.workspace_id, job);
    realtimeBus.emit('worker:updated', job.workspace_id, {
      id: workerId,
      status: 'Busy',
      current_job_id: job.id,
    });

    // Safe controlled execution duration & failure logic
    const payload = job.payload || {};
    const requestedDuration =
      typeof payload.duration_ms === 'number' && payload.duration_ms >= 20
        ? Math.min(payload.duration_ms, 30000)
        : 350 + Math.floor(Math.random() * 550);

    const execControl = { cancelled: false } as { cancelled: boolean; timer?: NodeJS.Timeout };
    this.activeExecutions.set(job.id, execControl);

    execControl.timer = setTimeout(() => {
      this.activeExecutions.delete(job.id);
      if (execControl.cancelled) return;
      this.finishExecution(job.id, workerId);
    }, requestedDuration);
  }

  private finishExecution(jobId: string, workerId: string): void {
    const db = getDb();
    const job = this.getJobById(jobId);
    if (!job || job.status !== 'Running') {
      this.releaseWorker(workerId, false);
      return;
    }

    const now = new Date().toISOString();
    const startMs = job.started_at ? new Date(job.started_at).getTime() : Date.now();
    const durationMs = Math.max(1, new Date(now).getTime() - startMs);

    const payload = job.payload || {};
    const forceFail = payload.simulate_failure === true;
    const failOnce = payload.fail_first_attempt === true && job.retry_count === 0;
    const failProb =
      typeof payload.failure_probability === 'number' ? payload.failure_probability : 0;

    const shouldFail = forceFail || failOnce || (failProb > 0 && Math.random() < failProb);

    if (!shouldFail) {
      db.prepare(
        `UPDATE jobs
         SET status = 'Completed',
             completed_at = ?,
             execution_duration_ms = ?,
             error_type = NULL,
             error_message = NULL,
             error_details_json = NULL
         WHERE id = ? AND status = 'Running'`
      ).run(now, durationMs, job.id);

      this.releaseWorker(workerId, true);

      const completedJob = this.getJobById(job.id)!;
      this.recordEvent({
        workspaceId: completedJob.workspace_id,
        jobId: completedJob.id,
        jobName: completedJob.name,
        queueName: completedJob.queue_name,
        workerId,
        eventType: 'execution_completed',
        message: `Completed "${completedJob.name}" in ${durationMs}ms`,
        metadata: { execution_duration_ms: durationMs, attempt: completedJob.retry_count + 1 },
        isDemo: completedJob.is_demo,
        isSimulation: completedJob.is_simulation,
      });

      realtimeBus.emit('job:completed', completedJob.workspace_id, completedJob);
      this.notifyCompletionWaiters(completedJob);
    } else {
      const template =
        FAILURE_CATALOG[Math.floor(Math.random() * FAILURE_CATALOG.length)];
      const errType =
        typeof payload.error_type === 'string' ? payload.error_type : template.type;
      const errMsg =
        typeof payload.error_message === 'string' ? payload.error_message : template.message;

      const nextAttempt = job.retry_count + 1;
      const canRetry = job.retry_count < job.max_retries;

      this.releaseWorker(workerId, false, !canRetry);

      const errorDetails = {
        code: template.code,
        attempt: nextAttempt,
        max_retries: job.max_retries,
        queue: job.queue_name,
        worker_id: workerId,
        task_type: job.task_type,
      };

      if (canRetry) {
        const backoffMs = calculateExponentialBackoff(job.retry_delay_ms, nextAttempt);
        const scheduledFor = new Date(Date.now() + backoffMs).toISOString();

        db.prepare(
          `UPDATE jobs
           SET status = 'Retrying',
               retry_count = ?,
               next_retry_at = ?,
               execution_duration_ms = ?,
               error_type = ?,
               error_message = ?,
               error_details_json = ?
           WHERE id = ? AND status = 'Running'`
        ).run(
          nextAttempt,
          scheduledFor,
          durationMs,
          errType,
          errMsg,
          JSON.stringify(errorDetails),
          job.id
        );

        const retryId = `ret-${randomUUID().slice(0, 10)}`;
        db.prepare(
          `INSERT INTO retry_history (
            id, job_id, attempt_number, error_type, error_message,
            backoff_delay_ms, scheduled_for, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(retryId, job.id, nextAttempt, errType, errMsg, backoffMs, scheduledFor, now);

        const retryingJob = this.getJobById(job.id)!;
        this.recordEvent({
          workspaceId: retryingJob.workspace_id,
          jobId: retryingJob.id,
          jobName: retryingJob.name,
          queueName: retryingJob.queue_name,
          workerId,
          eventType: 'execution_failed',
          message: `Attempt ${nextAttempt} failed: ${errType} — ${errMsg}`,
          metadata: { error_type: errType, duration_ms: durationMs },
          isDemo: retryingJob.is_demo,
          isSimulation: retryingJob.is_simulation,
        });

        this.recordEvent({
          workspaceId: retryingJob.workspace_id,
          jobId: retryingJob.id,
          jobName: retryingJob.name,
          queueName: retryingJob.queue_name,
          workerId,
          eventType: 'retry_scheduled',
          message: `Retry #${nextAttempt} scheduled in ${backoffMs}ms (exponential backoff)`,
          metadata: { backoff_delay_ms: backoffMs, scheduled_for: scheduledFor },
          isDemo: retryingJob.is_demo,
          isSimulation: retryingJob.is_simulation,
        });

        realtimeBus.emit('job:retrying', retryingJob.workspace_id, retryingJob);
      } else {
        db.prepare(
          `UPDATE jobs
           SET status = 'Failed',
               completed_at = ?,
               execution_duration_ms = ?,
               next_retry_at = NULL,
               error_type = ?,
               error_message = ?,
               error_details_json = ?
           WHERE id = ? AND status = 'Running'`
        ).run(
          now,
          durationMs,
          errType,
          errMsg,
          JSON.stringify(errorDetails),
          job.id
        );

        const failedJob = this.getJobById(job.id)!;
        this.recordEvent({
          workspaceId: failedJob.workspace_id,
          jobId: failedJob.id,
          jobName: failedJob.name,
          queueName: failedJob.queue_name,
          workerId,
          eventType: 'execution_failed',
          message: `Final failure after ${failedJob.retry_count} retries: ${errType} — ${errMsg}`,
          metadata: { error_type: errType, retries_exhausted: true, duration_ms: durationMs },
          isDemo: failedJob.is_demo,
          isSimulation: failedJob.is_simulation,
        });

        realtimeBus.emit('job:failed', failedJob.workspace_id, failedJob);
        this.notifyCompletionWaiters(failedJob);
      }
    }

    if (this.running) {
      this.dispatch();
    }
  }

  private releaseWorker(workerId: string, succeeded: boolean, countFailure = false): void {
    const db = getDb();
    const now = new Date().toISOString();
    const w = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as
      | Record<string, unknown>
      | undefined;
    if (!w) return;

    const nextWorkload = Math.max(0, Number(w.active_workload) - 1);
    const nextStatus =
      w.status === 'Offline' ? 'Offline' : nextWorkload > 0 ? 'Busy' : 'Idle';

    db.prepare(
      `UPDATE workers
       SET active_workload = ?,
           current_job_id = NULL,
           status = ?,
           jobs_completed = jobs_completed + ?,
           jobs_failed = jobs_failed + ?,
           last_heartbeat = ?
       WHERE id = ?`
    ).run(
      nextWorkload,
      nextStatus,
      succeeded ? 1 : 0,
      countFailure ? 1 : 0,
      now,
      workerId
    );

    realtimeBus.emit('worker:updated', String(w.workspace_id), {
      id: workerId,
      status: nextStatus,
      active_workload: nextWorkload,
      current_job_id: null,
    });
  }

  manualRetryJob(jobId: string): { ok: true; job: JobRecord } | { ok: false; code: string; message: string } {
    const db = getDb();
    const job = this.getJobById(jobId);
    if (!job) {
      return { ok: false, code: 'NOT_FOUND', message: 'Job not found' };
    }
    if (job.status === 'Running' || job.status === 'Queued' || job.status === 'Retrying') {
      return {
        ok: false,
        code: 'CONFLICT',
        message: `Cannot retry job while status is ${job.status}`,
      };
    }
    if (job.status !== 'Failed' && job.status !== 'Cancelled') {
      return {
        ok: false,
        code: 'INVALID_STATE',
        message: `Only Failed or Cancelled jobs can be manually retried`,
      };
    }

    const now = new Date().toISOString();
    // Grant an extra attempt if exhausted so manual retry actually executes
    const nextMaxRetries =
      job.retry_count >= job.max_retries ? job.retry_count + 1 : job.max_retries;

    // Clear simulate_failure flag if it was set for manual recovery testing? Keep payload intact unless user edits,
    // or allow payload.fail_first_attempt to succeed on retry!
    db.prepare(
      `UPDATE jobs
       SET status = 'Queued',
           queued_at = ?,
           completed_at = NULL,
           next_retry_at = NULL,
           worker_id = NULL,
           max_retries = ?,
           error_type = NULL,
           error_message = NULL
       WHERE id = ?`
    ).run(now, nextMaxRetries, job.id);

    const updated = this.getJobById(job.id)!;
    this.recordEvent({
      workspaceId: updated.workspace_id,
      jobId: updated.id,
      jobName: updated.name,
      queueName: updated.queue_name,
      eventType: 'job_queued',
      message: `Manual retry triggered by operator (max_retries=${nextMaxRetries})`,
      metadata: { manual_retry: true, retry_count: updated.retry_count },
      isDemo: updated.is_demo,
      isSimulation: updated.is_simulation,
    });
    realtimeBus.emit('job:queued', updated.workspace_id, updated);
    if (this.running) this.dispatch();
    return { ok: true, job: updated };
  }

  cancelJob(jobId: string): { ok: true; job: JobRecord } | { ok: false; code: string; message: string } {
    const db = getDb();
    const job = this.getJobById(jobId);
    if (!job) {
      return { ok: false, code: 'NOT_FOUND', message: 'Job not found' };
    }
    if (job.status === 'Completed' || job.status === 'Cancelled' || job.status === 'Failed') {
      return {
        ok: false,
        code: 'INVALID_STATE',
        message: `Cannot cancel job in terminal state ${job.status}`,
      };
    }

    const delayedTimer = this.delayedQueueTimers.get(jobId);
    if (delayedTimer) {
      clearTimeout(delayedTimer);
      this.delayedQueueTimers.delete(jobId);
    }

    const activeExec = this.activeExecutions.get(jobId);
    if (activeExec) {
      activeExec.cancelled = true;
      if (activeExec.timer) clearTimeout(activeExec.timer);
      this.activeExecutions.delete(jobId);
    }

    if (job.status === 'Running' && job.worker_id) {
      this.releaseWorker(job.worker_id, false, false);
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE jobs
       SET status = 'Cancelled',
           completed_at = ?,
           next_retry_at = NULL
       WHERE id = ?`
    ).run(now, jobId);

    const updated = this.getJobById(jobId)!;
    this.recordEvent({
      workspaceId: updated.workspace_id,
      jobId: updated.id,
      jobName: updated.name,
      queueName: updated.queue_name,
      workerId: updated.worker_id,
      eventType: 'job_cancelled',
      message: `Job "${updated.name}" cancelled`,
      metadata: { previous_status: job.status },
      isDemo: updated.is_demo,
      isSimulation: updated.is_simulation,
    });
    realtimeBus.emit('job:cancelled', updated.workspace_id, updated);
    this.notifyCompletionWaiters(updated);
    return { ok: true, job: updated };
  }

  pauseQueue(queueId: string): QueueRecord | null {
    const db = getDb();
    const now = new Date().toISOString();
    const q = db.prepare('SELECT * FROM queues WHERE id = ?').get(queueId) as
      | Record<string, unknown>
      | undefined;
    if (!q) return null;

    db.prepare('UPDATE queues SET is_paused = 1, updated_at = ? WHERE id = ?').run(now, queueId);
    const updated: QueueRecord = {
      id: String(q.id),
      workspace_id: String(q.workspace_id),
      name: String(q.name),
      description: String(q.description || ''),
      priority: Number(q.priority),
      concurrency_limit: Number(q.concurrency_limit),
      is_paused: true,
      is_demo: Boolean(q.is_demo),
      is_simulation: Boolean(q.is_simulation),
      created_at: String(q.created_at),
      updated_at: now,
    };

    this.recordEvent({
      workspaceId: updated.workspace_id,
      jobId: queueId,
      jobName: `queue:${updated.name}`,
      queueName: updated.name,
      eventType: 'queue_paused',
      message: `Queue "${updated.name}" paused (in-flight jobs will finish)`,
      metadata: { queue_id: queueId },
      isDemo: updated.is_demo,
      isSimulation: updated.is_simulation,
    });
    realtimeBus.emit('queue:paused', updated.workspace_id, updated);
    return updated;
  }

  resumeQueue(queueId: string): QueueRecord | null {
    const db = getDb();
    const now = new Date().toISOString();
    const q = db.prepare('SELECT * FROM queues WHERE id = ?').get(queueId) as
      | Record<string, unknown>
      | undefined;
    if (!q) return null;

    db.prepare('UPDATE queues SET is_paused = 0, updated_at = ? WHERE id = ?').run(now, queueId);
    const updated: QueueRecord = {
      id: String(q.id),
      workspace_id: String(q.workspace_id),
      name: String(q.name),
      description: String(q.description || ''),
      priority: Number(q.priority),
      concurrency_limit: Number(q.concurrency_limit),
      is_paused: false,
      is_demo: Boolean(q.is_demo),
      is_simulation: Boolean(q.is_simulation),
      created_at: String(q.created_at),
      updated_at: now,
    };

    this.recordEvent({
      workspaceId: updated.workspace_id,
      jobId: queueId,
      jobName: `queue:${updated.name}`,
      queueName: updated.name,
      eventType: 'queue_resumed',
      message: `Queue "${updated.name}" resumed`,
      metadata: { queue_id: queueId },
      isDemo: updated.is_demo,
      isSimulation: updated.is_simulation,
    });
    realtimeBus.emit('queue:resumed', updated.workspace_id, updated);
    if (this.running) this.dispatch();
    return updated;
  }

  waitForJobTerminal(jobId: string, timeoutMs = 45000): Promise<JobRecord> {
    const current = this.getJobById(jobId);
    if (
      current &&
      (current.status === 'Completed' || current.status === 'Failed' || current.status === 'Cancelled')
    ) {
      return Promise.resolve(current);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const list = this.jobCompletionListeners.get(jobId) || [];
        this.jobCompletionListeners.set(
          jobId,
          list.filter((fn) => fn !== listener)
        );
        const latest = this.getJobById(jobId);
        if (latest) resolve(latest);
        else reject(new Error(`Timeout waiting for job ${jobId}`));
      }, timeoutMs);

      const listener = (job: JobRecord) => {
        clearTimeout(timer);
        resolve(job);
      };

      const existing = this.jobCompletionListeners.get(jobId) || [];
      existing.push(listener);
      this.jobCompletionListeners.set(jobId, existing);
    });
  }

  private notifyCompletionWaiters(job: JobRecord): void {
    const waiters = this.jobCompletionListeners.get(job.id);
    if (!waiters || waiters.length === 0) return;
    this.jobCompletionListeners.delete(job.id);
    for (const fn of waiters) {
      try {
        fn(job);
      } catch {
        // Ignore waiter callback errors
      }
    }
  }

  getJobEvents(jobId: string): JobEventRecord[] {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM job_events WHERE job_id = ? ORDER BY created_at ASC')
      .all(jobId) as Record<string, unknown>[];
    return rows.map(rowToEvent);
  }

  getRetryHistory(jobId: string): RetryHistoryRecord[] {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM retry_history WHERE job_id = ? ORDER BY attempt_number ASC')
      .all(jobId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      job_id: String(r.job_id),
      attempt_number: Number(r.attempt_number),
      error_type: String(r.error_type),
      error_message: String(r.error_message),
      backoff_delay_ms: Number(r.backoff_delay_ms),
      scheduled_for: String(r.scheduled_for),
      created_at: String(r.created_at),
    }));
  }
}

export const jobEngine = new JobProcessingEngine();
