// =============================================================
//  map.js  —  shared by the Node server AND the browser.
//  Seeded level generator + collision + line-of-sight + lighting
// =============================================================
import { levelOf } from './levels.js';

export const CELL = 4;          // size of one grid cell in meters
export const WALL_H = 2.9;      // default ceiling height (each level has its own: m.H)
export const WALL_T = 0.2;      // wall thickness
export const PILLAR_HALF = 0.3; // pillar half-width
export const BAKE_R = 8;        // light radius used for baked lighting

export const L_NONE = 0, L_ON = 1, L_FLICKER = 2, L_OFF = 3;

// Tiny fast seeded random number generator
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- wall helpers (out of bounds counts as wall) ----------
// wallE(x,y): wall on the EAST side of cell (x,y). x = -1 is the west border.
export function isWallE(m, x, y) {
  if (y < 0 || y >= m.h || x < 0 || x >= m.w - 1) return true;
  return m.wallE[y * m.w + x] === 1;
}
// wallS(x,y): wall on the SOUTH side of cell (x,y). y = -1 is the north border.
export function isWallS(m, x, y) {
  if (x < 0 || x >= m.w || y < 0 || y >= m.h - 1) return true;
  return m.wallS[y * m.w + x] === 1;
}
export function hasPillar(m, cx, cy) {
  if (cx <= 0 || cy <= 0 || cx >= m.w || cy >= m.h) return false;
  return m.pillar[cy * (m.w + 1) + cx] === 1;
}
export function cellOf(v) { return Math.floor(v / CELL); }

