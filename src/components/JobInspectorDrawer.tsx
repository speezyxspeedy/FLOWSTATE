import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  RefreshCw,
  Slash,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { JobEventItem, JobItem, RetryHistoryItem } from '../types';
import {
  JobStatusLabel,
  OriginTag,
  PriorityText,
  formatDateTime,
  formatDuration,
} from './StatusLabel';

interface JobDetailResponse {
  job: JobItem;
  events: JobEventItem[];
  retries: RetryHistoryItem[];
  worker: {
    id: string;
    name: string;
    status: string;
    capacity: number;
    active_workload: number;
    last_heartbeat: string;
  } | null;
}

interface JobInspectorDrawerProps {
  jobId: string | null;
  onClose: () => void;
  onJobUpdated?: () => void;
}

export function JobInspectorDrawer({ jobId, onClose, onJobUpdated }: JobInspectorDrawerProps) {
  const [data, setData] = useState<JobDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const loadJob = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<JobDetailResponse>(`/api/jobs/${encodeURIComponent(id)}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load job details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!jobId) {
      setData(null);
      return;
    }
    loadJob(jobId);
  }, [jobId]);

  if (!jobId) return null;

  const handleCopyId = async () => {
    if (!data?.job) return;
    try {
      await navigator.clipboard.writeText(data.job.id);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleRetry = async () => {
    if (!data?.job) return;
    setActionBusy(true);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(data.job.id)}/retry`, { method: 'POST' });
      await loadJob(data.job.id);
      onJobUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!data?.job) return;
    setActionBusy(true);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(data.job.id)}/cancel`, { method: 'POST' });
      await loadJob(data.job.id);
      onJobUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed');
    } finally {
      setActionBusy(false);
    }
  };

  const job = data?.job;
  const canRetry = job && (job.status === 'Failed' || job.status === 'Cancelled');
  const canCancel =
    job &&
    (job.status === 'Pending' ||
      job.status === 'Queued' ||
      job.status === 'Retrying' ||
      job.status === 'Running');

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl bg-[#11151C] border-l border-[#1E2430] h-full flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E2430]">
          <div className="min-w-0 flex-1 pr-4">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-semibold text-slate-100 truncate">
                {job ? job.name : 'Job Inspector'}
              </h2>
              {job && <OriginTag isDemo={job.is_demo} isSimulation={job.is_simulation} />}
            </div>
            <div className="flex items-center gap-2 mt-1 text-xs text-slate-400 font-mono">
              <span>{jobId}</span>
              <button
                onClick={handleCopyId}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                title="Copy Job ID"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canRetry && (
              <button
                onClick={handleRetry}
                disabled={actionBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Job</span>
              </button>
            )}
            {canCancel && (
              <button
                onClick={handleCancel}
                disabled={actionBusy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161B24] hover:bg-red-950/60 text-red-300 border border-red-900/50 rounded transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Slash className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#161B24] rounded transition-colors cursor-pointer"
              aria-label="Close inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && !data && (
            <div className="text-sm text-slate-400 py-8 text-center">Loading job telemetry...</div>
          )}

          {error && (
            <div className="p-3 border border-red-900/60 bg-red-950/30 rounded text-xs text-red-300">
              {error}
            </div>
          )}

          {job && (
            <>
              {/* Metadata Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pb-5 border-b border-[#1E2430]">
                <div>
                  <div className="text-xs text-slate-500 mb-1">Status</div>
                  <JobStatusLabel status={job.status} />
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Queue</div>
                  <div className="font-mono text-xs text-slate-200">{job.queue_name}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Priority</div>
                  <PriorityText priority={job.priority} />
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Task Type</div>
                  <div className="font-mono text-xs text-slate-300">{job.task_type}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Execution Duration</div>
                  <div className="font-mono text-xs text-slate-200 tabular-nums">
                    {formatDuration(job.execution_duration_ms)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Queue Wait Time</div>
                  <div className="font-mono text-xs text-slate-200 tabular-nums">
                    {formatDuration(job.wait_duration_ms)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Retries</div>
                  <div className="font-mono text-xs text-slate-200 tabular-nums">
                    {job.retry_count} / {job.max_retries}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Created</div>
                  <div className="font-mono text-xs text-slate-300 tabular-nums">
                    {formatDateTime(job.created_at)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 mb-1">Completed</div>
                  <div className="font-mono text-xs text-slate-300 tabular-nums">
                    {formatDateTime(job.completed_at)}
                  </div>
                </div>
              </div>

              {/* Error Details */}
              {(job.error_type || job.error_message) && (
                <div className="border border-red-900/50 bg-red-950/20 rounded-md p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-red-400">
                      {job.error_type || 'ExecutionError'}
                    </span>
                    <span className="font-mono text-[11px] text-red-300/70">Actual Error Evidence</span>
                  </div>
                  <p className="text-xs text-red-200 leading-relaxed">{job.error_message}</p>
                  {job.error_details && (
                    <pre className="mt-2 p-2.5 bg-[#090B0F] border border-[#1E2430] rounded text-[11px] font-mono text-slate-300 overflow-x-auto">
                      {JSON.stringify(job.error_details, null, 2)}
                    </pre>
                  )}
                </div>
              )}

              {/* Worker Information */}
              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-2">Worker Assignment</h3>
                {data?.worker ? (
                  <div className="flex items-center justify-between p-3 bg-[#090B0F] border border-[#1E2430] rounded text-xs">
                    <div className="space-y-0.5">
                      <div className="font-mono text-slate-200">{data.worker.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{data.worker.id}</div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-slate-400 space-y-0.5">
                      <div>Status: {data.worker.status}</div>
                      <div>Last heartbeat: {formatDateTime(data.worker.last_heartbeat)}</div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-500">
                    No worker assigned yet
                  </div>
                )}
              </div>

              {/* Payload */}
              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-2">Job Payload</h3>
                <pre className="p-3 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-300 overflow-x-auto">
                  {JSON.stringify(job.payload, null, 2)}
                </pre>
              </div>

              {/* Retry History */}
              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-2">
                  Retry History ({data?.retries.length || 0})
                </h3>
                {data?.retries && data.retries.length > 0 ? (
                  <div className="border border-[#1E2430] rounded divide-y divide-[#1E2430]">
                    {data.retries.map((r) => (
                      <div key={r.id} className="p-3 bg-[#090B0F] text-xs space-y-1">
                        <div className="flex items-center justify-between font-mono">
                          <span className="text-amber-400">Attempt #{r.attempt_number}</span>
                          <span className="text-slate-400 tabular-nums">
                            Backoff: {r.backoff_delay_ms}ms · Scheduled: {formatDateTime(r.scheduled_for)}
                          </span>
                        </div>
                        <div className="text-red-300 font-mono text-[11px]">
                          {r.error_type}: {r.error_message}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-500">
                    No retries recorded
                  </div>
                )}
              </div>

              {/* Chronological Event Timeline */}
              <div>
                <h3 className="text-xs font-semibold text-slate-300 mb-2">
                  Execution Event Timeline ({data?.events.length || 0})
                </h3>
                <div className="border border-[#1E2430] rounded divide-y divide-[#1E2430]">
                  {data?.events.map((ev) => (
                    <div key={ev.id} className="p-3 bg-[#090B0F] flex items-start justify-between gap-4 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-mono text-[11px] text-blue-400">{ev.event_type}</div>
                        <div className="text-slate-200">{ev.message}</div>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                        {formatDateTime(ev.created_at)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
