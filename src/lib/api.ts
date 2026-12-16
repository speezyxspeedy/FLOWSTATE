import { useEffect, useRef, useState } from 'react';
import type { WsEventMessage } from '../types';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      body = await res.json();
    } catch {
      // Non-JSON error
    }
    throw new ApiError(
      res.status,
      body.error?.code || 'HTTP_ERROR',
      body.error?.message || `Request failed (${res.status})`,
      body.error?.details
    );
  }

  return res.json() as Promise<T>;
}

export type ConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'disconnected';

export function useFlowstateSocket(onEvent: (msg: WsEventMessage) => void) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [lastEventType, setLastEventType] = useState<string | null>(null);
  const [eventCount, setEventCount] = useState(0);

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        attempt = 0;
        setConnectionState('connected');
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as WsEventMessage;
          if (msg.type === 'pong' || msg.type === 'connection:ack') {
            return;
          }
          // Enforce monotonic sequence ordering
          if (typeof msg.seq === 'number' && msg.seq <= lastSeqRef.current) {
            return;
          }
          if (typeof msg.seq === 'number') {
            lastSeqRef.current = msg.seq;
          }
          setLastEventAt(Date.now());
          setLastEventType(msg.type);
          setEventCount((c) => c + 1);
          onEventRef.current(msg);
        } catch {
          // Ignore invalid JSON frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnectionState('reconnecting');
        attempt += 1;
        const backoff = Math.min(5000, 500 * Math.pow(1.5, Math.min(attempt, 6)));
        reconnectTimer = window.setTimeout(connect, backoff);
      };

      ws.onerror = () => {
        setConnectionState('reconnecting');
      };
    };

    connect();

    const pingInterval = window.setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 20000);

    return () => {
      disposed = true;
      window.clearInterval(pingInterval);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  return {
    connectionState,
    lastEventAt,
    lastEventType,
    eventCount,
  };
}
