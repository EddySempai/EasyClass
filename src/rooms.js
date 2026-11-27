import { WebSocketServer, WebSocket } from 'ws';
import { clamp, normalizeRotation } from '../public/shared/tv-math.js';

const DEFAULT_ROOM_ID = 'mama';
const MAX_BACKPRESSURE_BYTES = 512 * 1024;
const MAX_STROKES = 200;
export const WS_CLOSE_REPLACED = 4001;
export const WS_CLOSE_ROOM_CLOSED = 4002;

export function normalizeRoomId(raw) {
  const cleaned = String(raw || DEFAULT_ROOM_ID)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24);
  return cleaned || DEFAULT_ROOM_ID;
}

export function createDefaultState() {
  return {
    rotation: 0,
    mirror: false,
    fitMode: 'cover',
    zoom: 1,
    digitalZoom: 1,
    panX: 0,
    panY: 0,
    frozen: false,
    blank: false,
    filter: 'normal',
    streamMode: 'auto',
    tvAspect: 16 / 9,
  };
}

function sanitizeStatePatch(patch = {}) {
  const next = {};
  if ('rotation' in patch) next.rotation = normalizeRotation(patch.rotation);
  if ('mirror' in patch) next.mirror = Boolean(patch.mirror);
  if ('fitMode' in patch && (patch.fitMode === 'cover' || patch.fitMode === 'contain')) {
    next.fitMode = patch.fitMode;
  }
  if ('zoom' in patch) next.zoom = clamp(Number(patch.zoom) || 1, 1, 6);
  if ('digitalZoom' in patch) next.digitalZoom = clamp(Number(patch.digitalZoom) || 1, 1, 6);
  if ('panX' in patch) next.panX = clamp(Number(patch.panX) || 0, -1, 1);
  if ('panY' in patch) next.panY = clamp(Number(patch.panY) || 0, -1, 1);
  if ('frozen' in patch) next.frozen = Boolean(patch.frozen);
  if ('blank' in patch) next.blank = Boolean(patch.blank);
  if ('filter' in patch && ['normal', 'whiteboard', 'high-contrast'].includes(patch.filter)) {
    next.filter = patch.filter;
  }
  if ('streamMode' in patch && ['auto', 'webrtc', 'universal'].includes(patch.streamMode)) {
    next.streamMode = patch.streamMode;
  }
  if ('tvAspect' in patch) {
    const val = Number(patch.tvAspect);
    if (Number.isFinite(val) && val >= 0.4 && val <= 4.0) {
      next.tvAspect = val;
    }
  }
  return next;
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export class RoomHub {
  constructor() {
    this.rooms = new Map();
    this.viewerSeq = 0;
  }

  getOrCreateRoom(roomId) {
    const id = normalizeRoomId(roomId);
    let room = this.rooms.get(id);
    if (!room) {
      room = {
        id,
        broadcaster: null,
        viewers: new Map(), // viewerId -> { ws, id, aspect }
        state: createDefaultState(),
        strokes: [],
        lastUniversalFrame: null,
      };
      this.rooms.set(id, room);
    }
    return room;
  }

  getSummary() {
    const summary = [];
    for (const room of this.rooms.values()) {
      const hasBroadcaster = Boolean(room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN);
      const viewerCount = room.viewers.size;
      if (!hasBroadcaster && viewerCount === 0) continue;
      summary.push({
        id: room.id,
        hasBroadcaster,
        viewerCount,
      });
    }
    return summary;
  }

  closeRoom(roomId) {
    const id = normalizeRoomId(roomId);
    const room = this.rooms.get(id);
    if (!room) return false;

    const broadcaster = room.broadcaster;
    const viewers = Array.from(room.viewers.values());
    room.broadcaster = null;
    room.viewers.clear();
    room.lastUniversalFrame = null;
    this.rooms.delete(id);

    if (broadcaster && broadcaster.readyState === WebSocket.OPEN) {
      sendJson(broadcaster, { type: 'room-closed', room: id });
      broadcaster.close(WS_CLOSE_ROOM_CLOSED, 'Room closed');
    }
    for (const v of viewers) {
      if (v.ws && v.ws.readyState === WebSocket.OPEN) {
        sendJson(v.ws, { type: 'room-closed', room: id });
        v.ws.close(WS_CLOSE_ROOM_CLOSED, 'Room closed');
      }
    }
    return true;
  }

  attachWebSocketServer(server) {
    const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });

    wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const role = url.searchParams.get('role') === 'broadcaster' ? 'broadcaster' : 'viewer';
      const roomId = normalizeRoomId(url.searchParams.get('room'));
      const room = this.getOrCreateRoom(roomId);

      ws.isAlive = true;
      ws.on('pong', () => {
        ws.isAlive = true;
      });

      let viewerId = null;

      if (role === 'broadcaster') {
        if (room.broadcaster && room.broadcaster !== ws && room.broadcaster.readyState === WebSocket.OPEN) {
          sendJson(room.broadcaster, { type: 'replaced' });
          room.broadcaster.close(WS_CLOSE_REPLACED, 'Replaced by newer broadcaster');
        }
        room.broadcaster = ws;
        room.lastUniversalFrame = null;

        sendJson(ws, {
          type: 'welcome',
          role: 'broadcaster',
          room: room.id,
          state: room.state,
          viewerCount: room.viewers.size,
          viewers: Array.from(room.viewers.keys()),
        });

        for (const v of room.viewers.values()) {
          sendJson(v.ws, {
            type: 'broadcaster-online',
            state: room.state,
            strokes: room.strokes,
          });
        }
      } else {
        viewerId = `tv-${++this.viewerSeq}`;
        room.viewers.set(viewerId, { ws, id: viewerId, aspect: 16 / 9 });

        sendJson(ws, {
          type: 'welcome',
          role: 'viewer',
          room: room.id,
          viewerId,
          hasBroadcaster: Boolean(room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN),
          state: room.state,
          strokes: room.strokes,
        });

        if (room.lastUniversalFrame && room.state.frozen) {
          ws.send(room.lastUniversalFrame, { binary: true });
        }

        if (room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN) {
          sendJson(room.broadcaster, {
            type: 'viewer-joined',
            viewerId,
            viewerCount: room.viewers.size,
          });
        }
      }

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          if (role !== 'broadcaster' || room.broadcaster !== ws) return;
          room.lastUniversalFrame = data;
          for (const v of room.viewers.values()) {
            if (v.ws.readyState === WebSocket.OPEN && v.ws.bufferedAmount < MAX_BACKPRESSURE_BYTES) {
              v.ws.send(data, { binary: true });
            }
          }
          return;
        }

        let msg;
        try {
          msg = JSON.parse(data.toString('utf8'));
        } catch {
          return;
        }
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'ping') {
          sendJson(ws, { type: 'pong', t: msg.t || Date.now() });
          return;
        }

        if (role === 'broadcaster') {
          if (room.broadcaster !== ws) return;
          this.#handleBroadcasterMessage(room, msg);
        } else {
          this.#handleViewerMessage(room, viewerId, msg);
        }
      });

      ws.on('close', () => {
        if (role === 'broadcaster') {
          if (room.broadcaster === ws) {
            room.broadcaster = null;
            room.lastUniversalFrame = null;
            for (const v of room.viewers.values()) {
              sendJson(v.ws, { type: 'broadcaster-offline' });
            }
          }
        } else if (viewerId) {
          room.viewers.delete(viewerId);
          if (room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN) {
            sendJson(room.broadcaster, {
              type: 'viewer-left',
              viewerId,
              viewerCount: room.viewers.size,
            });
          }
        }

        if (!room.broadcaster && room.viewers.size === 0) {
          this.rooms.delete(room.id);
        }
      });
    });

    const interval = setInterval(() => {
      for (const client of wss.clients) {
        if (client.isAlive === false) {
          client.terminate();
          continue;
        }
        client.isAlive = false;
        client.ping();
      }
    }, 8000);
    interval.unref?.();

    wss.on('close', () => clearInterval(interval));
    return wss;
  }

  #handleBroadcasterMessage(room, msg) {
    switch (msg.type) {
      case 'close-room': {
        this.closeRoom(room.id);
        break;
      }
      case 'state-patch': {
        const clean = sanitizeStatePatch(msg.patch);
        Object.assign(room.state, clean);
        for (const v of room.viewers.values()) {
          sendJson(v.ws, { type: 'state-update', state: room.state });
        }
        break;
      }
      case 'webrtc-offer':
      case 'webrtc-ice': {
        const target = room.viewers.get(msg.viewerId);
        if (target) {
          sendJson(target.ws, msg);
        }
        break;
      }
      case 'laser': {
        for (const v of room.viewers.values()) {
          sendJson(v.ws, {
            type: 'laser',
            active: Boolean(msg.active),
            x: clamp(Number(msg.x) || 0, 0, 1),
            y: clamp(Number(msg.y) || 0, 0, 1),
          });
        }
        break;
      }
      case 'draw-stroke': {
        if (!msg.stroke || !Array.isArray(msg.stroke.points)) return;
        const stroke = {
          id: String(msg.stroke.id || Date.now()),
          color: typeof msg.stroke.color === 'string' ? msg.stroke.color.slice(0, 24) : '#ff3b30',
          width: clamp(Number(msg.stroke.width) || 0.005, 0.001, 0.04),
          points: msg.stroke.points.slice(0, 600).map((p) => ({
            x: clamp(Number(p.x) || 0, 0, 1),
            y: clamp(Number(p.y) || 0, 0, 1),
          })),
        };
        const existingIdx = room.strokes.findIndex((s) => s.id === stroke.id);
        if (existingIdx >= 0) {
          room.strokes[existingIdx] = stroke;
        } else {
          room.strokes.push(stroke);
          if (room.strokes.length > MAX_STROKES) room.strokes.shift();
        }
        for (const v of room.viewers.values()) {
          sendJson(v.ws, { type: 'draw-stroke', stroke });
        }
        break;
      }
      case 'draw-undo': {
        room.strokes.pop();
        for (const v of room.viewers.values()) {
          sendJson(v.ws, { type: 'draw-sync', strokes: room.strokes });
        }
        break;
      }
      case 'draw-clear': {
        room.strokes = [];
        for (const v of room.viewers.values()) {
          sendJson(v.ws, { type: 'draw-sync', strokes: [] });
        }
        break;
      }
    }
  }

  #handleViewerMessage(room, viewerId, msg) {
    switch (msg.type) {
      case 'webrtc-answer':
      case 'webrtc-ice':
      case 'request-fallback':
      case 'request-offer': {
        if (room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN) {
          sendJson(room.broadcaster, { ...msg, viewerId });
        }
        break;
      }
      case 'viewer-meta': {
        const v = room.viewers.get(viewerId);
        const aspect = Number(msg.aspect);
        if (v && Number.isFinite(aspect) && aspect >= 0.4 && aspect <= 4.0) {
          v.aspect = aspect;
          room.state.tvAspect = aspect;
          if (room.broadcaster && room.broadcaster.readyState === WebSocket.OPEN) {
            sendJson(room.broadcaster, { type: 'state-update', state: room.state });
          }
        }
        break;
      }
    }
  }
}
