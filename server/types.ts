import { z } from 'zod';

export const JobStatusSchema = z.enum([
  'Pending',
  'Queued',
  'Running',
  'Completed',
  'Failed',
  'Retrying',
  'Cancelled',
]);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JobPrioritySchema = z.enum(['critical', 'high', 'normal', 'low']);
export type JobPriority = z.infer<typeof JobPrioritySchema>;

export const PRIORITY_WEIGHT: Record<JobPriority, number> = {
  critical: 4,
  high: 3,
  normal: 2,
  low: 1,
};

export const WorkerStatusSchema = z.enum(['Online', 'Busy', 'Idle', 'Offline']);
export type WorkerStatus = z.infer<typeof WorkerStatusSchema>;

export const TaskTypeSchema = z.enum([
  'send_email',
  'process_payment',
  'generate_report',
  'upload_file',
  'process_image',
  'scheduled_task',
  'data_sync',
  'custom_task',
]);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  is_demo: boolean;
  created_at: string;
}

export interface QueueRecord {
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
  // Computed live metrics
  pending_count?: number;
  queued_count?: number;
  running_count?: number;
  completed_count?: number;
  failed_count?: number;
  retrying_count?: number;
  cancelled_count?: number;
  avg_duration_ms?: number | null;
  avg_wait_ms?: number | null;
  throughput_per_min?: number;
}

export interface WorkerRecord {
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

export interface JobRecord {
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

export interface JobEventRecord {
  id: string;
  workspace_id: string;
  job_id: string;
  job_name: string;
  queue_name: string;
  worker_id: string | null;
  event_type:
    | 'job_created'
    | 'job_queued'
    | 'worker_assigned'
    | 'execution_started'
    | 'execution_completed'
    | 'execution_failed'
    | 'retry_scheduled'
    | 'job_cancelled'
    | 'queue_paused'
    | 'queue_resumed'
    | 'system_recovered';
  message: string;
  metadata: Record<string, unknown>;
  is_demo: boolean;
  is_simulation: boolean;
  created_at: string;
}

export interface RetryHistoryRecord {
  id: string;
  job_id: string;
  attempt_number: number;
  error_type: string;
  error_message: string;
  backoff_delay_ms: number;
  scheduled_for: string;
  created_at: string;
}

export const WorkflowNodeTypeSchema = z.enum([
  'start',
  'process_job',
  'delay',
  'conditional',
  'retry',
  'success',
  'failure',
]);
export type WorkflowNodeType = z.infer<typeof WorkflowNodeTypeSchema>;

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
}

export interface WorkflowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: WorkflowNodeData;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
}

export interface WorkflowRecord {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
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

export interface WorkflowExecutionRecord {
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

export interface SimulationSessionRecord {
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

export interface WorkspaceSettings {
  workspace_id: string;
  default_max_retries: number;
  default_retry_delay_ms: number;
  worker_heartbeat_interval_ms: number;
  default_queue_concurrency: number;
  auto_recover_stale_jobs: boolean;
  updated_at: string;
}

// Validation schemas for REST endpoints
export const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(240).optional().default(''),
});

export const CreateQueueSchema = z.object({
  workspaceId: z.string().trim().min(1).default('ws-demo'),
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Queue name must be alphanumeric with . _ or -'),
  description: z.string().trim().max(240).optional().default(''),
  priority: z.number().int().min(1).max(10).optional().default(5),
  concurrencyLimit: z.number().int().min(1).max(50).optional().default(4),
});

export const CreateJobSchema = z.object({
  workspaceId: z.string().trim().min(1).default('ws-demo'),
  queueName: z.string().trim().min(1),
  name: z.string().trim().min(2).max(120),
  taskType: TaskTypeSchema.optional().default('custom_task'),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
  priority: JobPrioritySchema.optional().default('normal'),
  maxRetries: z.number().int().min(0).max(10).optional().default(3),
  retryDelayMs: z.number().int().min(100).max(60000).optional().default(1000),
  delayMs: z.number().int().min(0).max(300000).optional().default(0),
});

export const CreateWorkerSchema = z.object({
  workspaceId: z.string().trim().min(1).default('ws-demo'),
  name: z.string().trim().min(2).max(64),
  capacity: z.number().int().min(1).max(10).optional().default(1),
});

export const SaveWorkflowSchema = z.object({
  workspaceId: z.string().trim().min(1).default('ws-demo'),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(300).optional().default(''),
  nodes: z.array(
    z.object({
      id: z.string().min(1),
      type: z.string().default('workflowNode'),
      position: z.object({ x: z.number(), y: z.number() }),
      data: z.object({
        label: z.string().min(1),
        nodeType: WorkflowNodeTypeSchema,
        queueName: z.string().optional(),
        taskType: TaskTypeSchema.optional(),
        jobName: z.string().optional(),
        priority: JobPrioritySchema.optional(),
        delayMs: z.number().min(0).max(30000).optional(),
        simulateFailure: z.boolean().optional(),
        conditionField: z.string().optional(),
        conditionOperator: z.enum(['equals', 'not_equals', 'gt', 'lt', 'contains']).optional(),
        conditionValue: z.string().optional(),
        maxRetries: z.number().int().min(0).max(5).optional(),
        backoffMs: z.number().int().min(100).max(10000).optional(),
        description: z.string().optional(),
      }),
    })
  ),
  edges: z.array(
    z.object({
      id: z.string().min(1),
      source: z.string().min(1),
      target: z.string().min(1),
      sourceHandle: z.string().nullable().optional(),
      targetHandle: z.string().nullable().optional(),
      label: z.string().optional(),
    })
  ),
});

export const StartSimulationSchema = z.object({
  workspaceId: z.string().trim().min(1).default('ws-demo'),
  jobCount: z.number().int().min(1).max(500).default(30),
  workerCount: z.number().int().min(1).max(20).default(4),
  durationMinMs: z.number().int().min(50).max(15000).default(250),
  durationMaxMs: z.number().int().min(50).max(30000).default(1400),
  failureProbability: z.number().min(0).max(1).default(0.2),
  retryLimit: z.number().int().min(0).max(6).default(2),
  queueCount: z.number().int().min(1).max(6).default(3),
  priorityDistribution: z.enum(['balanced', 'heavy_high', 'burst_critical']).default('balanced'),
  speedMultiplier: z.number().min(0.25).max(10).default(1),
});

export const UpdateSettingsSchema = z.object({
  default_max_retries: z.number().int().min(0).max(10),
  default_retry_delay_ms: z.number().int().min(100).max(60000),
  worker_heartbeat_interval_ms: z.number().int().min(1000).max(60000),
  default_queue_concurrency: z.number().int().min(1).max(50),
  auto_recover_stale_jobs: z.boolean(),
});
