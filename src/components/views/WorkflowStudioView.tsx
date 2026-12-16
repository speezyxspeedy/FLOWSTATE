import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  AlertCircle,
  CheckCircle2,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type {
  JobPriority,
  QueueItem,
  TaskType,
  WorkflowExecutionItem,
  WorkflowItem,
  WorkflowNodeData,
  WorkflowNodeType,
} from '../../types';
import { OriginTag, formatTime } from '../StatusLabel';

type FlowNode = Node<Record<string, unknown> & WorkflowNodeData>;

const NODE_PALETTE: Array<{ type: WorkflowNodeType; label: string; summary: string }> = [
  { type: 'start', label: 'Start', summary: 'Entry trigger node' },
  { type: 'process_job', label: 'Process Job', summary: 'Enqueue real queue job' },
  { type: 'delay', label: 'Delay', summary: 'Controlled wait interval' },
  { type: 'conditional', label: 'Conditional Branch', summary: 'Evaluate True / False path' },
  { type: 'retry', label: 'Retry', summary: 'Backoff retry loop' },
  { type: 'success', label: 'Success', summary: 'Terminal completion' },
  { type: 'failure', label: 'Failure', summary: 'Terminal error path' },
];

function WorkflowCustomNode({ data, selected }: NodeProps<FlowNode>) {
  const execStatus = data.execStatus;
  const borderClass =
    execStatus === 'running'
      ? 'border-blue-500'
      : execStatus === 'completed'
        ? 'border-emerald-500'
        : execStatus === 'failed'
          ? 'border-red-500'
          : selected
            ? 'border-blue-400'
            : 'border-[#262E3D]';

  const typeColor =
    data.nodeType === 'success'
      ? 'text-emerald-400'
      : data.nodeType === 'failure'
        ? 'text-red-400'
        : data.nodeType === 'conditional' || data.nodeType === 'retry'
          ? 'text-amber-400'
          : data.nodeType === 'process_job'
            ? 'text-blue-400'
            : 'text-slate-400';

  const isBranching = data.nodeType === 'conditional' || data.nodeType === 'retry';

  return (
    <div
      className={`min-w-[180px] max-w-[220px] bg-[#11151C] border ${borderClass} rounded-md px-3 py-2.5 text-xs`}
    >
      {data.nodeType !== 'start' && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2.5 !h-2.5 !bg-slate-400 !border-[#090B0F]"
        />
      )}

      <div className="flex items-center justify-between gap-2 mb-1">
        <span className={`font-mono text-[10px] uppercase tracking-wide ${typeColor}`}>
          {data.nodeType.replace('_', ' ')}
        </span>
        {execStatus && (
          <span
            className={`font-mono text-[10px] ${
              execStatus === 'completed'
                ? 'text-emerald-400'
                : execStatus === 'failed'
                  ? 'text-red-400'
                  : execStatus === 'running'
                    ? 'text-blue-400'
                    : 'text-slate-500'
            }`}
          >
            {execStatus}
          </span>
        )}
      </div>

      <div className="font-medium text-slate-100 truncate">{data.label}</div>

      {data.nodeType === 'process_job' && data.queueName && (
        <div className="mt-1 font-mono text-[10px] text-slate-400 truncate">
          queue: {data.queueName}
        </div>
      )}
      {data.nodeType === 'delay' && (
        <div className="mt-1 font-mono text-[10px] text-slate-400">
          wait: {data.delayMs ?? 400}ms
        </div>
      )}
      {data.nodeType === 'conditional' && (
        <div className="mt-1 font-mono text-[10px] text-slate-400 truncate">
          {data.conditionField || 'lastJob.status'} {data.conditionOperator || 'equals'}{' '}
          {data.conditionValue || 'Completed'}
        </div>
      )}

      {data.nodeType !== 'success' && data.nodeType !== 'failure' && !isBranching && (
        <Handle
          type="source"
          position={Position.Right}
          className="!w-2.5 !h-2.5 !bg-blue-400 !border-[#090B0F]"
        />
      )}

      {isBranching && (
        <>
          <Handle
            id="true"
            type="source"
            position={Position.Right}
            style={{ top: '32%' }}
            className="!w-2.5 !h-2.5 !bg-emerald-400 !border-[#090B0F]"
          />
          <Handle
            id="false"
            type="source"
            position={Position.Right}
            style={{ top: '72%' }}
            className="!w-2.5 !h-2.5 !bg-red-400 !border-[#090B0F]"
          />
        </>
      )}
    </div>
  );
}

