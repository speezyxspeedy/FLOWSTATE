import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, Square } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type {
  JobEventItem,
  JobItem,
  QueueItem,
  SimulationConfig,
  SimulationSession,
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

interface SimulatorViewProps {
  workspaceId: string;
  queues: QueueItem[];
  workers: WorkerItem[];
  liveEvents: JobEventItem[];
  simulationSession: SimulationSession | null;
  refreshKey: number;
  onRefresh: () => void;
  onSelectJob: (jobId: string) => void;
}

export function SimulatorView({
  workspaceId,
  queues,
  workers,
  liveEvents,
  simulationSession,
  refreshKey,
  onRefresh,
  onSelectJob,
}: SimulatorViewProps) {
  const [config, setConfig] = useState<SimulationConfig>({
    workspaceId,
    jobCount: 30,
    workerCount: 4,
    durationMinMs: 200,
    durationMaxMs: 900,
    failureProbability: 0.25,
    retryLimit: 2,
    queueCount: 3,
    priorityDistribution: 'balanced',
    speedMultiplier: 1,
  });

  const [simJobs, setSimJobs] = useState<JobItem[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setConfig((c) => ({ ...c, workspaceId }));
  }, [workspaceId]);

  useEffect(() => {
    let active = true;
    apiFetch<{ jobs: JobItem[] }>(
      `/api/jobs?workspaceId=${encodeURIComponent(workspaceId)}&pageSize=30`
    ).then((res) => {
      if (active) {
        setSimJobs(res.jobs.filter((j) => j.is_simulation));
      }
    });
    return () => {
      active = false;
    };
  }, [workspaceId, refreshKey]);

  const status = simulationSession?.status || 'Idle';
  const isRunning = status === 'Running';
  const isPaused = status === 'Paused';

  const handleStart = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/simulator/start', {
        method: 'POST',
        body: JSON.stringify({ ...config, workspaceId }),
      });
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handlePause = async () => {
    await apiFetch('/api/simulator/pause', { method: 'POST' });
    onRefresh();
  };

  const handleResume = async () => {
    await apiFetch('/api/simulator/resume', { method: 'POST' });
    onRefresh();
  };

  const handleStop = async () => {
    await apiFetch('/api/simulator/stop', { method: 'POST' });
    onRefresh();
  };

  const handleReset = async () => {
    await apiFetch('/api/simulator/reset', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    });
    setSimJobs([]);
    onRefresh();
  };

  const simQueues = queues.filter((q) => q.is_simulation);
  const simWorkers = workers.filter((w) => w.is_simulation);
  const simFailures = liveEvents.filter(
    (e) => e.workspace_id === workspaceId && e.is_simulation && e.event_type === 'execution_failed'
  );

  const totalTarget = simulationSession?.config.jobCount || config.jobCount;
  const finished =
    (simulationSession?.jobs_completed || 0) + (simulationSession?.jobs_failed || 0);
  const pct = totalTarget > 0 ? Math.min(100, Math.round((finished / totalTarget) * 100)) : 0;

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-semibold text-slate-100">
              Controlled Workload & Failure Simulator
            </h3>
            <OriginTag isSimulation />
          </div>
          <p className="text-xs text-slate-400">
            Generates real asynchronous jobs, queue traffic, retries, and worker load through the backend engine. All generated artifacts are labeled SIMULATION.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isRunning && !isPaused && (
            <button
              onClick={handleStart}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start Simulation</span>
            </button>
          )}
          {isRunning && (
            <button
              onClick={handlePause}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-amber-600/20 border border-amber-500/40 text-amber-300 hover:bg-amber-600/30 rounded cursor-pointer whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </button>
          )}
          {isPaused && (
            <button
              onClick={handleResume}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Resume</span>
            </button>
          )}
          {(isRunning || isPaused) && (
            <button
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-red-950/50 border border-red-800/50 text-red-300 hover:bg-red-900/40 rounded cursor-pointer whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          )}
          <button
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Simulation Data</span>
          </button>
        </div>
      </div>

      {/* Config + Live Session Progress */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Config Controls */}
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg p-5">
          <h4 className="text-xs font-semibold text-slate-200 mb-4">Simulation Parameters</h4>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">Number of Jobs</label>
              <input
                type="number"
                min={1}
                max={500}
                value={config.jobCount}
                onChange={(e) => setConfig({ ...config, jobCount: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Workers</label>
              <input
                type="number"
                min={1}
                max={20}
                value={config.workerCount}
                onChange={(e) => setConfig({ ...config, workerCount: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Queues</label>
              <input
                type="number"
                min={1}
                max={6}
                value={config.queueCount}
                onChange={(e) => setConfig({ ...config, queueCount: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Retry Limit</label>
              <input
                type="number"
                min={0}
                max={6}
                value={config.retryLimit}
                onChange={(e) => setConfig({ ...config, retryLimit: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Min Duration (ms)</label>
              <input
                type="number"
                min={50}
                max={10000}
                step={50}
                value={config.durationMinMs}
                onChange={(e) => setConfig({ ...config, durationMinMs: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Max Duration (ms)</label>
              <input
                type="number"
                min={50}
                max={15000}
                step={50}
                value={config.durationMaxMs}
                onChange={(e) => setConfig({ ...config, durationMaxMs: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">
                Failure Probability ({Math.round(config.failureProbability * 100)}%)
              </label>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(config.failureProbability * 100)}
                onChange={(e) =>
                  setConfig({ ...config, failureProbability: Number(e.target.value) / 100 })
                }
                className="w-full accent-blue-500 mt-2"
              />
            </div>

            <div>
              <label className="block text-slate-400 mb-1">Priority Distribution</label>
              <select
                value={config.priorityDistribution}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    priorityDistribution: e.target.value as SimulationConfig['priorityDistribution'],
                  })
                }
                className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
              >
                <option value="balanced">Balanced</option>
                <option value="heavy_high">Heavy High</option>
                <option value="burst_critical">Burst Critical</option>
              </select>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-[#1E2430] flex items-center justify-between flex-wrap gap-3">
            <span className="text-xs text-slate-400">Simulation Speed</span>
            <div className="flex items-center gap-1 p-1 bg-[#090B0F] border border-[#1E2430] rounded">
              {[0.5, 1, 2, 5].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setConfig({ ...config, speedMultiplier: spd })}
                  className={`px-3 py-1 text-xs font-mono rounded cursor-pointer ${
                    config.speedMultiplier === spd
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Live Session Status */}
        <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">Session Progress</span>
              <span
                className={`font-mono text-xs ${
                  status === 'Running'
                    ? 'text-blue-400'
                    : status === 'Completed'
                      ? 'text-emerald-400'
                      : status === 'Paused'
                        ? 'text-amber-400'
                        : 'text-slate-400'
                }`}
              >
                {status}
              </span>
            </div>

            <div className="h-2 bg-[#090B0F] border border-[#1E2430] rounded-full overflow-hidden">
              <div
                style={{ width: `${pct}%` }}
                className="h-full bg-blue-500 transition-all duration-300"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
              <div className="p-2.5 bg-[#090B0F] border border-[#1E2430] rounded">
                <div className="text-slate-500">Enqueued</div>
                <div className="font-mono text-base text-slate-100 tabular-nums mt-0.5">
                  {simulationSession?.jobs_enqueued ?? 0} / {totalTarget}
                </div>
              </div>
              <div className="p-2.5 bg-[#090B0F] border border-[#1E2430] rounded">
                <div className="text-slate-500">Completion</div>
                <div className="font-mono text-base text-slate-100 tabular-nums mt-0.5">
                  {pct}%
                </div>
              </div>
              <div className="p-2.5 bg-[#090B0F] border border-[#1E2430] rounded">
                <div className="text-slate-500">Succeeded</div>
                <div className="font-mono text-base text-emerald-400 tabular-nums mt-0.5">
                  {simulationSession?.jobs_completed ?? 0}
                </div>
              </div>
              <div className="p-2.5 bg-[#090B0F] border border-[#1E2430] rounded">
                <div className="text-slate-500">Failed</div>
                <div className="font-mono text-base text-red-400 tabular-nums mt-0.5">
                  {simulationSession?.jobs_failed ?? 0}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Transitions, Queues, Workers, Failures */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#1E2430] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-semibold text-slate-200">Live Simulation Jobs</h4>
              <OriginTag isSimulation />
            </div>
            <span className="font-mono text-[11px] text-slate-500">{simJobs.length} recent</span>
          </div>
          {simJobs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Start a simulation to watch live job transitions here.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2430] max-h-80 overflow-y-auto">
              {simJobs.map((j) => (
                <div
                  key={j.id}
                  onClick={() => onSelectJob(j.id)}
                  className="px-4 py-2.5 flex items-center justify-between text-xs hover:bg-[#161B24] cursor-pointer"
                >
                  <div className="min-w-0 pr-3">
                    <div className="text-slate-100 font-medium truncate">{j.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {j.queue_name} · retries: {j.retry_count}/{j.max_retries}
                    </div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <JobStatusLabel status={j.status} />
                    <span className="font-mono text-slate-400 tabular-nums w-14 text-right">
                      {formatDuration(j.execution_duration_ms)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E2430] flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-200">Simulation Queues</h4>
              <OriginTag isSimulation />
            </div>
            <div className="divide-y divide-[#1E2430] max-h-40 overflow-y-auto text-xs">
              {simQueues.length === 0 ? (
                <div className="p-4 text-center text-slate-500">No simulation queues active</div>
              ) : (
                simQueues.map((q) => (
                  <div key={q.id} className="px-4 py-2 flex items-center justify-between">
                    <div>
                      <div className="font-mono text-slate-200">{q.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Q:{q.queued_count} · R:{q.running_count} · C:{q.completed_count} · F:{q.failed_count}
                      </div>
                    </div>
                    <QueuePauseLabel isPaused={q.is_paused} />
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E2430] flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-200">Simulation Workers & Failures</h4>
              <span className="font-mono text-[11px] text-slate-500">
                {simWorkers.length} workers · {simFailures.length} fail events
              </span>
            </div>
            <div className="divide-y divide-[#1E2430] max-h-44 overflow-y-auto text-xs">
              {simWorkers.map((w) => (
                <div key={w.id} className="px-4 py-2 flex items-center justify-between">
                  <span className="font-mono text-slate-200">{w.name}</span>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      ✓{w.jobs_completed} ✕{w.jobs_failed}
                    </span>
                    <WorkerStatusLabel status={w.status} />
                  </div>
                </div>
              ))}
              {simFailures.slice(0, 4).map((ev) => (
                <div key={ev.id} className="px-4 py-2 text-[11px] bg-red-950/15">
                  <div className="flex justify-between font-mono text-red-400">
                    <span>{ev.job_name}</span>
                    <span>{formatTime(ev.created_at)}</span>
                  </div>
                  <div className="text-slate-400 truncate">{ev.message}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
