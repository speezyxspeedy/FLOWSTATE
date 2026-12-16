import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createAppServer } from '../server.ts';
import { closeDb, getDb, initDatabase } from '../server/db.ts';
import { calculateExponentialBackoff, jobEngine } from '../server/engine.ts';
import { computeAnalytics } from '../server/analytics.ts';
import { executeWorkflow, validateWorkflowGraph } from '../server/workflowEngine.ts';
import type { WorkflowRecord } from '../server/types.ts';

const testDbPath = path.join(os.tmpdir(), `flowstate-test-${Date.now()}.db`);

let baseUrl = '';
let wsUrl = '';
let httpServer: import('node:http').Server;

beforeAll(async () => {
  process.env.FLOWSTATE_DB_PATH = testDbPath;
  const { server } = await createAppServer({ skipVite: true });
  httpServer = server;
  jobEngine.start();

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
      resolve();
    });
  });
});

afterAll(async () => {
  jobEngine.stop();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${testDbPath}${suffix}`;
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
});

describe('FLOWSTATE Engine, API, WebSocket & Persistence Suite', () => {
  it('computes exponential backoff accurately with cap', () => {
    expect(calculateExponentialBackoff(500, 1)).toBe(500);
    expect(calculateExponentialBackoff(500, 2)).toBe(1000);
    expect(calculateExponentialBackoff(500, 3)).toBe(2000);
    expect(calculateExponentialBackoff(1000, 10, 15000)).toBe(15000);
  });

  it('creates queue, registers worker, executes job, and updates worker counters', async () => {
    const qRes = await fetch(`${baseUrl}/api/queues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        name: 'test-fast-queue',
        priority: 8,
        concurrencyLimit: 2,
      }),
    });
    expect(qRes.status).toBe(201);

    const wRes = await fetch(`${baseUrl}/api/workers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        name: 'test-worker-01',
        capacity: 2,
      }),
    });
    expect(wRes.status).toBe(201);
    const { worker } = (await wRes.json()) as { worker: { id: string } };

    const jRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        queueName: 'test-fast-queue',
        name: 'Process Order #101',
        taskType: 'process_payment',
        priority: 'high',
        payload: { duration_ms: 80, order_id: 101 },
      }),
    });
    expect(jRes.status).toBe(201);
    const { job } = (await jRes.json()) as { job: { id: string } };

    const terminal = await jobEngine.waitForJobTerminal(job.id, 5000);
    expect(terminal.status).toBe('Completed');
    expect(terminal.worker_id).toBe(worker.id);
    expect(terminal.execution_duration_ms).toBeGreaterThanOrEqual(50);

    const detailRes = await fetch(`${baseUrl}/api/jobs/${job.id}`);
    const detail = (await detailRes.json()) as { events: Array<{ event_type: string }> };
    const eventTypes = detail.events.map((e) => e.event_type);
    expect(eventTypes).toContain('job_created');
    expect(eventTypes).toContain('job_queued');
    expect(eventTypes).toContain('worker_assigned');
    expect(eventTypes).toContain('execution_started');
    expect(eventTypes).toContain('execution_completed');
  });

  it('handles failure, retry scheduling with exponential backoff, and eventual recovery', async () => {
    const jRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        queueName: 'test-fast-queue',
        name: 'Transient Flaky Task',
        taskType: 'send_email',
        maxRetries: 2,
        retryDelayMs: 120,
        payload: { duration_ms: 50, fail_first_attempt: true },
      }),
    });
    const { job } = (await jRes.json()) as { job: { id: string } };

    const terminal = await jobEngine.waitForJobTerminal(job.id, 6000);
    expect(terminal.status).toBe('Completed');
    expect(terminal.retry_count).toBe(1);

    const retries = jobEngine.getRetryHistory(job.id);
    expect(retries.length).toBe(1);
    expect(retries[0].backoff_delay_ms).toBe(120);
  });

  it('marks job Failed after exhausting max_retries and supports manual retry', async () => {
    const jRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        queueName: 'test-fast-queue',
        name: 'Exhausting Failure Task',
        taskType: 'upload_file',
        maxRetries: 1,
        retryDelayMs: 100,
        payload: { duration_ms: 40, simulate_failure: true },
      }),
    });
    const { job } = (await jRes.json()) as { job: { id: string } };

    const terminal = await jobEngine.waitForJobTerminal(job.id, 6000);
    expect(terminal.status).toBe('Failed');
    expect(terminal.retry_count).toBe(1);
    expect(terminal.error_type).toBeTruthy();

    // Update payload in DB to allow manual retry recovery and invoke manual retry endpoint
    getDb()
      .prepare('UPDATE jobs SET payload_json = ? WHERE id = ?')
      .run(JSON.stringify({ duration_ms: 40, simulate_failure: false }), job.id);

    const retryRes = await fetch(`${baseUrl}/api/jobs/${job.id}/retry`, { method: 'POST' });
    expect(retryRes.status).toBe(200);

    const recovered = await jobEngine.waitForJobTerminal(job.id, 6000);
    expect(recovered.status).toBe('Completed');
  });

  it('supports queue pause and resume without executing queued jobs while paused', async () => {
    const qRes = await fetch(`${baseUrl}/api/queues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        name: 'pausable-queue',
      }),
    });
    const { queue } = (await qRes.json()) as { queue: { id: string } };

    await fetch(`${baseUrl}/api/queues/${queue.id}/pause`, { method: 'POST' });

    const jRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        queueName: 'pausable-queue',
        name: 'Hold While Paused',
        payload: { duration_ms: 50 },
      }),
    });
    const { job } = (await jRes.json()) as { job: { id: string } };

    await new Promise((r) => setTimeout(r, 400));
    expect(jobEngine.getJobById(job.id)?.status).toBe('Queued');

    await fetch(`${baseUrl}/api/queues/${queue.id}/resume`, { method: 'POST' });
    const finished = await jobEngine.waitForJobTerminal(job.id, 5000);
    expect(finished.status).toBe('Completed');
  });

  it('cancels a pending delayed job cleanly', async () => {
    const jRes = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        queueName: 'test-fast-queue',
        name: 'Delayed Cancel Target',
        delayMs: 5000,
      }),
    });
    const { job } = (await jRes.json()) as { job: { id: string; status: string } };
    expect(job.status).toBe('Pending');

    const cancelRes = await fetch(`${baseUrl}/api/jobs/${job.id}/cancel`, { method: 'POST' });
    expect(cancelRes.status).toBe(200);
    const { job: cancelled } = (await cancelRes.json()) as { job: { status: string } };
    expect(cancelled.status).toBe('Cancelled');
  });

  it('delivers real-time WebSocket events to connected clients', async () => {
    const receivedTypes: string[] = [];

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for WebSocket job events'));
      }, 5000);

      ws.on('open', async () => {
        await fetch(`${baseUrl}/api/jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceId: 'ws-core',
            queueName: 'test-fast-queue',
            name: 'WebSocket Broadcast Job',
            payload: { duration_ms: 50 },
          }),
        });
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string };
        receivedTypes.push(msg.type);
        if (receivedTypes.includes('job:completed')) {
          clearTimeout(timeout);
          ws.close();
          resolve();
        }
      });

      ws.on('error', reject);
    });

    expect(receivedTypes).toContain('job:created');
    expect(receivedTypes).toContain('job:completed');
  });

  it('validates and executes workflows safely with conditional branching', async () => {
    const invalidResult = validateWorkflowGraph(
      [
        {
          id: 'n1',
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: { label: 'Job Only', nodeType: 'process_job' },
        },
      ],
      []
    );
    expect(invalidResult.valid).toBe(false);

    const workflow: WorkflowRecord = {
      id: 'wf-test-1',
      workspace_id: 'ws-core',
      name: 'Test Branch Workflow',
      description: 'Tests process_job -> conditional -> success',
      is_demo: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      nodes: [
        {
          id: 's',
          type: 'workflowNode',
          position: { x: 0, y: 0 },
          data: { label: 'Start', nodeType: 'start' },
        },
        {
          id: 'j',
          type: 'workflowNode',
          position: { x: 100, y: 0 },
          data: {
            label: 'Run Payment',
            nodeType: 'process_job',
            queueName: 'test-fast-queue',
            taskType: 'process_payment',
          },
        },
        {
          id: 'c',
          type: 'workflowNode',
          position: { x: 200, y: 0 },
          data: {
            label: 'Check Status',
            nodeType: 'conditional',
            conditionField: 'lastJob.status',
            conditionOperator: 'equals',
            conditionValue: 'Completed',
          },
        },
        {
          id: 'ok',
          type: 'workflowNode',
          position: { x: 300, y: 0 },
          data: { label: 'Done', nodeType: 'success' },
        },
        {
          id: 'err',
          type: 'workflowNode',
          position: { x: 300, y: 100 },
          data: { label: 'Failed', nodeType: 'failure' },
        },
      ],
      edges: [
        { id: 'e1', source: 's', target: 'j' },
        { id: 'e2', source: 'j', target: 'c' },
        { id: 'e3', source: 'c', target: 'ok', sourceHandle: 'true' },
        { id: 'e4', source: 'c', target: 'err', sourceHandle: 'false' },
      ],
    };

    getDb()
      .prepare(
        `INSERT INTO workflows (id, workspace_id, name, description, nodes_json, edges_json, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        workflow.id,
        workflow.workspace_id,
        workflow.name,
        workflow.description,
        JSON.stringify(workflow.nodes),
        JSON.stringify(workflow.edges),
        workflow.created_at,
        workflow.updated_at
      );

    const exec = await executeWorkflow(workflow);
    expect(exec.status).toBe('Completed');
    expect(exec.execution_path.map((p) => p.node_id)).toEqual(['s', 'j', 'c', 'ok']);
  });

  it('runs a controlled simulation generating real jobs, failures, and retries', async () => {
    const startRes = await fetch(`${baseUrl}/api/simulator/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceId: 'ws-core',
        jobCount: 6,
        workerCount: 2,
        durationMinMs: 50,
        durationMaxMs: 90,
        failureProbability: 0.35,
        retryLimit: 1,
        queueCount: 2,
        priorityDistribution: 'balanced',
        speedMultiplier: 4,
      }),
    });
    expect(startRes.status).toBe(201);
    const { session } = (await startRes.json()) as { session: { id: string; status: string } };
    expect(session.status).toBe('Running');

    // Wait briefly for simulation jobs to process
    await new Promise((r) => setTimeout(r, 900));

    const statusRes = await fetch(`${baseUrl}/api/simulator/status`);
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      session: { jobs_enqueued: number; jobs_completed: number; jobs_failed: number };
    };
    expect(statusBody.session.jobs_enqueued).toBeGreaterThan(0);

    const stopRes = await fetch(`${baseUrl}/api/simulator/stop`, { method: 'POST' });
    expect(stopRes.status).toBe(200);
  });

  it('computes real analytics from SQLite and persists data across DB reopen', () => {
    const analytics = computeAnalytics('ws-core');
    expect(analytics.summary.totalJobs).toBeGreaterThanOrEqual(4);
    expect(analytics.summary.completedJobs).toBeGreaterThanOrEqual(3);

    // Simulate restart by closing and reopening the same SQLite file
    closeDb();
    const reopened = initDatabase(testDbPath);
    const persistedQueues = reopened
      .prepare("SELECT name FROM queues WHERE workspace_id = 'ws-core'")
      .all() as Array<{ name: string }>;
    expect(persistedQueues.map((q) => q.name)).toContain('test-fast-queue');
  });
});