// ---------- level generation ----------
export function generateMap(seed, size = 32, fusesNeeded = 3, lvl = 0) {
  const rng = mulberry32(seed);
  const L = levelOf(lvl), G = L.gen;
  const w = size, h = size, N = w * h;
  const wallE = new Uint8Array(N).fill(1);
  const wallS = new Uint8Array(N).fill(1);
  const I = (x, y) => y * w + x;

  // 1) carve a perfect maze (depth-first)
  const seen = new Uint8Array(N);
  const sx0 = Math.floor(rng() * w), sy0 = Math.floor(rng() * h);
  const stack = [I(sx0, sy0)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const c = stack[stack.length - 1];
    const x = c % w, y = (c / w) | 0;
    const opts = [];
    if (x + 1 < w && !seen[c + 1]) opts.push(0);
    if (y + 1 < h && !seen[c + w]) opts.push(1);
    if (x > 0 && !seen[c - 1]) opts.push(2);
    if (y > 0 && !seen[c - w]) opts.push(3);
    if (!opts.length) { stack.pop(); continue; }
    const d = opts[Math.floor(rng() * opts.length)];
    let n;
    if (d === 0) { wallE[c] = 0; n = c + 1; }
    else if (d === 1) { wallS[c] = 0; n = c + w; }
    else if (d === 2) { wallE[c - 1] = 0; n = c - 1; }
    else { wallS[c - w] = 0; n = c - w; }
    seen[n] = 1; stack.push(n);
  }

  // 2) knock out lots of extra walls so it feels like endless open office space
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = I(x, y);
    if (x < w - 1 && wallE[i] && rng() < G.removeP) wallE[i] = 0;
    if (y < h - 1 && wallS[i] && rng() < G.removeP) wallS[i] = 0;
  }

  // 3) big open rooms, some full of pillars
  const pillar = new Uint8Array((w + 1) * (h + 1));
  const nRooms = Math.round((2 + Math.floor(size / 7)) * G.rooms);
  for (let r = 0; r < nRooms; r++) {
    const rw = 3 + Math.floor(rng() * 5), rh = 3 + Math.floor(rng() * 5);
    const rx = 1 + Math.floor(rng() * (w - rw - 2)), ry = 1 + Math.floor(rng() * (h - rh - 2));
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) {
      if (x < rx + rw - 1) wallE[I(x, y)] = 0;
      if (y < ry + rh - 1) wallS[I(x, y)] = 0;
    }
    const style = rng();
    if (style < G.pillarRoomP) {
      const checker = style < G.pillarRoomP / 2;
      for (let cy = ry + 1; cy < ry + rh; cy++) for (let cx = rx + 1; cx < rx + rw; cx++) {
        const ok = checker ? (cx + cy) % 2 === 0 : (cx % 2 === 0 && cy % 2 === 0);
        if (ok) pillar[cy * (w + 1) + cx] = 1;
      }
    }
  }
  // parking-garage style grid of columns everywhere it fits
  if (G.pillarField > 0) {
    for (let cy = 2; cy < h; cy += 2) for (let cx = 2; cx < w; cx += 2) if (rng() < G.pillarField) pillar[cy * (w + 1) + cx] = 1;
  }
  const m = { seed, w, h, wallE, wallS, pillar };
  // pillars must not touch walls
  for (let cy = 0; cy <= h; cy++) for (let cx = 0; cx <= w; cx++) {
    const pi = cy * (w + 1) + cx;
    if (!pillar[pi]) continue;
    if (cx === 0 || cy === 0 || cx === w || cy === h ||
      isWallE(m, cx - 1, cy - 1) || isWallE(m, cx - 1, cy) ||
      isWallS(m, cx - 1, cy - 1) || isWallS(m, cx, cy - 1)) pillar[pi] = 0;
  }

  // 4) ceiling lights: most on, some broken, some flickering, plus dark zones
  const light = new Uint8Array(N);
  const zones = [];
  const nZones = Math.round((2 + Math.floor(size / 9)) * G.zones);
  for (let i = 0; i < nZones; i++) zones.push({ x: rng() * w, y: rng() * h, r: 2.2 + rng() * 3.8 });
  const spawn = { x: w >> 1, y: h >> 1 };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = L_ON;
    const r = rng();
    if (r < G.offP) s = L_OFF; else if (r < G.offP + G.flickP) s = L_FLICKER;
    for (const z of zones) {
      const dx = x + 0.5 - z.x, dy = y + 0.5 - z.y;
      if (dx * dx + dy * dy < z.r * z.r) { s = rng() < 0.88 ? L_OFF : L_FLICKER; break; }
    }
    // some levels only have fixtures here and there
    const slot = (x % G.lightGrid === 0 && y % G.lightGrid === 0) && rng() < G.lightChance;
    if (!slot) s = L_NONE;
    if (Math.abs(x - spawn.x) <= 1 && Math.abs(y - spawn.y) <= 1 && (slot || (x === spawn.x && y === spawn.y))) s = L_ON;
    light[I(x, y)] = s;
  }
  m.light = light;
  m.spawn = spawn;
  m.lvl = lvl; m.H = G.H; m.bakeR = G.bakeR; m.lightY = G.H - G.lightY;

  // 5) exit = border cell farthest from spawn
  const dist = bfsDist(m, [I(spawn.x, spawn.y)]);
  m.dist = dist;
  let best = -1, bestD = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x !== 0 && y !== 0 && x !== w - 1 && y !== h - 1) continue;
    const d = dist[I(x, y)] + rng() * 3;
    if (d > bestD) { bestD = d; best = I(x, y); }
  }
  const ex = best % w, ey = (best / w) | 0;
  let side = 'W';
  if (ex === w - 1) side = 'E'; else if (ey === 0) side = 'N'; else if (ey === h - 1) side = 'S';
  if (ex === 0) side = 'W';
  const exit = { x: ex, y: ey, side, px: (ex + 0.5) * CELL, pz: (ey + 0.5) * CELL };
  if (side === 'W') exit.px = WALL_T / 2;
  if (side === 'E') exit.px = w * CELL - WALL_T / 2;
  if (side === 'N') exit.pz = WALL_T / 2;
  if (side === 'S') exit.pz = h * CELL - WALL_T / 2;
  light[best] = L_ON;
  m.exit = exit;

  // 6) items
  const items = [];
  let nid = 1;
  let maxD = 0;
  for (let i = 0; i < N; i++) if (dist[i] > maxD) maxD = dist[i];
  const used = new Set([I(spawn.x, spawn.y), best]);
  const place = (type, cellIdx) => {
    used.add(cellIdx);
    const cx = cellIdx % w, cy = (cellIdx / w) | 0;
    items.push({ id: nid++, type, x: (cx + 0.5) * CELL + (rng() - 0.5) * 1.6, z: (cy + 0.5) * CELL + (rng() - 0.5) * 1.6 });
  };
  // fuses: far from spawn and spread out (one spare)
  const fuseCells = [];
  const totalFuses = fusesNeeded + 1;
  for (let tries = 0; tries < 4000 && fuseCells.length < totalFuses; tries++) {
    const c = Math.floor(rng() * N);
    if (used.has(c) || dist[c] < maxD * 0.3) continue;
    const cx = c % w, cy = (c / w) | 0;
    const minSep = size / 3.2 - tries / 400;
    if (fuseCells.some(f => Math.hypot((f % w) - cx, ((f / w) | 0) - cy) < minSep)) continue;
    fuseCells.push(c); place('fuse', c);
  }
  const randomFree = () => {
    for (let t = 0; t < 500; t++) {
      const c = Math.floor(rng() * N);
      if (!used.has(c)) return c;
    }
    return Math.floor(rng() * N);
  };
  const nWater = Math.floor(size / 3 * G.waterBottles), nBatt = Math.floor(size / 4 * G.batteries);
  for (let i = 0; i < nWater; i++) place('water', randomFree());
  for (let i = 0; i < nBatt; i++) place('battery', randomFree());
  m.items = items;
  m.nextItemId = nid;
  return m;
}

