import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Layers,
  Play,
  Plus,
  Server,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AnalyticsResponse,
  JobEventItem,
  JobItem,
  NavSection,
  QueueItem,
  WorkerItem,
} from '../../types';
import {
  JobStatusLabel,
  OriginTag,
  QueuePauseLabel,
  WorkerStatusLabel,
  formatDuration,
  formatTime,
} from '../StatusLabel';

interface OverviewViewProps {
  analytics: AnalyticsResponse | null;
  queues: QueueItem[];
  workers: WorkerItem[];
  recentJobs: JobItem[];
  recentEvents: JobEventItem[];
  onNavigate: (section: NavSection) => void;
  onSelectJob: (jobId: string) => void;
  onOpenCreateJob: () => void;
}

export function OverviewView({
  analytics,
  queues,
  workers,
  recentJobs,
  recentEvents,
  onNavigate,
  onSelectJob,
  onOpenCreateJob,
}: OverviewViewProps) {
  const s = analytics?.summary;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Total Jobs</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {s?.totalJobs ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {s?.throughputPerMin ?? 0} jobs/min
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Running / Queued</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-blue-400 tabular-nums">
            {s?.activeJobs ?? 0}
            <span className="text-slate-600 text-base mx-1">/</span>
            <span className="text-amber-400">{(s?.pendingJobs ?? 0) + (s?.retryingJobs ?? 0)}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {s?.retryingJobs ?? 0} retrying
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Completed</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-emerald-400 tabular-nums">
            {s?.completedJobs ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Avg exec {formatDuration(s?.avgDurationMs)}
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Failed</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-red-400 tabular-nums">
            {s?.failedJobs ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {s?.failureRate ?? 0}% failure rate
          </div>
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
          <div className="text-xs text-slate-400">Active Workers</div>
          <div className="mt-1.5 text-2xl font-semibold font-mono text-slate-100 tabular-nums">
            {workers.filter((w) => w.status !== 'Offline').length}
            <span className="text-slate-600 text-base"> / {workers.length}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {workers.filter((w) => w.status === 'Busy').length} busy right now
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Job Execution Timeline</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Persisted execution counts over time (completed vs failed)
              </p>
            </div>
            <button
              onClick={() => onNavigate('analytics')}
              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
            >
              <span>Full Analytics</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {analytics && analytics.jobsOverTime.length > 0 ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.jobsOverTime}>
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" stroke="#64748B" fontSize={11} tickLine={false} />
                  <YAxis stroke="#64748B" fontSize={11} tickLine={false} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="completed"
                    name="Completed"
                    stroke="#10B981"
                    fill="#10B981"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="failed"
                    name="Failed"
                    stroke="#EF4444"
                    fill="#EF4444"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-60 flex flex-col items-center justify-center border border-dashed border-[#1E2430] rounded text-center p-6">
              <p className="text-xs text-slate-400 mb-3">
                No execution history in this workspace yet.
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={onOpenCreateJob}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Enqueue Job</span>
                </button>
                <button
                  onClick={() => onNavigate('simulator')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#161B24] hover:bg-[#1E2430] text-slate-200 border border-[#262E3D] rounded cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Run Simulation</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Queue Load Distribution</h3>
              <p className="text-xs text-slate-500 mt-0.5">Completed vs failed per queue</p>
            </div>
            <button
              onClick={() => onNavigate('queues')}
              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
            >
              <span>Queues</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {analytics && analytics.queueThroughput.length > 0 ? (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.queueThroughput} layout="vertical">
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="queueName"
                    stroke="#94A3B8"
                    fontSize={11}
                    width={110}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="completed" name="Completed" stackId="a" fill="#10B981" />
                  <Bar dataKey="failed" name="Failed" stackId="a" fill="#EF4444" />
                  <Bar dataKey="queued" name="Queued" stackId="a" fill="#F59E0B" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-60 flex items-center justify-center border border-dashed border-[#1E2430] rounded text-xs text-slate-500">
              No queues created yet
            </div>
          )}
        </div>
      </div>

      {/* Bottom Operational Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Recent Jobs */}
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2430]">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-100">Recent Jobs</h3>
            </div>
            <button
              onClick={() => onNavigate('jobs')}
              className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
            >
              <span>Explore All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentJobs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No jobs found in this workspace.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2430] text-[11px] text-slate-500 font-medium">
                    <th className="py-2.5 px-4">Job</th>
                    <th className="py-2.5 px-3">Queue</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Duration</th>
                    <th className="py-2.5 px-4 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2430] text-xs">
                  {recentJobs.slice(0, 8).map((job) => (
                    <tr
                      key={job.id}
                      onClick={() => onSelectJob(job.id)}
                      className="hover:bg-[#161B24] cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="text-slate-100 font-medium truncate max-w-[220px]">
                            {job.name}
                          </span>
                          <OriginTag isDemo={job.is_demo} isSimulation={job.is_simulation} />
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{job.id}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-300">{job.queue_name}</td>
                      <td className="py-2.5 px-3">
                        <JobStatusLabel status={job.status} />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-300 tabular-nums">
                        {formatDuration(job.execution_duration_ms)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-500 tabular-nums">
                        {formatTime(job.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Event Stream & Quick Queue/Worker Summary */}
        <div className="space-y-4">
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1E2430]">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-100">Live Event Feed</h3>
              </div>
              <button
                onClick={() => onNavigate('events')}
                className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                Timeline
              </button>
            </div>
            <div className="divide-y divide-[#1E2430] max-h-64 overflow-y-auto">
              {recentEvents.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Waiting for job events...
                </div>
              ) : (
                recentEvents.slice(0, 7).map((ev) => (
                  <div
                    key={ev.id}
                    onClick={() => ev.job_id.startsWith('job-') && onSelectJob(ev.job_id)}
                    className={`px-4 py-2.5 text-xs ${
                      ev.job_id.startsWith('job-') ? 'hover:bg-[#161B24] cursor-pointer' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-blue-400">{ev.event_type}</span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatTime(ev.created_at)}
                      </span>
                    </div>
                    <div className="text-slate-300 mt-0.5 truncate">{ev.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1E2430]">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-100">Queue Status</h3>
              </div>
              {(s?.failedJobs ?? 0) > 0 && (
                <button
                  onClick={() => onNavigate('failures')}
                  className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{s?.failedJobs} Failures</span>
                </button>
              )}
            </div>
            <div className="divide-y divide-[#1E2430]">
              {queues.slice(0, 5).map((q) => (
                <div key={q.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-mono text-slate-200">{q.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {q.queued_count} queued · {q.running_count} running · {q.failed_count} failed
                    </div>
                  </div>
                  <QueuePauseLabel isPaused={q.is_paused} />
                </div>
              ))}
              {queues.length === 0 && (
                <div className="p-4 text-center text-xs text-slate-500">No queues configured</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Quick Worker Snapshot */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1E2430]">
          <h3 className="text-sm font-semibold text-slate-100">Worker Pool Snapshot</h3>
          <button
            onClick={() => onNavigate('workers')}
            className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
          >
            <span>Manage Workers</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#1E2430]">
          {workers.slice(0, 4).map((w) => (
            <div key={w.id} className="p-4 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono font-medium text-slate-200 truncate">{w.name}</span>
                <WorkerStatusLabel status={w.status} />
              </div>
              <div className="text-slate-400 font-mono text-[11px] tabular-nums">
                Completed: {w.jobs_completed} · Failed: {w.jobs_failed}
              </div>
              <div className="text-slate-500 font-mono text-[11px] truncate">
                {w.current_job_name ? `Executing: ${w.current_job_name}` : 'Waiting for assignment'}
              </div>
            </div>
          ))}
          {workers.length === 0 && (
            <div className="p-6 col-span-4 text-center text-xs text-slate-500">
              No workers registered in this workspace.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
