import { useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { JobPriority, QueueItem, TaskType } from '../types';

interface CreateJobModalProps {
  open: boolean;
  workspaceId: string;
  queues: QueueItem[];
  onClose: () => void;
  onCreated: (jobId: string) => void;
}

const TASK_TYPES: Array<{ value: TaskType; label: string }> = [
  { value: 'send_email', label: 'Send Email' },
  { value: 'process_payment', label: 'Process Payment' },
  { value: 'generate_report', label: 'Generate Report' },
  { value: 'upload_file', label: 'Upload File' },
  { value: 'process_image', label: 'Process Image' },
  { value: 'scheduled_task', label: 'Scheduled Task' },
  { value: 'data_sync', label: 'Data Sync' },
  { value: 'custom_task', label: 'Custom Task' },
];

export function CreateJobModal({
  open,
  workspaceId,
  queues,
  onClose,
  onCreated,
}: CreateJobModalProps) {
  const [name, setName] = useState('Dispatch Invoice Receipt');
  const [queueName, setQueueName] = useState(queues[0]?.name || 'emails-critical');
  const [taskType, setTaskType] = useState<TaskType>('send_email');
  const [priority, setPriority] = useState<JobPriority>('normal');
  const [maxRetries, setMaxRetries] = useState(3);
  const [retryDelayMs, setRetryDelayMs] = useState(800);
  const [delayMs, setDelayMs] = useState(0);
  const [durationMs, setDurationMs] = useState(450);
  const [failureMode, setFailureMode] = useState<'none' | 'fail_once' | 'always_fail'>('none');
  const [payloadText, setPayloadText] = useState('{\n  "recipient": "eng@flowstate.dev",\n  "template": "invoice_v2"\n}');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsedPayload: Record<string, unknown> = {};
    try {
      parsedPayload = JSON.parse(payloadText || '{}');
    } catch {
      setError('Payload must be valid JSON.');
      return;
    }

    const enrichedPayload: Record<string, unknown> = {
      ...parsedPayload,
      duration_ms: durationMs,
      ...(failureMode === 'fail_once' ? { fail_first_attempt: true } : {}),
      ...(failureMode === 'always_fail' ? { simulate_failure: true } : {}),
    };

    setSubmitting(true);
    try {
      const res = await apiFetch<{ job: { id: string } }>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId,
          queueName: queueName.trim() || 'default',
          name: name.trim(),
          taskType,
          priority,
          maxRetries,
          retryDelayMs,
          delayMs,
          payload: enrichedPayload,
        }),
      });
      onCreated(res.job.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create job');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#1E2430]">
          <h2 className="text-sm font-semibold text-slate-100">Enqueue Background Job</h2>
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-950/30 border border-red-900/50 rounded text-xs text-red-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-400 mb-1">Job Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Queue</label>
              <input
                list="flowstate-queues-list"
                value={queueName}
                onChange={(e) => setQueueName(e.target.value)}
                required
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <datalist id="flowstate-queues-list">
                {queues.map((q) => (
                  <option key={q.id} value={q.name} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Task Type</label>
              <select
                value={taskType}
                onChange={(e) => setTaskType(e.target.value as TaskType)}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              >
                {TASK_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as JobPriority)}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Max Retries</label>
              <input
                type="number"
                min={0}
                max={10}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Base Backoff (ms)</label>
              <input
                type="number"
                min={100}
                max={60000}
                step={100}
                value={retryDelayMs}
                onChange={(e) => setRetryDelayMs(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Exec Duration (ms)</label>
              <input
                type="number"
                min={50}
                max={30000}
                step={50}
                value={durationMs}
                onChange={(e) => setDurationMs(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Start Delay (ms)</label>
              <input
                type="number"
                min={0}
                max={60000}
                step={100}
                value={delayMs}
                onChange={(e) => setDelayMs(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Outcome Test Mode</label>
              <select
                value={failureMode}
                onChange={(e) =>
                  setFailureMode(e.target.value as 'none' | 'fail_once' | 'always_fail')
                }
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="none">Normal (Succeed)</option>
                <option value="fail_once">Fail 1st Attempt & Recover</option>
                <option value="always_fail">Always Fail (Exhaust Retries)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">JSON Payload</label>
            <textarea
              rows={4}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E2430]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-[#161B24] rounded cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Enqueuing...' : 'Enqueue Job'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