// breadth-first distance (in cells) from a list of source cell indices
export function bfsDist(m, sources) {
  const w = m.w, N = m.w * m.h;
  const dist = new Int16Array(N).fill(-1);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  for (const s of sources) { if (s >= 0 && s < N && dist[s] < 0) { dist[s] = 0; q[qt++] = s; } }
  while (qh < qt) {
    const c = q[qh++], x = c % w, y = (c / w) | 0, d = dist[c] + 1;
    if (!isWallE(m, x, y) && dist[c + 1] < 0) { dist[c + 1] = d; q[qt++] = c + 1; }
    if (!isWallS(m, x, y) && dist[c + w] < 0) { dist[c + w] = d; q[qt++] = c + w; }
    if (!isWallE(m, x - 1, y) && dist[c - 1] < 0) { dist[c - 1] = d; q[qt++] = c - 1; }
    if (!isWallS(m, x, y - 1) && dist[c - w] < 0) { dist[c - w] = d; q[qt++] = c - w; }
  }
  return dist;
}

// shortest path of cell indices from (sx,sy) to (tx,ty)
export function findPath(m, sx, sy, tx, ty) {
  const w = m.w, h = m.h, N = w * h;
  if (sx < 0 || sy < 0 || tx < 0 || ty < 0 || sx >= w || tx >= w || sy >= h || ty >= h) return null;
  const s = sy * w + sx, t = ty * w + tx;
  const prev = new Int32Array(N).fill(-1);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  prev[s] = s; q[qt++] = s;
  while (qh < qt) {
    const c = q[qh++];
    if (c === t) break;
    const x = c % w, y = (c / w) | 0;
    if (!isWallE(m, x, y) && prev[c + 1] < 0) { prev[c + 1] = c; q[qt++] = c + 1; }
    if (!isWallS(m, x, y) && prev[c + w] < 0) { prev[c + w] = c; q[qt++] = c + w; }
    if (!isWallE(m, x - 1, y) && prev[c - 1] < 0) { prev[c - 1] = c; q[qt++] = c - 1; }
    if (!isWallS(m, x, y - 1) && prev[c - w] < 0) { prev[c - w] = c; q[qt++] = c - w; }
  }
  if (prev[t] < 0) return null;
  const path = [];
  let c = t;
  while (c !== s) { path.push(c); c = prev[c]; }
  path.push(s);
  return path.reverse();
}

// Does a wall block the straight line (x0,z0) -> (x1,z1)?  (grid DDA)
export function segBlocked(m, x0, z0, x1, z1) {
  let cx = Math.floor(x0 / CELL), cy = Math.floor(z0 / CELL);
  const ex = Math.floor(x1 / CELL), ey = Math.floor(z1 / CELL);
  if (cx === ex && cy === ey) return false;
  const dx = x1 - x0, dz = z1 - z0;
  const stepX = dx > 0 ? 1 : -1, stepY = dz > 0 ? 1 : -1;
  const adx = Math.abs(dx), adz = Math.abs(dz);
  const tDX = adx > 1e-9 ? CELL / adx : Infinity;
  const tDY = adz > 1e-9 ? CELL / adz : Infinity;
  let tMX = adx > 1e-9 ? (stepX > 0 ? (cx + 1) * CELL - x0 : x0 - cx * CELL) / adx : Infinity;
  let tMY = adz > 1e-9 ? (stepY > 0 ? (cy + 1) * CELL - z0 : z0 - cy * CELL) / adz : Infinity;
  for (let guard = 0; guard < 256; guard++) {
    if (cx === ex && cy === ey) return false;
    if (tMX < tMY) {
      if (tMX > 1) return false;
      if (stepX > 0 ? isWallE(m, cx, cy) : isWallE(m, cx - 1, cy)) return true;
      cx += stepX; tMX += tDX;
    } else {
      if (tMY > 1) return false;
      if (stepY > 0 ? isWallS(m, cx, cy) : isWallS(m, cx, cy - 1)) return true;
      cy += stepY; tMY += tDY;
    }
  }
  return false;
}

