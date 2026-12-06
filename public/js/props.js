// =============================================================
//  props.js — stuff that's lying around each level, all built from
//  code and merged per chunk (one draw call per chunk):
//   Lobby:   office chairs (some knocked over), cardboard boxes,
//            fallen ceiling tiles, wet-floor signs, air vents, outlets
//   Parking: parked cars in painted stalls, wheel stops, cones,
//            hazard paint on the pillars
//   Tunnels: rusty drums, junction boxes, valve wheels, floor grates
//   Pool:    pool loungers, life rings, drains, floating rings
//  Same level seed = every player sees the same props. You bump into
//  the big ones (the entity doesn't care... it walks right through).
// =============================================================
import * as THREE from 'three';
import { Mesher, rbox, box, blob, lathe, cyl, surface, mtx, rectUV, canvasTex, fbm, vnoise, clamp01, sstep, sgnPow, lerp } from './kit.js';
import { CELL, WALL_T, isWallE, isWallS, hasPillar, bakeLight, mulberry32 } from '../shared/map.js';

// ---------------- prop texture atlas ----------------
const AS = 512;
let ATL = null;
export function propAtlas() {
  if (ATL) return ATL;
  const c = document.createElement('canvas'); c.width = c.height = AS;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, AS, AS);
  const R = {};
  const noiseFill = (x, y, w, h, base, amt, sc, seed, fn) => {
    const img = g.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const n = fbm(i / sc, j / sc, 3, seed);
      const k = (j * w + i) * 4;
      const col = fn ? fn(i, j, n) : [base[0] + amt * (n - 0.5), base[1] + amt * (n - 0.5), base[2] + amt * (n - 0.5)];
      img.data[k] = clamp01(col[0]) * 255; img.data[k + 1] = clamp01(col[1]) * 255; img.data[k + 2] = clamp01(col[2]) * 255; img.data[k + 3] = 255;
    }
    g.putImageData(img, x, y);
  };
  R.white = rectUV(AS, 4, 4, 24, 24);
  // cardboard with tape
  noiseFill(32, 0, 96, 96, [0.66, 0.5, 0.33], 0.12, 6, 301, (i, j, n) => { const ridge = 0.04 * Math.sin(i * 1.6); return [0.62 + 0.12 * n + ridge, 0.47 + 0.1 * n + ridge, 0.3 + 0.08 * n + ridge]; });
  g.fillStyle = 'rgba(205,175,120,0.85)'; g.fillRect(32, 40, 96, 16);
  g.fillStyle = 'rgba(40,30,20,0.6)'; g.font = 'bold 10px Arial'; g.fillText('THIS SIDE UP ↑', 40, 82);
  R.cardboard = rectUV(AS, 32, 0, 96, 96);
  // tire tread
  noiseFill(128, 0, 128, 32, [0.07, 0.07, 0.07], 0.05, 3, 302, (i, j, n) => { const t = (i % 8 < 3) || (j % 10 < 2) ? 0.05 : 0.11; return [t + 0.03 * n, t + 0.03 * n, t + 0.03 * n]; });
  R.tire = rectUV(AS, 128, 0, 128, 32);
  // license plate
  g.fillStyle = '#e9e6da'; g.fillRect(384, 0, 128, 40);
  g.strokeStyle = '#2b3a6b'; g.lineWidth = 3; g.strokeRect(386, 2, 124, 36);
  g.fillStyle = '#1e2a55'; g.font = 'bold 22px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('LVL 1·0451', 448, 22);
  R.plate = rectUV(AS, 384, 0, 128, 40);
  // ceiling vent grille
  noiseFill(0, 96, 128, 128, [0.82, 0.82, 0.8], 0.06, 8, 303, (i, j, n) => {
    const edge = i < 8 || j < 8 || i > 119 || j > 119;
    const slat = (j % 12) < 6;
    const v = edge ? 0.86 : (slat ? 0.8 : 0.18);
    return [v + 0.05 * n - (n > 0.7 ? 0.15 : 0), v + 0.05 * n - (n > 0.7 ? 0.17 : 0), v + 0.04 * n - (n > 0.7 ? 0.2 : 0)];
  });
  R.vent = rectUV(AS, 0, 96, 128, 128);
  // wall outlet
  g.fillStyle = '#efe9dc'; g.fillRect(128, 96, 64, 96);
  g.fillStyle = '#2a2622';
  for (const yy of [124, 162]) { g.fillRect(150, yy, 4, 12); g.fillRect(166, yy, 4, 12); g.beginPath(); g.arc(160, yy + 18, 3, 0, Math.PI * 2); g.fill(); }
  g.beginPath(); g.arc(160, 143, 2.5, 0, Math.PI * 2); g.fill();
  R.outlet = rectUV(AS, 128, 96, 64, 96);
  // hazard stripes
  for (let i = -128; i < 160; i += 32) { g.fillStyle = '#e8b51f'; g.beginPath(); g.moveTo(192 + i, 96); g.lineTo(192 + i + 16, 96); g.lineTo(192 + i + 48, 128); g.lineTo(192 + i + 32, 128); g.fill(); }
  g.save(); g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#151515'; g.fillRect(192, 96, 128, 32); g.restore();
  g.fillStyle = 'rgba(0,0,0,0.25)'; for (let k = 0; k < 120; k++) g.fillRect(192 + Math.random() * 128, 96 + Math.random() * 32, 3, 2);
  R.hazard = rectUV(AS, 192, 96, 128, 32);
  // rusty drum metal
  noiseFill(320, 64, 192, 96, [0.5, 0.5, 0.5], 0, 5, 304, (i, j, n) => {
    const rust = sstep(0.55, 0.75, fbm(i / 14, j / 9, 4, 305));
    const streak = fbm(i / 3, j / 30, 2, 306) * 0.25;
    const pv = 0.88 + 0.08 * n - streak * 0.5;
    return [lerp(pv, 0.45 + 0.15 * n, rust), lerp(pv, 0.24 + 0.08 * n, rust), lerp(pv, 0.12 + 0.05 * n, rust)];
  });
  // a hazard diamond label on the drum
  g.save(); g.translate(416, 112); g.rotate(Math.PI / 4); g.fillStyle = '#f2f2ee'; g.fillRect(-16, -16, 32, 32); g.strokeStyle = '#c21d14'; g.lineWidth = 3; g.strokeRect(-14, -14, 28, 28); g.restore();
  g.fillStyle = '#111'; g.font = 'bold 12px Arial'; g.textAlign = 'center'; g.fillText('!', 416, 116);
  R.drum = rectUV(AS, 320, 64, 192, 96);
  // office chair fabric
  noiseFill(0, 224, 128, 64, [0.16, 0.17, 0.2], 0.06, 2, 307, (i, j, n) => { const w = ((i + j) % 4 < 2) ? 0.02 : 0; return [0.85 + 0.15 * n + w, 0.85 + 0.15 * n + w, 0.85 + 0.15 * n + w]; });
  R.fabric = rectUV(AS, 0, 224, 128, 64);
  // wet floor sign
  g.fillStyle = '#f3c718'; g.fillRect(128, 192, 128, 96);
  g.fillStyle = '#141414'; g.font = 'bold 15px Arial'; g.textAlign = 'center';
  g.fillText('CAUTION', 192, 212); g.font = 'bold 12px Arial'; g.fillText('WET FLOOR', 192, 278);
  g.beginPath(); g.moveTo(192, 222); g.lineTo(222, 266); g.lineTo(162, 266); g.closePath(); g.lineWidth = 3; g.strokeStyle = '#141414'; g.stroke();
  g.beginPath(); g.arc(197, 236, 4, 0, Math.PI * 2); g.fill(); g.fillRect(186, 241, 8, 16);
  R.sign = rectUV(AS, 128, 192, 128, 96);
  // life ring stripes (red / white quarters)
  for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#f1efe8' : '#c9241a'; g.fillRect(256 + k * 16, 160, 16, 32); }
  R.ring = rectUV(AS, 256, 160, 128, 32);
  // floor grate
  noiseFill(384, 160, 128, 128, [0.3, 0.3, 0.3], 0.1, 4, 308, (i, j, n) => { const bar = (i % 10 < 3) || (j % 32 < 3) ? 0.32 + 0.1 * n : 0.03; return [bar, bar * 0.95, bar * 0.9]; });
  R.grate = rectUV(AS, 384, 160, 128, 128);
  // ceiling tile (fallen)
  noiseFill(256, 192, 128, 96, [0.78, 0.75, 0.62], 0.1, 3, 309, (i, j, n) => { const pit = vnoise(i * 1.3, j * 1.3, 310) > 0.72 ? -0.18 : 0; const stain = sstep(0.6, 0.8, fbm(i / 20, j / 20, 3, 311)) * 0.25; return [0.8 + 0.08 * n + pit - stain, 0.77 + 0.08 * n + pit - stain * 1.1, 0.64 + 0.06 * n + pit - stain * 1.6]; });
  R.tile = rectUV(AS, 256, 192, 128, 96);
  // concrete (wheel stops)
  noiseFill(0, 288, 128, 64, [0.55, 0.55, 0.53], 0.18, 4, 312);
  R.concrete = rectUV(AS, 0, 288, 128, 64);
  ATL = { canvas: c, map: canvasTex(c), R };
  return ATL;
}