interface WorkflowStudioViewProps {
  workspaceId: string;
  queues: QueueItem[];
  onSelectJob: (jobId: string) => void;
}

export function WorkflowStudioView({
  workspaceId,
  queues,
  onSelectJob,
}: WorkflowStudioViewProps) {
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [selectedWfId, setSelectedWfId] = useState<string | null>(null);
  const [wfName, setWfName] = useState('New Workflow');
  const [wfDescription, setWfDescription] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [validation, setValidation] = useState<{
    valid: boolean;
    errors: string[];
    warnings: string[];
  } | null>(null);
  const [executions, setExecutions] = useState<WorkflowExecutionItem[]>([]);
  const [activeExecution, setActiveExecution] = useState<WorkflowExecutionItem | null>(null);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const nodeTypes = useMemo(() => ({ workflowNode: WorkflowCustomNode }), []);

  const loadWorkflows = useCallback(async () => {
    const res = await apiFetch<{ workflows: WorkflowItem[] }>(
      `/api/workflows?workspaceId=${encodeURIComponent(workspaceId)}`
    );
    setWorkflows(res.workflows);
    if (res.workflows.length > 0 && !selectedWfId) {
      selectWorkflow(res.workflows[0]);
    } else if (res.workflows.length === 0) {
      createBlankDraft();
    }
  }, [workspaceId]);

  useEffect(() => {
    setSelectedWfId(null);
    loadWorkflows();
  }, [workspaceId]);

  const selectWorkflow = async (wf: WorkflowItem) => {
    setSelectedWfId(wf.id);
    setWfName(wf.name);
    setWfDescription(wf.description);
    setNodes(
      wf.nodes.map((n) => ({
        ...n,
        type: 'workflowNode',
        data: { ...n.data, execStatus: undefined },
      })) as FlowNode[]
    );
    setEdges(
      wf.edges.map((e) => ({
        ...e,
        style: { stroke: '#475569', strokeWidth: 1.5 },
        labelStyle: { fill: '#94A3B8', fontSize: 10 },
      }))
    );
    setSelectedNodeId(null);
    setValidation(null);
    setBanner(null);

    try {
      const execRes = await apiFetch<{ executions: WorkflowExecutionItem[] }>(
        `/api/workflows/${wf.id}/executions`
      );
      setExecutions(execRes.executions);
      setActiveExecution(execRes.executions[0] || null);
    } catch {
      setExecutions([]);
    }
  };

  const createBlankDraft = () => {
    setSelectedWfId(null);
    setWfName('Custom Orchestration');
    setWfDescription('Visual job orchestration pipeline');
    setNodes([
      {
        id: `n-start-${Date.now()}`,
        type: 'workflowNode',
        position: { x: 80, y: 150 },
        data: { label: 'Start Pipeline', nodeType: 'start' },
      },
      {
        id: `n-job-${Date.now() + 1}`,
        type: 'workflowNode',
        position: { x: 340, y: 150 },
        data: {
          label: 'Execute Task',
          nodeType: 'process_job',
          queueName: queues[0]?.name || 'default',
          taskType: 'custom_task',
          priority: 'normal',
        },
      },
      {
        id: `n-done-${Date.now() + 2}`,
        type: 'workflowNode',
        position: { x: 620, y: 150 },
        data: { label: 'Completed', nodeType: 'success' },
      },
    ]);
    setEdges([]);
    setSelectedNodeId(null);
    setActiveExecution(null);
    setExecutions([]);
    setValidation(null);
  };

  const onConnect = useCallback(
    (connection: Connection) => {
      const label =
        connection.sourceHandle === 'true'
          ? 'True'
          : connection.sourceHandle === 'false'
            ? 'False'
            : undefined;
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            label,
            style: { stroke: '#475569', strokeWidth: 1.5 },
            labelStyle: { fill: '#94A3B8', fontSize: 10 },
          },
          eds
        )
      );
    },
    [setEdges]
  );

  const addNodeToCanvas = (type: WorkflowNodeType, position?: { x: number; y: number }) => {
    const id = `n-${type}-${Date.now().toString(36)}`;
    const defaults: Record<WorkflowNodeType, Partial<WorkflowNodeData>> = {
      start: { label: 'Start Trigger' },
      process_job: {
        label: 'Process Job',
        queueName: queues[0]?.name || 'default',
        taskType: 'custom_task',
        priority: 'normal',
      },
      delay: { label: 'Wait Delay', delayMs: 400 },
      conditional: {
        label: 'Check Status',
        conditionField: 'lastJob.status',
        conditionOperator: 'equals',
        conditionValue: 'Completed',
      },
      retry: { label: 'Retry Policy', maxRetries: 2, backoffMs: 300 },
      success: { label: 'Success' },
      failure: { label: 'Failure' },
    };

    const newNode: FlowNode = {
      id,
      type: 'workflowNode',
      position: position || { x: 220 + nodes.length * 30, y: 120 + (nodes.length % 3) * 70 },
      data: {
        nodeType: type,
        label: defaults[type].label || type,
        ...defaults[type],
      },
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(id);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const nodeType = e.dataTransfer.getData('application/flowstate-node') as WorkflowNodeType;
    if (!nodeType) return;
    const rect = e.currentTarget.getBoundingClientRect();
    addNodeToCanvas(nodeType, {
      x: Math.max(20, e.clientX - rect.left - 80),
      y: Math.max(20, e.clientY - rect.top - 25),
    });
  };

  const serializePayload = () => ({
    workspaceId,
    name: wfName.trim() || 'Untitled Workflow',
    description: wfDescription.trim(),
    nodes: nodes.map((n) => {
      const { execStatus: _ignored, ...cleanData } = n.data;
      return {
        id: n.id,
        type: 'workflowNode',
        position: n.position,
        data: cleanData,
      };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
      label: typeof e.label === 'string' ? e.label : undefined,
    })),
  });

  const handleSave = async (): Promise<string | null> => {
    setSaving(true);
    setBanner(null);
    try {
      const payload = serializePayload();
      if (selectedWfId) {
        const res = await apiFetch<{ workflow: WorkflowItem; validation: typeof validation }>(
          `/api/workflows/${selectedWfId}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        );
        setValidation(res.validation);
        setBanner({ type: 'ok', text: 'Workflow saved and validated.' });
        await loadWorkflows();
        return res.workflow.id;
      } else {
        const res = await apiFetch<{ workflow: WorkflowItem; validation: typeof validation }>(
          '/api/workflows',
          { method: 'POST', body: JSON.stringify(payload) }
        );
        setSelectedWfId(res.workflow.id);
        setValidation(res.validation);
        setBanner({ type: 'ok', text: 'New workflow saved.' });
        await loadWorkflows();
        return res.workflow.id;
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Workflow validation/save failed',
      });
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleValidate = async () => {
    const id = await handleSave();
    if (!id) return;
    const res = await apiFetch<{ valid: boolean; errors: string[]; warnings: string[] }>(
      `/api/workflows/${id}/validate`,
      { method: 'POST' }
    );
    setValidation(res);
  };

  const handleRun = async () => {
    setRunning(true);
    setBanner(null);
    try {
      const id = await handleSave();
      if (!id) {
        setRunning(false);
        return;
      }
      const res = await apiFetch<{ execution: WorkflowExecutionItem }>(
        `/api/workflows/${id}/run`,
        { method: 'POST' }
      );
      setActiveExecution(res.execution);
      setExecutions((prev) => [res.execution, ...prev]);

      // Apply execution path status onto React Flow nodes
      const traceMap = new Map(res.execution.execution_path.map((t) => [t.node_id, t.status]));
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: {
            ...n.data,
            execStatus: traceMap.get(n.id) || 'skipped',
          },
        }))
      );
      setBanner({
        type: res.execution.status === 'Completed' ? 'ok' : 'err',
        text: `Workflow execution ${res.execution.status}${
          res.execution.error_message ? `: ${res.execution.error_message}` : ''
        }`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Workflow execution failed',
      });
    } finally {
      setRunning(false);
    }
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;

  const updateSelectedNodeData = (patch: Partial<WorkflowNodeData>) => {
    if (!selectedNodeId) return;
    setNodes((nds) =>
      nds.map((n) =>
        n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n
      )
    );
  };

  const deleteSelectedNode = () => {
    if (!selectedNodeId) return;
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) =>
      eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId)
    );
    setSelectedNodeId(null);
  };

  return (
    <div className="space-y-4">
      {/* Top Studio Bar */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedWfId || '__new__'}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__new__') {
                createBlankDraft();
              } else {
                const found = workflows.find((w) => w.id === val);
                if (found) selectWorkflow(found);
              }
            }}
            className="px-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} {w.is_demo ? '(DEMO)' : ''}
              </option>
            ))}
            <option value="__new__">+ New Workflow Draft</option>
          </select>

          <input
            type="text"
            value={wfName}
            onChange={(e) => setWfName(e.target.value)}
            className="px-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-100 w-52 focus:outline-none focus:border-blue-500"
            placeholder="Workflow Name"
          />
          {workflows.find((w) => w.id === selectedWfId)?.is_demo && <OriginTag isDemo />}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={createBlankDraft}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
          <button
            onClick={handleValidate}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded cursor-pointer whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Validate</span>
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#161B24] border border-[#262E3D] text-slate-200 hover:bg-[#1E2430] rounded cursor-pointer whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save'}</span>
          </button>
          <button
            onClick={handleRun}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Running...' : 'Run Workflow'}</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-2.5 rounded border text-xs flex items-center gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-300'
              : 'bg-red-950/30 border-red-800/50 text-red-300'
          }`}
        >
          {banner.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {validation && (validation.errors.length > 0 || validation.warnings.length > 0) && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-3 text-xs space-y-1">
          {validation.errors.map((err, i) => (
            <div key={i} className="text-red-400">
              Error: {err}
            </div>
          ))}
          {validation.warnings.map((w, i) => (
            <div key={i} className="text-amber-400">
              Warning: {w}
            </div>
          ))}
        </div>
      )}

      {/* Main Canvas + Palette + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Node Palette */}
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg p-3 space-y-2">
          <div className="text-xs font-semibold text-slate-300 mb-2">Node Palette</div>
          <p className="text-[11px] text-slate-500 mb-2">Drag onto canvas or click to add</p>
          <div className="space-y-1.5">
            {NODE_PALETTE.map((item) => (
              <button
                key={item.type}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/flowstate-node', item.type);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => addNodeToCanvas(item.type)}
                className="w-full text-left px-2.5 py-2 bg-[#090B0F] hover:bg-[#161B24] border border-[#1E2430] rounded transition-colors cursor-pointer"
              >
                <div className="text-xs font-medium text-slate-200">{item.label}</div>
                <div className="text-[10px] text-slate-500">{item.summary}</div>
              </button>
            ))}
          </div>
        </div>

        {/* React Flow Canvas */}
        <div
          className="xl:col-span-7 h-[500px] bg-[#090B0F] border border-[#1E2430] rounded-lg overflow-hidden"
          onDragOver={(e) => e.preventDefault()}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
            nodeTypes={nodeTypes}
            fitView
          >
            <Background color="#1E2430" gap={20} />
            <Controls />
            <MiniMap
              nodeColor="#262E3D"
              maskColor="rgba(9, 11, 15, 0.75)"
            />
          </ReactFlow>
        </div>

        {/* Properties & Execution Inspector */}
        <div className="xl:col-span-3 space-y-4">
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200">Node Properties</h3>
              {selectedNode && (
                <button
                  onClick={deleteSelectedNode}
                  className="text-red-400 hover:text-red-300 cursor-pointer"
                  title="Delete node"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!selectedNode ? (
              <p className="text-xs text-slate-500 py-4">
                Select a node on the canvas to configure its properties.
              </p>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Label</label>
                  <input
                    type="text"
                    value={selectedNode.data.label}
                    onChange={(e) => updateSelectedNodeData({ label: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
                  />
                </div>

                {selectedNode.data.nodeType === 'process_job' && (
                  <>
                    <div>
                      <label className="block text-slate-400 mb-1">Queue Name</label>
                      <input
                        type="text"
                        value={selectedNode.data.queueName || ''}
                        onChange={(e) => updateSelectedNodeData({ queueName: e.target.value })}
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Task Type</label>
                      <select
                        value={selectedNode.data.taskType || 'custom_task'}
                        onChange={(e) =>
                          updateSelectedNodeData({ taskType: e.target.value as TaskType })
                        }
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
                      >
                        <option value="send_email">send_email</option>
                        <option value="process_payment">process_payment</option>
                        <option value="generate_report">generate_report</option>
                        <option value="process_image">process_image</option>
                        <option value="data_sync">data_sync</option>
                        <option value="custom_task">custom_task</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Priority</label>
                      <select
                        value={selectedNode.data.priority || 'normal'}
                        onChange={(e) =>
                          updateSelectedNodeData({ priority: e.target.value as JobPriority })
                        }
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
                      >
                        <option value="critical">critical</option>
                        <option value="high">high</option>
                        <option value="normal">normal</option>
                        <option value="low">low</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-slate-300 pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedNode.data.simulateFailure)}
                        onChange={(e) =>
                          updateSelectedNodeData({ simulateFailure: e.target.checked })
                        }
                      />
                      <span>Simulate failure (to test branch/retry)</span>
                    </label>
                  </>
                )}

                {selectedNode.data.nodeType === 'delay' && (
                  <div>
                    <label className="block text-slate-400 mb-1">Delay (ms)</label>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={selectedNode.data.delayMs ?? 400}
                      onChange={(e) => updateSelectedNodeData({ delayMs: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                    />
                  </div>
                )}

                {selectedNode.data.nodeType === 'conditional' && (
                  <>
                    <div>
                      <label className="block text-slate-400 mb-1">Field</label>
                      <select
                        value={selectedNode.data.conditionField || 'lastJob.status'}
                        onChange={(e) => updateSelectedNodeData({ conditionField: e.target.value })}
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      >
                        <option value="lastJob.status">lastJob.status</option>
                        <option value="lastJob.execution_duration_ms">
                          lastJob.execution_duration_ms
                        </option>
                        <option value="lastJob.retry_count">lastJob.retry_count</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Operator</label>
                      <select
                        value={selectedNode.data.conditionOperator || 'equals'}
                        onChange={(e) =>
                          updateSelectedNodeData({
                            conditionOperator: e.target.value as WorkflowNodeData['conditionOperator'],
                          })
                        }
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      >
                        <option value="equals">equals</option>
                        <option value="not_equals">not_equals</option>
                        <option value="gt">gt</option>
                        <option value="lt">lt</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Expected Value</label>
                      <input
                        type="text"
                        value={selectedNode.data.conditionValue ?? 'Completed'}
                        onChange={(e) => updateSelectedNodeData({ conditionValue: e.target.value })}
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      />
                    </div>
                  </>
                )}

                {selectedNode.data.nodeType === 'retry' && (
                  <>
                    <div>
                      <label className="block text-slate-400 mb-1">Max Retries</label>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={selectedNode.data.maxRetries ?? 2}
                        onChange={(e) =>
                          updateSelectedNodeData({ maxRetries: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Backoff (ms)</label>
                      <input
                        type="number"
                        min={100}
                        max={5000}
                        value={selectedNode.data.backoffMs ?? 300}
                        onChange={(e) =>
                          updateSelectedNodeData({ backoffMs: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Execution Path Trace */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-slate-200">Execution Path Trace</h3>
              {executions.length > 0 && (
                <span className="font-mono text-[11px] text-slate-500">
                  {executions.length} runs
                </span>
              )}
            </div>

            {!activeExecution ? (
              <p className="text-xs text-slate-500">
                Click Run Workflow to execute nodes through the real backend engine and trace each step.
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between font-mono text-[11px] pb-2 border-b border-[#1E2430]">
                  <span
                    className={
                      activeExecution.status === 'Completed'
                        ? 'text-emerald-400'
                        : activeExecution.status === 'Failed'
                          ? 'text-red-400'
                          : 'text-blue-400'
                    }
                  >
                    {activeExecution.status}
                  </span>
                  <span className="text-slate-500">{formatTime(activeExecution.started_at)}</span>
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {activeExecution.execution_path.map((step, i) => (
                    <div
                      key={`${step.node_id}-${i}`}
                      className="p-2 bg-[#090B0F] border border-[#1E2430] rounded space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-slate-200 truncate">
                          {i + 1}. {step.node_label}
                        </span>
                        <span
                          className={`font-mono text-[10px] ${
                            step.status === 'completed'
                              ? 'text-emerald-400'
                              : step.status === 'failed'
                                ? 'text-red-400'
                                : 'text-blue-400'
                          }`}
                        >
                          {step.status}
                        </span>
                      </div>
                      {step.job_id && (
                        <button
                          onClick={() => onSelectJob(step.job_id!)}
                          className="font-mono text-[11px] text-blue-400 hover:underline cursor-pointer"
                        >
                          Inspect job: {step.job_id}
                        </button>
                      )}
                      {step.error && (
                        <div className="text-[11px] text-red-400">{step.error}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
