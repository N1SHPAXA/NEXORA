'use strict';

const http = require('node:http');
const { EventEmitter } = require('node:events');

let WebSocketServer = null;
try {
  ({ WebSocketServer } = require('ws'));
} catch {
  WebSocketServer = null;
}

const DEFAULT_PORT = 38425;
const STALE_TIMEOUT_MS = 4500;

function isAllowedOrigin(origin) {
  if (!origin) return true;
  const lower = String(origin).toLowerCase();
  return (
    lower.startsWith('http://127.0.0.1') ||
    lower.startsWith('http://localhost') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('moz-extension://') ||
    lower.startsWith('extension://')
  );
}

function sanitizeBridgePayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const fen = typeof raw.fen === 'string' ? raw.fen.trim().slice(0, 140) : '';
  const platform = typeof raw.platform === 'string' ? raw.platform.trim().slice(0, 32) : 'web';
  const context = typeof raw.context === 'string' ? raw.context.trim().slice(0, 32) : 'analysis';
  const label = typeof raw.label === 'string' ? raw.label.trim().slice(0, 64) : 'Browser Chessboard';
  const orientation = raw.orientation === 'b' ? 'b' : 'w';
  const isLivePvpLocked = Boolean(raw.isLivePvpLocked);
  const fairPlayReason =
    typeof raw.fairPlayReason === 'string' ? raw.fairPlayReason.trim().slice(0, 200) : null;
  const pageTitle = typeof raw.pageTitle === 'string' ? raw.pageTitle.trim().slice(0, 140) : '';
  const pageUrl = typeof raw.pageUrl === 'string' ? raw.pageUrl.trim().slice(0, 240) : '';

  let bounds = null;
  if (raw.bounds && typeof raw.bounds === 'object') {
    const { left, top, width, height } = raw.bounds;
    if (
      typeof left === 'number' &&
      typeof top === 'number' &&
      typeof width === 'number' &&
      typeof height === 'number' &&
      Number.isFinite(left) &&
      Number.isFinite(top) &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width >= 100 &&
      height >= 100
    ) {
      bounds = {
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
      };
    }
  }

  return {
    fen,
    platform,
    context,
    label,
    orientation,
    isLivePvpLocked,
    fairPlayReason,
    pageTitle,
    pageUrl,
    bounds,
    receivedAt: Date.now(),
  };
}

class LocalExtensionBridge extends EventEmitter {
  constructor(port = DEFAULT_PORT) {
    super();
    this.port = port;
    this.httpServer = null;
    this.wss = null;
    this.latestBoard = null;
    this.connectedClients = 0;
    this.started = false;
  }

  start() {
    if (this.started) return;
    this.started = true;

    this.httpServer = http.createServer((req, res) => {
      const origin = req.headers.origin;
      if (!isAllowedOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden origin' }));
        return;
      }

      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && req.url === '/bridge/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            app: 'nexus-brawl-desktop',
            version: '2.3.0',
            hasBoard: Boolean(this.getActiveBoard()),
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/bridge/board') {
        let body = '';
        let aborted = false;
        req.on('data', (chunk) => {
          body += chunk.toString('utf8');
          if (body.length > 16384) {
            aborted = true;
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Payload too large' }));
            req.destroy();
          }
        });
        req.on('end', () => {
          if (aborted) return;
          try {
            const parsed = JSON.parse(body || '{}');
            if (parsed.clear) {
              this.latestBoard = null;
              this.emit('board', null);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
              return;
            }
            const clean = sanitizeBridgePayload(parsed);
            if (!clean) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Invalid bridge payload' }));
              return;
            }
            this.latestBoard = clean;
            this.emit('board', clean);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid JSON' }));
          }
        });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    if (WebSocketServer) {
      this.wss = new WebSocketServer({ server: this.httpServer, path: '/bridge/ws' });
      this.wss.on('connection', (ws, req) => {
        if (!isAllowedOrigin(req.headers.origin)) {
          ws.close(1008, 'Forbidden origin');
          return;
        }
        this.connectedClients += 1;
        this.emit('status', this.getStatus());

        ws.on('message', (buf) => {
          if (buf.length > 16384) return;
          try {
            const msg = JSON.parse(buf.toString('utf8'));
            if (msg.type === 'clear') {
              this.latestBoard = null;
              this.emit('board', null);
              return;
            }
            const clean = sanitizeBridgePayload(msg.payload || msg);
            if (clean) {
              this.latestBoard = clean;
              this.emit('board', clean);
            }
          } catch {
            // ignore malformed frame
          }
        });

        ws.on('close', () => {
          this.connectedClients = Math.max(0, this.connectedClients - 1);
          this.emit('status', this.getStatus());
        });
      });
    }

    this.httpServer.on('error', (err) => {
      console.warn('[BRAWL Bridge] Port unavailable, continuing without extension bridge:', err.message);
    });

    try {
      this.httpServer.listen(this.port, '127.0.0.1');
    } catch {
      // non-fatal
    }
  }

  getActiveBoard() {
    if (!this.latestBoard) return null;
    if (Date.now() - this.latestBoard.receivedAt > STALE_TIMEOUT_MS) {
      this.latestBoard = null;
      return null;
    }
    return this.latestBoard;
  }

  getStatus() {
    const active = this.getActiveBoard();
    return {
      listening: Boolean(this.httpServer && this.httpServer.listening),
      port: this.port,
      wsClients: this.connectedClients,
      extensionActive: Boolean(active),
      platform: active?.platform || null,
      context: active?.context || null,
      isLivePvpLocked: Boolean(active?.isLivePvpLocked),
    };
  }

  stop() {
    this.latestBoard = null;
    if (this.wss) {
      try {
        this.wss.close();
      } catch {
        // ignore
      }
      this.wss = null;
    }
    if (this.httpServer) {
      try {
        this.httpServer.close();
      } catch {
        // ignore
      }
      this.httpServer = null;
    }
    this.started = false;
  }
}

module.exports = { LocalExtensionBridge };
