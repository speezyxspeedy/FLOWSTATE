import { getDb } from './db.ts';

export function computeAnalytics(workspaceId: string) {
  const db = getDb();

  const summary = db
    .prepare(
      `SELECT
        COUNT(*) as total_jobs,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed_jobs,
        SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed_jobs,
        SUM(CASE WHEN status IN ('Pending', 'Queued') THEN 1 ELSE 0 END) as pending_jobs,
        SUM(CASE WHEN status = 'Running' THEN 1 ELSE 0 END) as active_jobs,
        SUM(CASE WHEN status = 'Retrying' THEN 1 ELSE 0 END) as retrying_jobs,
        SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END) as cancelled_jobs,
        AVG(CASE WHEN execution_duration_ms IS NOT NULL THEN execution_duration_ms END) as avg_duration_ms,
        AVG(CASE WHEN wait_duration_ms IS NOT NULL THEN wait_duration_ms END) as avg_wait_ms,
        SUM(CASE WHEN retry_count > 0 THEN 1 ELSE 0 END) as retried_jobs,
        MIN(created_at) as first_job_at,
        MAX(completed_at) as last_completed_at
       FROM jobs
       WHERE workspace_id = ?`
    )
    .get(workspaceId) as Record<string, unknown>;

  const totalJobs = Number(summary.total_jobs || 0);
  const completedJobs = Number(summary.completed_jobs || 0);
  const failedJobs = Number(summary.failed_jobs || 0);
  const pendingJobs = Number(summary.pending_jobs || 0);
  const activeJobs = Number(summary.active_jobs || 0);
  const retryingJobs = Number(summary.retrying_jobs || 0);
  const cancelledJobs = Number(summary.cancelled_jobs || 0);
  const retriedJobs = Number(summary.retried_jobs || 0);
  const avgDurationMs =
    summary.avg_duration_ms !== null && summary.avg_duration_ms !== undefined
      ? Math.round(Number(summary.avg_duration_ms))
      : null;
  const avgWaitMs =
    summary.avg_wait_ms !== null && summary.avg_wait_ms !== undefined
      ? Math.round(Number(summary.avg_wait_ms))
      : null;

  const terminalCount = completedJobs + failedJobs;
  const failureRate = terminalCount > 0 ? Number(((failedJobs / terminalCount) * 100).toFixed(2)) : 0;
  const retryRate = totalJobs > 0 ? Number(((retriedJobs / totalJobs) * 100).toFixed(2)) : 0;

  // Real throughput based on completed jobs over recent window (last 15 mins or span)
  const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const recentCompleted = db
    .prepare(
      `SELECT COUNT(*) as cnt, MIN(completed_at) as min_ts, MAX(completed_at) as max_ts
       FROM jobs
       WHERE workspace_id = ? AND status = 'Completed' AND completed_at >= ?`
    )
    .get(workspaceId, fifteenMinsAgo) as { cnt: number; min_ts: string | null; max_ts: string | null };

  let throughputPerMin = 0;
  if (Number(recentCompleted.cnt) > 0 && recentCompleted.min_ts && recentCompleted.max_ts) {
    const spanMinutes = Math.max(
      1,
      (new Date(recentCompleted.max_ts).getTime() - new Date(recentCompleted.min_ts).getTime()) /
        60000
    );
    throughputPerMin = Number((Number(recentCompleted.cnt) / spanMinutes).toFixed(2));
  }

  // Jobs over time (bucketed by minute for last 30 distinct minute buckets)
  const jobsOverTimeRows = db
    .prepare(
      `SELECT
        substr(created_at, 1, 16) as bucket,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN status IN ('Pending', 'Queued', 'Running', 'Retrying') THEN 1 ELSE 0 END) as in_flight
       FROM jobs
       WHERE workspace_id = ?
       GROUP BY bucket
       ORDER BY bucket ASC
       LIMIT 40`
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  const jobsOverTime = jobsOverTimeRows.map((r) => ({
    time: String(r.bucket).slice(11, 16) + ' UTC',
    bucket: String(r.bucket),
    total: Number(r.total),
    completed: Number(r.completed),
    failed: Number(r.failed),
    inFlight: Number(r.in_flight),
  }));

  // Queue throughput & stats
  const queueRows = db
    .prepare(
      `SELECT
        q.name as queue_name,
        q.is_paused,
        q.is_simulation,
        q.is_demo,
        COUNT(j.id) as total,
        SUM(CASE WHEN j.status = 'Completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN j.status = 'Failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN j.status IN ('Pending', 'Queued') THEN 1 ELSE 0 END) as queued,
        SUM(CASE WHEN j.status = 'Running' THEN 1 ELSE 0 END) as running,
        AVG(CASE WHEN j.execution_duration_ms IS NOT NULL THEN j.execution_duration_ms END) as avg_duration_ms,
        AVG(CASE WHEN j.wait_duration_ms IS NOT NULL THEN j.wait_duration_ms END) as avg_wait_ms
       FROM queues q
       LEFT JOIN jobs j ON j.queue_id = q.id
       WHERE q.workspace_id = ?
       GROUP BY q.id
       ORDER BY total DESC`
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  const queueThroughput = queueRows.map((r) => ({
    queueName: String(r.queue_name),
    isPaused: Boolean(r.is_paused),
    isSimulation: Boolean(r.is_simulation),
    isDemo: Boolean(r.is_demo),
    total: Number(r.total || 0),
    completed: Number(r.completed || 0),
    failed: Number(r.failed || 0),
    queued: Number(r.queued || 0),
    running: Number(r.running || 0),
    avgDurationMs:
      r.avg_duration_ms !== null && r.avg_duration_ms !== undefined
        ? Math.round(Number(r.avg_duration_ms))
        : 0,
    avgWaitMs:
      r.avg_wait_ms !== null && r.avg_wait_ms !== undefined ? Math.round(Number(r.avg_wait_ms)) : 0,
  }));

  // Duration distribution histogram
  const durationRows = db
    .prepare(
      `SELECT
        CASE
          WHEN execution_duration_ms < 250 THEN '< 250ms'
          WHEN execution_duration_ms < 500 THEN '250-500ms'
          WHEN execution_duration_ms < 1000 THEN '500-1000ms'
          WHEN execution_duration_ms < 2500 THEN '1-2.5s'
          ELSE '> 2.5s'
        END as bucket,
        COUNT(*) as count
       FROM jobs
       WHERE workspace_id = ? AND execution_duration_ms IS NOT NULL
       GROUP BY bucket`
    )
    .all(workspaceId) as Array<{ bucket: string; count: number }>;

  const bucketOrder = ['< 250ms', '250-500ms', '500-1000ms', '1-2.5s', '> 2.5s'];
  const bucketMap = new Map(durationRows.map((r) => [r.bucket, Number(r.count)]));
  const durationDistribution = bucketOrder.map((b) => ({
    range: b,
    count: bucketMap.get(b) || 0,
  }));

  // Worker workload
  const workerRows = db
    .prepare(
      `SELECT id, name, status, jobs_completed, jobs_failed, active_workload, capacity, is_simulation, is_demo
       FROM workers
       WHERE workspace_id = ?
       ORDER BY (jobs_completed + jobs_failed) DESC`
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  const workerWorkload = workerRows.map((w) => ({
    id: String(w.id),
    name: String(w.name),
    status: String(w.status),
    completed: Number(w.jobs_completed),
    failed: Number(w.jobs_failed),
    activeWorkload: Number(w.active_workload),
    capacity: Number(w.capacity),
    isSimulation: Boolean(w.is_simulation),
    isDemo: Boolean(w.is_demo),
  }));

  // Failure trends by error_type & time bucket
  const failureTrendRows = db
    .prepare(
      `SELECT
        substr(created_at, 1, 16) as bucket,
        COUNT(*) as failures
       FROM jobs
       WHERE workspace_id = ? AND status = 'Failed'
       GROUP BY bucket
       ORDER BY bucket ASC
       LIMIT 30`
    )
    .all(workspaceId) as Array<{ bucket: string; failures: number }>;

  const failureTrends = failureTrendRows.map((r) => ({
    time: String(r.bucket).slice(11, 16) + ' UTC',
    failures: Number(r.failures),
  }));

  return {
    summary: {
      totalJobs,
      completedJobs,
      failedJobs,
      pendingJobs,
      activeJobs,
      retryingJobs,
      cancelledJobs,
      avgDurationMs,
      avgWaitMs,
      throughputPerMin,
      failureRate,
      retryRate,
    },
    jobsOverTime,
    queueThroughput,
    durationDistribution,
    workerWorkload,
    failureTrends,
  };
}

function getDebuggingRecommendation(errorType: string): {
  summary: string;
  steps: string[];
} {
  switch (errorType) {
    case 'UpstreamTimeoutError':
      return {
        summary: 'Generated diagnostic heuristic for upstream gateway SLA timeout',
        steps: [
          'Verify downstream endpoint latency and increase client request timeout or SLA threshold.',
          'Check queue concurrency limits to prevent saturating downstream connection pools.',
          'Ensure exponential backoff base delay gives the upstream service sufficient recovery time.',
        ],
      };
    case 'RateLimitExceeded':
      return {
        summary: 'Generated diagnostic heuristic for HTTP 429 burst quota exhaustion',
        steps: [
          'Lower queue concurrency_limit to throttle outbound API calls per worker.',
          'Increase retry_delay_ms so retries space out beyond the provider rate-limit window.',
          'Batch low-priority payloads or route high-priority traffic to a dedicated queue.',
        ],
      };
    case 'ConnectionResetError':
      return {
        summary: 'Generated diagnostic heuristic for mid-stream TCP/TLS socket reset',
        steps: [
          'Inspect payload size and enable chunked or multipart streaming for large transfers.',
          'Verify keep-alive socket timeouts match load-balancer idle limits.',
          'Confirm idempotency keys are present in job payload before re-queuing.',
        ],
      };
    case 'PayloadValidationError':
      return {
        summary: 'Generated diagnostic heuristic for schema assertion failure',
        steps: [
          'Inspect job payload JSON for missing or malformed required fields.',
          'Add producer-side schema validation before calling POST /api/jobs.',
          'Do not auto-retry deterministic schema errors without patching the payload.',
        ],
      };
    default:
      return {
        summary: 'Generated diagnostic heuristic based on failure signature',
        steps: [
          'Review chronological job events and worker assignment history for anomalies.',
          'Compare failed job duration and payload against successful jobs in the same queue.',
          'Test manual retry on an isolated queue or verify worker capacity.',
        ],
      };
  }
}

export function getFailureInvestigation(workspaceId: string) {
  const db = getDb();
  const failedJobsRaw = db
    .prepare(
      `SELECT * FROM jobs
       WHERE workspace_id = ? AND status = 'Failed'
       ORDER BY completed_at DESC, created_at DESC`
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  const totalTerminalRow = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM jobs WHERE workspace_id = ? AND status IN ('Completed', 'Failed')`
    )
    .get(workspaceId) as { cnt: number };

  const totalTerminal = Number(totalTerminalRow.cnt || 0);
  const overallFailureRate =
    totalTerminal > 0 ? Number(((failedJobsRaw.length / totalTerminal) * 100).toFixed(2)) : 0;

  // Group by error_type
  const groupsMap = new Map<
    string,
    {
      errorType: string;
      count: number;
      queues: Set<string>;
      workers: Set<string>;
      latestAt: string;
      sampleMessage: string;
      jobIds: string[];
      isRepeated: boolean;
      recommendation: { summary: string; steps: string[] };
    }
  >();

  const failedJobs = failedJobsRaw.map((row) => {
    const jobId = String(row.id);
    const errType = String(row.error_type || 'UnknownExecutionError');
    const errMsg = String(row.error_message || 'No error message recorded');
    const queueName = String(row.queue_name);
    const workerId = row.worker_id ? String(row.worker_id) : null;
    const failedAt = row.completed_at ? String(row.completed_at) : String(row.created_at);

    const existing = groupsMap.get(errType);
    if (!existing) {
      groupsMap.set(errType, {
        errorType: errType,
        count: 1,
        queues: new Set([queueName]),
        workers: new Set(workerId ? [workerId] : []),
        latestAt: failedAt,
        sampleMessage: errMsg,
        jobIds: [jobId],
        isRepeated: false,
        recommendation: getDebuggingRecommendation(errType),
      });
    } else {
      existing.count += 1;
      existing.queues.add(queueName);
      if (workerId) existing.workers.add(workerId);
      existing.jobIds.push(jobId);
      existing.isRepeated = existing.count >= 2;
      if (failedAt > existing.latestAt) existing.latestAt = failedAt;
    }

    const events = db
      .prepare('SELECT * FROM job_events WHERE job_id = ? ORDER BY created_at ASC')
      .all(jobId) as Array<Record<string, unknown>>;

    const retries = db
      .prepare('SELECT * FROM retry_history WHERE job_id = ? ORDER BY attempt_number ASC')
      .all(jobId) as Array<Record<string, unknown>>;

    return {
      id: jobId,
      name: String(row.name),
      queue_name: queueName,
      task_type: String(row.task_type),
      priority: String(row.priority),
      worker_id: workerId,
      error_type: errType,
      error_message: errMsg,
      error_details: row.error_details_json ? JSON.parse(String(row.error_details_json)) : null,
      payload: JSON.parse(String(row.payload_json || '{}')),
      retry_count: Number(row.retry_count),
      max_retries: Number(row.max_retries),
      execution_duration_ms:
        row.execution_duration_ms !== null ? Number(row.execution_duration_ms) : null,
      failed_at: failedAt,
      is_demo: Boolean(row.is_demo),
      is_simulation: Boolean(row.is_simulation),
      events: events.map((e) => ({
        id: String(e.id),
        event_type: String(e.event_type),
        message: String(e.message),
        created_at: String(e.created_at),
        worker_id: e.worker_id ? String(e.worker_id) : null,
      })),
      retries: retries.map((r) => ({
        id: String(r.id),
        attempt_number: Number(r.attempt_number),
        error_type: String(r.error_type),
        error_message: String(r.error_message),
        backoff_delay_ms: Number(r.backoff_delay_ms),
        scheduled_for: String(r.scheduled_for),
      })),
      recommended_steps: getDebuggingRecommendation(errType),
    };
  });

  const errorGroups = Array.from(groupsMap.values())
    .map((g) => ({
      errorType: g.errorType,
      count: g.count,
      isRepeated: g.count >= 2,
      queues: Array.from(g.queues),
      workers: Array.from(g.workers),
      latestAt: g.latestAt,
      sampleMessage: g.sampleMessage,
      jobIds: g.jobIds,
      recommendation: g.recommendation,
    }))
    .sort((a, b) => b.count - a.count);

  const queueFailureBreakdown = db
    .prepare(
      `SELECT
        queue_name,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'Failed' THEN 1 ELSE 0 END) as failed
       FROM jobs
       WHERE workspace_id = ? AND status IN ('Completed', 'Failed')
       GROUP BY queue_name`
    )
    .all(workspaceId)
    .map((r: Record<string, unknown>) => {
      const total = Number(r.total || 0);
      const failed = Number(r.failed || 0);
      return {
        queueName: String(r.queue_name),
        total,
        failed,
        failureRate: total > 0 ? Number(((failed / total) * 100).toFixed(2)) : 0,
      };
    });

  return {
    totalFailures: failedJobs.length,
    overallFailureRate,
    repeatedPatternsCount: errorGroups.filter((g) => g.isRepeated).length,
    errorGroups,
    queueFailureBreakdown,
    failedJobs,
  };
}
