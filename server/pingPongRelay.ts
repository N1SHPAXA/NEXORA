import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import crypto from 'node:crypto';

interface PongClient {
  ws: WebSocket;
  roomCode: string;
  slot: 1 | 2;
}

interface PongRoom {
  code: string;
  host: WebSocket | null;
  guest: WebSocket | null;
}

const rooms = new Map<string, PongRoom>();

export function setupPingPongRelay(): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws) => {
    const client: PongClient = { ws, roomCode: '', slot: 1 };

    ws.on('message', (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON payload' }));
        }
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: 'Payload must be a JSON object' }));
        }
        return;
      }
      const msg = parsed as Record<string, unknown>;
      const type = String(msg.type || '');
      if (type === 'create') {
        const code = crypto.randomBytes(2).toString('hex').toUpperCase();
        rooms.set(code, { code, host: ws, guest: null });
        client.roomCode = code;
        client.slot = 1;
        ws.send(JSON.stringify({ type: 'created', code, slot: 1 }));
        return;
      }

      if (type === 'join') {
        const code = String(msg.code || '').trim().toUpperCase().slice(0, 8);
        const room = rooms.get(code);
        if (!room || room.guest) {
          ws.send(JSON.stringify({ type: 'error', message: 'Room unavailable or full' }));
          return;
        }
        room.guest = ws;
        client.roomCode = code;
        client.slot = 2;
        ws.send(JSON.stringify({ type: 'joined', code, slot: 2 }));
        if (room.host && room.host.readyState === WebSocket.OPEN) {
          room.host.send(JSON.stringify({ type: 'ready', code }));
        }
        return;
      }

      if (type === 'state' && client.roomCode) {
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const target = client.slot === 1 ? room.guest : room.host;
        if (target && target.readyState === WebSocket.OPEN) {
          target.send(JSON.stringify({ type: 'state', payload: msg.payload }));
        }
      }
    });

    ws.on('close', () => {
      if (!client.roomCode) return;
      const room = rooms.get(client.roomCode);
      if (!room) return;
      const other = client.slot === 1 ? room.guest : room.host;
      if (other && other.readyState === WebSocket.OPEN) {
        other.send(JSON.stringify({ type: 'opponent_left' }));
      }
      rooms.delete(client.roomCode);
    });
  });

  return wss;
}
