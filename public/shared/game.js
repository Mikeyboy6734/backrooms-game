// =============================================================
//  game.js — the game "brain". Runs on the Node server for
//  multiplayer, or inside the browser for SOLO mode.
//  It never touches the network directly: each player gets a
//  send(obj) function and we call onMessage(id, obj).
// =============================================================
import {
  generateMap, mulberry32, CELL, findPath, bfsDist, segBlocked,
} from './map.js';
import { levelOf, NUM_LEVELS } from './levels.js';

// how hard the room is (chosen by whoever creates the room)
export const DIFFICULTY = {
  easy: { lives: 6, perPlayer: 2, speed: 0.8, sight: 0.75, delay: 20, maxEnt: 1, reach: 0.95, respawn: 8 },
  normal: { lives: 3, perPlayer: 2, speed: 1.0, sight: 1.0, delay: 0, maxEnt: 3, reach: 1.05, respawn: 10 },
  hard: { lives: 2, perPlayer: 1, speed: 1.12, sight: 1.15, delay: -8, maxEnt: 3, reach: 1.1, respawn: 12 },
  nightmare: { lives: 1, perPlayer: 1, speed: 1.25, sight: 1.3, delay: -12, maxEnt: 4, reach: 1.15, respawn: 15 },
};
const COLORS = ['#ff5050', '#4fa3ff', '#5dff7a', '#ffd23f', '#d26bff', '#ff9a3c', '#3fffe6', '#ff6fc3'];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const r2 = (v) => Math.round(v * 100) / 100;

export class GameRoom {
  constructor(code = 'SOLO', opts = {}) {
    this.code = code;
    this.maxPlayers = opts.maxPlayers || 8;
    this.players = new Map();
    this.nextId = 1;
    this.time = 0;
    this.round = 0;
    // which level of the backrooms we're on (escape = go deeper). loop = how many times we went all the way round
    this.lvl = clamp(Math.floor(num(opts.startLevel, 0)), 0, NUM_LEVELS - 1);
    this.diff = DIFFICULTY[opts.difficulty] ? opts.difficulty : 'normal';
    this.D = DIFFICULTY[this.diff];
    this.loop = 0;
    this.rng = mulberry32((Math.random() * 4294967296) >>> 0);
    this.newLevel(true);
  }

  get size() { return this.players.size; }

  // ---------------------------------------------------------
  newLevel(first = false, deeper = false) {
    this.round++;
    if (deeper) {
      this.lvl++;
      if (this.lvl >= NUM_LEVELS) { this.lvl = 0; this.loop++; }
    }
    const L = levelOf(this.lvl);
    this.levelDef = L;
    const n = Math.max(1, this.players.size);
    this.mapSize = Math.max(20, Math.min(46, 30 + (n - 1) * 3 + L.play.sizeAdd));
    this.need = n >= 6 ? 5 : n >= 3 ? 4 : 3;
    this.seed = Math.floor(this.rng() * 2147483647);
    this.map = generateMap(this.seed, this.mapSize, this.need, this.lvl);
    this.items = new Map();
    for (const it of this.map.items) this.items.set(it.id, { ...it });
    this.nextItemId = this.map.nextItemId;
    this.respawnQueue = [];
    this.fuses = 0;
    this.lives = this.D.lives + n * this.D.perPlayer;
    this.exitOpen = false;
    this.state = 'playing';
    this.stateTimer = 0;
    this.entities = [];
    this.entitySpawnAt = this.time + Math.max(10, L.play.entDelay - this.loop * 5 + this.D.delay);
    this.entSpeed = L.play.entSpeed * (1 + 0.08 * this.loop) * this.D.speed;
    let i = 0;
    for (const p of this.players.values()) {
      this.resetPlayer(p, i++);
    }
    if (!first) {
      for (const p of this.players.values()) p.send({ t: 'level', ...this.levelInfo(), spawn: { x: p.x, z: p.z } });
    }
  }

