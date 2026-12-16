import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../../lib/api';
import { exportReportPdf, type ReportPayload } from '../../lib/exportUtils';
import type { AnalyticsResponse } from '../../types';
import { formatDuration } from '../StatusLabel';

interface AnalyticsViewProps {
  workspaceId: string;
  workspaceName: string;
  analytics: AnalyticsResponse | null;
}

export function AnalyticsView({
  workspaceId,
  workspaceName,
  analytics,
}: AnalyticsViewProps) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);

  const s = analytics?.summary;
  const hasJobs = (s?.totalJobs ?? 0) > 0;

  const successVsFailureData = hasJobs
    ? [
        { name: 'Completed', value: s?.completedJobs ?? 0, color: '#10B981' },
        { name: 'Failed', value: s?.failedJobs ?? 0, color: '#EF4444' },
        {
          name: 'In-Flight / Pending',
          value: (s?.activeJobs ?? 0) + (s?.pendingJobs ?? 0) + (s?.retryingJobs ?? 0),
          color: '#3B82F6',
        },
        { name: 'Cancelled', value: s?.cancelledJobs ?? 0, color: '#64748B' },
      ].filter((d) => d.value > 0)
    : [];

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const params = new URLSearchParams({ workspaceId });
      if (fromDate) params.set('from', new Date(fromDate).toISOString());
      if (toDate) params.set('to', new Date(toDate).toISOString());
      const res = await apiFetch<{ report: ReportPayload }>(
        `/api/reports?${params.toString()}`
      );
      exportReportPdf(res.report, workspaceName);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Report Generation Bar */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            Execution Intelligence & Reports
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Computed directly from persisted SQLite job, queue, retry, and worker telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-300"
            title="Report start date"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-300"
            title="Report end date"
          />
          <a
            href={`/api/reports/export?workspaceId=${encodeURIComponent(workspaceId)}&format=json`}
            download
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </a>
          <a
            href={`/api/reports/export?workspaceId=${encodeURIComponent(workspaceId)}&format=csv`}
            download
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </a>
          <button
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{exportingPdf ? 'Generating...' : 'Export PDF'}</span>
          </button>
        </div>
      </div>

      {/* 10 Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Jobs', value: String(s?.totalJobs ?? 0) },
          { label: 'Successful Jobs', value: String(s?.completedJobs ?? 0), cls: 'text-emerald-400' },
          { label: 'Failed Jobs', value: String(s?.failedJobs ?? 0), cls: 'text-red-400' },
          { label: 'Pending / Queued', value: String(s?.pendingJobs ?? 0), cls: 'text-amber-400' },
          { label: 'Active Jobs', value: String(s?.activeJobs ?? 0), cls: 'text-blue-400' },
          { label: 'Avg Exec Duration', value: formatDuration(s?.avgDurationMs) },
          { label: 'Queue Wait Time', value: formatDuration(s?.avgWaitMs) },
          { label: 'Throughput', value: `${s?.throughputPerMin ?? 0} / min` },
          { label: 'Failure Rate', value: `${s?.failureRate ?? 0}%`, cls: 'text-red-400' },
          { label: 'Retry Rate', value: `${s?.retryRate ?? 0}%`, cls: 'text-amber-400' },
        ].map((m) => (
          <div key={m.label} className="bg-[#11151C] border border-[#1E2430] rounded-lg p-3.5">
            <div className="text-[11px] text-slate-400">{m.label}</div>
            <div
              className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
                m.cls || 'text-slate-100'
              }`}
            >
              {m.value}
            </div>
          </div>
        ))}
      </div>

      {!hasJobs ? (
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-12 text-center text-xs text-slate-400">
          No execution records exist in <span className="font-mono text-slate-200">{workspaceName}</span> yet.
          Enqueue jobs or run a simulation to populate real-time analytics charts.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* 1. Jobs Over Time */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">Jobs Over Time</h4>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics?.jobsOverTime || []}>
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Total"
                    stroke="#3B82F6"
                    fill="#3B82F6"
                    fillOpacity={0.14}
                  />
                  <Area
                    type="monotone"
                    dataKey="completed"
                    name="Completed"
                    stroke="#10B981"
                    fill="#10B981"
                    fillOpacity={0.1}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 2. Success vs Failure */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">Success vs Failure</h4>
            <div className="h-56 flex items-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={successVsFailureData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={48}
                    outerRadius={80}
                    paddingAngle={2}
                  >
                    {successVsFailureData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="space-y-2 pr-4 shrink-0 text-xs">
                {successVsFailureData.map((d) => (
                  <div key={d.name} className="flex items-center justify-between gap-4">
                    <span className="text-slate-300">{d.name}</span>
                    <span className="font-mono tabular-nums" style={{ color: d.color }}>
                      {d.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Queue Throughput */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">Queue Throughput & Outcomes</h4>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics?.queueThroughput || []}>
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="queueName" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="completed" name="Completed" fill="#10B981" />
                  <Bar dataKey="failed" name="Failed" fill="#EF4444" />
                  <Bar dataKey="queued" name="Queued" fill="#F59E0B" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 4. Processing Duration Distribution */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">
              Processing Duration Distribution
            </h4>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics?.durationDistribution || []}>
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="range" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Jobs" fill="#3B82F6" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 5. Worker Workload */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">Worker Workload</h4>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics?.workerWorkload || []}>
                  <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" stroke="#64748B" fontSize={10} />
                  <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#090B0F',
                      border: '1px solid #1E2430',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="completed" name="Completed" fill="#10B981" />
                  <Bar dataKey="failed" name="Failed" fill="#EF4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 6. Failure Trends */}
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
            <h4 className="text-xs font-semibold text-slate-200 mb-3">Failure Trends</h4>
            {analytics && analytics.failureTrends.length > 0 ? (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.failureTrends}>
                    <CartesianGrid stroke="#1E2430" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                    <YAxis stroke="#64748B" fontSize={11} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#090B0F',
                        border: '1px solid #1E2430',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="failures"
                      name="Failures"
                      stroke="#EF4444"
                      fill="#EF4444"
                      fillOpacity={0.2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-56 flex items-center justify-center text-xs text-slate-500">
                Zero failures recorded in this workspace.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