// ---------------- models (each built once, then copied around) ----------------
const P = {
  paint: [0.35, 0.1, 0], glass: [0.06, 0.2, 0], rubber: [0.9, 0, 0], chrome: [0.2, 1, 0], plastic: [0.55, 0, 0], fabric: [0.95, 0, 0],
  card: [0.92, 0, 0], metal: [0.45, 0.8, 0], rust: [0.75, 0.3, 0], conc: [0.95, 0, 0], light: [0.25, 0, 0.6], tail: [0.3, 0, 0.35],
};
const W = [1, 1, 1]; // "paint me" (tinted per prop)
const models = new Map();
function model(key, fn) {
  if (models.has(key)) return models.get(key);
  const M = new Mesher();
  fn(M, propAtlas().R);
  const g = M.build();
  g.computeBoundingBox();
  models.set(key, g);
  return g;
}

// a parked sedan (front at -z), ~4.5 m
function carModel(M, R) {
  const L = 4.5, zf = -L / 2;
  const top = (z) => {
    const k = [[-2.25, 0.74], [-2.05, 0.86], [-1.0, 0.95], [-0.42, 1.38], [-0.2, 1.43], [0.75, 1.42], [1.2, 1.28], [1.65, 1.02], [2.15, 0.98], [2.25, 0.84]];
    let i = 1; while (i < k.length - 1 && k[i][0] < z) i++;
    const a = k[i - 1], b = k[i], t = clamp01((z - a[0]) / (b[0] - a[0]));
    return lerp(a[1], b[1], t * t * (3 - 2 * t));
  };
  const belt = 0.98, yb = 0.2;
  const g = surface(24, 30, (u, v, out) => {
    const z = zf + v * L;
    const th = u * Math.PI * 2;
    const yt = top(z);
    const end = Math.min(v, 1 - v) * L;                   // distance to the nearest bumper
    const capk = Math.sqrt(clamp01(end / 0.16));          // rounded bumpers
    const hw = (0.9 - 0.06 * sstep(0.9, 0, end)) * capk;
    const mid = (yt + yb) / 2, hh = (yt - yb) / 2 * (0.25 + 0.75 * capk);
    const cs = Math.cos(th), sn = Math.sin(th);
    const y = mid + sgnPow(sn, 0.32) * hh;
    let x = sgnPow(cs, 0.28) * hw;
    if (y > belt && z > -1.0 && z < 1.7) x *= 1 - 0.2 * sstep(belt, yt, y); // the cabin leans in
    out[0] = x; out[1] = y; out[2] = z;
  }, { flip: true, vMap: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t) });
  const wheels = [[-1.36], [1.38]];
  M.add(g, {
    color: (p) => {
      const ax = Math.abs(p.x), y = p.y, z = p.z;
      for (const [wz] of wheels) if (Math.hypot(z - wz, y - 0.33) < 0.44 && ax > 0.62 && y < 0.78) return [0.04, 0.04, 0.04];
      if (y > belt + 0.03 && z > -0.85 && z < 1.6 && y < top(z) - 0.035) {
        const pillar = Math.abs(z - 0.28) < 0.05 || (z > 1.45 && ax > 0.45);
        if (!pillar) return [0.06, 0.07, 0.08];
      }
      if (z < -2.12 && y > 0.6 && y < 0.76 && ax > 0.42 && ax < 0.84) return [0.92, 0.9, 0.82];
      if (z > 2.12 && y > 0.74 && y < 0.88 && ax > 0.45 && ax < 0.84) return [0.75, 0.05, 0.04];
      if (z < -2.1 && ax < 0.42 && y > 0.42 && y < 0.62) return [0.05, 0.05, 0.05];
      if (y < 0.4 || (Math.abs(z) > 2.1 && y < 0.56)) return [0.12, 0.12, 0.12];
      return W;
    },
    pbr: (p) => {
      const ax = Math.abs(p.x), y = p.y, z = p.z;
      if (y > belt + 0.03 && z > -0.85 && z < 1.6 && y < top(z) - 0.035 && !(Math.abs(z - 0.28) < 0.05)) return P.glass;
      if (z < -2.12 && y > 0.6 && y < 0.76 && ax > 0.42 && ax < 0.84) return P.light;
      if (z > 2.12 && y > 0.74 && y < 0.88 && ax > 0.45 && ax < 0.84) return P.tail;
      if (y < 0.4) return P.plastic;
      return P.paint;
    },
    uv: R.white,
  });
  // wheels: tire + hubcap
  const wheel = lathe([[0.16, -0.11], [0.3, -0.11], [0.334, 0], [0.3, 0.11], [0.16, 0.11]], 12);
  const hub = lathe([[0, 0.09], [0.21, 0.1], [0, 0.114]], 10);
  for (const [wz] of wheels) for (const s of [-1, 1]) {
    const m = mtx(s * 0.79, 0.334, wz, 0, 0, -s * Math.PI / 2);
    M.add(wheel.clone(), { matrix: m, color: [0.06, 0.06, 0.06], pbr: P.rubber, uv: R.tire });
    M.add(hub.clone(), { matrix: m, color: [0.62, 0.62, 0.64], pbr: P.chrome, uv: R.white });
  }
  wheel.dispose(); hub.dispose();
  // mirrors, plates, door handles
  for (const s of [-1, 1]) {
    M.add(box([s * 0.98, 1.0, -0.62], [0.18, 0.1, 0.07]), { color: W, pbr: P.paint, uv: R.white });
  }
  M.add(box([0, 0.48, -2.262], [0.5, 0.12, 0.016]), { color: [0.98, 0.98, 0.98], pbr: P.plastic, uv: R.plate });
  M.add(box([0, 0.62, 2.262], [0.5, 0.12, 0.016]), { color: [0.98, 0.98, 0.98], pbr: P.plastic, uv: R.plate });
}

