import { useEffect, useState } from 'react';
import {
  ArrowDownUp,
  Check,
  Copy,
  Download,
  Plus,
  Search,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { exportJobsCsv, exportJobsJson } from '../../lib/exportUtils';
import type { JobItem, QueueItem } from '../../types';
import {
  JobStatusLabel,
  OriginTag,
  PriorityText,
  formatDateTime,
  formatDuration,
} from '../StatusLabel';

interface JobsExplorerViewProps {
  workspaceId: string;
  queues: QueueItem[];
  refreshKey: number;
  onSelectJob: (jobId: string) => void;
  onOpenCreateJob: () => void;
}

export function JobsExplorerView({
  workspaceId,
  queues,
  refreshKey,
  onSelectJob,
  onOpenCreateJob,
}: JobsExplorerViewProps) {
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [queue, setQueue] = useState('all');
  const [priority, setPriority] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [sortBy, setSortBy] = useState<'created_at' | 'duration'>('created_at');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1, pageSize: 20 });
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          workspaceId,
          page: String(page),
          pageSize: '20',
          sortBy,
          sortDir,
        });
        if (search.trim()) params.set('search', search.trim());
        if (status !== 'all') params.set('status', status);
        if (queue !== 'all') params.set('queue', queue);
        if (priority !== 'all') params.set('priority', priority);
        if (dateFrom) params.set('dateFrom', new Date(dateFrom).toISOString());

        const res = await apiFetch<{
          jobs: JobItem[];
          pagination: { page: number; pageSize: number; total: number; totalPages: number };
        }>(`/api/jobs?${params.toString()}`);

        if (active) {
          setJobs(res.jobs);
          setPagination({
            total: res.pagination.total,
            totalPages: res.pagination.totalPages,
            pageSize: res.pagination.pageSize,
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [workspaceId, search, status, queue, priority, dateFrom, sortBy, sortDir, page, refreshKey]);

  const handleCopy = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <div className="space-y-4">
      {/* Filters Toolbar */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search ID, name, error..."
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              className="pl-8 pr-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 w-56"
            />
          </div>

          <select
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Queued">Queued</option>
            <option value="Running">Running</option>
            <option value="Retrying">Retrying</option>
            <option value="Completed">Completed</option>
            <option value="Failed">Failed</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          <select
            value={queue}
            onChange={(e) => {
              setPage(1);
              setQueue(e.target.value);
            }}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">All Queues</option>
            {queues.map((q) => (
              <option key={q.id} value={q.name}>
                {q.name}
              </option>
            ))}
          </select>

          <select
            value={priority}
            onChange={(e) => {
              setPage(1);
              setPriority(e.target.value);
            }}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-200 focus:outline-none focus:border-blue-500"
          >
            <option value="all">All Priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setPage(1);
              setDateFrom(e.target.value);
            }}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-300 focus:outline-none focus:border-blue-500"
            title="Filter created after date"
          />

          <button
            onClick={() => {
              if (sortBy === 'created_at') {
                setSortBy('duration');
              } else {
                setSortBy('created_at');
              }
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-300 hover:text-slate-100 cursor-pointer whitespace-nowrap"
          >
            <ArrowDownUp className="w-3.5 h-3.5" />
            <span>Sort: {sortBy === 'duration' ? 'Duration' : 'Created'}</span>
          </button>

          <button
            onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-300 hover:text-slate-100 cursor-pointer uppercase"
          >
            {sortDir}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => exportJobsJson(jobs)}
            disabled={jobs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </button>
          <button
            onClick={() => exportJobsCsv(jobs)}
            disabled={jobs.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            onClick={onOpenCreateJob}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Job</span>
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        {loading && jobs.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">Loading jobs...</div>
        ) : jobs.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-xs text-slate-400">No jobs match the current filters.</p>
            <button
              onClick={onOpenCreateJob}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create First Job</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2430] text-[11px] text-slate-500 font-medium">
                  <th className="py-3 px-4">Job ID & Name</th>
                  <th className="py-3 px-3">Queue</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Priority</th>
                  <th className="py-3 px-3 text-right">Retries</th>
                  <th className="py-3 px-3 text-right">Duration</th>
                  <th className="py-3 px-3">Worker</th>
                  <th className="py-3 px-4 text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2430] text-xs">
                {jobs.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => onSelectJob(job.id)}
                    className="hover:bg-[#161B24] cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-100 truncate max-w-[240px]">
                          {job.name}
                        </span>
                        <OriginTag isDemo={job.is_demo} isSimulation={job.is_simulation} />
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="font-mono text-[11px] text-slate-500">{job.id}</span>
                        <button
                          onClick={(e) => handleCopy(job.id, e)}
                          className="text-slate-500 hover:text-slate-200 cursor-pointer"
                          title="Copy Job ID"
                        >
                          {copiedId === job.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">{job.queue_name}</td>
                    <td className="py-2.5 px-3">
                      <JobStatusLabel status={job.status} />
                    </td>
                    <td className="py-2.5 px-3">
                      <PriorityText priority={job.priority} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-300 tabular-nums">
                      {job.retry_count}/{job.max_retries}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-300 tabular-nums">
                      {formatDuration(job.execution_duration_ms)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400">
                      {job.worker_id || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatDateTime(job.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-[#1E2430] text-xs text-slate-400">
          <div className="font-mono tabular-nums">
            Showing {jobs.length} of {pagination.total} jobs · Page {page} of {pagination.totalPages}
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 bg-[#090B0F] border border-[#1E2430] rounded text-slate-300 disabled:opacity-40 hover:bg-[#161B24] cursor-pointer"
            >
              Previous
            </button>
            <button
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="px-3 py-1 bg-[#090B0F] border border-[#1E2430] rounded text-slate-300 disabled:opacity-40 hover:bg-[#161B24] cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
