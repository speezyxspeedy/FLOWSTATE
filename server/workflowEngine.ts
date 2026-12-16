import { randomUUID } from 'node:crypto';
import { getDb } from './db.ts';
import { jobEngine } from './engine.ts';
import { realtimeBus } from './ws.ts';
import type {
  JobRecord,
  WorkflowEdge,
  WorkflowExecutionRecord,
  WorkflowNode,
  WorkflowRecord,
  WorkflowStepTrace,
} from './types.ts';

export interface WorkflowValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[]
): WorkflowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!nodes || nodes.length === 0) {
    return { valid: false, errors: ['Workflow must contain at least one node.'], warnings };
  }

  const nodeMap = new Map<string, WorkflowNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const startNodes = nodes.filter((n) => n.data.nodeType === 'start');
  if (startNodes.length === 0) {
    errors.push('Workflow requires a Start node.');
  } else if (startNodes.length > 1) {
    errors.push('Workflow can only have one Start node.');
  }

  const terminalNodes = nodes.filter(
    (n) => n.data.nodeType === 'success' || n.data.nodeType === 'failure'
  );
  if (terminalNodes.length === 0) {
    warnings.push('No Success or Failure terminal node found; execution will end at leaf nodes.');
  }

  // Validate edges reference existing nodes
  const outgoing = new Map<string, WorkflowEdge[]>();
  const incomingCount = new Map<string, number>();
  for (const n of nodes) {
    outgoing.set(n.id, []);
    incomingCount.set(n.id, 0);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.source)) {
      errors.push(`Edge "${e.id}" references missing source node "${e.source}".`);
      continue;
    }
    if (!nodeMap.has(e.target)) {
      errors.push(`Edge "${e.id}" references missing target node "${e.target}".`);
      continue;
    }
    if (e.source === e.target) {
      errors.push(`Self-loop detected on node "${nodeMap.get(e.source)?.data.label || e.source}".`);
    }
    outgoing.get(e.source)!.push(e);
    incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1);
  }

  // Check reachability from Start node
  if (startNodes.length === 1) {
    const visited = new Set<string>();
    const queue = [startNodes[0].id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const edge of outgoing.get(curr) || []) {
        queue.push(edge.target);
      }
    }
    for (const n of nodes) {
      if (!visited.has(n.id)) {
        warnings.push(`Node "${n.data.label}" is unreachable from Start.`);
      }
    }
  }

  // Check conditional branches have outgoing paths
  for (const n of nodes) {
    const outs = outgoing.get(n.id) || [];
    if (n.data.nodeType === 'conditional' && outs.length < 2) {
      warnings.push(
        `Conditional branch "${n.data.label}" should connect both True and False output branches.`
      );
    }
    if (
      n.data.nodeType === 'process_job' &&
      (!n.data.queueName || n.data.queueName.trim() === '')
    ) {
      errors.push(`Process Job node "${n.data.label}" requires a target queue name.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

function evaluateCondition(
  node: WorkflowNode,
  context: { lastJob: JobRecord | null; attemptCount: number }
): boolean {
  const field = node.data.conditionField || 'lastJob.status';
  const op = node.data.conditionOperator || 'equals';
  const expected = node.data.conditionValue ?? 'Completed';

  let actual: unknown = undefined;
  if (field === 'lastJob.status') {
    actual = context.lastJob?.status ?? 'None';
  } else if (field === 'lastJob.execution_duration_ms') {
    actual = context.lastJob?.execution_duration_ms ?? 0;
  } else if (field === 'lastJob.retry_count') {
    actual = context.lastJob?.retry_count ?? 0;
  } else if (field === 'attemptCount') {
    actual = context.attemptCount;
  } else if (field.startsWith('payload.') && context.lastJob) {
    const key = field.slice('payload.'.length);
    actual = context.lastJob.payload?.[key];
  }

  const actualStr = String(actual ?? '');
  switch (op) {
    case 'equals':
      return actualStr.toLowerCase() === expected.toLowerCase();
    case 'not_equals':
      return actualStr.toLowerCase() !== expected.toLowerCase();
    case 'gt':
      return Number(actual) > Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    case 'contains':
      return actualStr.toLowerCase().includes(expected.toLowerCase());
    default:
      return false;
  }
}

function saveExecution(exec: WorkflowExecutionRecord): void {
  const db = getDb();
  const existing = db
    .prepare('SELECT id FROM workflow_executions WHERE id = ?')
    .get(exec.id) as { id: string } | undefined;

  if (!existing) {
    db.prepare(
      `INSERT INTO workflow_executions (
        id, workflow_id, workspace_id, status, started_at, completed_at, execution_path_json, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      exec.id,
      exec.workflow_id,
      exec.workspace_id,
      exec.status,
      exec.started_at,
      exec.completed_at,
      JSON.stringify(exec.execution_path),
      exec.error_message
    );
  } else {
    db.prepare(
      `UPDATE workflow_executions
       SET status = ?, completed_at = ?, execution_path_json = ?, error_message = ?
       WHERE id = ?`
    ).run(
      exec.status,
      exec.completed_at,
      JSON.stringify(exec.execution_path),
      exec.error_message,
      exec.id
    );
  }

  realtimeBus.emit('workflow:execution_updated', exec.workspace_id, exec);
}

export async function executeWorkflow(workflow: WorkflowRecord): Promise<WorkflowExecutionRecord> {
  const validation = validateWorkflowGraph(workflow.nodes, workflow.edges);
  const execId = `wfe-${randomUUID().slice(0, 10)}`;
  const startedAt = new Date().toISOString();

  if (!validation.valid) {
    const failedExec: WorkflowExecutionRecord = {
      id: execId,
      workflow_id: workflow.id,
      workspace_id: workflow.workspace_id,
      status: 'Failed',
      started_at: startedAt,
      completed_at: new Date().toISOString(),
      execution_path: [],
      error_message: validation.errors.join(' '),
    };
    saveExecution(failedExec);
    return failedExec;
  }

  const exec: WorkflowExecutionRecord = {
    id: execId,
    workflow_id: workflow.id,
    workspace_id: workflow.workspace_id,
    status: 'Running',
    started_at: startedAt,
    completed_at: null,
    execution_path: [],
    error_message: null,
  };
  saveExecution(exec);

  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const outgoing = new Map<string, WorkflowEdge[]>();
  for (const n of workflow.nodes) outgoing.set(n.id, []);
  for (const e of workflow.edges) {
    outgoing.get(e.source)?.push(e);
  }

  const startNode = workflow.nodes.find((n) => n.data.nodeType === 'start')!;
  let currentNode: WorkflowNode | undefined = startNode;
  let lastJob: JobRecord | null = null;
  let lastJobNode: WorkflowNode | null = null;
  let attemptCount = 0;
  let stepsExecuted = 0;
  const maxSteps = 40;

  // Ensure at least one active worker exists in workspace so workflow jobs never hang
  const db = getDb();
  const activeWorker = db
    .prepare("SELECT id FROM workers WHERE workspace_id = ? AND status != 'Offline' LIMIT 1")
    .get(workflow.workspace_id);
  if (!activeWorker) {
    jobEngine.registerWorker({
      workspaceId: workflow.workspace_id,
      name: 'workflow-auto-worker-01',
      capacity: 2,
    });
  }

  try {
    while (currentNode && stepsExecuted < maxSteps) {
      stepsExecuted += 1;
      const stepStart = new Date().toISOString();
      const trace: WorkflowStepTrace = {
        node_id: currentNode.id,
        node_label: currentNode.data.label,
        node_type: currentNode.data.nodeType,
        status: 'running',
        started_at: stepStart,
        completed_at: null,
      };
      exec.execution_path.push(trace);
      saveExecution(exec);

      let nextEdge: WorkflowEdge | undefined;
      const outs: WorkflowEdge[] = outgoing.get(currentNode.id) || [];

      switch (currentNode.data.nodeType) {
        case 'start': {
          trace.status = 'completed';
          trace.completed_at = new Date().toISOString();
          trace.output = { initialized: true };
          nextEdge = outs[0];
          break;
        }

        case 'process_job': {
          lastJobNode = currentNode;
          attemptCount += 1;
          const job = jobEngine.createJob({
            workspaceId: workflow.workspace_id,
            queueName: currentNode.data.queueName || 'default',
            name: currentNode.data.jobName || currentNode.data.label,
            taskType: currentNode.data.taskType || 'custom_task',
            priority: currentNode.data.priority || 'normal',
            maxRetries: 0,
            workflowExecutionId: exec.id,
            payload: {
              workflow_id: workflow.id,
              workflow_execution_id: exec.id,
              node_id: currentNode.id,
              duration_ms: 280,
              simulate_failure: Boolean(currentNode.data.simulateFailure),
            },
          });
          trace.job_id = job.id;
          saveExecution(exec);

          const finished = await jobEngine.waitForJobTerminal(job.id, 15000);
          lastJob = finished;
          trace.completed_at = new Date().toISOString();
          trace.output = {
            job_id: finished.id,
            job_status: finished.status,
            duration_ms: finished.execution_duration_ms,
          };

          if (finished.status === 'Completed') {
            trace.status = 'completed';
            nextEdge =
              outs.find((e) => e.sourceHandle === 'true' || e.label?.toLowerCase() === 'success') ||
              outs[0];
          } else {
            trace.status = 'failed';
            trace.error = finished.error_message || `Job ended with status ${finished.status}`;
            // Prefer explicit failure/false branch if present
            nextEdge =
              outs.find(
                (e) =>
                  e.sourceHandle === 'false' ||
                  e.label?.toLowerCase() === 'failure' ||
                  e.label?.toLowerCase() === 'error'
              ) || outs[0];
          }
          break;
        }

        case 'delay': {
          const delayMs = Math.min(Math.max(currentNode.data.delayMs ?? 400, 50), 10000);
          await new Promise((r) => setTimeout(r, delayMs));
          trace.status = 'completed';
          trace.completed_at = new Date().toISOString();
          trace.output = { delayed_ms: delayMs };
          nextEdge = outs[0];
          break;
        }

        case 'conditional': {
          const result = evaluateCondition(currentNode, { lastJob, attemptCount });
          trace.status = 'completed';
          trace.completed_at = new Date().toISOString();
          trace.output = {
            field: currentNode.data.conditionField || 'lastJob.status',
            evaluated_result: result,
          };
          nextEdge =
            outs.find((e) =>
              result
                ? e.sourceHandle === 'true' || e.label?.toLowerCase() === 'true'
                : e.sourceHandle === 'false' || e.label?.toLowerCase() === 'false'
            ) || (result ? outs[0] : outs[1]);
          break;
        }

        case 'retry': {
          const maxRetries = currentNode.data.maxRetries ?? 2;
          const backoffMs = currentNode.data.backoffMs ?? 300;
          let recovered = false;

          if (lastJobNode) {
            for (let attempt = 1; attempt <= maxRetries; attempt++) {
              await new Promise((r) => setTimeout(r, backoffMs * attempt));
              attemptCount += 1;
              const retryJob = jobEngine.createJob({
                workspaceId: workflow.workspace_id,
                queueName: lastJobNode.data.queueName || 'default',
                name: `${lastJobNode.data.jobName || lastJobNode.data.label} (Retry ${attempt})`,
                taskType: lastJobNode.data.taskType || 'custom_task',
                priority: lastJobNode.data.priority || 'high',
                maxRetries: 0,
                workflowExecutionId: exec.id,
                payload: {
                  workflow_id: workflow.id,
                  workflow_execution_id: exec.id,
                  retry_attempt: attempt,
                  duration_ms: 250,
                  // If simulateFailure was set on node, allow retry to recover on final attempt unless explicitly permanent
                  simulate_failure: false,
                },
              });
              trace.job_id = retryJob.id;
              const finished = await jobEngine.waitForJobTerminal(retryJob.id, 15000);
              lastJob = finished;
              if (finished.status === 'Completed') {
                recovered = true;
                break;
              }
            }
          }

          trace.status = recovered ? 'completed' : 'failed';
          trace.completed_at = new Date().toISOString();
          trace.output = { recovered, attempts_used: attemptCount };
          nextEdge = recovered
            ? outs.find((e) => e.sourceHandle === 'true') || outs[0]
            : outs.find((e) => e.sourceHandle === 'false') || outs[0];
          break;
        }

        case 'success': {
          trace.status = 'completed';
          trace.completed_at = new Date().toISOString();
          trace.output = { terminal: 'success' };
          exec.status = 'Completed';
          exec.completed_at = new Date().toISOString();
          saveExecution(exec);
          return exec;
        }

        case 'failure': {
          trace.status = 'failed';
          trace.completed_at = new Date().toISOString();
          trace.error = lastJob?.error_message || 'Workflow reached Failure terminal node';
          exec.status = 'Failed';
          exec.error_message = trace.error;
          exec.completed_at = new Date().toISOString();
          saveExecution(exec);
          return exec;
        }
      }

      saveExecution(exec);
      currentNode = nextEdge ? nodeMap.get(nextEdge.target) : undefined;
    }

    exec.status =
      stepsExecuted >= maxSteps
        ? 'Failed'
        : lastJob?.status === 'Failed' &&
            exec.execution_path[exec.execution_path.length - 1]?.status === 'failed'
          ? 'Failed'
          : 'Completed';
    if (stepsExecuted >= maxSteps) {
      exec.error_message = 'Workflow exceeded maximum step limit (cycle protection)';
    }
    exec.completed_at = new Date().toISOString();
    saveExecution(exec);
    return exec;
  } catch (err) {
    exec.status = 'Failed';
    exec.error_message = err instanceof Error ? err.message : 'Unexpected workflow execution error';
    exec.completed_at = new Date().toISOString();
    saveExecution(exec);
    return exec;
  }
}
