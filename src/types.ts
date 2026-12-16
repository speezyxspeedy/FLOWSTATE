export type JobStatus =
  | 'Pending'
  | 'Queued'
  | 'Running'
  | 'Completed'
  | 'Failed'
  | 'Retrying'
  | 'Cancelled';

export type JobPriority = 'critical' | 'high' | 'normal' | 'low';

export type WorkerStatus = 'Online' | 'Busy' | 'Idle' | 'Offline';

export type TaskType =
  | 'send_email'
  | 'process_payment'
  | 'generate_report'
  | 'upload_file'
  | 'process_image'
  | 'scheduled_task'
  | 'data_sync'
  | 'custom_task';

export type NavSection =
  | 'overview'
  | 'queues'
  | 'jobs'
  | 'workers'
  | 'workflows'
  | 'failures'
  | 'events'
  | 'analytics'
  | 'simulator'
  | 'settings';

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  is_demo: boolean;
  created_at: string;
}

export interface QueueItem {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  priority: number;
  concurrency_limit: number;
  is_paused: boolean;
  is_demo: boolean;
  is_simulation: boolean;
  created_at: string;
  updated_at: string;
  pending_count: number;
  queued_count: number;
  running_count: number;
  completed_count: number;
  failed_count: number;
  retrying_count: number;
  cancelled_count: number;
  avg_duration_ms: number | null;
  avg_wait_ms: number | null;
  throughput_per_min: number;
}

export interface WorkerItem {
  id: string;
  workspace_id: string;
  name: string;
  status: WorkerStatus;
  current_job_id: string | null;
  current_job_name?: string | null;
  jobs_completed: number;
  jobs_failed: number;
  active_workload: number;
  capacity: number;
  last_heartbeat: string;
  is_demo: boolean;
  is_simulation: boolean;
  created_at: string;
}

export interface JobItem {
  id: string;
  workspace_id: string;
  queue_id: string;
  queue_name: string;
  name: string;
  task_type: TaskType;
  payload: Record<string, unknown>;
  status: JobStatus;
  priority: JobPriority;
  priority_weight: number;
  created_at: string;
  queued_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  execution_duration_ms: number | null;
  wait_duration_ms: number | null;
  retry_count: number;
  max_retries: number;
  retry_delay_ms: number;
  next_retry_at: string | null;
  worker_id: string | null;
  error_type: string | null;
  error_message: string | null;
  error_details: Record<string, unknown> | null;
  is_demo: boolean;
  is_simulation: boolean;
  simulation_session_id: string | null;
  workflow_execution_id: string | null;
}

export interface JobEventItem {
  id: string;
  workspace_id: string;
  job_id: string;
  job_name: string;
  queue_name: string;
  worker_id: string | null;
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  is_demo: boolean;
  is_simulation: boolean;
  created_at: string;
}

export interface RetryHistoryItem {
  id: string;
  job_id: string;
  attempt_number: number;
  error_type: string;
  error_message: string;
  backoff_delay_ms: number;
  scheduled_for: string;
  created_at: string;
}

export type WorkflowNodeType =
  | 'start'
  | 'process_job'
  | 'delay'
  | 'conditional'
  | 'retry'
  | 'success'
  | 'failure';

export interface WorkflowNodeData {
  label: string;
  nodeType: WorkflowNodeType;
  queueName?: string;
  taskType?: TaskType;
  jobName?: string;
  priority?: JobPriority;
  delayMs?: number;
  simulateFailure?: boolean;
  conditionField?: string;
  conditionOperator?: 'equals' | 'not_equals' | 'gt' | 'lt' | 'contains';
  conditionValue?: string;
  maxRetries?: number;
  backoffMs?: number;
  description?: string;
  execStatus?: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
}

export interface WorkflowItem {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  nodes: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: WorkflowNodeData;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    label?: string;
  }>;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkflowStepTrace {
  node_id: string;
  node_label: string;
  node_type: WorkflowNodeType;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  started_at: string;
  completed_at: string | null;
  job_id?: string | null;
  output?: Record<string, unknown>;
  error?: string | null;
}

