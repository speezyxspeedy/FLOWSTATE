import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';

export interface WsBroadcastMessage {
  seq: number;
  type: string;
  workspaceId: string;
  timestamp: string;
  payload: unknown;
}

class RealtimeBus {
  private wss: WebSocketServer | null = null;
  private seq = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private listeners = new Set<(msg: WsBroadcastMessage) => void>();

  attach(server: Server): void {
    if (this.wss) {
      return;
    }

    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (socket: WebSocket) => {
      (socket as WebSocket & { isAlive?: boolean }).isAlive = true;

      socket.on('pong', () => {
        (socket as WebSocket & { isAlive?: boolean }).isAlive = true;
      });

      // Send initial connection ack with current sequence cursor
      const hello: WsBroadcastMessage = {
        seq: this.seq,
        type: 'connection:ack',
        workspaceId: '*',
        timestamp: new Date().toISOString(),
        payload: { connected: true, seq: this.seq },
      };
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(hello));
      }

      socket.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as { type?: string };
          if (parsed.type === 'ping' && socket.readyState === WebSocket.OPEN) {
            socket.send(
              JSON.stringify({
                seq: this.seq,
                type: 'pong',
                workspaceId: '*',
                timestamp: new Date().toISOString(),
                payload: {},
              })
            );
          }
        } catch {
          // Ignore malformed client messages
        }
      });
    });

    this.heartbeatTimer = setInterval(() => {
      if (!this.wss) return;
      for (const client of this.wss.clients) {
        const ws = client as WebSocket & { isAlive?: boolean };
        if (ws.isAlive === false) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        if (ws.readyState === WebSocket.OPEN) {
          ws.ping();
        }
      }
    }, 15000);
  }

  subscribe(listener: (msg: WsBroadcastMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(type: string, workspaceId: string, payload: unknown): WsBroadcastMessage {
    this.seq += 1;
    const message: WsBroadcastMessage = {
      seq: this.seq,
      type,
      workspaceId,
      timestamp: new Date().toISOString(),
      payload,
    };

    const serialized = JSON.stringify(message);

    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    }

    for (const listener of this.listeners) {
      try {
        listener(message);
      } catch {
        // Keep bus resilient
      }
    }

    return message;
  }

  getClientCount(): number {
    return this.wss ? this.wss.clients.size : 0;
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }
}

export const realtimeBus = new RealtimeBus();
