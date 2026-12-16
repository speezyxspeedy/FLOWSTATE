import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Cpu,
  GitBranch,
  Layers,
  LayoutDashboard,
  ListChecks,
  Menu,
  PlayCircle,
  Plus,
  Search,
  Settings,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch, useFlowstateSocket } from './lib/api';
import type {
  AnalyticsResponse,
  JobEventItem,
  JobItem,
  NavSection,
  QueueItem,
  SimulationSession,
  WorkerItem,
  Workspace,
  WsEventMessage,
} from './types';
import { CreateJobModal } from './components/CreateJobModal';
import { JobInspectorDrawer } from './components/JobInspectorDrawer';
import { JobStatusLabel, OriginTag, formatTime } from './components/StatusLabel';
import { OverviewView } from './components/views/OverviewView';
import { QueuesView } from './components/views/QueuesView';
import { JobsExplorerView } from './components/views/JobsExplorerView';
import { WorkersView } from './components/views/WorkersView';
import { WorkflowStudioView } from './components/views/WorkflowStudioView';
import { FailureInspectorView } from './components/views/FailureInspectorView';
import { EventTimelineView } from './components/views/EventTimelineView';
import { AnalyticsView } from './components/views/AnalyticsView';
import { SimulatorView } from './components/views/SimulatorView';
import { SettingsView } from './components/views/SettingsView';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'queues', label: 'Queues', icon: Layers },
  { id: 'jobs', label: 'Jobs Explorer', icon: ListChecks },
  { id: 'workers', label: 'Workers', icon: Cpu },
  { id: 'workflows', label: 'Workflow Studio', icon: GitBranch },
  { id: 'failures', label: 'Failure Inspector', icon: AlertTriangle },
  { id: 'events', label: 'Event Timeline', icon: Clock },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'simulator', label: 'Simulator', icon: PlayCircle },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('overview');
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState('ws-demo');
  const [queues, setQueues] = useState<QueueItem[]>([]);
  const [workers, setWorkers] = useState<WorkerItem[]>([]);
  const [recentJobs, setRecentJobs] = useState<JobItem[]>([]);
  const [recentEvents, setRecentEvents] = useState<JobEventItem[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [simulationSession, setSimulationSession] = useState<SimulationSession | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [inspectedJobId, setInspectedJobId] = useState<string | null>(null);
  const [createJobOpen, setCreateJobOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Global search
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalResults, setGlobalResults] = useState<JobItem[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  const refreshDebounceRef = useRef<number | null>(null);

  const loadWorkspaceData = useCallback(async (wsId: string) => {
    try {
      const [qRes, wRes, jRes, eRes, aRes, sRes] = await Promise.all([
        apiFetch<{ queues: QueueItem[] }>(`/api/queues?workspaceId=${encodeURIComponent(wsId)}`),
        apiFetch<{ workers: WorkerItem[] }>(`/api/workers?workspaceId=${encodeURIComponent(wsId)}`),
        apiFetch<{ jobs: JobItem[] }>(
          `/api/jobs?workspaceId=${encodeURIComponent(wsId)}&pageSize=12`
        ),
        apiFetch<{ events: JobEventItem[] }>(
          `/api/events?workspaceId=${encodeURIComponent(wsId)}&limit=40`
        ),
        apiFetch<AnalyticsResponse>(`/api/analytics?workspaceId=${encodeURIComponent(wsId)}`),
        apiFetch<{ status: string; session: SimulationSession | null }>('/api/simulator/status'),
      ]);

      setQueues(qRes.queues);
      setWorkers(wRes.workers);
      setRecentJobs(jRes.jobs);
      setRecentEvents(eRes.events);
      setAnalytics(aRes);
      setSimulationSession(sRes.session);
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const loadWorkspaces = useCallback(async () => {
    const res = await apiFetch<{ workspaces: Workspace[] }>('/api/workspaces');
    setWorkspaces(res.workspaces);
  }, []);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    loadWorkspaceData(workspaceId);
  }, [workspaceId, refreshKey, loadWorkspaceData]);

  const scheduleRefresh = useCallback(() => {
    if (refreshDebounceRef.current) return;
    refreshDebounceRef.current = window.setTimeout(() => {
      refreshDebounceRef.current = null;
      setRefreshKey((k) => k + 1);
    }, 180);
  }, []);

  const handleWsEvent = useCallback(
    (msg: WsEventMessage) => {
      if (msg.type === 'event:recorded') {
        const ev = msg.payload as JobEventItem;
        if (ev.workspace_id === workspaceId) {
          setRecentEvents((prev) => {
            if (prev.some((p) => p.id === ev.id)) return prev;
            return [ev, ...prev].slice(0, 60);
          });
        }
      }

      if (msg.type.startsWith('simulation:')) {
        const payload = msg.payload as SimulationSession & { reset?: boolean };
        if (payload?.reset) {
          setSimulationSession(null);
        } else if (payload?.id) {
          setSimulationSession(payload);
        }
      }

      if (msg.workspaceId === '*' || msg.workspaceId === workspaceId) {
        scheduleRefresh();
      }
    },
    [workspaceId, scheduleRefresh]
  );

  const { connectionState, lastEventAt, lastEventType } = useFlowstateSocket(handleWsEvent);

  // Global search lookup
  useEffect(() => {
    const q = globalQuery.trim();
    if (!q) {
      setGlobalResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ jobs: JobItem[] }>(
          `/api/jobs?workspaceId=${encodeURIComponent(workspaceId)}&search=${encodeURIComponent(q)}&pageSize=6`
        );
        setGlobalResults(res.jobs);
      } catch {
        setGlobalResults([]);
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [globalQuery, workspaceId]);

  const activeWorkspace = workspaces.find((w) => w.id === workspaceId);
  const activeSectionItem = NAV_ITEMS.find((n) => n.id === section)!;
  const isEventFresh = lastEventAt !== null && Date.now() - lastEventAt < 2500;

  return (
    <div className="min-h-screen bg-[#090B0F] text-slate-100 flex">
      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-[#11151C] border-r border-[#1E2430] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 border-b border-[#1E2430] flex items-center justify-between">
          <div>
            <div className="font-display text-base font-bold tracking-tight text-slate-100">
              FLOWSTATE
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 leading-tight">
              Queue Intelligence Control
            </div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace Selector */}
        <div className="px-4 py-3 border-b border-[#1E2430]">
          <label className="block text-[11px] text-slate-500 mb-1.5">Workspace</label>
          <select
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
            className="w-full px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-100 focus:outline-none focus:border-blue-500"
          >
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name} {ws.is_demo ? '(DEMO)' : ''}
              </option>
            ))}
          </select>
          {activeWorkspace?.is_demo && (
            <div className="mt-2 flex items-center justify-between text-[11px]">
              <OriginTag isDemo />
              <span className="text-slate-500">Seeded sample data</span>
            </div>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            const failedCount = analytics?.summary.failedJobs ?? 0;
            return (
              <button
                key={item.id}
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#161B24] text-slate-100 border border-[#262E3D]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-[#161B24]/50 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`w-4 h-4 ${active ? 'text-blue-400' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                </span>
                {item.id === 'failures' && failedCount > 0 && (
                  <span className="font-mono text-[11px] text-red-400 tabular-nums">
                    {failedCount}
                  </span>
                )}
                {item.id === 'simulator' && simulationSession?.status === 'Running' && (
                  <span className="font-mono text-[10px] text-blue-400">LIVE</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Tagline */}
        <div className="px-4 py-3 border-t border-[#1E2430] text-[11px] text-slate-500 leading-relaxed">
          Understand every job. Trace every failure. Control every queue.
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Control Bar */}
        <header className="sticky top-0 z-30 h-14 bg-[#11151C] border-b border-[#1E2430] px-4 lg:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="text-slate-500 hidden sm:inline truncate">
                {activeWorkspace?.name || 'Workspace'}
              </span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="text-sm font-semibold text-slate-100 whitespace-nowrap">
                {activeSectionItem.label}
              </h1>
            </div>
          </div>

          {/* Global Search */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Global search by job ID, name, queue, error..."
              value={globalQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setGlobalQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />

            {searchFocused && globalQuery.trim() && (
              <div className="absolute left-0 right-0 mt-1 bg-[#11151C] border border-[#262E3D] rounded-md shadow-xl overflow-hidden z-50">
                {globalResults.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-slate-500">
                    No jobs matching "{globalQuery}"
                  </div>
                ) : (
                  <div className="divide-y divide-[#1E2430]">
                    {globalResults.map((job) => (
                      <button
                        key={job.id}
                        type="button"
                        onMouseDown={() => {
                          setInspectedJobId(job.id);
                          setGlobalQuery('');
                        }}
                        className="w-full px-4 py-2.5 text-left hover:bg-[#161B24] flex items-center justify-between gap-3 text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-100 font-medium truncate">{job.name}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {job.id} · {job.queue_name}
                          </div>
                        </div>
                        <JobStatusLabel status={job.status} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Telemetry & Primary Action */}
          <div className="flex items-center gap-4 shrink-0">
            {/* Real-Time Event Indicator */}
            <div
              className="hidden md:flex items-center gap-1.5 text-xs font-mono text-slate-400 whitespace-nowrap"
              title={lastEventType ? `Last event: ${lastEventType}` : 'Waiting for live events'}
            >
              <Activity
                className={`w-3.5 h-3.5 transition-colors ${
                  isEventFresh ? 'text-blue-400' : 'text-slate-500'
                }`}
              />
              <span className="text-[11px] tabular-nums">
                {lastEventAt ? formatTime(new Date(lastEventAt).toISOString()) : 'Idle'}
              </span>
            </div>

            {/* WebSocket Connection Status */}
            <div className="hidden sm:flex items-center gap-1.5 text-xs font-mono whitespace-nowrap">
              {connectionState === 'connected' ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400 text-[11px]">Live WS</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                  <span className="text-amber-400 text-[11px] capitalize">{connectionState}</span>
                </>
              )}
            </div>

            <button
              onClick={() => setCreateJobOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Job</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {section === 'overview' && (
            <OverviewView
              analytics={analytics}
              queues={queues}
              workers={workers}
              recentJobs={recentJobs}
              recentEvents={recentEvents}
              onNavigate={setSection}
              onSelectJob={setInspectedJobId}
              onOpenCreateJob={() => setCreateJobOpen(true)}
            />
          )}

          {section === 'queues' && (
            <QueuesView
              workspaceId={workspaceId}
              queues={queues}
              onRefresh={() => setRefreshKey((k) => k + 1)}
              onSelectJob={setInspectedJobId}
            />
          )}

          {section === 'jobs' && (
            <JobsExplorerView
              workspaceId={workspaceId}
              queues={queues}
              refreshKey={refreshKey}
              onSelectJob={setInspectedJobId}
              onOpenCreateJob={() => setCreateJobOpen(true)}
            />
          )}

          {section === 'workers' && (
            <WorkersView
              workspaceId={workspaceId}
              workers={workers}
              onRefresh={() => setRefreshKey((k) => k + 1)}
              onSelectJob={setInspectedJobId}
            />
          )}

          {section === 'workflows' && (
            <WorkflowStudioView
              workspaceId={workspaceId}
              queues={queues}
              onSelectJob={setInspectedJobId}
            />
          )}

          {section === 'failures' && (
            <FailureInspectorView
              workspaceId={workspaceId}
              refreshKey={refreshKey}
              onSelectJob={setInspectedJobId}
              onRefresh={() => setRefreshKey((k) => k + 1)}
            />
          )}

          {section === 'events' && (
            <EventTimelineView
              workspaceId={workspaceId}
              queues={queues}
              liveEvents={recentEvents}
              refreshKey={refreshKey}
              onSelectJob={setInspectedJobId}
            />
          )}

          {section === 'analytics' && (
            <AnalyticsView
              workspaceId={workspaceId}
              workspaceName={activeWorkspace?.name || workspaceId}
              analytics={analytics}
            />
          )}

          {section === 'simulator' && (
            <SimulatorView
              workspaceId={workspaceId}
              queues={queues}
              workers={workers}
              liveEvents={recentEvents}
              simulationSession={simulationSession}
              refreshKey={refreshKey}
              onRefresh={() => setRefreshKey((k) => k + 1)}
              onSelectJob={setInspectedJobId}
            />
          )}

          {section === 'settings' && (
            <SettingsView
              workspaceId={workspaceId}
              workspaces={workspaces}
              onWorkspaceCreated={async (newId) => {
                await loadWorkspaces();
                setWorkspaceId(newId);
              }}
            />
          )}
        </main>
      </div>

      {/* Global Overlays */}
      <JobInspectorDrawer
        jobId={inspectedJobId}
        onClose={() => setInspectedJobId(null)}
        onJobUpdated={() => setRefreshKey((k) => k + 1)}
      />

      <CreateJobModal
        open={createJobOpen}
        workspaceId={workspaceId}
        queues={queues}
        onClose={() => setCreateJobOpen(false)}
        onCreated={(newJobId) => {
          setRefreshKey((k) => k + 1);
          setInspectedJobId(newJobId);
        }}
      />
    </div>
  );
}