function chairModel(M, R) {
  const fab = [0.2, 0.21, 0.25];
  M.add(rbox([0, 0.47, 0], [0.24, 0.045, 0.23], 0.04, { rs: 1 }), { color: fab, pbr: P.fabric, uv: R.fabric });
  const back = mtx(0, 0.8, 0.21, 0.13, 0, 0);
  M.add(rbox([0, 0, 0], [0.22, 0.25, 0.035], 0.035, { rs: 1 }), { matrix: back, color: fab, pbr: P.fabric, uv: R.fabric });
  M.add(box([0, 0.57, 0.2], [0.05, 0.2, 0.028]), { color: [0.1, 0.1, 0.1], pbr: P.plastic, uv: R.white });
  M.add(cyl([0, 0.27, 0], 0.024, 0.36, 8), { color: [0.55, 0.55, 0.57], pbr: P.chrome, uv: R.white });
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    M.add(box([0, 0, 0.15], [0.05, 0.03, 0.32]), { matrix: mtx(0, 0.085, 0, 0, a, 0), color: [0.1, 0.1, 0.1], pbr: P.plastic, uv: R.white });
    M.add(box([Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3], [0.05, 0.05, 0.04]), { color: [0.06, 0.06, 0.06], pbr: P.plastic, uv: R.white });
  }
  for (const s of [-1, 1]) {
    M.add(box([s * 0.25, 0.62, 0.02], [0.044, 0.024, 0.26]), { color: [0.1, 0.1, 0.1], pbr: P.plastic, uv: R.white });
    M.add(box([s * 0.25, 0.555, 0.08], [0.024, 0.12, 0.024]), { color: [0.1, 0.1, 0.1], pbr: P.plastic, uv: R.white });
  }
}