  levelInfo() {
    return {
      seed: this.seed, size: this.mapSize, round: this.round, lvl: this.lvl, loop: this.loop,
      items: [...this.items.values()].map(it => ({ id: it.id, type: it.type, x: r2(it.x), z: r2(it.z) })),
      fuses: this.fuses, need: this.need, lives: this.lives, exitOpen: this.exitOpen, state: this.state, diff: this.diff,
    };
  }

  spawnPos(index) {
    const s = this.map.spawn;
    const a = index * 2.399; // golden angle spiral
    const rad = index === 0 ? 0 : 0.6 + 0.25 * Math.sqrt(index);
    return { x: (s.x + 0.5) * CELL + Math.cos(a) * rad, z: (s.y + 0.5) * CELL + Math.sin(a) * rad };
  }

  resetPlayer(p, index) {
    const sp = this.spawnPos(index);
    p.x = sp.x; p.z = sp.z; p.y = 0; p.yaw = 0; p.pitch = 0;
    p.alive = true; p.escaped = false; p.respawnAt = 0;
    p.flags = 0; p.light = 1; p.sanity = 100;
  }

  publicPlayer(p) {
    return { id: p.id, name: p.name, color: p.color, alive: p.alive, escaped: p.escaped };
  }

  broadcast(msg, exceptId = -1) {
    for (const p of this.players.values()) if (p.id !== exceptId) p.send(msg);
  }

  sys(msg) { this.broadcast({ t: 'sys', msg }); }

