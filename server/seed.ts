import { getDb } from './db.ts';
import type { WorkflowEdge, WorkflowNode } from './types.ts';

export function seedDemoWorkspace(): void {
  const db = getDb();
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM workspaces').get() as { cnt: number };
  if (Number(countRow.cnt) > 0) {
    return;
  }

  const now = Date.now();
  const isoOffset = (msAgo: number) => new Date(now - msAgo).toISOString();

  // 1. Workspaces: Demo Workspace + Clean Engineering Workspace
  db.prepare(
    `INSERT INTO workspaces (id, name, slug, description, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    'ws-demo',
    'Demo Workspace',
    'demo-workspace',
    'Pre-seeded demonstration environment with sample queues, workers, failure traces, and workflows.',
    1,
    isoOffset(7200000)
  );

  db.prepare(
    `INSERT INTO workspaces (id, name, slug, description, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    'ws-core',
    'Core Pipeline',
    'core-pipeline',
    'Clean workspace for custom queues, jobs, and workflows.',
    0,
    isoOffset(7200000)
  );

  // Settings for both workspaces
  const insertSettings = db.prepare(
    `INSERT INTO settings (
      workspace_id, default_max_retries, default_retry_delay_ms,
      worker_heartbeat_interval_ms, default_queue_concurrency, auto_recover_stale_jobs, updated_at
    ) VALUES (?, 3, 1000, 5000, 4, 1, ?)`
  );
  insertSettings.run('ws-demo', isoOffset(3600000));
  insertSettings.run('ws-core', isoOffset(3600000));

  // 2. Demo Queues
  const queues = [
    {
      id: 'q-demo-emails',
      name: 'emails-critical',
      description: 'Transactional emails, OTP codes, and security alerts',
      priority: 9,
      concurrency: 4,
    },
    {
      id: 'q-demo-payments',
      name: 'payments-ledger',
      description: 'Payment captures, refunds, and ledger settlement tasks',
      priority: 10,
      concurrency: 3,
    },
    {
      id: 'q-demo-reports',
      name: 'reports-batch',
      description: 'Scheduled CSV/PDF financial and analytics exports',
      priority: 4,
      concurrency: 2,
    },
    {
      id: 'q-demo-media',
      name: 'media-pipeline',
      description: 'Image resizing, WebP optimization, and S3 uploads',
      priority: 6,
      concurrency: 4,
    },
  ];

  const insertQueue = db.prepare(
    `INSERT INTO queues (
      id, workspace_id, name, description, priority, concurrency_limit,
      is_paused, is_demo, is_simulation, created_at, updated_at
    ) VALUES (?, 'ws-demo', ?, ?, ?, ?, 0, 1, 0, ?, ?)`
  );
  for (const q of queues) {
    insertQueue.run(q.id, q.name, q.description, q.priority, q.concurrency, isoOffset(7000000), isoOffset(60000));
  }

  // 3. Demo Workers
  const workers = [
    { id: 'wrk-demo-01', name: 'worker-alpha-01', status: 'Idle', completed: 12, failed: 1, cap: 2 },
    { id: 'wrk-demo-02', name: 'worker-alpha-02', status: 'Idle', completed: 9, failed: 2, cap: 2 },
    { id: 'wrk-demo-03', name: 'worker-payments-01', status: 'Idle', completed: 7, failed: 1, cap: 1 },
    { id: 'wrk-demo-04', name: 'worker-media-01', status: 'Idle', completed: 5, failed: 1, cap: 2 },
  ];

  const insertWorker = db.prepare(
    `INSERT INTO workers (
      id, workspace_id, name, status, current_job_id,
      jobs_completed, jobs_failed, active_workload, capacity,
      last_heartbeat, is_demo, is_simulation, created_at
    ) VALUES (?, 'ws-demo', ?, ?, NULL, ?, ?, 0, ?, ?, 1, 0, ?)`
  );
  for (const w of workers) {
    insertWorker.run(w.id, w.name, w.status, w.completed, w.failed, w.cap, isoOffset(2000), isoOffset(6500000));
  }

  // 4. Demo Historical Jobs + Events + Retries
  const demoJobs: Array<{
    id: string;
    queueId: string;
    queueName: string;
    name: string;
    taskType: string;
    status: string;
    priority: string;
    weight: number;
    createdAgo: number;
    waitMs: number;
    durationMs: number | null;
    retries: number;
    maxRetries: number;
    workerId: string | null;
    errorType?: string;
    errorMessage?: string;
    payload: Record<string, unknown>;
  }> = [
    {
      id: 'job-demo-1001',
      queueId: 'q-demo-payments',
      queueName: 'payments-ledger',
      name: 'Capture Stripe Charge #ch_9821',
      taskType: 'process_payment',
      status: 'Completed',
      priority: 'critical',
      weight: 4,
      createdAgo: 3200000,
      waitMs: 18,
      durationMs: 342,
      retries: 0,
      maxRetries: 3,
      workerId: 'wrk-demo-03',
      payload: { invoice_id: 'inv_4402', amount_cents: 12900, currency: 'USD' },
    },
    {
      id: 'job-demo-1002',
      queueId: 'q-demo-emails',
      queueName: 'emails-critical',
      name: 'Send Order Confirmation #ord_8812',
      taskType: 'send_email',
      status: 'Completed',
      priority: 'high',
      weight: 3,
      createdAgo: 2950000,
      waitMs: 24,
      durationMs: 215,
      retries: 0,
      maxRetries: 3,
      workerId: 'wrk-demo-01',
      payload: { template: 'order_receipt', recipient: 'ops@acme-logistics.io' },
    },
    {
      id: 'job-demo-1003',
      queueId: 'q-demo-payments',
      queueName: 'payments-ledger',
      name: 'Settle Cross-Border Payout #po_304',
      taskType: 'process_payment',
      status: 'Failed',
      priority: 'critical',
      weight: 4,
      createdAgo: 2700000,
      waitMs: 41,
      durationMs: 5012,
      retries: 3,
      maxRetries: 3,
      workerId: 'wrk-demo-03',
      errorType: 'UpstreamTimeoutError',
      errorMessage: 'Downstream gateway exceeded 5000ms SLA waiting for response headers',
      payload: { payout_id: 'po_304', bank_rail: 'SEPA', amount_eur: 4850 },
    },
    {
      id: 'job-demo-1004',
      queueId: 'q-demo-media',
      queueName: 'media-pipeline',
      name: 'Transcode Product Hero WebP',
      taskType: 'process_image',
      status: 'Completed',
      priority: 'normal',
      weight: 2,
      createdAgo: 2400000,
      waitMs: 55,
      durationMs: 890,
      retries: 1,
      maxRetries: 3,
      workerId: 'wrk-demo-04',
      payload: { asset_key: 'catalog/hero-4k.png', formats: ['webp', 'avif'] },
    },
    {
      id: 'job-demo-1005',
      queueId: 'q-demo-emails',
      queueName: 'emails-critical',
      name: 'Dispatch MFA Verification Code',
      taskType: 'send_email',
      status: 'Failed',
      priority: 'critical',
      weight: 4,
      createdAgo: 2100000,
      waitMs: 14,
      durationMs: 412,
      retries: 2,
      maxRetries: 2,
      workerId: 'wrk-demo-01',
      errorType: 'RateLimitExceeded',
      errorMessage: 'Provider API returned HTTP 429 Too Many Requests (burst quota exhausted)',
      payload: { provider: 'sendgrid-eu', user_id: 'usr_99182' },
    },
    {
      id: 'job-demo-1006',
      queueId: 'q-demo-reports',
      queueName: 'reports-batch',
      name: 'Compile Q4 Compliance Audit PDF',
      taskType: 'generate_report',
      status: 'Completed',
      priority: 'low',
      weight: 1,
      createdAgo: 1850000,
      waitMs: 120,
      durationMs: 1640,
      retries: 0,
      maxRetries: 2,
      workerId: 'wrk-demo-02',
      payload: { fiscal_quarter: '2026-Q4', format: 'pdf', rows: 42100 },
    },
    {
      id: 'job-demo-1007',
      queueId: 'q-demo-media',
      queueName: 'media-pipeline',
      name: 'Upload Backup Snapshot #bk_710',
      taskType: 'upload_file',
      status: 'Failed',
      priority: 'high',
      weight: 3,
      createdAgo: 1500000,
      waitMs: 32,
      durationMs: 1180,
      retries: 3,
      maxRetries: 3,
      workerId: 'wrk-demo-04',
      errorType: 'ConnectionResetError',
      errorMessage: 'TCP connection reset by peer during TLS payload stream',
      payload: { bucket: 'prod-eu-archives', size_mb: 248 },
    },
    {
      id: 'job-demo-1008',
      queueId: 'q-demo-payments',
      queueName: 'payments-ledger',
      name: 'Reconcile Merchant Settlement #stl_19',
      taskType: 'data_sync',
      status: 'Completed',
      priority: 'high',
      weight: 3,
      createdAgo: 1200000,
      waitMs: 19,
      durationMs: 520,
      retries: 0,
      maxRetries: 3,
      workerId: 'wrk-demo-03',
      payload: { ledger_batch: '2026-12-16-AM', entries: 184 },
    },
    {
      id: 'job-demo-1009',
      queueId: 'q-demo-emails',
      queueName: 'emails-critical',
      name: 'Deliver Webhook Digest Notification',
      taskType: 'send_email',
      status: 'Completed',
      priority: 'normal',
      weight: 2,
      createdAgo: 900000,
      waitMs: 28,
      durationMs: 295,
      retries: 0,
      maxRetries: 3,
      workerId: 'wrk-demo-01',
      payload: { subscriber_count: 14, channel: 'alerts' },
    },
    {
      id: 'job-demo-1010',
      queueId: 'q-demo-payments',
      queueName: 'payments-ledger',
      name: 'Authorize Subscription Renewal #sub_554',
      taskType: 'process_payment',
      status: 'Failed',
      priority: 'critical',
      weight: 4,
      createdAgo: 650000,
      waitMs: 22,
      durationMs: 5008,
      retries: 2,
      maxRetries: 2,
      workerId: 'wrk-demo-02',
      errorType: 'UpstreamTimeoutError',
      errorMessage: 'Downstream gateway exceeded 5000ms SLA waiting for response headers',
      payload: { subscription_id: 'sub_554', plan: 'enterprise_annual' },
    },
    {
      id: 'job-demo-1011',
      queueId: 'q-demo-reports',
      queueName: 'reports-batch',
      name: 'Export Daily Telemetry Snapshot',
      taskType: 'generate_report',
      status: 'Completed',
      priority: 'normal',
      weight: 2,
      createdAgo: 420000,
      waitMs: 45,
      durationMs: 740,
      retries: 0,
      maxRetries: 2,
      workerId: 'wrk-demo-02',
      payload: { window: '24h', include_failures: true },
    },
    {
      id: 'job-demo-1012',
      queueId: 'q-demo-media',
      queueName: 'media-pipeline',
      name: 'Resize Avatar Batch #av_301',
      taskType: 'process_image',
      status: 'Cancelled',
      priority: 'low',
      weight: 1,
      createdAgo: 240000,
      waitMs: 60,
      durationMs: null,
      retries: 0,
      maxRetries: 3,
      workerId: null,
      payload: { count: 48, reason: 'superseded_by_newer_batch' },
    },
  ];

  const insertJob = db.prepare(
    `INSERT INTO jobs (
      id, workspace_id, queue_id, queue_name, name, task_type, payload_json,
      status, priority, priority_weight, created_at, queued_at, started_at, completed_at,
      execution_duration_ms, wait_duration_ms, retry_count, max_retries, retry_delay_ms,
      worker_id, error_type, error_message, error_details_json, is_demo, is_simulation
    ) VALUES (?, 'ws-demo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1000, ?, ?, ?, ?, 1, 0)`
  );

  const insertEvent = db.prepare(
    `INSERT INTO job_events (
      id, workspace_id, job_id, job_name, queue_name, worker_id,
      event_type, message, metadata_json, is_demo, is_simulation, created_at
    ) VALUES (?, 'ws-demo', ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
  );

  const insertRetry = db.prepare(
    `INSERT INTO retry_history (
      id, job_id, attempt_number, error_type, error_message, backoff_delay_ms, scheduled_for, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let evtSeq = 1;
  let retSeq = 1;

  for (const j of demoJobs) {
    const createdAt = isoOffset(j.createdAgo);
    const queuedAt = isoOffset(j.createdAgo - 10);
    const startedAt = j.workerId ? isoOffset(j.createdAgo - j.waitMs) : null;
    const completedAt =
      j.durationMs !== null
        ? isoOffset(j.createdAgo - j.waitMs - j.durationMs)
        : j.status === 'Cancelled'
          ? isoOffset(j.createdAgo - 80)
          : null;

    const errorDetails = j.errorType
      ? JSON.stringify({
          code: j.errorType === 'RateLimitExceeded' ? 'HTTP_429' : 'ETIMEDOUT',
          attempt: j.retries + 1,
          max_retries: j.maxRetries,
          queue: j.queueName,
          worker_id: j.workerId,
          task_type: j.taskType,
        })
      : null;

    insertJob.run(
      j.id,
      j.queueId,
      j.queueName,
      j.name,
      j.taskType,
      JSON.stringify(j.payload),
      j.status,
      j.priority,
      j.weight,
      createdAt,
      queuedAt,
      startedAt,
      completedAt,
      j.durationMs,
      j.waitMs,
      j.retries,
      j.maxRetries,
      j.workerId,
      j.errorType || null,
      j.errorMessage || null,
      errorDetails
    );

    insertEvent.run(
      `evt-demo-${evtSeq++}`,
      j.id,
      j.name,
      j.queueName,
      null,
      'job_created',
      `Job "${j.name}" created with ${j.priority} priority`,
      JSON.stringify({ task_type: j.taskType, seeded_demo: true }),
      createdAt
    );

    insertEvent.run(
      `evt-demo-${evtSeq++}`,
      j.id,
      j.name,
      j.queueName,
      null,
      'job_queued',
      `Enqueued into "${j.queueName}"`,
      JSON.stringify({ queue_id: j.queueId }),
      queuedAt
    );

    if (j.workerId && startedAt) {
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        j.workerId,
        'worker_assigned',
        `Assigned to worker ${j.workerId}`,
        JSON.stringify({ wait_duration_ms: j.waitMs }),
        startedAt
      );
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        j.workerId,
        'execution_started',
        `Started executing "${j.name}"`,
        JSON.stringify({ attempt: 1 }),
        startedAt
      );
    }

    for (let r = 1; r <= j.retries; r++) {
      const backoff = 1000 * Math.pow(2, r - 1);
      const retryAt = isoOffset(Math.max(1000, j.createdAgo - j.waitMs - r * 800));
      insertRetry.run(
        `ret-demo-${retSeq++}`,
        j.id,
        r,
        j.errorType || 'TransientTimeoutError',
        j.errorMessage || 'Transient upstream socket delay',
        backoff,
        retryAt,
        retryAt
      );
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        j.workerId,
        'retry_scheduled',
        `Retry #${r} scheduled in ${backoff}ms (exponential backoff)`,
        JSON.stringify({ backoff_delay_ms: backoff }),
        retryAt
      );
    }

    if (j.status === 'Completed' && completedAt) {
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        j.workerId,
        'execution_completed',
        `Completed "${j.name}" in ${j.durationMs}ms`,
        JSON.stringify({ execution_duration_ms: j.durationMs }),
        completedAt
      );
    } else if (j.status === 'Failed' && completedAt) {
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        j.workerId,
        'execution_failed',
        `Final failure after ${j.retries} retries: ${j.errorType} — ${j.errorMessage}`,
        JSON.stringify({ error_type: j.errorType, retries_exhausted: true }),
        completedAt
      );
    } else if (j.status === 'Cancelled' && completedAt) {
      insertEvent.run(
        `evt-demo-${evtSeq++}`,
        j.id,
        j.name,
        j.queueName,
        null,
        'job_cancelled',
        `Job "${j.name}" cancelled by operator`,
        JSON.stringify({ previous_status: 'Queued' }),
        completedAt
      );
    }
  }

  // 5. Demo Workflows
  const wf1Nodes: WorkflowNode[] = [
    {
      id: 'n-start',
      type: 'workflowNode',
      position: { x: 60, y: 140 },
      data: { label: 'Trigger Checkout', nodeType: 'start', description: 'Starts payment pipeline' },
    },
    {
      id: 'n-charge',
      type: 'workflowNode',
      position: { x: 290, y: 140 },
      data: {
        label: 'Capture Payment',
        nodeType: 'process_job',
        queueName: 'payments-ledger',
        taskType: 'process_payment',
        jobName: 'Workflow Payment Capture',
        priority: 'critical',
      },
    },
    {
      id: 'n-branch',
      type: 'workflowNode',
      position: { x: 540, y: 140 },
      data: {
        label: 'Check Capture Status',
        nodeType: 'conditional',
        conditionField: 'lastJob.status',
        conditionOperator: 'equals',
        conditionValue: 'Completed',
      },
    },
    {
      id: 'n-receipt',
      type: 'workflowNode',
      position: { x: 790, y: 60 },
      data: {
        label: 'Send Receipt Email',
        nodeType: 'process_job',
        queueName: 'emails-critical',
        taskType: 'send_email',
        jobName: 'Send Workflow Receipt',
        priority: 'high',
      },
    },
    {
      id: 'n-retry',
      type: 'workflowNode',
      position: { x: 790, y: 240 },
      data: {
        label: 'Retry Payment',
        nodeType: 'retry',
        maxRetries: 2,
        backoffMs: 300,
      },
    },
    {
      id: 'n-success',
      type: 'workflowNode',
      position: { x: 1040, y: 60 },
      data: { label: 'Order Settled', nodeType: 'success' },
    },
    {
      id: 'n-failure',
      type: 'workflowNode',
      position: { x: 1040, y: 240 },
      data: { label: 'Escalate Failure', nodeType: 'failure' },
    },
  ];

  const wf1Edges: WorkflowEdge[] = [
    { id: 'e1', source: 'n-start', target: 'n-charge' },
    { id: 'e2', source: 'n-charge', target: 'n-branch' },
    { id: 'e3', source: 'n-branch', target: 'n-receipt', sourceHandle: 'true', label: 'True' },
    { id: 'e4', source: 'n-branch', target: 'n-retry', sourceHandle: 'false', label: 'False' },
    { id: 'e5', source: 'n-receipt', target: 'n-success' },
    { id: 'e6', source: 'n-retry', target: 'n-success', sourceHandle: 'true', label: 'Recovered' },
    { id: 'e7', source: 'n-retry', target: 'n-failure', sourceHandle: 'false', label: 'Exhausted' },
  ];

  const wf2Nodes: WorkflowNode[] = [
    {
      id: 'm-start',
      type: 'workflowNode',
      position: { x: 60, y: 140 },
      data: { label: 'Asset Uploaded', nodeType: 'start' },
    },
    {
      id: 'm-resize',
      type: 'workflowNode',
      position: { x: 290, y: 140 },
      data: {
        label: 'Generate Thumbnails',
        nodeType: 'process_job',
        queueName: 'media-pipeline',
        taskType: 'process_image',
        jobName: 'Transcode Media Asset',
        priority: 'normal',
      },
    },
    {
      id: 'm-delay',
      type: 'workflowNode',
      position: { x: 540, y: 140 },
      data: {
        label: 'CDN Propagation Delay',
        nodeType: 'delay',
        delayMs: 350,
      },
    },
    {
      id: 'm-sync',
      type: 'workflowNode',
      position: { x: 780, y: 140 },
      data: {
        label: 'Sync Search Index',
        nodeType: 'process_job',
        queueName: 'reports-batch',
        taskType: 'data_sync',
        jobName: 'Index Media Metadata',
        priority: 'normal',
      },
    },
    {
      id: 'm-done',
      type: 'workflowNode',
      position: { x: 1020, y: 140 },
      data: { label: 'Media Ready', nodeType: 'success' },
    },
  ];

  const wf2Edges: WorkflowEdge[] = [
    { id: 'me1', source: 'm-start', target: 'm-resize' },
    { id: 'me2', source: 'm-resize', target: 'm-delay' },
    { id: 'me3', source: 'm-delay', target: 'm-sync' },
    { id: 'me4', source: 'm-sync', target: 'm-done' },
  ];

  const insertWorkflow = db.prepare(
    `INSERT INTO workflows (
      id, workspace_id, name, description, nodes_json, edges_json, is_demo, created_at, updated_at
    ) VALUES (?, 'ws-demo', ?, ?, ?, ?, 1, ?, ?)`
  );

  insertWorkflow.run(
    'wf-demo-payment',
    'Payment & Receipt Pipeline',
    'Captures payment, branches on capture outcome, dispatches receipt email or retries with backoff.',
    JSON.stringify(wf1Nodes),
    JSON.stringify(wf1Edges),
    isoOffset(5000000),
    isoOffset(5000000)
  );

  insertWorkflow.run(
    'wf-demo-media',
    'Media Transcode & CDN Sync',
    'Resizes uploaded media, waits for CDN propagation, and updates search index.',
    JSON.stringify(wf2Nodes),
    JSON.stringify(wf2Edges),
    isoOffset(4500000),
    isoOffset(4500000)
  );
}
