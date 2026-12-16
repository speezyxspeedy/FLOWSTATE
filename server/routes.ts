import { randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { getDb } from './db.ts';
import { jobEngine } from './engine.ts';
import { simulationController } from './simulator.ts';
import { executeWorkflow, validateWorkflowGraph } from './workflowEngine.ts';
import { computeAnalytics, getFailureInvestigation } from './analytics.ts';
import { realtimeBus } from './ws.ts';
import {
  CreateJobSchema,
  CreateQueueSchema,
  CreateWorkerSchema,
  CreateWorkspaceSchema,
  SaveWorkflowSchema,
  StartSimulationSchema,
  UpdateSettingsSchema,
  type WorkflowRecord,
} from './types.ts';

function apiError(res: Response, status: number, code: string, message: string, details?: unknown) {
  return res.status(status).json({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

function csvEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      wsClients: realtimeBus.getClientCount(),
    });
  });

  // --- Workspaces ---
  router.get('/workspaces', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM workspaces ORDER BY is_demo DESC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    res.json({
      workspaces: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        description: String(r.description || ''),
        is_demo: Boolean(r.is_demo),
        created_at: String(r.created_at),
      })),
    });
  });

  router.post('/workspaces', (req: Request, res: Response) => {
    const parsed = CreateWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workspace payload', parsed.error.issues);
    }
    const db = getDb();
    const id = `ws-${randomUUID().slice(0, 8)}`;
    const slugBase = parsed.data.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const slug = `${slugBase || 'workspace'}-${id.slice(3, 7)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO workspaces (id, name, slug, description, is_demo, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`
    ).run(id, parsed.data.name, slug, parsed.data.description, now);

    db.prepare(
      `INSERT INTO settings (
        workspace_id, default_max_retries, default_retry_delay_ms,
        worker_heartbeat_interval_ms, default_queue_concurrency, auto_recover_stale_jobs, updated_at
      ) VALUES (?, 3, 1000, 5000, 4, 1, ?)`
    ).run(id, now);

    res.status(201).json({
      workspace: {
        id,
        name: parsed.data.name,
        slug,
        description: parsed.data.description,
        is_demo: false,
        created_at: now,
      },
    });
  });

  // --- Queues ---
  router.get('/queues', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
    const statusFilter = req.query.status ? String(req.query.status) : 'all';

    const rows = db
      .prepare(
        `SELECT
          q.*,
          SUM(CASE WHEN j.status = 'Pending' THEN 1 ELSE 0 END) as pending_count,
          SUM(CASE WHEN j.status = 'Queued' THEN 1 ELSE 0 END) as queued_count,
          SUM(CASE WHEN j.status = 'Running' THEN 1 ELSE 0 END) as running_count,
          SUM(CASE WHEN j.status = 'Completed' THEN 1 ELSE 0 END) as completed_count,
          SUM(CASE WHEN j.status = 'Failed' THEN 1 ELSE 0 END) as failed_count,
          SUM(CASE WHEN j.status = 'Retrying' THEN 1 ELSE 0 END) as retrying_count,
          SUM(CASE WHEN j.status = 'Cancelled' THEN 1 ELSE 0 END) as cancelled_count,
          AVG(CASE WHEN j.execution_duration_ms IS NOT NULL THEN j.execution_duration_ms END) as avg_duration_ms,
          AVG(CASE WHEN j.wait_duration_ms IS NOT NULL THEN j.wait_duration_ms END) as avg_wait_ms
         FROM queues q
         LEFT JOIN jobs j ON j.queue_id = q.id
         WHERE q.workspace_id = ?
         GROUP BY q.id
         ORDER BY q.priority DESC, q.created_at ASC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const throughputRows = db
      .prepare(
        `SELECT queue_id, COUNT(*) as cnt
         FROM jobs
         WHERE workspace_id = ? AND status = 'Completed' AND completed_at >= ?
         GROUP BY queue_id`
      )
      .all(workspaceId, fifteenMinsAgo) as Array<{ queue_id: string; cnt: number }>;
    const throughputMap = new Map(throughputRows.map((t) => [t.queue_id, Number(t.cnt)]));

    let queues = rows.map((r) => {
      const id = String(r.id);
      const recentCnt = throughputMap.get(id) || 0;
      return {
        id,
        workspace_id: String(r.workspace_id),
        name: String(r.name),
        description: String(r.description || ''),
        priority: Number(r.priority),
        concurrency_limit: Number(r.concurrency_limit),
        is_paused: Boolean(r.is_paused),
        is_demo: Boolean(r.is_demo),
        is_simulation: Boolean(r.is_simulation),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        pending_count: Number(r.pending_count || 0),
        queued_count: Number(r.queued_count || 0),
        running_count: Number(r.running_count || 0),
        completed_count: Number(r.completed_count || 0),
        failed_count: Number(r.failed_count || 0),
        retrying_count: Number(r.retrying_count || 0),
        cancelled_count: Number(r.cancelled_count || 0),
        avg_duration_ms:
          r.avg_duration_ms !== null && r.avg_duration_ms !== undefined
            ? Math.round(Number(r.avg_duration_ms))
            : null,
        avg_wait_ms:
          r.avg_wait_ms !== null && r.avg_wait_ms !== undefined
            ? Math.round(Number(r.avg_wait_ms))
            : null,
        throughput_per_min: Number((recentCnt / 15).toFixed(2)),
      };
    });

    if (search) {
      queues = queues.filter(
        (q) =>
          q.name.toLowerCase().includes(search) || q.description.toLowerCase().includes(search)
      );
    }
    if (statusFilter === 'paused') {
      queues = queues.filter((q) => q.is_paused);
    } else if (statusFilter === 'active') {
      queues = queues.filter((q) => !q.is_paused);
    }

    res.json({ queues });
  });

  router.post('/queues', (req: Request, res: Response) => {
    const parsed = CreateQueueSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid queue payload', parsed.error.issues);
    }
    const db = getDb();
    const existing = db
      .prepare('SELECT id FROM queues WHERE workspace_id = ? AND name = ?')
      .get(parsed.data.workspaceId, parsed.data.name);

    if (existing) {
      return apiError(
        res,
        409,
        'QUEUE_EXISTS',
        `Queue "${parsed.data.name}" already exists in this workspace`
      );
    }

    const now = new Date().toISOString();
    const id = `q-${randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO queues (
        id, workspace_id, name, description, priority, concurrency_limit,
        is_paused, is_demo, is_simulation, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
    ).run(
      id,
      parsed.data.workspaceId,
      parsed.data.name,
      parsed.data.description,
      parsed.data.priority,
      parsed.data.concurrencyLimit,
      now,
      now
    );

    const created = {
      id,
      workspace_id: parsed.data.workspaceId,
      name: parsed.data.name,
      description: parsed.data.description,
      priority: parsed.data.priority,
      concurrency_limit: parsed.data.concurrencyLimit,
      is_paused: false,
      is_demo: false,
      is_simulation: false,
      created_at: now,
      updated_at: now,
    };
    realtimeBus.emit('queue:created', parsed.data.workspaceId, created);
    res.status(201).json({ queue: created });
  });

  router.get('/queues/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const q = db.prepare('SELECT * FROM queues WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!q) {
      return apiError(res, 404, 'NOT_FOUND', 'Queue not found');
    }

    const jobs = db
      .prepare('SELECT * FROM jobs WHERE queue_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(id) as Array<Record<string, unknown>>;

    res.json({
      queue: {
        id: String(q.id),
        workspace_id: String(q.workspace_id),
        name: String(q.name),
        description: String(q.description || ''),
        priority: Number(q.priority),
        concurrency_limit: Number(q.concurrency_limit),
        is_paused: Boolean(q.is_paused),
        is_demo: Boolean(q.is_demo),
        is_simulation: Boolean(q.is_simulation),
        created_at: String(q.created_at),
        updated_at: String(q.updated_at),
      },
      recentJobs: jobs.map((r) => jobEngine.getJobById(String(r.id))),
    });
  });

  router.post('/queues/:id/pause', (req: Request, res: Response) => {
    const queue = jobEngine.pauseQueue(String(req.params.id));
    if (!queue) {
      return apiError(res, 404, 'NOT_FOUND', 'Queue not found');
    }
    res.json({ queue });
  });

  router.post('/queues/:id/resume', (req: Request, res: Response) => {
    const queue = jobEngine.resumeQueue(String(req.params.id));
    if (!queue) {
      return apiError(res, 404, 'NOT_FOUND', 'Queue not found');
    }
    res.json({ queue });
  });

  // --- Jobs ---
  router.post('/jobs', (req: Request, res: Response) => {
    const parsed = CreateJobSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid job payload', parsed.error.issues);
    }

    const job = jobEngine.createJob({
      workspaceId: parsed.data.workspaceId,
      queueName: parsed.data.queueName,
      name: parsed.data.name,
      taskType: parsed.data.taskType,
      payload: parsed.data.payload,
      priority: parsed.data.priority,
      maxRetries: parsed.data.maxRetries,
      retryDelayMs: parsed.data.retryDelayMs,
      delayMs: parsed.data.delayMs,
    });

    res.status(201).json({ job });
  });

  router.get('/jobs', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status) : '';
    const queue = req.query.queue ? String(req.query.queue) : '';
    const priority = req.query.priority ? String(req.query.priority) : '';
    const dateFrom = req.query.dateFrom ? String(req.query.dateFrom) : '';
    const dateTo = req.query.dateTo ? String(req.query.dateTo) : '';
    const sortBy = req.query.sortBy === 'duration' ? 'execution_duration_ms' : 'created_at';
    const sortDir = req.query.sortDir === 'asc' ? 'ASC' : 'DESC';
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 25)));

    const where: string[] = ['workspace_id = ?'];
    const params: Array<string | number> = [workspaceId];

    if (search) {
      where.push('(id LIKE ? OR name LIKE ? OR queue_name LIKE ? OR error_message LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (status && status !== 'all') {
      where.push('status = ?');
      params.push(status);
    }
    if (queue && queue !== 'all') {
      where.push('queue_name = ?');
      params.push(queue);
    }
    if (priority && priority !== 'all') {
      where.push('priority = ?');
      params.push(priority);
    }
    if (dateFrom) {
      where.push('created_at >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      where.push('created_at <= ?');
      params.push(dateTo);
    }

    const whereSql = where.join(' AND ');
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM jobs WHERE ${whereSql}`)
      .get(...params) as { cnt: number };

    const total = Number(countRow.cnt || 0);
    const offset = (page - 1) * pageSize;

    const rows = db
      .prepare(
        `SELECT id FROM jobs
         WHERE ${whereSql}
         ORDER BY ${sortBy} ${sortDir}, created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as Array<{ id: string }>;

    const jobs = rows.map((r) => jobEngine.getJobById(r.id)).filter(Boolean);

    res.json({
      jobs,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  });

  router.get('/jobs/:id', (req: Request, res: Response) => {
    const id = String(req.params.id);
    const job = jobEngine.getJobById(id);
    if (!job) {
      return apiError(res, 404, 'NOT_FOUND', 'Job not found');
    }

    const events = jobEngine.getJobEvents(id);
    const retries = jobEngine.getRetryHistory(id);

    let worker = null;
    if (job.worker_id) {
      const db = getDb();
      const wRow = db.prepare('SELECT * FROM workers WHERE id = ?').get(job.worker_id) as
        | Record<string, unknown>
        | undefined;
      if (wRow) {
        worker = {
          id: String(wRow.id),
          name: String(wRow.name),
          status: String(wRow.status),
          capacity: Number(wRow.capacity),
          active_workload: Number(wRow.active_workload),
          last_heartbeat: String(wRow.last_heartbeat),
        };
      }
    }

    res.json({ job, events, retries, worker });
  });

  router.post('/jobs/:id/retry', (req: Request, res: Response) => {
    const result = jobEngine.manualRetryJob(String(req.params.id));
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND' ? 404 : result.code === 'CONFLICT' ? 409 : 400;
      return apiError(res, status, result.code, result.message);
    }
    res.json({ job: result.job });
  });

  router.post('/jobs/:id/cancel', (req: Request, res: Response) => {
    const result = jobEngine.cancelJob(String(req.params.id));
    if (!result.ok) {
      const status = result.code === 'NOT_FOUND' ? 404 : 400;
      return apiError(res, status, result.code, result.message);
    }
    res.json({ job: result.job });
  });

  // --- Workers ---
  router.get('/workers', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const rows = db
      .prepare(
        `SELECT w.*, j.name as current_job_name
         FROM workers w
         LEFT JOIN jobs j ON j.id = w.current_job_id
         WHERE w.workspace_id = ?
         ORDER BY w.is_simulation ASC, w.created_at ASC`
      )
      .all(workspaceId) as Array<Record<string, unknown>>;

    res.json({
      workers: rows.map((w) => ({
        id: String(w.id),
        workspace_id: String(w.workspace_id),
        name: String(w.name),
        status: String(w.status),
        current_job_id: w.current_job_id ? String(w.current_job_id) : null,
        current_job_name: w.current_job_name ? String(w.current_job_name) : null,
        jobs_completed: Number(w.jobs_completed),
        jobs_failed: Number(w.jobs_failed),
        active_workload: Number(w.active_workload),
        capacity: Number(w.capacity),
        last_heartbeat: String(w.last_heartbeat),
        is_demo: Boolean(w.is_demo),
        is_simulation: Boolean(w.is_simulation),
        created_at: String(w.created_at),
      })),
    });
  });

  router.post('/workers', (req: Request, res: Response) => {
    const parsed = CreateWorkerSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid worker payload', parsed.error.issues);
    }
    const worker = jobEngine.registerWorker({
      workspaceId: parsed.data.workspaceId,
      name: parsed.data.name,
      capacity: parsed.data.capacity,
    });
    res.status(201).json({ worker });
  });

  router.post('/workers/:id/heartbeat', (req: Request, res: Response) => {
    const worker = jobEngine.heartbeatWorker(String(req.params.id));
    if (!worker) {
      return apiError(res, 404, 'NOT_FOUND', 'Worker not found');
    }
    res.json({ worker });
  });

  router.post('/workers/:id/shutdown', (req: Request, res: Response) => {
    const worker = jobEngine.shutdownWorker(String(req.params.id));
    if (!worker) {
      return apiError(res, 404, 'NOT_FOUND', 'Worker not found');
    }
    res.json({ worker });
  });

  // --- Events ---
  router.get('/events', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const jobId = req.query.jobId ? String(req.query.jobId) : '';
    const queueName = req.query.queueName ? String(req.query.queueName) : '';
    const eventType = req.query.eventType ? String(req.query.eventType) : '';
    const from = req.query.from ? String(req.query.from) : '';
    const to = req.query.to ? String(req.query.to) : '';
    const limit = Math.min(500, Math.max(1, Number(req.query.limit || 120)));

    const where: string[] = ['workspace_id = ?'];
    const params: Array<string | number> = [workspaceId];

    if (jobId) {
      where.push('job_id LIKE ?');
      params.push(`%${jobId}%`);
    }
    if (queueName && queueName !== 'all') {
      where.push('queue_name = ?');
      params.push(queueName);
    }
    if (eventType && eventType !== 'all') {
      where.push('event_type = ?');
      params.push(eventType);
    }
    if (from) {
      where.push('created_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('created_at <= ?');
      params.push(to);
    }

    const rows = db
      .prepare(
        `SELECT * FROM job_events
         WHERE ${where.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params, limit) as Array<Record<string, unknown>>;

    res.json({
      events: rows.map((e) => ({
        id: String(e.id),
        workspace_id: String(e.workspace_id),
        job_id: String(e.job_id),
        job_name: String(e.job_name),
        queue_name: String(e.queue_name),
        worker_id: e.worker_id ? String(e.worker_id) : null,
        event_type: String(e.event_type),
        message: String(e.message),
        metadata: JSON.parse(String(e.metadata_json || '{}')),
        is_demo: Boolean(e.is_demo),
        is_simulation: Boolean(e.is_simulation),
        created_at: String(e.created_at),
      })),
    });
  });

  // --- Failures Inspector ---
  router.get('/failures', (req: Request, res: Response) => {
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const investigation = getFailureInvestigation(workspaceId);
    res.json(investigation);
  });

  // --- Simulator ---
  router.get('/simulator/status', (_req: Request, res: Response) => {
    res.json(simulationController.getStatus());
  });

  router.post('/simulator/start', (req: Request, res: Response) => {
    const parsed = StartSimulationSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid simulation configuration',
        parsed.error.issues
      );
    }
    const session = simulationController.start(parsed.data);
    res.status(201).json({ session });
  });

  router.post('/simulator/pause', (_req: Request, res: Response) => {
    const session = simulationController.pause();
    res.json({ session });
  });

  router.post('/simulator/resume', (_req: Request, res: Response) => {
    const session = simulationController.resume();
    res.json({ session });
  });

  router.post('/simulator/stop', (_req: Request, res: Response) => {
    const session = simulationController.stop();
    res.json({ session });
  });

  router.post('/simulator/reset', (req: Request, res: Response) => {
    const workspaceId = String(req.body?.workspaceId || 'ws-demo');
    simulationController.reset(workspaceId);
    res.json({ ok: true });
  });

  // --- Workflows ---
  router.get('/workflows', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const rows = db
      .prepare('SELECT * FROM workflows WHERE workspace_id = ? ORDER BY updated_at DESC')
      .all(workspaceId) as Array<Record<string, unknown>>;

    res.json({
      workflows: rows.map((r) => ({
        id: String(r.id),
        workspace_id: String(r.workspace_id),
        name: String(r.name),
        description: String(r.description || ''),
        nodes: JSON.parse(String(r.nodes_json)),
        edges: JSON.parse(String(r.edges_json)),
        is_demo: Boolean(r.is_demo),
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
      })),
    });
  });

  router.post('/workflows', (req: Request, res: Response) => {
    const parsed = SaveWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow definition', parsed.error.issues);
    }

    const validation = validateWorkflowGraph(parsed.data.nodes, parsed.data.edges);
    if (!validation.valid) {
      return apiError(res, 400, 'WORKFLOW_INVALID', validation.errors.join(' '), validation);
    }

    const db = getDb();
    const id = `wf-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO workflows (
        id, workspace_id, name, description, nodes_json, edges_json, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      parsed.data.workspaceId,
      parsed.data.name,
      parsed.data.description,
      JSON.stringify(parsed.data.nodes),
      JSON.stringify(parsed.data.edges),
      now,
      now
    );

    const workflow: WorkflowRecord = {
      id,
      workspace_id: parsed.data.workspaceId,
      name: parsed.data.name,
      description: parsed.data.description,
      nodes: parsed.data.nodes,
      edges: parsed.data.edges,
      is_demo: false,
      created_at: now,
      updated_at: now,
    };

    res.status(201).json({ workflow, validation });
  });

  router.put('/workflows/:id', (req: Request, res: Response) => {
    const parsed = SaveWorkflowSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid workflow definition', parsed.error.issues);
    }

    const db = getDb();
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      return apiError(res, 404, 'NOT_FOUND', 'Workflow not found');
    }

    const validation = validateWorkflowGraph(parsed.data.nodes, parsed.data.edges);
    if (!validation.valid) {
      return apiError(res, 400, 'WORKFLOW_INVALID', validation.errors.join(' '), validation);
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE workflows
       SET name = ?, description = ?, nodes_json = ?, edges_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      parsed.data.name,
      parsed.data.description,
      JSON.stringify(parsed.data.nodes),
      JSON.stringify(parsed.data.edges),
      now,
      id
    );

    res.json({
      workflow: {
        id,
        workspace_id: String(existing.workspace_id),
        name: parsed.data.name,
        description: parsed.data.description,
        nodes: parsed.data.nodes,
        edges: parsed.data.edges,
        is_demo: Boolean(existing.is_demo),
        created_at: String(existing.created_at),
        updated_at: now,
      },
      validation,
    });
  });

  router.post('/workflows/:id/validate', (req: Request, res: Response) => {
    const db = getDb();
    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return apiError(res, 404, 'NOT_FOUND', 'Workflow not found');
    }
    const validation = validateWorkflowGraph(
      JSON.parse(String(row.nodes_json)),
      JSON.parse(String(row.edges_json))
    );
    res.json(validation);
  });

  router.post('/workflows/:id/run', async (req: Request, res: Response) => {
    const db = getDb();
    const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(String(req.params.id)) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return apiError(res, 404, 'NOT_FOUND', 'Workflow not found');
    }

    const workflow: WorkflowRecord = {
      id: String(row.id),
      workspace_id: String(row.workspace_id),
      name: String(row.name),
      description: String(row.description || ''),
      nodes: JSON.parse(String(row.nodes_json)),
      edges: JSON.parse(String(row.edges_json)),
      is_demo: Boolean(row.is_demo),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };

    const execution = await executeWorkflow(workflow);
    res.json({ execution });
  });

  router.get('/workflows/:id/executions', (req: Request, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        'SELECT * FROM workflow_executions WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 20'
      )
      .all(String(req.params.id)) as Array<Record<string, unknown>>;

    res.json({
      executions: rows.map((r) => ({
        id: String(r.id),
        workflow_id: String(r.workflow_id),
        workspace_id: String(r.workspace_id),
        status: String(r.status),
        started_at: String(r.started_at),
        completed_at: r.completed_at ? String(r.completed_at) : null,
        execution_path: JSON.parse(String(r.execution_path_json || '[]')),
        error_message: r.error_message ? String(r.error_message) : null,
      })),
    });
  });

  // --- Analytics & Reports ---
  router.get('/analytics', (req: Request, res: Response) => {
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const data = computeAnalytics(workspaceId);
    res.json(data);
  });

  router.get('/reports', (req: Request, res: Response) => {
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;

    const db = getDb();
    const analytics = computeAnalytics(workspaceId);
    const failures = getFailureInvestigation(workspaceId);

    const where = ['workspace_id = ?'];
    const params: string[] = [workspaceId];
    if (from) {
      where.push('created_at >= ?');
      params.push(from);
    }
    if (to) {
      where.push('created_at <= ?');
      params.push(to);
    }

    const retryStats = db
      .prepare(
        `SELECT COUNT(*) as total_retries, AVG(backoff_delay_ms) as avg_backoff_ms
         FROM retry_history rh
         JOIN jobs j ON j.id = rh.job_id
         WHERE ${where.map((w) => 'j.' + w).join(' AND ')}`
      )
      .get(...params) as { total_retries: number; avg_backoff_ms: number | null };

    const report = {
      generatedAt: new Date().toISOString(),
      workspaceId,
      timeRange: { from, to },
      executionSummary: analytics.summary,
      queuePerformance: analytics.queueThroughput,
      workerPerformance: analytics.workerWorkload,
      failureAnalysis: {
        totalFailures: failures.totalFailures,
        overallFailureRate: failures.overallFailureRate,
        errorGroups: failures.errorGroups.map((g) => ({
          errorType: g.errorType,
          count: g.count,
          isRepeated: g.isRepeated,
          queues: g.queues,
          sampleMessage: g.sampleMessage,
        })),
      },
      retryStatistics: {
        totalRetryAttempts: Number(retryStats.total_retries || 0),
        avgBackoffDelayMs:
          retryStats.avg_backoff_ms !== null ? Math.round(Number(retryStats.avg_backoff_ms)) : 0,
        retryRatePercent: analytics.summary.retryRate,
      },
    };

    res.json({ report });
  });

  router.get('/reports/export', (req: Request, res: Response) => {
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    const format = String(req.query.format || 'json').toLowerCase();
    const db = getDb();

    const jobs = db
      .prepare('SELECT * FROM jobs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1000')
      .all(workspaceId) as Array<Record<string, unknown>>;

    if (format === 'csv') {
      const headers = [
        'id',
        'name',
        'queue_name',
        'task_type',
        'status',
        'priority',
        'retry_count',
        'max_retries',
        'execution_duration_ms',
        'wait_duration_ms',
        'worker_id',
        'error_type',
        'error_message',
        'is_demo',
        'is_simulation',
        'created_at',
        'completed_at',
      ];
      const lines = [
        headers.join(','),
        ...jobs.map((j) => headers.map((h) => csvEscape(j[h])).join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="flowstate-${workspaceId}-report.csv"`
      );
      return res.send(lines.join('\n'));
    }

    const analytics = computeAnalytics(workspaceId);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="flowstate-${workspaceId}-report.json"`
    );
    return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), analytics, jobs }, null, 2));
  });

  // --- Settings ---
  router.get('/settings', (req: Request, res: Response) => {
    const db = getDb();
    const workspaceId = String(req.query.workspaceId || 'ws-demo');
    let row = db.prepare('SELECT * FROM settings WHERE workspace_id = ?').get(workspaceId) as
      | Record<string, unknown>
      | undefined;

    if (!row) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO settings (
          workspace_id, default_max_retries, default_retry_delay_ms,
          worker_heartbeat_interval_ms, default_queue_concurrency, auto_recover_stale_jobs, updated_at
        ) VALUES (?, 3, 1000, 5000, 4, 1, ?)`
      ).run(workspaceId, now);
      row = db.prepare('SELECT * FROM settings WHERE workspace_id = ?').get(workspaceId) as Record<
        string,
        unknown
      >;
    }

    res.json({
      settings: {
        workspace_id: String(row.workspace_id),
        default_max_retries: Number(row.default_max_retries),
        default_retry_delay_ms: Number(row.default_retry_delay_ms),
        worker_heartbeat_interval_ms: Number(row.worker_heartbeat_interval_ms),
        default_queue_concurrency: Number(row.default_queue_concurrency),
        auto_recover_stale_jobs: Boolean(row.auto_recover_stale_jobs),
        updated_at: String(row.updated_at),
      },
    });
  });

  router.put('/settings', (req: Request, res: Response) => {
    const workspaceId = String(req.query.workspaceId || req.body?.workspace_id || 'ws-demo');
    const parsed = UpdateSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return apiError(res, 400, 'VALIDATION_ERROR', 'Invalid settings payload', parsed.error.issues);
    }
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO settings (
        workspace_id, default_max_retries, default_retry_delay_ms,
        worker_heartbeat_interval_ms, default_queue_concurrency, auto_recover_stale_jobs, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        default_max_retries = excluded.default_max_retries,
        default_retry_delay_ms = excluded.default_retry_delay_ms,
        worker_heartbeat_interval_ms = excluded.worker_heartbeat_interval_ms,
        default_queue_concurrency = excluded.default_queue_concurrency,
        auto_recover_stale_jobs = excluded.auto_recover_stale_jobs,
        updated_at = excluded.updated_at`
    ).run(
      workspaceId,
      parsed.data.default_max_retries,
      parsed.data.default_retry_delay_ms,
      parsed.data.worker_heartbeat_interval_ms,
      parsed.data.default_queue_concurrency,
      parsed.data.auto_recover_stale_jobs ? 1 : 0,
      now
    );

    res.json({
      settings: {
        workspace_id: workspaceId,
        ...parsed.data,
        updated_at: now,
      },
    });
  });

  return router;
}
