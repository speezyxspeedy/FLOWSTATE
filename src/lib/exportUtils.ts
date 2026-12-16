import { jsPDF } from 'jspdf';
import type { JobItem } from '../types';

export function downloadBlob(content: string | Blob, filename: string, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportJobsJson(jobs: JobItem[], filename = 'flowstate-jobs.json') {
  downloadBlob(JSON.stringify(jobs, null, 2), filename, 'application/json');
}

export function exportJobsCsv(jobs: JobItem[], filename = 'flowstate-jobs.csv') {
  const headers = [
    'id',
    'name',
    'queue_name',
    'task_type',
    'status',
    'priority',
    'retry_count',
    'max_retries',
    'execution_duration_ms',
    'wait_duration_ms',
    'worker_id',
    'error_type',
    'error_message',
    'is_demo',
    'is_simulation',
    'created_at',
    'completed_at',
  ];

  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows = [
    headers.join(','),
    ...jobs.map((j) =>
      headers.map((h) => escape((j as unknown as Record<string, unknown>)[h])).join(',')
    ),
  ];

  downloadBlob(rows.join('\n'), filename, 'text/csv;charset=utf-8');
}

export interface ReportPayload {
  generatedAt: string;
  workspaceId: string;
  timeRange: { from: string | null; to: string | null };
  executionSummary: {
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
    pendingJobs: number;
    activeJobs: number;
    avgDurationMs: number | null;
    avgWaitMs: number | null;
    throughputPerMin: number;
    failureRate: number;
    retryRate: number;
  };
  queuePerformance: Array<{
    queueName: string;
    total: number;
    completed: number;
    failed: number;
    avgDurationMs: number;
    avgWaitMs: number;
  }>;
  workerPerformance: Array<{
    name: string;
    status: string;
    completed: number;
    failed: number;
  }>;
  failureAnalysis: {
    totalFailures: number;
    overallFailureRate: number;
    errorGroups: Array<{
      errorType: string;
      count: number;
      queues: string[];
      sampleMessage: string;
    }>;
  };
  retryStatistics: {
    totalRetryAttempts: number;
    avgBackoffDelayMs: number;
    retryRatePercent: number;
  };
}

export function exportReportPdf(report: ReportPayload, workspaceName: string) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 48;

  const line = (text: string, size = 10, bold = false, color: [number, number, number] = [30, 41, 59]) => {
    if (y > 760) {
      doc.addPage();
      y = 48;
    }
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const wrapped = doc.splitTextToSize(text, 500);
    doc.text(wrapped, 48, y);
    y += wrapped.length * (size + 4) + 2;
  };

  line('FLOWSTATE — Execution & Queue Intelligence Report', 16, true, [15, 23, 42]);
  line(`Workspace: ${workspaceName} (${report.workspaceId})`, 10, false, [71, 85, 105]);
  line(`Generated: ${new Date(report.generatedAt).toLocaleString()}`, 10, false, [71, 85, 105]);
  y += 10;

  line('1. Execution Summary', 12, true, [15, 23, 42]);
  const s = report.executionSummary;
  line(`Total Jobs: ${s.totalJobs}  |  Completed: ${s.completedJobs}  |  Failed: ${s.failedJobs}  |  Active: ${s.activeJobs}  |  Pending: ${s.pendingJobs}`, 10);
  line(`Failure Rate: ${s.failureRate}%  |  Retry Rate: ${s.retryRate}%  |  Throughput: ${s.throughputPerMin} jobs/min`, 10);
  line(`Avg Execution Duration: ${s.avgDurationMs ?? '—'} ms  |  Avg Queue Wait: ${s.avgWaitMs ?? '—'} ms`, 10);
  y += 8;

  line('2. Retry Statistics', 12, true, [15, 23, 42]);
  line(
    `Total Retry Attempts: ${report.retryStatistics.totalRetryAttempts}  |  Avg Backoff Delay: ${report.retryStatistics.avgBackoffDelayMs} ms  |  Retry Rate: ${report.retryStatistics.retryRatePercent}%`,
    10
  );
  y += 8;

  line('3. Queue Performance', 12, true, [15, 23, 42]);
  if (report.queuePerformance.length === 0) {
    line('No queue execution data recorded.', 10, false, [100, 116, 139]);
  } else {
    for (const q of report.queuePerformance) {
      line(
        `${q.queueName}: total=${q.total}, completed=${q.completed}, failed=${q.failed}, avg_exec=${q.avgDurationMs}ms, avg_wait=${q.avgWaitMs}ms`,
        9.5
      );
    }
  }
  y += 8;

  line('4. Worker Performance', 12, true, [15, 23, 42]);
  if (report.workerPerformance.length === 0) {
    line('No workers registered in workspace.', 10, false, [100, 116, 139]);
  } else {
    for (const w of report.workerPerformance) {
      line(`${w.name} [${w.status}]: completed=${w.completed}, failed=${w.failed}`, 9.5);
    }
  }
  y += 8;

  line('5. Failure Analysis', 12, true, [15, 23, 42]);
  if (report.failureAnalysis.errorGroups.length === 0) {
    line('No failed jobs recorded in this workspace.', 10, false, [22, 163, 74]);
  } else {
    for (const g of report.failureAnalysis.errorGroups) {
      line(`${g.errorType} (${g.count} occurrences) — Queues: ${g.queues.join(', ')}`, 10, true, [185, 28, 28]);
      line(`Sample: ${g.sampleMessage}`, 9, false, [71, 85, 105]);
    }
  }

  doc.save(`flowstate-${report.workspaceId}-report.pdf`);
}
