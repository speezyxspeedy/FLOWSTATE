import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  GitCompare,
  RefreshCw,
  Search,
  Wrench,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { FailureInvestigationResponse } from '../../types';
import {
  OriginTag,
  PriorityText,
  formatDateTime,
  formatDuration,
} from '../StatusLabel';

interface FailureInspectorViewProps {
  workspaceId: string;
  refreshKey: number;
  onSelectJob: (jobId: string) => void;
  onRefresh: () => void;
}

export function FailureInspectorView({
  workspaceId,
  refreshKey,
  onSelectJob,
  onRefresh,
}: FailureInspectorViewProps) {
  const [data, setData] = useState<FailureInvestigationResponse | null>(null);
  const [search, setSearch] = useState('');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [compareJobId, setCompareJobId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<FailureInvestigationResponse>(
      `/api/failures?workspaceId=${encodeURIComponent(workspaceId)}`
    ).then((res) => {
      if (!active) return;
      setData(res);
      if (!selectedJobId && res.failedJobs.length > 0) {
        setSelectedJobId(res.failedJobs[0].id);
      }
      if (!compareJobId && res.failedJobs.length > 1) {
        setCompareJobId(res.failedJobs[1].id);
      }
    });
    return () => {
      active = false;
    };
  }, [workspaceId, refreshKey]);

  const filteredFailures = (data?.failedJobs || []).filter((j) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      j.id.toLowerCase().includes(q) ||
      j.name.toLowerCase().includes(q) ||
      j.error_type.toLowerCase().includes(q) ||
      j.error_message.toLowerCase().includes(q) ||
      j.queue_name.toLowerCase().includes(q)
    );
  });

  const selectedFailure =
    filteredFailures.find((j) => j.id === selectedJobId) || filteredFailures[0] || null;
  const compareFailure = filteredFailures.find((j) => j.id === compareJobId) || null;

  const handleRetry = async (jobId: string) => {
    setRetryingId(jobId);
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' });
      onRefresh();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Failed Jobs</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-red-400 tabular-nums">
            {data?.totalFailures ?? 0}
          </div>
        </div>
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Overall Failure Rate</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-slate-100 tabular-nums">
            {data?.overallFailureRate ?? 0}%
          </div>
        </div>
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Distinct Error Signatures</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-slate-100 tabular-nums">
            {data?.errorGroups.length ?? 0}
          </div>
        </div>
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Repeated Failure Patterns</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-amber-400 tabular-nums">
            {data?.repeatedPatternsCount ?? 0}
          </div>
        </div>
      </div>

      {/* Error Grouping & Queue Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2430] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Grouped Error Signatures</h3>
            <span className="text-xs text-slate-500">Repeated failure detection (2+ occurrences)</span>
          </div>
          {!data || data.errorGroups.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No failures recorded in this workspace.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2430]">
              {data.errorGroups.map((g) => (
                <div key={g.errorType} className="p-4 flex items-start justify-between gap-4 text-xs">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-semibold text-red-400">{g.errorType}</span>
                      {g.isRepeated && (
                        <span className="font-mono text-[10px] text-amber-300 border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 rounded">
                          REPEATED ({g.count}x)
                        </span>
                      )}
                    </div>
                    <p className="text-slate-300 truncate">{g.sampleMessage}</p>
                    <div className="text-[11px] text-slate-500 font-mono">
                      Queues: {g.queues.join(', ')} · Latest: {formatDateTime(g.latestAt)}
                    </div>
                  </div>
                  <div className="font-mono text-base font-semibold text-slate-200 tabular-nums shrink-0">
                    {g.count}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2430]">
            <h3 className="text-sm font-semibold text-slate-100">Queue Failure Rate</h3>
          </div>
          {!data || data.queueFailureBreakdown.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No terminal jobs yet.</div>
          ) : (
            <div className="divide-y divide-[#1E2430]">
              {data.queueFailureBreakdown.map((q) => (
                <div key={q.queueName} className="p-4 text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-slate-200">{q.queueName}</span>
                    <span className="font-mono text-red-400 tabular-nums">{q.failureRate}%</span>
                  </div>
                  <div className="h-1.5 bg-[#090B0F] rounded-full overflow-hidden">
                    <div
                      style={{ width: `${Math.min(100, q.failureRate)}%` }}
                      className="h-full bg-red-500"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {q.failed} failed of {q.total} completed/failed
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Investigation Workspace: Failed List + Evidence vs Generated Recommendations + Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Searchable Failed Jobs */}
        <div className="xl:col-span-5 bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden flex flex-col">
          <div className="p-3 border-b border-[#1E2430]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search failed jobs, errors, queues..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="divide-y divide-[#1E2430] max-h-[520px] overflow-y-auto">
            {filteredFailures.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No matching failed jobs.
              </div>
            ) : (
              filteredFailures.map((job) => (
                <div
                  key={job.id}
                  onClick={() => setSelectedJobId(job.id)}
                  className={`p-3.5 cursor-pointer text-xs space-y-1 transition-colors ${
                    selectedFailure?.id === job.id ? 'bg-[#161B24]' : 'hover:bg-[#161B24]/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-100 truncate">{job.name}</span>
                    <OriginTag isDemo={job.is_demo} isSimulation={job.is_simulation} />
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px]">
                    <span className="text-red-400">{job.error_type}</span>
                    <span className="text-slate-500 tabular-nums">
                      retries: {job.retry_count}/{job.max_retries}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                    <span>{job.queue_name}</span>
                    <span>{formatDateTime(job.failed_at)}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Detailed Investigation + Comparison */}
        <div className="xl:col-span-7 space-y-4">
          {!selectedFailure ? (
            <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-10 text-center text-xs text-slate-500">
              Select a failed job to inspect error evidence, retry history, and debugging steps.
            </div>
          ) : (
            <>
              {/* Actual Evidence Panel */}
              <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-red-400" />
                      <h3 className="text-sm font-semibold text-slate-100">
                        {selectedFailure.name}
                      </h3>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 mt-1">
                      {selectedFailure.id} · Queue: {selectedFailure.queue_name} · Worker:{' '}
                      {selectedFailure.worker_id || 'Unassigned'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => onSelectJob(selectedFailure.id)}
                      className="px-2.5 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded cursor-pointer"
                    >
                      Open Job
                    </button>
                    <button
                      onClick={() => handleRetry(selectedFailure.id)}
                      disabled={retryingId === selectedFailure.id}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                  </div>
                </div>

                {/* Actual Error Evidence Box */}
                <div className="p-3.5 bg-[#090B0F] border border-red-900/50 rounded space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-red-400 font-semibold">
                      ACTUAL EVIDENCE · {selectedFailure.error_type}
                    </span>
                    <span className="text-slate-500">
                      Duration: {formatDuration(selectedFailure.execution_duration_ms)}
                    </span>
                  </div>
                  <p className="text-xs text-red-200">{selectedFailure.error_message}</p>
                </div>

                {/* Retry History */}
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    Retry Attempts ({selectedFailure.retries.length})
                  </div>
                  {selectedFailure.retries.length === 0 ? (
                    <div className="text-xs text-slate-500">No retry attempts recorded.</div>
                  ) : (
                    <div className="border border-[#1E2430] rounded divide-y divide-[#1E2430] text-xs">
                      {selectedFailure.retries.map((r) => (
                        <div
                          key={r.id}
                          className="px-3 py-2 bg-[#090B0F] flex items-center justify-between font-mono"
                        >
                          <span className="text-amber-400">Attempt #{r.attempt_number}</span>
                          <span className="text-slate-400">
                            backoff {r.backoff_delay_ms}ms · {r.error_type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Generated Recommendations (Explicitly Distinguished) */}
                <div className="p-3.5 bg-[#090B0F] border border-[#262E3D] rounded space-y-2">
                  <div className="flex items-center gap-2 text-[11px] font-mono text-blue-400">
                    <Wrench className="w-3.5 h-3.5" />
                    <span>GENERATED DEBUGGING RECOMMENDATIONS (HEURISTIC)</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {selectedFailure.recommended_steps.summary}
                  </p>
                  <ul className="space-y-1 text-xs text-slate-300 list-disc pl-4">
                    {selectedFailure.recommended_steps.steps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Failure Comparison */}
              {filteredFailures.length > 1 && (
                <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <GitCompare className="w-4 h-4 text-slate-400" />
                      <h3 className="text-xs font-semibold text-slate-200">
                        Failure Comparison
                      </h3>
                    </div>
                    <select
                      value={compareFailure?.id || ''}
                      onChange={(e) => setCompareJobId(e.target.value)}
                      className="px-2.5 py-1 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200 max-w-xs"
                    >
                      {filteredFailures
                        .filter((j) => j.id !== selectedFailure.id)
                        .map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.id} — {j.error_type}
                          </option>
                        ))}
                    </select>
                  </div>

                  {compareFailure && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-[#1E2430] text-[11px] text-slate-500">
                            <th className="py-2 text-left">Attribute</th>
                            <th className="py-2 text-left font-mono">{selectedFailure.id}</th>
                            <th className="py-2 text-left font-mono">{compareFailure.id}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E2430]">
                          <tr>
                            <td className="py-2 text-slate-400">Error Type</td>
                            <td className="py-2 font-mono text-red-400">
                              {selectedFailure.error_type}
                            </td>
                            <td className="py-2 font-mono text-red-400">
                              {compareFailure.error_type}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 text-slate-400">Queue</td>
                            <td className="py-2 font-mono text-slate-200">
                              {selectedFailure.queue_name}
                            </td>
                            <td className="py-2 font-mono text-slate-200">
                              {compareFailure.queue_name}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 text-slate-400">Priority</td>
                            <td className="py-2">
                              <PriorityText priority={selectedFailure.priority as 'critical'} />
                            </td>
                            <td className="py-2">
                              <PriorityText priority={compareFailure.priority as 'critical'} />
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 text-slate-400">Duration</td>
                            <td className="py-2 font-mono tabular-nums text-slate-200">
                              {formatDuration(selectedFailure.execution_duration_ms)}
                            </td>
                            <td className="py-2 font-mono tabular-nums text-slate-200">
                              {formatDuration(compareFailure.execution_duration_ms)}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 text-slate-400">Retries Used</td>
                            <td className="py-2 font-mono tabular-nums text-slate-200">
                              {selectedFailure.retry_count} / {selectedFailure.max_retries}
                            </td>
                            <td className="py-2 font-mono tabular-nums text-slate-200">
                              {compareFailure.retry_count} / {compareFailure.max_retries}
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2 text-slate-400">Worker</td>
                            <td className="py-2 font-mono text-slate-300">
                              {selectedFailure.worker_id || '—'}
                            </td>
                            <td className="py-2 font-mono text-slate-300">
                              {compareFailure.worker_id || '—'}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
