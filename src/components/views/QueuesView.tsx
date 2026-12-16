import { useState } from 'react';
import { Pause, Play, Plus, Search, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { JobItem, QueueItem } from '../../types';
import {
  JobStatusLabel,
  OriginTag,
  QueuePauseLabel,
  formatDuration,
  formatTime,
} from '../StatusLabel';

interface QueuesViewProps {
  workspaceId: string;
  queues: QueueItem[];
  onRefresh: () => void;
  onSelectJob: (jobId: string) => void;
}

export function QueuesView({ workspaceId, queues, onRefresh, onSelectJob }: QueuesViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState(5);
  const [newConcurrency, setNewConcurrency] = useState(4);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedQueueId, setSelectedQueueId] = useState<string | null>(null);
  const [queueDetail, setQueueDetail] = useState<{ queue: QueueItem; recentJobs: JobItem[] } | null>(
    null
  );

  const filtered = queues.filter((q) => {
    const matchSearch =
      !search ||
      q.name.toLowerCase().includes(search.toLowerCase()) ||
      q.description.toLowerCase().includes(search.toLowerCase());
    const matchFilter =
      filter === 'all' || (filter === 'paused' ? q.is_paused : !q.is_paused);
    return matchSearch && matchFilter;
  });

  const handleCreateQueue = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      await apiFetch('/api/queues', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId,
          name: newName.trim(),
          description: newDesc.trim(),
          priority: newPriority,
          concurrencyLimit: newConcurrency,
        }),
      });
      setNewName('');
      setNewDesc('');
      setShowCreate(false);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create queue');
    } finally {
      setCreating(false);
    }
  };

  const handleTogglePause = async (q: QueueItem, e: React.MouseEvent) => {
    e.stopPropagation();
    const endpoint = q.is_paused ? `/api/queues/${q.id}/resume` : `/api/queues/${q.id}/pause`;
    await apiFetch(endpoint, { method: 'POST' });
    onRefresh();
    if (selectedQueueId === q.id) {
      loadQueueDetails(q.id);
    }
  };

  const loadQueueDetails = async (id: string) => {
    setSelectedQueueId(id);
    try {
      const res = await apiFetch<{ queue: QueueItem; recentJobs: JobItem[] }>(`/api/queues/${id}`);
      setQueueDetail(res);
    } catch {
      setQueueDetail(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter queues..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1.5 bg-[#11151C] border border-[#1E2430] rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 w-56"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#11151C] border border-[#1E2430] rounded">
            {(['all', 'active', 'paused'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`px-3 py-1 text-xs font-medium rounded capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  filter === tab
                    ? 'bg-[#1E2430] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Queue</span>
        </button>
      </div>

      {/* Create Queue Inline Panel */}
      {showCreate && (
        <form
          onSubmit={handleCreateQueue}
          className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-100">Create New Queue</h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {error && (
            <div className="p-2.5 bg-red-950/30 border border-red-900/50 rounded text-xs text-red-300">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Queue Name</label>
              <input
                type="text"
                required
                placeholder="webhooks-outbound"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Priority (1-10)</label>
              <input
                type="number"
                min={1}
                max={10}
                value={newPriority}
                onChange={(e) => setNewPriority(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Concurrency Limit</label>
              <input
                type="number"
                min={1}
                max={50}
                value={newConcurrency}
                onChange={(e) => setNewConcurrency(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Description</label>
              <input
                type="text"
                placeholder="Purpose of this queue"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-1.5 text-xs text-slate-300 bg-[#161B24] rounded cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded cursor-pointer disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Save Queue'}
            </button>
          </div>
        </form>
      )}

      {/* Queues Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No queues match your filter criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2430] text-[11px] text-slate-500 font-medium">
                  <th className="py-3 px-4">Queue</th>
                  <th className="py-3 px-3">State</th>
                  <th className="py-3 px-3 text-right">Priority</th>
                  <th className="py-3 px-3 text-right">Pending / Queued</th>
                  <th className="py-3 px-3 text-right">Running</th>
                  <th className="py-3 px-3 text-right">Completed</th>
                  <th className="py-3 px-3 text-right">Failed</th>
                  <th className="py-3 px-3 text-right">Avg Exec / Wait</th>
                  <th className="py-3 px-3 text-right">Throughput</th>
                  <th className="py-3 px-4 text-right">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2430] text-xs">
                {filtered.map((q) => {
                  const total =
                    q.pending_count +
                    q.queued_count +
                    q.running_count +
                    q.completed_count +
                    q.failed_count;
                  return (
                    <tr
                      key={q.id}
                      onClick={() => loadQueueDetails(q.id)}
                      className={`hover:bg-[#161B24] cursor-pointer transition-colors ${
                        selectedQueueId === q.id ? 'bg-[#161B24]' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-medium text-slate-100">{q.name}</span>
                          <OriginTag isDemo={q.is_demo} isSimulation={q.is_simulation} />
                        </div>
                        {q.description && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[240px]">
                            {q.description}
                          </div>
                        )}
                        {/* Job Distribution Bar */}
                        {total > 0 && (
                          <div className="mt-1.5 w-40 h-1 bg-[#090B0F] rounded-full overflow-hidden flex">
                            <div
                              style={{ width: `${(q.completed_count / total) * 100}%` }}
                              className="bg-emerald-500"
                            />
                            <div
                              style={{ width: `${(q.running_count / total) * 100}%` }}
                              className="bg-blue-500"
                            />
                            <div
                              style={{
                                width: `${((q.pending_count + q.queued_count) / total) * 100}%`,
                              }}
                              className="bg-amber-500"
                            />
                            <div
                              style={{ width: `${(q.failed_count / total) * 100}%` }}
                              className="bg-red-500"
                            />
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <QueuePauseLabel isPaused={q.is_paused} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                        P{q.priority} · max {q.concurrency_limit}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-amber-400 tabular-nums">
                        {q.pending_count + q.queued_count}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-blue-400 tabular-nums">
                        {q.running_count}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-400 tabular-nums">
                        {q.completed_count}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-red-400 tabular-nums">
                        {q.failed_count}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                        {formatDuration(q.avg_duration_ms)} / {formatDuration(q.avg_wait_ms)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-300 tabular-nums">
                        {q.throughput_per_min}/m
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={(e) => handleTogglePause(q, e)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                            q.is_paused
                              ? 'bg-emerald-950/40 text-emerald-300 border-emerald-800/50 hover:bg-emerald-900/40'
                              : 'bg-[#090B0F] text-amber-300 border-[#262E3D] hover:bg-[#1E2430]'
                          }`}
                        >
                          {q.is_paused ? (
                            <>
                              <Play className="w-3 h-3" />
                              <span>Resume</span>
                            </>
                          ) : (
                            <>
                              <Pause className="w-3 h-3" />
                              <span>Pause</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Queue Details */}
      {queueDetail && (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2430]">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold font-mono text-slate-100">
                  {queueDetail.queue.name}
                </h3>
                <QueuePauseLabel isPaused={queueDetail.queue.is_paused} />
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Recent jobs in this queue (pausing stops new dispatch while letting running jobs finish)
              </p>
            </div>
            <button
              onClick={() => {
                setSelectedQueueId(null);
                setQueueDetail(null);
              }}
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {queueDetail.recentJobs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No jobs in this queue yet.</div>
          ) : (
            <div className="divide-y divide-[#1E2430]">
              {queueDetail.recentJobs.slice(0, 10).map((job) => (
                <div
                  key={job.id}
                  onClick={() => onSelectJob(job.id)}
                  className="px-5 py-2.5 flex items-center justify-between text-xs hover:bg-[#161B24] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-slate-200 font-medium truncate">{job.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">{job.id}</div>
                  </div>
                  <div className="flex items-center gap-5 shrink-0">
                    <JobStatusLabel status={job.status} />
                    <span className="font-mono text-slate-400 tabular-nums w-16 text-right">
                      {formatDuration(job.execution_duration_ms)}
                    </span>
                    <span className="font-mono text-slate-500 tabular-nums w-16 text-right">
                      {formatTime(job.created_at)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
