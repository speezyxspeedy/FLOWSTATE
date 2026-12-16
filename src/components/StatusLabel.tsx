import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  RefreshCw,
  Slash,
  XCircle,
} from 'lucide-react';
import type { JobPriority, JobStatus, WorkerStatus } from '../types';

export function JobStatusLabel({ status }: { status: JobStatus }) {
  switch (status) {
    case 'Completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Completed</span>
        </span>
      );
    case 'Running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 whitespace-nowrap">
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
          <span>Running</span>
        </span>
      );
    case 'Pending':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Pending</span>
        </span>
      );
    case 'Queued':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Queued</span>
        </span>
      );
    case 'Retrying':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
          <span>Retrying</span>
        </span>
      );
    case 'Failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Failed</span>
        </span>
      );
    case 'Cancelled':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Slash className="w-3.5 h-3.5 shrink-0" />
          <span>Cancelled</span>
        </span>
      );
  }
}

export function WorkerStatusLabel({ status }: { status: WorkerStatus }) {
  switch (status) {
    case 'Online':
    case 'Idle':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{status}</span>
        </span>
      );
    case 'Busy':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 whitespace-nowrap">
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
          <span>Busy</span>
        </span>
      );
    case 'Offline':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
          <PauseCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Offline</span>
        </span>
      );
  }
}

export function PriorityText({ priority }: { priority: JobPriority }) {
  const color =
    priority === 'critical'
      ? 'text-red-400'
      : priority === 'high'
        ? 'text-amber-400'
        : priority === 'normal'
          ? 'text-slate-300'
          : 'text-slate-500';
  return (
    <span className={`font-mono text-xs capitalize whitespace-nowrap ${color}`}>
      {priority}
    </span>
  );
}

export function OriginTag({ isDemo, isSimulation }: { isDemo?: boolean; isSimulation?: boolean }) {
  if (isSimulation) {
    return (
      <span className="font-mono text-[11px] font-medium text-blue-400 border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 rounded whitespace-nowrap">
        SIMULATION
      </span>
    );
  }
  if (isDemo) {
    return (
      <span className="font-mono text-[11px] font-medium text-amber-300 border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 rounded whitespace-nowrap">
        DEMO
      </span>
    );
  }
  return null;
}

export function QueuePauseLabel({ isPaused }: { isPaused: boolean }) {
  return isPaused ? (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      <span>Paused</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
      <span>Active</span>
    </span>
  );
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return iso;
  }
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}