// ---------- collision: push a circle (player) out of walls & pillars ----------
function pushOut(p, r, x0, z0, x1, z1) {
  const nx = p.x < x0 ? x0 : p.x > x1 ? x1 : p.x;
  const nz = p.z < z0 ? z0 : p.z > z1 ? z1 : p.z;
  const dx = p.x - nx, dz = p.z - nz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return false;
  if (d2 > 1e-10) {
    const d = Math.sqrt(d2), k = (r - d) / d;
    p.x += dx * k; p.z += dz * k;
  } else {
    const l = p.x - x0, rr = x1 - p.x, t = p.z - z0, b = z1 - p.z;
    const mn = Math.min(l, rr, t, b);
    if (mn === l) p.x = x0 - r; else if (mn === rr) p.x = x1 + r;
    else if (mn === t) p.z = z0 - r; else p.z = z1 + r;
  }
  return true;
}

export function collideCircle(m, p, r) {
  const ht = WALL_T / 2;
  for (let iter = 0; iter < 2; iter++) {
    const cx = Math.floor(p.x / CELL), cy = Math.floor(p.z / CELL);
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        // east wall of (x,y)
        if (y >= 0 && y < m.h && x >= -1 && x <= m.w - 1 && isWallE(m, x, y)) {
          const X = (x + 1) * CELL;
          pushOut(p, r, X - ht, y * CELL - ht, X + ht, (y + 1) * CELL + ht);
        }
        // south wall of (x,y)
        if (x >= 0 && x < m.w && y >= -1 && y <= m.h - 1 && isWallS(m, x, y)) {
          const Z = (y + 1) * CELL;
          pushOut(p, r, x * CELL - ht, Z - ht, (x + 1) * CELL + ht, Z + ht);
        }
        if (hasPillar(m, x, y)) {
          const X = x * CELL, Z = y * CELL;
          pushOut(p, r, X - PILLAR_HALF, Z - PILLAR_HALF, X + PILLAR_HALF, Z + PILLAR_HALF);
        }
      }
    }
  }
  // never leave the map
  const maxX = m.w * CELL - r - ht, maxZ = m.h * CELL - r - ht;
  if (p.x < r + ht) p.x = r + ht; if (p.x > maxX) p.x = maxX;
  if (p.z < r + ht) p.z = r + ht; if (p.z > maxZ) p.z = maxZ;
}

// ---------- baked lighting: how much ceiling light reaches a point ----------
// farOnly: skip the 3x3 cells around the point (the GPU lights those per pixel)
export function bakeLight(m, px, py, pz, nx, ny, nz, farOnly = false) {
  const cx = Math.floor(px / CELL), cy = Math.floor(pz / CELL);
  const R = m.bakeR || BAKE_R, rc = Math.ceil(R / CELL);
  const ly = m.lightY || WALL_H - 0.05, R2 = R * R;
  let sum = 0;
  for (let y = cy - rc; y <= cy + rc; y++) {
    if (y < 0 || y >= m.h) continue;
    for (let x = cx - rc; x <= cx + rc; x++) {
      if (x < 0 || x >= m.w) continue;
      if (m.light[y * m.w + x] !== L_ON) continue;
      if (farOnly && Math.abs(x - cx) <= 1 && Math.abs(y - cy) <= 1) continue;
      const lx = (x + 0.5) * CELL, lz = (y + 0.5) * CELL;
      const dx = lx - px, dy = ly - py, dz = lz - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R2) continue;
      if ((x !== cx || y !== cy) && segBlocked(m, px, pz, lx, lz)) continue;
      const d = Math.sqrt(d2);
      const a = 1 - d / R;
      const ndl = d > 1e-4 ? Math.max(0, (dx * nx + dy * ny + dz * nz) / d) : 1;
      sum += a * a * (0.3 + 0.7 * ndl);
    }
  }
  return sum;
}

// 0..~1 brightness at a standing position (used for sanity + stealth)
export function lightLevel(m, x, z) {
  return Math.min(1.2, bakeLight(m, x, 1.0, z, 0, 1, 0) * 1.05);
}
