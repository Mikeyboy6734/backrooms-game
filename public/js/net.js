// =============================================================
//  net.js — talks to the server (online) or to a game room
//  running right here in the browser (solo).
// =============================================================
import { GameRoom } from '../shared/game.js';

export class Net {
  constructor() {
    this.handlers = new Map();
    this.ws = null;
    this.mode = null;
    this.connected = false;
    this.onclose = null;
    this.room = null;
    this.timer = null;
    this.localId = -1;
    this.bytesIn = 0;
  }

  on(type, fn) { this.handlers.set(type, fn); }

  dispatch(msg) {
    const h = this.handlers.get(msg.t);
    if (h) {
      try { h(msg); } catch (e) { console.error('handler error', msg.t, e); }
    }
  }

  connect(url) {
    this.close();
    return new Promise((resolve, reject) => {
      let opened = false;
      let ws;
      try { ws = new WebSocket(url); } catch (e) { reject(e); return; }
      const to = setTimeout(() => { if (!opened) { try { ws.close(); } catch { /* */ } reject(new Error('Timed out')); } }, 7000);
      ws.onopen = () => {
        opened = true; clearTimeout(to);
        this.ws = ws; this.mode = 'online'; this.connected = true;
        resolve();
      };
      ws.onerror = () => { if (!opened) { clearTimeout(to); reject(new Error('Could not reach server')); } };
      ws.onclose = () => {
        const was = this.connected && this.ws === ws;
        if (this.ws === ws) { this.connected = false; }
        if (was && this.onclose) this.onclose();
      };
      ws.onmessage = (e) => {
        this.bytesIn += e.data.length;
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        this.dispatch(m);
      };
    });
  }

  startLocal(startLevel = 0, difficulty = 'normal') {
    this.close();
    this.mode = 'solo';
    this.room = new GameRoom('SOLO', { startLevel, difficulty });
    this.connected = true;
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      try { this.room.tick((now - last) / 1000); } catch (e) { console.error(e); }
      last = now;
    }, 50);
  }

  send(obj) {
    if (this.mode === 'online') {
      if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
    } else if (this.mode === 'solo' && this.room) {
      if (obj.t === 'join') {
        this.localId = this.room.addPlayer((m) => queueMicrotask(() => this.dispatch(m)), obj);
      } else {
        this.room.onMessage(this.localId, obj);
      }
    }
  }

  close() {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      try { ws.close(); } catch { /* */ }
    }
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.room = null;
    this.mode = null;
    this.connected = false;
  }
}
