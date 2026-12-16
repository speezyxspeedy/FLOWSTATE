import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { JobEventItem, QueueItem } from '../../types';
import { OriginTag, formatDateTime } from '../StatusLabel';

interface EventTimelineViewProps {
  workspaceId: string;
  queues: QueueItem[];
  liveEvents: JobEventItem[];
  refreshKey: number;
  onSelectJob: (jobId: string) => void;
}

const EVENT_TYPES = [
  'all',
  'job_created',
  'job_queued',
  'worker_assigned',
  'execution_started',
  'execution_completed',
  'execution_failed',
  'retry_scheduled',
  'job_cancelled',
  'queue_paused',
  'queue_resumed',
  'system_recovered',
];

export function EventTimelineView({
  workspaceId,
  queues,
  liveEvents,
  refreshKey,
  onSelectJob,
}: EventTimelineViewProps) {
  const [events, setEvents] = useState<JobEventItem[]>([]);
  const [jobIdFilter, setJobIdFilter] = useState('');
  const [queueFilter, setQueueFilter] = useState('all');
  const [eventTypeFilter, setEventTypeFilter] = useState('all');
  const [timeRange, setTimeRange] = useState<'all' | '15m' | '1h' | '24h'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ workspaceId, limit: '200' });
    if (jobIdFilter.trim()) params.set('jobId', jobIdFilter.trim());
    if (queueFilter !== 'all') params.set('queueName', queueFilter);
    if (eventTypeFilter !== 'all') params.set('eventType', eventTypeFilter);

    if (timeRange !== 'all') {
      const ms =
        timeRange === '15m' ? 15 * 60000 : timeRange === '1h' ? 60 * 60000 : 24 * 60 * 60000;
      params.set('from', new Date(Date.now() - ms).toISOString());
    }

    apiFetch<{ events: JobEventItem[] }>(`/api/events?${params.toString()}`).then((res) => {
      if (active) setEvents(res.events);
    });
    return () => {
      active = false;
    };
  }, [workspaceId, jobIdFilter, queueFilter, eventTypeFilter, timeRange, refreshKey]);

  // Merge incoming live events that match filters without duplicating IDs
  const mergedEvents = (() => {
    const map = new Map<string, JobEventItem>();
    for (const ev of liveEvents) {
      if (ev.workspace_id !== workspaceId) continue;
      if (jobIdFilter.trim() && !ev.job_id.includes(jobIdFilter.trim())) continue;
      if (queueFilter !== 'all' && ev.queue_name !== queueFilter) continue;
      if (eventTypeFilter !== 'all' && ev.event_type !== eventTypeFilter) continue;
      map.set(ev.id, ev);
    }
    for (const ev of events) {
      if (!map.has(ev.id)) map.set(ev.id, ev);
    }
    return Array.from(map.values()).sort((a, b) =>
      b.created_at.localeCompare(a.created_at)
    );
  })();

  const eventColor = (t: string) => {
    if (t === 'execution_completed' || t === 'queue_resumed') return 'text-emerald-400';
    if (t === 'execution_failed') return 'text-red-400';
    if (t === 'retry_scheduled' || t === 'queue_paused' || t === 'job_queued')
      return 'text-amber-400';
    if (t === 'execution_started' || t === 'worker_assigned') return 'text-blue-400';
    return 'text-slate-400';
  };

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Filter by Job ID..."
              value={jobIdFilter}
              onChange={(e) => setJobIdFilter(e.target.value)}
              className="pl-8 pr-3 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 w-52"
            />
          </div>

          <select
            value={eventTypeFilter}
            onChange={(e) => setEventTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200"
          >
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'all' ? 'All Event Types' : t}
              </option>
            ))}
          </select>

          <select
            value={queueFilter}
            onChange={(e) => setQueueFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-[#090B0F] border border-[#1E2430] rounded text-xs font-mono text-slate-200"
          >
            <option value="all">All Queues</option>
            {queues.map((q) => (
              <option key={q.id} value={q.name}>
                {q.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#090B0F] border border-[#1E2430] rounded">
          {(['all', '15m', '1h', '24h'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setTimeRange(r)}
              className={`px-2.5 py-1 text-xs font-mono rounded cursor-pointer ${
                timeRange === r
                  ? 'bg-[#1E2430] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {r === 'all' ? 'All Time' : r}
            </button>
          ))}
        </div>
      </div>

      {/* Chronological Timeline List */}
      <div className="bg-[#11151C] border border-[#1E2430] rounded-lg overflow-hidden">
        {mergedEvents.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No events recorded matching your filters.
          </div>
        ) : (
          <div className="divide-y divide-[#1E2430]">
            {mergedEvents.map((ev) => {
              const isExpanded = expandedId === ev.id;
              return (
                <div key={ev.id} className="hover:bg-[#161B24]/70 transition-colors">
                  <div
                    onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                    className="px-4 py-3 flex items-center justify-between gap-4 cursor-pointer text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className={`font-mono text-[11px] w-36 shrink-0 ${eventColor(ev.event_type)}`}>
                        {ev.event_type}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-slate-200 truncate">{ev.message}</span>
                          <OriginTag isDemo={ev.is_demo} isSimulation={ev.is_simulation} />
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-2 mt-0.5">
                          {ev.job_id.startsWith('job-') ? (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectJob(ev.job_id);
                              }}
                              className="text-blue-400 hover:underline cursor-pointer"
                            >
                              {ev.job_id}
                            </button>
                          ) : (
                            <span>{ev.job_id}</span>
                          )}
                          <span>·</span>
                          <span>{ev.queue_name}</span>
                          {ev.worker_id && (
                            <>
                              <span>·</span>
                              <span>{ev.worker_id}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                      {formatDateTime(ev.created_at)}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-11 pb-3">
                      <pre className="p-3 bg-[#090B0F] border border-[#1E2430] rounded text-[11px] font-mono text-slate-300 overflow-x-auto">
                        {JSON.stringify(
                          {
                            event_id: ev.id,
                            job_name: ev.job_name,
                            metadata: ev.metadata,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