const boxModel = (w, h, d) => (M, R) => M.add(rbox([0, h / 2, 0], [w / 2, h / 2, d / 2], 0.01, { rs: 2 }), { color: [0.98, 0.97, 0.95], pbr: P.card, uv: R.cardboard });
function signModel(M, R) {
  for (const s of [-1, 1]) M.add(rbox([0, 0, 0], [0.15, 0.31, 0.007], 0.006, { rs: 1 }), { matrix: mtx(0, 0.3, s * 0.08, -s * 0.26, 0, 0), color: [0.98, 0.97, 0.95], pbr: P.plastic, uv: R.sign });
}
function tileModel(M, R) { M.add(rbox([0, 0.008, 0], [0.3, 0.008, 0.3], 0.003, { rs: 1 }), { color: [0.98, 0.97, 0.95], pbr: P.card, uv: R.tile }); }
function ventModel(M, R) { M.add(box([0, -0.012, 0], [0.62, 0.024, 0.62]), { color: [0.98, 0.97, 0.95], pbr: P.metal, uv: R.vent }); }
function outletModel(M, R) { M.add(box([0, 0, -0.006], [0.072, 0.116, 0.012]), { color: [0.98, 0.97, 0.95], pbr: P.plastic, uv: R.outlet }); }
function drumModel(M, R) {
  const pts = [[0, 0], [0.285, 0.0], [0.285, 0.28], [0.298, 0.3], [0.285, 0.32], [0.285, 0.56], [0.298, 0.58], [0.285, 0.6], [0.285, 0.874], [0.295, 0.886], [0, 0.886]];
  M.add(lathe(pts, 14), { color: W, pbr: P.rust, uvFn: (u, v, p) => [R.drum[0] + u * (R.drum[2] - R.drum[0]), R.drum[1] + clamp01(p.y / 0.886) * (R.drum[3] - R.drum[1])] });
  M.add(cyl([0.15, 0.89, 0.05], 0.03, 0.02, 8), { color: [0.4, 0.4, 0.42], pbr: P.metal, uv: R.white });
}
function jboxModel(M, R, H) {
  M.add(rbox([0, 1.35, -0.06], [0.15, 0.2, 0.06], 0.012, { rs: 1 }), { color: [0.55, 0.57, 0.55], pbr: P.metal, uv: R.drum });
  M.add(box([0, 1.42, -0.122], [0.12, 0.06, 0.004]), { color: [0.95, 0.85, 0.15], pbr: P.plastic, uv: R.white });
  M.add(cyl([0.08, (1.55 + H) / 2, -0.06], 0.02, H - 1.55, 8), { color: [0.5, 0.5, 0.5], pbr: P.metal, uv: R.white });
}
function valveModel(M, R) {
  M.add(cyl([0, 0, 0], 0.03, 0.26, 10).rotateX(Math.PI / 2).translate(0, 1.15, -0.13), { color: [0.45, 0.43, 0.4], pbr: P.metal, uv: R.white });
  const wheel = new THREE.TorusGeometry(0.13, 0.014, 5, 16);
  M.add(wheel, { matrix: mtx(0, 1.15, -0.27), color: [0.75, 0.08, 0.06], pbr: P.paint, uv: R.white });
  for (let k = 0; k < 4; k++) M.add(box([0, 0.065, 0], [0.016, 0.13, 0.012]), { matrix: mtx(0, 1.15, -0.27, 0, 0, k * Math.PI / 2), color: [0.75, 0.08, 0.06], pbr: P.paint, uv: R.white });
  M.add(cyl([0, 0, 0], 0.022, 0.04, 8).rotateX(Math.PI / 2).translate(0, 1.15, -0.27), { color: [0.4, 0.4, 0.4], pbr: P.metal, uv: R.white });
}
function grateModel(M, R) { M.add(rbox([0, 0.006, 0], [0.36, 0.006, 0.36], 0.003, { rs: 1 }), { color: [0.98, 0.97, 0.95], pbr: P.metal, uv: R.grate }); }
function loungerModel(M, R) {
  const white = [0.92, 0.92, 0.9];
  M.add(rbox([0, 0.33, 0.25], [0.32, 0.025, 0.72], 0.02, { rs: 1 }), { color: white, pbr: P.plastic, uv: R.white });
  M.add(rbox([0, 0, 0], [0.32, 0.025, 0.34], 0.02, { rs: 1 }), { matrix: mtx(0, 0.55, -0.66, 0.85, 0, 0), color: white, pbr: P.plastic, uv: R.white });
  for (const sx of [-0.28, 0.28]) for (const sz of [-0.38, 0.9]) M.add(cyl([sx, 0.16, sz], 0.022, 0.32, 6), { color: white, pbr: P.plastic, uv: R.white });
  for (let k = 0; k < 9; k++) M.add(box([0, 0.358, -0.4 + k * 0.16], [0.6, 0.006, 0.024]), { color: [0.7, 0.7, 0.68], pbr: P.plastic, uv: R.white });
}
function ringModel(M, R) {
  M.add(new THREE.TorusGeometry(0.25, 0.065, 8, 20), { matrix: mtx(0, 1.45, -0.07), color: [0.98, 0.97, 0.95], pbr: P.plastic, uv: R.ring });
}
function floatModel(M, R) { M.add(new THREE.TorusGeometry(0.42, 0.13, 8, 22), { matrix: mtx(0, 0.12, 0, -Math.PI / 2, 0, 0), color: W, pbr: [0.3, 0, 0], uv: R.white }); }
function drainModel(M, R) { M.add(cyl([0, 0.004, 0], 0.14, 0.008, 18), { color: [0.98, 0.97, 0.95], pbr: P.metal, uv: R.grate }); }
function coneModel(M, R) {
  M.add(lathe([[0.12, 0.03], [0.1, 0.2], [0.07, 0.42], [0.025, 0.62], [0, 0.62]], 10), {
    color: (p) => (p.y > 0.3 && p.y < 0.42 ? [0.95, 0.95, 0.92] : [0.95, 0.35, 0.08]), pbr: P.plastic, uv: R.white,
  });
  M.add(box([0, 0.015, 0], [0.34, 0.03, 0.34]), { color: [0.9, 0.3, 0.06], pbr: P.plastic, uv: R.white });
}
function stopModel(M, R) { M.add(box([0, 0.06, 0], [1.6, 0.12, 0.16]), { color: [0.98, 0.97, 0.95], pbr: P.conc, uv: R.concrete }); }
function lineModel(M, R) { M.add(new THREE.PlaneGeometry(0.1, 4.9).rotateX(-Math.PI / 2).translate(0, 0.004, 0), { color: [0.98, 0.97, 0.95], pbr: [0.7, 0, 0], uv: R.white }); }
function bandModel(M, R) { M.add(box([0, 0.42, 0], [0.628, 0.84, 0.628]), { color: [0.98, 0.97, 0.95], pbr: [0.8, 0, 0], uv: R.hazard }); }

