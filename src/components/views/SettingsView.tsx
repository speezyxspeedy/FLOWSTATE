import { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Save } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { Workspace, WorkspaceSettings } from '../../types';
import { OriginTag, formatDateTime } from '../StatusLabel';

interface SettingsViewProps {
  workspaceId: string;
  workspaces: Workspace[];
  onWorkspaceCreated: (wsId: string) => void;
}

export function SettingsView({
  workspaceId,
  workspaces,
  onWorkspaceCreated,
}: SettingsViewProps) {
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);

  useEffect(() => {
    apiFetch<{ settings: WorkspaceSettings }>(
      `/api/settings?workspaceId=${encodeURIComponent(workspaceId)}`
    ).then((res) => setSettings(res.settings));
  }, [workspaceId]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ settings: WorkspaceSettings }>(
        `/api/settings?workspaceId=${encodeURIComponent(workspaceId)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            default_max_retries: settings.default_max_retries,
            default_retry_delay_ms: settings.default_retry_delay_ms,
            worker_heartbeat_interval_ms: settings.worker_heartbeat_interval_ms,
            default_queue_concurrency: settings.default_queue_concurrency,
            auto_recover_stale_jobs: settings.auto_recover_stale_jobs,
          }),
        }
      );
      setSettings(res.settings);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setCreatingWs(true);
    try {
      const res = await apiFetch<{ workspace: Workspace }>('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: newWsName.trim(),
          description: newWsDesc.trim(),
        }),
      });
      setNewWsName('');
      setNewWsDesc('');
      onWorkspaceCreated(res.workspace.id);
    } finally {
      setCreatingWs(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {/* Engine & Retry Defaults */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#1E2430] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Engine & Retry Configuration</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Persisted in SQLite for workspace <span className="font-mono">{workspaceId}</span>
            </p>
          </div>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Saved</span>
            </span>
          )}
        </div>

        {settings ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">Default Max Retries</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={settings.default_max_retries}
                  onChange={(e) =>
                    setSettings({ ...settings, default_max_retries: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Default Retry Backoff Base (ms)</label>
                <input
                  type="number"
                  min={100}
                  max={60000}
                  step={100}
                  value={settings.default_retry_delay_ms}
                  onChange={(e) =>
                    setSettings({ ...settings, default_retry_delay_ms: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Worker Heartbeat Interval (ms)</label>
                <input
                  type="number"
                  min={1000}
                  max={60000}
                  step={500}
                  value={settings.worker_heartbeat_interval_ms}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      worker_heartbeat_interval_ms: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Default Queue Concurrency</label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={settings.default_queue_concurrency}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      default_queue_concurrency: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded font-mono text-slate-100"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={settings.auto_recover_stale_jobs}
                onChange={(e) =>
                  setSettings({ ...settings, auto_recover_stale_jobs: e.target.checked })
                }
              />
              <span>Automatically recover interrupted Running jobs on server restart</span>
            </label>

            <div className="pt-3 border-t border-[#1E2430] flex items-center justify-between">
              <span className="font-mono text-[11px] text-slate-500">
                Updated: {formatDateTime(settings.updated_at)}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Settings'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-slate-500">Loading settings...</div>
        )}
      </form>

      {/* Workspaces */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-5 space-y-4">
        <div className="border-b border-[#1E2430] pb-3">
          <h3 className="text-sm font-semibold text-slate-100">Workspaces</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Isolate queues, jobs, workers, and workflows per environment
          </p>
        </div>

        <div className="divide-y divide-[#1E2430] border border-[#1E2430] rounded">
          {workspaces.map((ws) => (
            <div key={ws.id} className="p-3 bg-[#090B0F] flex items-center justify-between text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-100">{ws.name}</span>
                  <OriginTag isDemo={ws.is_demo} />
                </div>
                <div className="text-slate-500 text-[11px] mt-0.5">{ws.description || ws.slug}</div>
              </div>
              <span className="font-mono text-[11px] text-slate-400">{ws.id}</span>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreateWorkspace} className="pt-2 space-y-3 text-xs">
          <div className="font-medium text-slate-300">Create New Workspace</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              placeholder="Workspace Name (e.g. Staging EU)"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              className="px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
            />
            <input
              type="text"
              placeholder="Description (optional)"
              value={newWsDesc}
              onChange={(e) => setNewWsDesc(e.target.value)}
              className="px-3 py-2 bg-[#090B0F] border border-[#1E2430] rounded text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={creatingWs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#161B24] hover:bg-[#1E2430] border border-[#262E3D] text-slate-200 rounded cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creatingWs ? 'Creating...' : 'Create Workspace'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
