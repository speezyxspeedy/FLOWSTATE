import { useState } from 'react';
import { Activity, Plus, Power, Server } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { WorkerItem } from '../../types';
import { OriginTag, WorkerStatusLabel, formatDateTime } from '../StatusLabel';

interface WorkersViewProps {
  workspaceId: string;
  workers: WorkerItem[];
  onRefresh: () => void;
  onSelectJob: (jobId: string) => void;
}

export function WorkersView({
  workspaceId,
  workers,
  onRefresh,
  onSelectJob,
}: WorkersViewProps) {
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState(2);
  const [registering, setRegistering] = useState(false);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setRegistering(true);
    try {
      await apiFetch('/api/workers', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId,
          name: name.trim(),
          capacity,
        }),
      });
      setName('');
      onRefresh();
    } finally {
      setRegistering(false);
    }
  };

  const handleHeartbeat = async (id: string) => {
    await apiFetch(`/api/workers/${id}/heartbeat`, { method: 'POST' });
    onRefresh();
  };

  const handleShutdown = async (id: string) => {
    await apiFetch(`/api/workers/${id}/shutdown`, { method: 'POST' });
    onRefresh();
  };

  const onlineCount = workers.filter((w) => w.status !== 'Offline').length;
  const busyCount = workers.filter((w) => w.status === 'Busy').length;
  const totalCapacity = workers
    .filter((w) => w.status !== 'Offline')
    .reduce((acc, w) => acc + w.capacity, 0);
  const totalActiveWorkload = workers
    .filter((w) => w.status !== 'Offline')
    .reduce((acc, w) => acc + w.active_workload, 0);

  return (
    <div className="space-y-5">
      {/* Pool Summary & Registration */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="text-xs text-slate-400">Registered Workers</div>
            <div className="mt-1 text-2xl font-mono font-semibold text-slate-100 tabular-nums">
              {workers.length}
            </div>
          </div>
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="text-xs text-slate-400">Online / Idle</div>
            <div className="mt-1 text-2xl font-mono font-semibold text-emerald-400 tabular-nums">
              {onlineCount - busyCount}
            </div>
          </div>
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="text-xs text-slate-400">Busy</div>
            <div className="mt-1 text-2xl font-mono font-semibold text-blue-400 tabular-nums">
              {busyCount}
            </div>
          </div>
          <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4">
            <div className="text-xs text-slate-400">Active / Capacity</div>
            <div className="mt-1 text-2xl font-mono font-semibold text-slate-100 tabular-nums">
              {totalActiveWorkload} / {totalCapacity}
            </div>
          </div>
        </div>

        <form
          onSubmit={handleRegister}
          className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex items-end gap-2"
        >
          <div className="flex-1 min-w-0">
            <label className="block text-xs text-slate-400 mb-1">Register Local Worker</label>
            <input
              type="text"
              required
              placeholder="worker-node-05"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="w-20">
            <label className="block text-xs text-slate-400 mb-1">Capacity</label>
            <input
              type="number"
              min={1}
              max={10}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={registering}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </form>
      </div>

      {/* Worker Table */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        {workers.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No workers registered in this workspace. Add a local worker above to begin processing queued jobs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2430] text-[11px] text-slate-500 font-medium">
                  <th className="py-3 px-4">Worker</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Current Job</th>
                  <th className="py-3 px-3 text-right">Workload / Capacity</th>
                  <th className="py-3 px-3 text-right">Completed</th>
                  <th className="py-3 px-3 text-right">Failed</th>
                  <th className="py-3 px-3 text-right">Last Heartbeat</th>
                  <th className="py-3 px-4 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2430] text-xs">
                {workers.map((w) => (
                  <tr key={w.id} className="hover:bg-[#161B24] transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <Server className="w-3.5 h-3.5 text-slate-500" />
                        <span className="font-mono font-medium text-slate-100">{w.name}</span>
                        <OriginTag isDemo={w.is_demo} isSimulation={w.is_simulation} />
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 pl-5">{w.id}</div>
                    </td>
                    <td className="py-3 px-3">
                      <WorkerStatusLabel status={w.status} />
                    </td>
                    <td className="py-3 px-3">
                      {w.current_job_id ? (
                        <button
                          onClick={() => onSelectJob(w.current_job_id!)}
                          className="font-mono text-xs text-blue-400 hover:underline truncate max-w-[200px] block cursor-pointer"
                        >
                          {w.current_job_name || w.current_job_id}
                        </button>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-200 tabular-nums">
                      {w.active_workload} / {w.capacity}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-emerald-400 tabular-nums">
                      {w.jobs_completed}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-red-400 tabular-nums">
                      {w.jobs_failed}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatDateTime(w.last_heartbeat)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => handleHeartbeat(w.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-[#090B0F] border border-[#1E2430] text-slate-300 hover:text-slate-100 rounded cursor-pointer"
                          title="Send heartbeat / bring online"
                        >
                          <Activity className="w-3 h-3" />
                          <span>Heartbeat</span>
                        </button>
                        {w.status !== 'Offline' && (
                          <button
                            onClick={() => handleShutdown(w.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-[#090B0F] border border-red-900/40 text-red-300 hover:bg-red-950/40 rounded cursor-pointer"
                          >
                            <Power className="w-3 h-3" />
                            <span>Shutdown</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