  // ---------------------------------------------------------
  addPlayer(send, join) {
    if (this.players.size >= this.maxPlayers) { send({ t: 'full' }); return -1; }
    const id = this.nextId++;
    let name = String(join?.name || 'Wanderer').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || 'Wanderer';
    let color = String(join?.color || '');
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) color = COLORS[(id - 1) % COLORS.length];
    const p = { id, name, color, send, lastSeen: this.time };
    this.resetPlayer(p, this.players.size);
    // joined mid-level → start alive at spawn
    this.players.set(id, p);
    send({
      t: 'welcome', id, room: this.code, ...this.levelInfo(), spawn: { x: p.x, z: p.z },
      players: [...this.players.values()].map(q => this.publicPlayer(q)),
    });
    this.broadcast({ t: 'pj', p: this.publicPlayer(p) }, id);
    this.sys(`${name} noclipped into the level`);
    return id;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    this.broadcast({ t: 'pl', id });
    this.sys(`${p.name} lost connection to reality`);
  }

  onMessage(id, msg) {
    const p = this.players.get(id);
    if (!p || !msg || typeof msg !== 'object') return;
    p.lastSeen = this.time;
    switch (msg.t) {
      case 's': {
        if (!p.alive || p.escaped) return;
        const lim = this.mapSize * CELL;
        p.x = clamp(num(msg.x, p.x), 0, lim);
        p.z = clamp(num(msg.z, p.z), 0, lim);
        p.y = clamp(num(msg.y, 0), -1, 3);
        p.yaw = num(msg.yw, 0);
        p.pitch = clamp(num(msg.pt, 0), -1.6, 1.6);
        p.flags = num(msg.f, 0) & 39; // 1 flash, 2 crouch, 4 sprint, 32 in VR
        p.light = clamp(num(msg.l, 1), 0, 2);
        p.sanity = clamp(num(msg.san, 100), 0, 100);
        break;
      }
      case 'pick': {
        const it = this.items.get(msg.id);
        if (!it || !p.alive || p.escaped || this.state !== 'playing') return;
        if (Math.hypot(it.x - p.x, it.z - p.z) > 2.6) return;
        this.items.delete(it.id);
        this.broadcast({ t: 'take', id: it.id, by: p.id, type: it.type });
        if (it.type === 'fuse') {
          this.fuses++;
          this.sys(`${p.name} found a FUSE (${Math.min(this.fuses, this.need)}/${this.need})`);
          this.broadcast({ t: 'team', fuses: this.fuses, need: this.need, lives: this.lives });
          if (this.fuses >= this.need && !this.exitOpen) {
            this.exitOpen = true;
            this.broadcast({ t: 'exit' });
          }
        } else {
          this.respawnQueue.push({ at: this.time + 70, type: it.type });
        }
        break;
      }
      case 'esc': {
        if (!this.exitOpen || !p.alive || p.escaped) return;
        const e = this.map.exit;
        if (Math.hypot(e.px - p.x, e.pz - p.z) > 3.2) return;
        p.escaped = true;
        this.broadcast({ t: 'esc', id: p.id });
        this.sys(`${p.name} ESCAPED through the exit!`);
        break;
      }
      case 'chat': {
        const text = String(msg.msg || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 160);
        if (!text) return;
        this.broadcast({ t: 'chat', id: p.id, name: p.name, color: p.color, msg: text });
        break;
      }
      case 'ping':
        p.send({ t: 'pong', ts: msg.ts });
        break;
    }
  }

  // ---------------------------------------------------------
  tick(dt) {
    dt = Math.min(dt, 0.25);
    this.time += dt;

    if (this.state !== 'playing') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) this.newLevel(false, this.state === 'won');
      this.sendSnapshot();
      return;
    }

    // entities appear after a grace period
    if (this.players.size > 0 && this.time >= this.entitySpawnAt) {
      const want = Math.min(this.D.maxEnt, 1 + Math.floor((this.players.size - 1) / 2) + (this.diff === 'nightmare' ? 1 : 0));
      while (this.entities.length < want) this.entities.push(this.makeEntity());
    }
    for (let i = 0; i < this.entities.length; i++) this.updateEntity(this.entities[i], i, dt);

    // respawns
    for (const p of this.players.values()) {
      if (!p.alive && !p.escaped && p.respawnAt > 0 && this.time >= p.respawnAt) {
        this.resetPlayer(p, Math.floor(this.rng() * 4));
        this.broadcast({ t: 'respawn', id: p.id, x: p.x, z: p.z });
      }
    }
    // supplies come back over time
    for (let i = this.respawnQueue.length - 1; i >= 0; i--) {
      const r = this.respawnQueue[i];
      if (this.time >= r.at) {
        this.respawnQueue.splice(i, 1);
        const it = this.randomItem(r.type);
        if (it) { this.items.set(it.id, it); this.broadcast({ t: 'item', item: { id: it.id, type: it.type, x: r2(it.x), z: r2(it.z) } }); }
      }
    }

    // round over?
    if (this.players.size > 0) {
      let inLevel = 0, pending = 0, escaped = 0;
      for (const p of this.players.values()) {
        if (p.escaped) escaped++;
        else if (p.alive) inLevel++;
        else if (p.respawnAt > 0 && this.lives > 0) pending++;
      }
      if (inLevel === 0 && pending === 0) {
        this.state = escaped > 0 ? 'won' : 'lost';
        this.stateTimer = 9;
        this.broadcast({ t: 'round', result: this.state, next: 9, nextLvl: this.state === 'won' ? (this.lvl + 1) % NUM_LEVELS : this.lvl });
      }
    }
    this.sendSnapshot();
  }

  sendSnapshot() {
    if (!this.players.size) return;
    const ps = [];
    for (const p of this.players.values()) {
      let f = p.flags & 39;
      if (!p.alive) f |= 8;
      if (p.escaped) f |= 16;
      ps.push([p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), r2(p.pitch), f]);
    }
    const en = this.entities.map(e => [r2(e.x), r2(e.z), r2(e.yaw), e.vanish > 0 ? 3 : e.mode === 'chase' ? 1 : e.mode === 'search' ? 2 : 0]);
    this.broadcast({ t: 'snap', ps, en, tm: r2(this.time) });
  }

  // ---------------------------------------------------------
  randomItem(type) {
    const m = this.map;
    for (let t = 0; t < 200; t++) {
      const cx = Math.floor(this.rng() * m.w), cy = Math.floor(this.rng() * m.h);
      const x = (cx + 0.5) * CELL + (this.rng() - 0.5) * 1.6, z = (cy + 0.5) * CELL + (this.rng() - 0.5) * 1.6;
      let near = false;
      for (const p of this.players.values()) if (Math.hypot(p.x - x, p.z - z) < 14) near = true;
      if (near) continue;
      return { id: this.nextItemId++, type, x, z };
    }
    return null;
  }

  farCell(minCells = 9) {
    const m = this.map;
    const src = [];
    for (const p of this.players.values()) {
      if (p.alive && !p.escaped) src.push(Math.floor(p.z / CELL) * m.w + Math.floor(p.x / CELL));
    }
    if (!src.length) src.push(m.spawn.y * m.w + m.spawn.x);
    const d = bfsDist(m, src);
    let maxD = 0;
    for (let i = 0; i < d.length; i++) if (d[i] > maxD) maxD = d[i];
    const need = Math.min(minCells, Math.floor(maxD * 0.7));
    const cands = [];
    for (let i = 0; i < d.length; i++) if (d[i] >= need) cands.push(i);
    return cands[Math.floor(this.rng() * cands.length)] ?? 0;
  }

  makeEntity() {
    const c = this.farCell(10);
    const m = this.map;
    return {
      x: ((c % m.w) + 0.5) * CELL, z: (Math.floor(c / m.w) + 0.5) * CELL, yaw: 0,
      mode: 'wander', goal: null, path: null, pathKey: -1, repath: 0,
      target: -1, lostT: 0, searchT: 0, pause: 0, vanish: 0, lastSeeIdx: -1,
    };
  }

  updateEntity(e, idx, dt) {
    const m = this.map;
    if (e.vanish > 0) {
      e.vanish -= dt;
      if (e.vanish <= 0) {
        const c = this.farCell(10);
        e.x = ((c % m.w) + 0.5) * CELL; e.z = (Math.floor(c / m.w) + 0.5) * CELL;
        e.mode = 'wander'; e.goal = null; e.path = null; e.pause = 2;
      }
      return;
    }
    const speedMul = (1 + 0.06 * this.fuses) * (this.entSpeed || 1);

    // --- perception ---
    let best = null, bestD = 1e9, how = 0;
    for (const p of this.players.values()) {
      if (!p.alive || p.escaped) continue;
      const d = Math.hypot(p.x - e.x, p.z - e.z);
      const flash = p.flags & 1, crouch = p.flags & 2, sprint = p.flags & 4;
      let range = 15 * this.D.sight;
      if (crouch) range *= 0.55;
      if (sprint) range *= 1.45;
      if (flash) range *= 1.3;
      if (p.sanity < 25) range *= 1.3;
      if (p.light < 0.25 && !flash) range *= 0.55;
      if (d < range && !segBlocked(m, e.x, e.z, p.x, p.z)) {
        if (how < 2 || d < bestD) { best = p; bestD = d; how = 2; }
      } else if (how < 2 && sprint && d < 11) {
        if (d < bestD) { best = p; bestD = d; how = 1; }
      }
    }

    if (how === 2) {
      if (e.mode !== 'chase' || e.target !== best.id) this.broadcast({ t: 'spot', e: idx, id: best.id });
      e.mode = 'chase'; e.target = best.id; e.goal = { x: best.x, z: best.z }; e.lostT = 0; e.pause = 0;
    } else if (e.mode === 'chase') {
      e.lostT += dt;
      const t = this.players.get(e.target);
      if (t && t.alive && !t.escaped && e.lostT < 1.6) e.goal = { x: t.x, z: t.z }; // "smells" you for a moment
      if (e.lostT >= 1.6 || !t || !t.alive || t.escaped) { e.mode = 'search'; e.searchT = 7; }
    } else if (how === 1) {
      e.mode = 'search'; e.goal = { x: best.x, z: best.z }; e.searchT = 7;
    }

    // --- decide where to walk ---
    let speed = 1.7;
    if (e.mode === 'chase') speed = 4.5;
    else if (e.mode === 'search') {
      speed = 3.0;
      if (!e.goal || Math.hypot(e.goal.x - e.x, e.goal.z - e.z) < 0.8) {
        e.searchT -= dt;
        if (e.searchT <= 0) { e.mode = 'wander'; e.goal = null; e.pause = 1.5; }
      }
    }
    if (e.mode === 'wander') {
      if (e.pause > 0) { e.pause -= dt; return; }
      if (!e.goal || Math.hypot(e.goal.x - e.x, e.goal.z - e.z) < 0.6) {
        if (e.goal) { e.pause = 0.8 + this.rng() * 2.5; e.goal = null; return; }
        // wander toward somewhere a bit random, leaning toward players
        const ecx = Math.floor(e.x / CELL), ecy = Math.floor(e.z / CELL);
        let tx = ecx + Math.floor((this.rng() - 0.5) * 16), ty = ecy + Math.floor((this.rng() - 0.5) * 16);
        if (this.rng() < 0.35) {
          const alive = [...this.players.values()].filter(p => p.alive && !p.escaped);
          if (alive.length) {
            const p = alive[Math.floor(this.rng() * alive.length)];
            tx = Math.floor(p.x / CELL) + Math.floor((this.rng() - 0.5) * 6);
            ty = Math.floor(p.z / CELL) + Math.floor((this.rng() - 0.5) * 6);
          }
        }
        tx = clamp(tx, 0, m.w - 1); ty = clamp(ty, 0, m.h - 1);
        e.goal = { x: (tx + 0.5) * CELL, z: (ty + 0.5) * CELL };
      }
    }
    if (e.goal) this.moveEntity(e, e.goal.x, e.goal.z, speed * speedMul, dt, e.mode === 'chase' && how === 2);

    // --- catch ---
    for (const p of this.players.values()) {
      if (!p.alive || p.escaped) continue;
      if (Math.hypot(p.x - e.x, p.z - e.z) < this.D.reach) {
        p.alive = false;
        this.lives = Math.max(0, this.lives - 1);
        p.respawnAt = this.lives > 0 ? this.time + this.D.respawn : 0;
        this.broadcast({ t: 'caught', id: p.id, lives: this.lives, respawn: this.lives > 0 ? this.D.respawn : -1 });
        this.sys(`${p.name} was taken by the entity...`);
        e.vanish = 3.5; e.mode = 'wander'; e.goal = null;
        break;
      }
    }
  }

  moveEntity(e, gx, gz, speed, dt, direct) {
    const m = this.map;
    const ecx = Math.floor(e.x / CELL), ecy = Math.floor(e.z / CELL);
    const tcx = Math.floor(gx / CELL), tcy = Math.floor(gz / CELL);
    let wx = gx, wz = gz;
    if (!direct && (ecx !== tcx || ecy !== tcy)) {
      const key = tcy * m.w + tcx;
      e.repath -= dt;
      if (!e.path || e.repath <= 0 || e.pathKey !== key) {
        e.path = findPath(m, ecx, ecy, tcx, tcy);
        e.pathKey = key; e.repath = 0.6;
      }
      if (e.path && e.path.length > 1) {
        const here = ecy * m.w + ecx;
        let i = e.path.indexOf(here);
        if (i < 0) { e.path = findPath(m, ecx, ecy, tcx, tcy); i = 0; }
        const next = e.path && e.path[i + 1];
        if (next !== undefined) {
          const nx = next % m.w, ny = Math.floor(next / m.w);
          wx = (nx + 0.5) * CELL; wz = (ny + 0.5) * CELL;
          // if we're far off the line through the doorway, go back to the cell middle first
          const cxw = (ecx + 0.5) * CELL, czw = (ecy + 0.5) * CELL;
          const offAxis = nx !== ecx ? Math.abs(e.z - czw) : Math.abs(e.x - cxw);
          if (offAxis > 0.9) { wx = cxw; wz = czw; }
        }
      }
    }
    const dx = wx - e.x, dz = wz - e.z, d = Math.hypot(dx, dz);
    if (d > 0.01) {
      const step = Math.min(d, speed * dt);
      e.x += (dx / d) * step; e.z += (dz / d) * step;
      const want = Math.atan2(dx, dz);
      let diff = want - e.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      e.yaw += diff * Math.min(1, dt * 8);
    }
  }
}
