#!/usr/bin/env node
'use strict';
/**
 * PenWars — Zero-dependency HTTP + WebSocket (RFC 6455) Multiplayer Relay Server
 * Serves index.html and handles real-time rooms, presence, open-room listing & disconnect notifications.
 *
 * Run:  node server.js
 * Env:  PORT=3000
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// roomCode -> { code, hostSocket, hostId, hostName, arena, count, locked, open, peers: Map<peerId, socket>, updatedAt }
const rooms = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendFrame(socket, text) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  try { socket.write(Buffer.concat([header, payload])); } catch (e) {}
}

function sendJSON(socket, obj) {
  sendFrame(socket, JSON.stringify(obj));
}

function listPublicRooms() {
  const out = [];
  for (const r of rooms.values()) {
    if (r.open && !r.locked) {
      out.push({
        code: r.code,
        arena: r.arena || 'desk',
        count: r.count || r.peers.size || 1,
        hostName: r.hostName || 'Host',
        locked: false
      });
    }
  }
  return out;
}

function cleanupClient(client) {
  if (!client.room) return;
  const r = rooms.get(client.room);
  if (!r) { client.room = null; return; }

  if (client.isHost && r.hostSocket === client.socket) {
    for (const [pid, sock] of r.peers.entries()) {
      if (pid !== client.peerId) sendJSON(sock, { sys: 'host_left', room: r.code });
    }
    rooms.delete(r.code);
  } else if (client.peerId && r.peers.get(client.peerId) === client.socket) {
    r.peers.delete(client.peerId);
    sendJSON(r.hostSocket, { sys: 'peer_left', room: r.code, id: client.peerId });
  }
  client.room = null;
}

function handleMessage(client, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch (e) { return; }
  if (!msg || typeof msg !== 'object') return;

  if (msg.sys === 'list_rooms') {
    sendJSON(client.socket, { sys: 'rooms', rooms: listPublicRooms() });
    return;
  }

  if (msg.sys === 'host') {
    cleanupClient(client);
    const code = String(msg.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    if (!code) return;
    client.room = code;
    client.peerId = String(msg.id || '');
    client.isHost = true;
    const room = {
      code,
      hostSocket: client.socket,
      hostId: client.peerId,
      hostName: String(msg.hostName || 'Host').slice(0, 14),
      arena: String(msg.arena || 'desk'),
      count: 1,
      locked: !!msg.locked,
      open: true,
      peers: new Map([[client.peerId, client.socket]]),
      updatedAt: Date.now()
    };
    rooms.set(code, room);
    return;
  }

  if (msg.sys === 'update_room') {
    const r = rooms.get(client.room);
    if (!r || !client.isHost) return;
    r.arena = String(msg.arena || r.arena);
    r.count = Number(msg.count) || r.peers.size;
    r.locked = !!msg.locked;
    r.open = msg.open !== false;
    r.updatedAt = Date.now();
    return;
  }

  if (msg.sys === 'join') {
    cleanupClient(client);
    const code = String(msg.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    client.room = code;
    client.peerId = String(msg.id || '');
    client.isHost = false;
    const r = rooms.get(code);
    if (r) {
      r.peers.set(client.peerId, client.socket);
      r.updatedAt = Date.now();
    }
    return;
  }

  if (msg.sys === 'leave') {
    cleanupClient(client);
    return;
  }

  if (msg.sys === 'relay') {
    const code = String(msg.room || client.room || '').toUpperCase();
    const r = rooms.get(code);
    if (!r) return;
    // Register guest socket lazily if relay arrives before join
    if (!client.isHost && msg.from && !r.peers.has(msg.from)) {
      r.peers.set(msg.from, client.socket);
      client.room = code;
      client.peerId = msg.from;
    }
    const packet = JSON.stringify({
      t: msg.t, d: msg.d, room: code, from: msg.from, to: msg.to || null, mid: msg.mid
    });
    if (msg.to && r.peers.has(msg.to)) {
      sendFrame(r.peers.get(msg.to), packet);
    } else {
      for (const [pid, sock] of r.peers.entries()) {
        if (pid !== msg.from) sendFrame(sock, packet);
      }
    }
  }
}

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let filePath = path.join(ROOT, cleanUrl === '/' ? 'index.html' : cleanUrl);
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (cleanUrl === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
        return;
      }
      res.writeHead(404); res.end('Not found'); return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.on('upgrade', (req, socket) => {
  const cleanUrl = (req.url || '').split('?')[0];
  if (cleanUrl !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }

  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = { socket, room: null, peerId: null, isHost: false };
  let buf = Buffer.alloc(0);

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2); offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2)); offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + len) return;

      let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buf.subarray(offset, offset + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      buf = buf.subarray(offset + maskLen + len);

      if (opcode === 0x08) { cleanupClient(client); socket.end(); return; } // close
      if (opcode === 0x09) { // ping -> pong
        const pong = Buffer.alloc(2 + payload.length);
        pong[0] = 0x8a; pong[1] = payload.length;
        payload.copy(pong, 2);
        try { socket.write(pong); } catch (e) {}
        continue;
      }
      if (opcode === 0x01) handleMessage(client, payload.toString('utf8'));
    }
  });

  socket.on('close', () => cleanupClient(client));
  socket.on('error', () => cleanupClient(client));
});

server.listen(PORT, () => {
  console.log(`\n  ✏️  PenWars multiplayer server running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  LAN:     http://${net.address}:${PORT}`);
      }
    }
  }
  console.log('');
});