const CAR_COLORS = [[0.72, 0.68, 0.58], [0.62, 0.63, 0.66], [0.38, 0.08, 0.08], [0.12, 0.17, 0.3], [0.15, 0.24, 0.18], [0.85, 0.85, 0.82], [0.07, 0.07, 0.08], [0.35, 0.27, 0.2]];
const DRUM_COLORS = [[0.2, 0.32, 0.6], [0.6, 0.12, 0.1], [0.2, 0.42, 0.24], [0.75, 0.6, 0.15], [0.5, 0.5, 0.5]];
const FLOAT_COLORS = [[0.95, 0.45, 0.65], [0.98, 0.82, 0.25], [0.3, 0.7, 0.95], [0.95, 0.5, 0.2]];

// ---------------- the props of one level ----------------
export class Props {
  constructor(world, map, settings) {
    this.world = world; this.map = map;
    this.cols = new Map();
    this.meshes = [];
    map.props = this;
    if (!settings.props) return;
    const t0 = performance.now();
    const list = this.place(map);
    this.build(list, settings.lighting === 'realistic');
    this.count = list.length;
    this.ms = performance.now() - t0;
  }

  // ---------- where things go ----------
  place(m) {
    const rng = mulberry32((m.seed ^ 0x5eed1e) >>> 0);
    const out = [];
    const H = m.H, ht = WALL_T / 2, lvl = m.lvl | 0;
    const sp = m.spawn, ex = m.exit;
    const nearSpawn = (x, y) => Math.abs(x - sp.x) <= 1 && Math.abs(y - sp.y) <= 1;
    const isExit = (x, y) => Math.abs(x - ex.x) <= 1 && Math.abs(y - ex.y) <= 1;
    const sides = (x, y) => {
      const s = [];
      if (isWallE(m, x - 1, y)) s.push({ s: 'W', nx: 1, nz: 0, fx: x * CELL + ht, fz: null });
      if (isWallE(m, x, y)) s.push({ s: 'E', nx: -1, nz: 0, fx: (x + 1) * CELL - ht, fz: null });
      if (isWallS(m, x, y - 1)) s.push({ s: 'N', nx: 0, nz: 1, fx: null, fz: y * CELL + ht });
      if (isWallS(m, x, y)) s.push({ s: 'S', nx: 0, nz: -1, fx: null, fz: (y + 1) * CELL - ht });
      return s;
    };
    // a point on a wall face: along 0..1, off = distance from the wall
    const onWall = (x, y, w, along, off) => (w.fx !== null
      ? { x: w.fx + w.nx * off, z: y * CELL + along * CELL }
      : { x: x * CELL + along * CELL, z: w.fz + w.nz * off });
    const faceRot = (w) => Math.atan2(-w.nx, -w.nz); // model front (-z) looks away from the wall
    const add = (type, o) => { out.push({ type, y: 0, rot: 0, ...o }); };
    const cars = [];
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      if (isExit(x, y)) continue;
      const S = sides(x, y), spawnNear = nearSpawn(x, y);
      const cx = (x + 0.5) * CELL, cz = (y + 0.5) * CELL;
      if (lvl === 0) {
        if (rng() < 0.22) add('vent', { x: cx + (rng() < 0.5 ? -1.25 : 1.25), z: cz + (rng() < 0.5 ? -1.25 : 1.25), y: H, deco: true });
        for (const w of S) {
          if (rng() < 0.22) { const p = onWall(x, y, w, 0.2 + rng() * 0.6, 0.001); add('outlet', { x: p.x, z: p.z, y: 0.32, rot: faceRot(w), deco: true }); }
          if (!spawnNear && rng() < 0.045) {
            const n = 1 + Math.floor(rng() * 3), a = 0.2 + rng() * 0.6;
            for (let k = 0; k < n; k++) {
              const sz = 0.38 + rng() * 0.22, p = onWall(x, y, w, a + (k % 2) * 0.13, 0.05 + sz / 2 + rng() * 0.05);
              add('box' + Math.floor(rng() * 3), { x: p.x, z: p.z, y: k > 1 ? 0.42 : 0, rot: faceRot(w) + (rng() - 0.5) * 0.4, col: { t: 'box', r: sz * 0.55 } });
            }
          }
        }
        if (!spawnNear && rng() < 0.055) {
          const tipped = rng() < 0.3;
          add('chair', { x: x * CELL + 0.7 + rng() * 2.6, z: y * CELL + 0.7 + rng() * 2.6, rot: rng() * Math.PI * 2, tip: tipped, col: { t: 'c', r: tipped ? 0.45 : 0.36 } });
        }
        if (rng() < 0.03) add('tile', { x: x * CELL + 0.6 + rng() * 2.8, z: y * CELL + 0.6 + rng() * 2.8, rot: rng() * 3, tilt: (rng() - 0.5) * 0.2, deco: true });
        if (!spawnNear && rng() < 0.012) add('sign', { x: x * CELL + 0.8 + rng() * 2.4, z: y * CELL + 0.8 + rng() * 2.4, rot: rng() * 3, col: { t: 'c', r: 0.22 } });
      } else if (lvl === 1) {
        // nose-in parking along walls (needs the far side open so the car can stick out)
        for (const w of S) {
          if (spawnNear || rng() > 0.16) continue;
          const opp = w.s === 'W' ? !isWallE(m, x, y) : w.s === 'E' ? !isWallE(m, x - 1, y) : w.s === 'N' ? !isWallS(m, x, y) : !isWallS(m, x, y - 1);
          if (!opp) continue;
          const p = onWall(x, y, w, 0.5, 0.35 + 2.25);
          const rot = Math.atan2(w.nx, w.nz); // car front (-z) points at the wall
          const hx = 0.95, hz = 2.3, c = Math.cos(rot), s = Math.sin(rot);
          const ext = { minx: p.x - Math.abs(c * hx) - Math.abs(s * hz), maxx: p.x + Math.abs(c * hx) + Math.abs(s * hz), minz: p.z - Math.abs(s * hx) - Math.abs(c * hz), maxz: p.z + Math.abs(s * hx) + Math.abs(c * hz) };
          if (cars.some((q) => !(ext.maxx + 0.4 < q.minx || ext.minx - 0.4 > q.maxx || ext.maxz + 0.4 < q.minz || ext.minz - 0.4 > q.maxz))) continue;
          const park = rng() < 0.62;
          if (park) { cars.push(ext); add('car', { x: p.x, z: p.z, rot, tint: CAR_COLORS[Math.floor(rng() * CAR_COLORS.length)], col: { t: 'b', hx: 0.92, hz: 2.27 } }); }
          for (const sa of [0.19, 0.81]) { const q = onWall(x, y, w, sa, 2.5); add('line', { x: q.x, z: q.z, rot, deco: true, tint: rng() < 0.5 ? [0.95, 0.93, 0.85] : [0.92, 0.75, 0.2] }); }
          const ws = onWall(x, y, w, 0.5, 0.6);
          add('stop', { x: ws.x, z: ws.z, rot, deco: true });
          if (!park && rng() < 0.4) { const q = onWall(x, y, w, 0.3 + rng() * 0.4, 2.2 + rng() * 1.5); add('cone', { x: q.x, z: q.z, rot: rng() * 3, col: { t: 'c', r: 0.16 } }); }
        }
        if (rng() < 0.05 && !spawnNear) add('cone', { x: x * CELL + 0.5 + rng() * 3, z: y * CELL + 0.5 + rng() * 3, rot: rng() * 3, tip: rng() < 0.3, col: { t: 'c', r: 0.16 } });
        if (hasPillar(m, x, y)) add('band', { x: x * CELL, z: y * CELL, deco: true });
      } else if (lvl === 2) {
        for (const w of S) {
          if (!spawnNear && rng() < 0.05) {
            const n = 1 + Math.floor(rng() * 2.4), a = 0.15 + rng() * 0.6;
            for (let k = 0; k < n; k++) {
              const p = onWall(x, y, w, a + k * 0.16, 0.36 + (k === 2 ? 0.5 : 0));
              add('drum', { x: p.x, z: p.z, rot: rng() * 6, tint: DRUM_COLORS[Math.floor(rng() * DRUM_COLORS.length)], tip: rng() < 0.12, col: { t: 'c', r: 0.31 } });
            }
          }
          if (rng() < 0.1) { const p = onWall(x, y, w, 0.15 + rng() * 0.7, 0.001); add('jbox', { x: p.x, z: p.z, rot: faceRot(w), deco: true }); }
          if (rng() < 0.07) { const p = onWall(x, y, w, 0.2 + rng() * 0.6, 0.001); add('valve', { x: p.x, z: p.z, rot: faceRot(w), deco: true }); }
        }
        if (rng() < 0.08) add('grate', { x: x * CELL + 1 + rng() * 2, z: y * CELL + 1 + rng() * 2, rot: (rng() < 0.5 ? 0 : Math.PI / 2), deco: true });
      } else {
        for (const w of S) {
          if (!spawnNear && rng() < 0.05) { const p = onWall(x, y, w, 0.25 + rng() * 0.5, 0.75); add('lounger', { x: p.x, z: p.z, rot: faceRot(w) + Math.PI / 2 * (rng() < 0.5 ? 1 : -1), col: { t: 'b', hx: 0.34, hz: 1.0 } }); }
          if (rng() < 0.04) { const p = onWall(x, y, w, 0.2 + rng() * 0.6, 0.001); add('ring', { x: p.x, z: p.z, rot: faceRot(w), deco: true }); }
        }
        if (rng() < 0.06) add('drain', { x: cx + (rng() - 0.5) * 2, z: cz + (rng() - 0.5) * 2, deco: true });
        if (rng() < 0.02) add('float', { x: x * CELL + 0.8 + rng() * 2.4, z: y * CELL + 0.8 + rng() * 2.4, rot: rng() * 3, tint: FLOAT_COLORS[Math.floor(rng() * FLOAT_COLORS.length)], deco: true });
      }
    }
    return out;
  }

  geoFor(p) {
    const H = this.map.H;
    switch (p.type) {
      case 'car': return model('car', carModel);
      case 'chair': return model('chair', chairModel);
      case 'box0': return model('box0', boxModel(0.5, 0.42, 0.42));
      case 'box1': return model('box1', boxModel(0.42, 0.36, 0.36));
      case 'box2': return model('box2', boxModel(0.6, 0.44, 0.48));
      case 'sign': return model('sign', signModel);
      case 'tile': return model('tile', tileModel);
      case 'vent': return model('vent', ventModel);
      case 'outlet': return model('outlet', outletModel);
      case 'drum': return model('drum', drumModel);
      case 'jbox': return model('jbox' + H, (M, R) => jboxModel(M, R, H));
      case 'valve': return model('valve', valveModel);
      case 'grate': return model('grate', grateModel);
      case 'lounger': return model('lounger', loungerModel);
      case 'ring': return model('ring', ringModel);
      case 'float': return model('float', floatModel);
      case 'drain': return model('drain', drainModel);
      case 'cone': return model('cone', coneModel);
      case 'stop': return model('stop', stopModel);
      case 'line': return model('line', lineModel);
      case 'band': return model('band', bandModel);
      default: return null;
    }
  }

  // ---------- merge per chunk + bake light ----------
  build(list, pixel) {
    const W = this.world, m = this.map, lk = W.look, T = lk.lightCol;
    const CH = 8, ncx = Math.ceil(m.w / CH);
    const per = new Map();
    const R = new THREE.Matrix4();
    for (const p of list) {
      const g = this.geoFor(p);
      if (!g) continue;
      const cx = Math.floor(p.x / CELL / CH), cy = Math.floor(p.z / CELL / CH);
      const key = cy * ncx + cx;
      let M = per.get(key);
      if (!M) { M = new Mesher({ farc: true }); per.set(key, M); }
      // matrix: position, turn, knocked over
      const mm = mtx(p.x, p.y || 0, p.z, 0, p.rot || 0, 0);
      if (p.tip) {
        const off = p.type === 'chair' ? [0.25, 0.25] : p.type === 'drum' ? [0.44, 0.29] : [0.31, 0.12];
        mm.multiply(R.makeRotationZ(Math.PI / 2 * 0.97).setPosition(off[0], off[1], 0));
      }
      if (p.tilt) mm.multiply(R.makeRotationX(p.tilt));
      // light for this prop: from the ceiling lights around it (far ones only in realistic mode)
      const L = bakeLight(m, p.x, Math.min(m.H - 0.2, (p.y || 0) + 0.6), p.z, 0, 1, 0, pixel) * lk.lightPow;
      const base = pixel ? L + 0.035 : Math.min(1.35, L + 0.05);
      const ceilingProp = p.type === 'vent';
      M.add(g, {
        matrix: mm, keep: true, tint: p.tint || null,
        farc: (v, n) => {
          const up = ceilingProp ? 0.55 : 0.55 + 0.45 * Math.max(0, n.y);
          const ao = clamp01(0.55 + v.y * 0.9) * (p.type === 'car' ? clamp01(0.45 + v.y * 0.6) : 1);
          const k = base * up * ao;
          return [k * T[0], k * T[1], k * T[2], ao];
        },
      });
      if (p.col) this.addCollider(p);
    }
    for (const [key, M] of per) {
      const ch = W.chunks[key];
      if (!ch) continue;
      const mesh = new THREE.Mesh(M.build(), W.mats.prop);
      mesh.castShadow = true; mesh.receiveShadow = true;
      ch.group.add(mesh);
      this.meshes.push(mesh);
    }
  }

  // ---------- collision (you bump into the big stuff) ----------
  addCollider(p) {
    const c = p.col;
    let col;
    if (c.t === 'b') { const rot = p.rot || 0; col = { t: 1, x: p.x, z: p.z, hx: c.hx, hz: c.hz, c: Math.cos(rot), s: Math.sin(rot) }; }
    else col = { t: 0, x: p.x, z: p.z, r: c.r || 0.3 };
    const rad = (col.t ? Math.hypot(col.hx, col.hz) : col.r) + 0.45; // + the biggest player radius
    const m = this.map;
    for (let cy = Math.floor((p.z - rad) / CELL); cy <= Math.floor((p.z + rad) / CELL); cy++)
      for (let cx = Math.floor((p.x - rad) / CELL); cx <= Math.floor((p.x + rad) / CELL); cx++) {
        if (cx < 0 || cy < 0 || cx >= m.w || cy >= m.h) continue;
        const k = cy * m.w + cx;
        let l = this.cols.get(k);
        if (!l) this.cols.set(k, l = []);
        l.push(col);
      }
  }
  // push a circle (p.x, p.z, radius r) out of every prop it overlaps
  pushOut(p, r) {
    if (!this.cols.size) return;
    const m = this.map;
    const cx = Math.floor(p.x / CELL), cy = Math.floor(p.z / CELL);
    const l = this.cols.get(cy * m.w + cx);
    if (!l) return;
    for (const c of l) {
      if (c.t === 0) {
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), need = c.r + r;
        if (d < need) { if (d < 1e-5) { p.x += need; continue; } p.x = c.x + (dx / d) * need; p.z = c.z + (dz / d) * need; }
      } else {
        const dx = p.x - c.x, dz = p.z - c.z;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        const qx = Math.max(-c.hx, Math.min(c.hx, lx)), qz = Math.max(-c.hz, Math.min(c.hz, lz));
        let ox = lx - qx, oz = lz - qz, d = Math.hypot(ox, oz);
        let nx = lx, nz = lz;
        if (d < 1e-6) {
          const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
          if (px < pz) { nx = Math.sign(lx || 1) * (c.hx + r); nz = lz; } else { nz = Math.sign(lz || 1) * (c.hz + r); nx = lx; }
        } else if (d < r) { nx = qx + (ox / d) * r; nz = qz + (oz / d) * r; }
        else continue;
        p.x = c.x + nx * c.c + nz * c.s; p.z = c.z - nx * c.s + nz * c.c;
      }
    }
  }

  setMaterial(mat) { for (const m of this.meshes) m.material = mat; }
  dispose() {
    for (const m of this.meshes) { m.removeFromParent(); m.geometry.dispose(); }
    this.meshes = []; this.cols.clear();
    if (this.map.props === this) this.map.props = null;
  }
}