export interface WorkflowExecutionItem {
  id: string;
  workflow_id: string;
  workspace_id: string;
  status: 'Running' | 'Completed' | 'Failed';
  started_at: string;
  completed_at: string | null;
  execution_path: WorkflowStepTrace[];
  error_message: string | null;
}

export interface SimulationConfig {
  workspaceId: string;
  jobCount: number;
  workerCount: number;
  durationMinMs: number;
  durationMaxMs: number;
  failureProbability: number;
  retryLimit: number;
  queueCount: number;
  priorityDistribution: 'balanced' | 'heavy_high' | 'burst_critical';
  speedMultiplier: number;
}

export interface SimulationSession {
  id: string;
  workspace_id: string;
  status: 'Running' | 'Paused' | 'Stopped' | 'Completed';
  config: SimulationConfig;
  jobs_enqueued: number;
  jobs_completed: number;
  jobs_failed: number;
  started_at: string;
  ended_at: string | null;
}

export interface AnalyticsResponse {
  summary: {
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
    pendingJobs: number;
    activeJobs: number;
    retryingJobs: number;
    cancelledJobs: number;
    avgDurationMs: number | null;
    avgWaitMs: number | null;
    throughputPerMin: number;
    failureRate: number;
    retryRate: number;
  };
  jobsOverTime: Array<{
    time: string;
    bucket: string;
    total: number;
    completed: number;
    failed: number;
    inFlight: number;
  }>;
  queueThroughput: Array<{
    queueName: string;
    isPaused: boolean;
    isSimulation: boolean;
    isDemo: boolean;
    total: number;
    completed: number;
    failed: number;
    queued: number;
    running: number;
    avgDurationMs: number;
    avgWaitMs: number;
  }>;
  durationDistribution: Array<{ range: string; count: number }>;
  workerWorkload: Array<{
    id: string;
    name: string;
    status: string;
    completed: number;
    failed: number;
    activeWorkload: number;
    capacity: number;
    isSimulation: boolean;
    isDemo: boolean;
  }>;
  failureTrends: Array<{ time: string; failures: number }>;
}

export interface FailureInvestigationResponse {
  totalFailures: number;
  overallFailureRate: number;
  repeatedPatternsCount: number;
  errorGroups: Array<{
    errorType: string;
    count: number;
    isRepeated: boolean;
    queues: string[];
    workers: string[];
    latestAt: string;
    sampleMessage: string;
    jobIds: string[];
    recommendation: { summary: string; steps: string[] };
  }>;
  queueFailureBreakdown: Array<{
    queueName: string;
    total: number;
    failed: number;
    failureRate: number;
  }>;
  failedJobs: Array<{
    id: string;
    name: string;
    queue_name: string;
    task_type: string;
    priority: string;
    worker_id: string | null;
    error_type: string;
    error_message: string;
    error_details: Record<string, unknown> | null;
    payload: Record<string, unknown>;
    retry_count: number;
    max_retries: number;
    execution_duration_ms: number | null;
    failed_at: string;
    is_demo: boolean;
    is_simulation: boolean;
    events: Array<{
      id: string;
      event_type: string;
      message: string;
      created_at: string;
      worker_id: string | null;
    }>;
    retries: Array<{
      id: string;
      attempt_number: number;
      error_type: string;
      error_message: string;
      backoff_delay_ms: number;
      scheduled_for: string;
    }>;
    recommended_steps: { summary: string; steps: string[] };
  }>;
}

export interface WorkspaceSettings {
  workspace_id: string;
  default_max_retries: number;
  default_retry_delay_ms: number;
  worker_heartbeat_interval_ms: number;
  default_queue_concurrency: number;
  auto_recover_stale_jobs: boolean;
  updated_at: string;
}

export interface WsEventMessage {
  seq: number;
  type: string;
  workspaceId: string;
  timestamp: string;
  payload: unknown;
}
