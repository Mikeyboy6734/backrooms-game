// =============================================================
//  BACKROOMS: LOST SIGNAL — multiplayer server
//  Zero dependencies! Just run:   node server.js
//  Then open http://localhost:3000 in your browser.
//  VR headsets: use the https address it prints (port 3001) —
//  WebXR only works on secure pages.
// =============================================================
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { GameRoom } from './public/shared/game.js';
import { loadOrMakeCert } from './selfcert.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
// Railway terminates public HTTPS at its edge and forwards traffic to this HTTP
// server. Do not start a second self-signed HTTPS listener in Railway.
const IS_RAILWAY = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_SERVICE_ID);
const HTTPS_PORT = IS_RAILWAY ? 0 : (process.env.HTTPS_PORT === '0' ? 0 : Number(process.env.HTTPS_PORT) || PORT + 1); // local VR headset support
let httpsOn = false;
const TICK_MS = 50; // 20 updates per second
const MAX_FRAME = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
};

// ---------------- static file server ----------------
function onRequest(req, res) {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end(); return; }
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, https: httpsOn ? HTTPS_PORT : 0, rooms: [...rooms.values()].map(r => ({ code: r.code, players: r.size })) }));
    return;
  }
  const file = path.normalize(path.join(PUBLIC, urlPath));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end('nope'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(file).pipe(res);
  });
}
const server = http.createServer(onRequest);

// ---------------- tiny WebSocket implementation (RFC 6455) ----------------
class WSConn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.open = true;
    this.onmessage = null;
    this.onclose = null;
    socket.on('data', (d) => this.onData(d));
    socket.on('close', () => this.handleClose());
    socket.on('error', () => this.handleClose());
    socket.setTimeout(45000, () => this.close(1001));
  }
  onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.open) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (b.length < 10) return;
        const big = b.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME)) { this.close(1009); return; }
        len = Number(big); off = 10;
      }
      if (len > MAX_FRAME) { this.close(1009); return; }
      if (!masked) { this.close(1002); return; } // clients MUST mask
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4);
      const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);

      if (op === 0x8) { this.close(1000); return; }
      if (op === 0x9) { this.sendFrame(0xA, payload); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2 || op === 0x0) {
        if (op !== 0x0) this.frags = [];
        this.frags.push(payload);
        if (this.frags.reduce((a, f) => a + f.length, 0) > MAX_FRAME) { this.close(1009); return; }
        if (fin) {
          const data = Buffer.concat(this.frags).toString('utf8');
          this.frags = [];
          if (this.onmessage) this.onmessage(data);
        }
      }
    }
  }
  sendFrame(op, data) {
    if (!this.open) return;
    const len = data.length;
    let hdr;
    if (len < 126) { hdr = Buffer.from([0x80 | op, len]); }
    else if (len < 65536) { hdr = Buffer.alloc(4); hdr[0] = 0x80 | op; hdr[1] = 126; hdr.writeUInt16BE(len, 2); }
    else { hdr = Buffer.alloc(10); hdr[0] = 0x80 | op; hdr[1] = 127; hdr.writeBigUInt64BE(BigInt(len), 2); }
    // if a client is super laggy, skip packets instead of piling up memory
    if (this.socket.writableLength > 1024 * 1024) return;
    this.socket.write(Buffer.concat([hdr, data]));
  }
  send(str) { this.sendFrame(0x1, Buffer.from(str, 'utf8')); }
  close(code = 1000) {
    if (!this.open) return;
    const p = Buffer.alloc(2); p.writeUInt16BE(code, 0);
    try { this.sendFrame(0x8, p); } catch { /* ignore */ }
    this.open = false;
    this.socket.end();
    this.handleClose();
  }
  handleClose() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    try { this.socket.destroy(); } catch { /* ignore */ }
    if (this.onclose) this.onclose();
  }
}

// ---------------- rooms ----------------
const rooms = new Map();
function cleanCode(c) {
  return (String(c || 'LEVEL0').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12)) || 'LEVEL0';
}

function onUpgrade(req, socket, head) {
  const url = new URL(req.url, 'http://x');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  const ws = new WSConn(socket);
  if (head && head.length) ws.onData(head);

  let room = null, id = -1, msgCount = 0, windowStart = Date.now();
  const send = (obj) => ws.send(JSON.stringify(obj));

  ws.onmessage = (text) => {
    // simple flood protection
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; msgCount = 0; }
    if (++msgCount > 80) return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (!room) {
      if (msg.t !== 'join') return;
      const code = cleanCode(msg.room);
      room = rooms.get(code);
      if (!room) { room = new GameRoom(code, { startLevel: msg.lvl, difficulty: msg.diff }); rooms.set(code, room); console.log(`[room] created ${code} (level ${room.lvl}, ${room.diff})`); }
      id = room.addPlayer(send, msg);
      if (id < 0) { room = null; ws.close(1000); return; }
      console.log(`[room ${code}] + ${msg.name || 'player'} (${room.size} online)`);
      return;
    }
    room.onMessage(id, msg);
  };
  ws.onclose = () => {
    if (room && id >= 0) {
      room.removePlayer(id);
      console.log(`[room ${room.code}] - player ${id} (${room.size} online)`);
      if (room.size === 0) { rooms.delete(room.code); console.log(`[room] closed ${room.code}`); }
    }
    room = null;
  };
}
server.on('upgrade', onUpgrade);

// ---------------- game loop ----------------
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = (now - last) / 1000;
  last = now;
  for (const r of rooms.values()) {
    try { r.tick(dt); } catch (e) { console.error('[tick error]', e); }
  }
}, TICK_MS);

function lanIPs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) out.push(n.address);
  }
  return out;
}

// https copy of the game (same rooms!) so VR headsets can use WebXR
function startHttps(done) {
  if (!HTTPS_PORT) { done(); return; }
  let tls;
  try { tls = loadOrMakeCert(path.join(__dirname, '.cert'), lanIPs()); } catch (e) { console.warn('  (no https for VR:', e.message + ')'); done(); return; }
  const s = https.createServer(tls, onRequest);
  s.on('upgrade', onUpgrade);
  s.on('error', (e) => {
    console.warn(e.code === 'EADDRINUSE' ? `  (VR https port ${HTTPS_PORT} is busy, so VR headsets can't join. Try HTTPS_PORT=4001)` : `  (https error: ${e.message})`);
    done();
  });
  s.listen(HTTPS_PORT, '0.0.0.0', () => { httpsOn = true; done(); });
}

server.listen(PORT, '0.0.0.0', () => startHttps(() => {
  const ips = lanIPs();
  console.log('');
  console.log('  ██████  BACKROOMS: LOST SIGNAL  ██████');
  console.log('');
  console.log(`  Local address:           http://localhost:${PORT}`);
  if (IS_RAILWAY) console.log('  Railway:                 HTTPS is terminated by Railway; clients use WSS on /ws.');
  for (const ip of ips) console.log(`  Friends on same Wi-Fi:   http://${ip}:${PORT}`);
  if (httpsOn) {
    console.log('');
    for (const ip of ips) console.log(`  🥽 VR headsets:          https://${ip}:${HTTPS_PORT}`);
    if (!ips.length) console.log(`  🥽 VR headsets:          https://<this computer's IP>:${HTTPS_PORT}`);
    console.log('     (the headset says "not private" — tap Advanced → Proceed. It\'s your own computer.)');
  }
  console.log('');
  console.log('  (Press Ctrl+C to stop the server)');
  console.log('');
}));
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\n  Port ${PORT} is already in use. Close the other server or run:  PORT=3001 node server.js\n`);
  else console.error(e);
  process.exit(1);
});
