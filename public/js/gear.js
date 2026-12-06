// =============================================================
//  gear.js — realistic small things, all built from code:
//   • the flashlight (in your hand, your friends' hands, VR)
//   • items: FUSE (ceramic cartridge fuse with a glowing core),
//     BATTERY (6V lantern battery with spring terminals) and
//     ALMOND WATER (plastic bottle with a label)
//  Labels are painted on one shared texture ("atlas").
// =============================================================
import * as THREE from 'three';
import { Mesher, lathe, rbox, tube, rectUV, canvasTex, fbm, clamp01 } from './kit.js';
import { litMaterial } from './world.js';

// ---------------- the shared label texture ----------------
const AS = 512;
let ATLAS = null;
export function gearAtlas() {
  if (ATLAS) return ATLAS;
  const c = document.createElement('canvas'); c.width = c.height = AS;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, AS, AS);
  const R = {};
  R.white = rectUV(AS, 4, 4, 24, 24);

  // ALMOND WATER label (wraps around the bottle) : 0,64 512x96
  {
    const x = 0, y = 64, w = 512, h = 96;
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#f3ecd8'); gr.addColorStop(1, '#e2d6b6');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = '#2f6b3a'; g.fillRect(x, y, w, 9); g.fillRect(x, y + h - 9, w, 9);
    for (const cx of [128, 384]) {
      // almond drawing
      g.save(); g.translate(cx - 92, y + 48); g.rotate(-0.5);
      g.fillStyle = '#9b6a3a'; g.beginPath(); g.ellipse(0, 0, 13, 22, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#6b4320'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -18); g.quadraticCurveTo(4, 0, 0, 18); g.stroke();
      g.restore();
      g.fillStyle = '#244f2c'; g.font = 'bold 30px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('ALMOND', cx + 14, y + 36);
      g.font = 'bold 20px Georgia, serif'; g.fillText('WATER', cx + 14, y + 62);
      g.font = '11px Arial, sans-serif'; g.fillStyle = '#5c5440'; g.fillText('PURIFIED · 500 mL', cx + 14, y + 80);
    }
    R.water = rectUV(AS, x, y, w, h);
  }
  // FUSE label (wraps around the ceramic tube) : 0,168 512x64
  {
    const x = 0, y = 168, w = 512, h = 64;
    g.fillStyle = '#e9dfc6'; g.fillRect(x, y, w, h);
    for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(120,100,70,${Math.random() * 0.08})`; g.fillRect(x + Math.random() * w, y + Math.random() * h, 2, 2); }
    g.fillStyle = '#1b1b1b'; g.font = 'bold 22px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const cx of [128, 384]) {
      g.fillText('30 A  250 V~', cx, y + 22);
      g.font = '13px Arial, sans-serif'; g.fillText('TIME-DELAY · CLASS RK5', cx, y + 44);
      g.font = 'bold 22px Arial, sans-serif';
    }
    g.fillStyle = '#b3261e'; g.fillRect(x, y + h - 6, w, 6);
    R.fuse = rectUV(AS, x, y, w, h);
  }
  // BATTERY label (wraps the 4 sides) : 0,240 512x128
  {
    const x = 0, y = 240, w = 512, h = 128;
    g.fillStyle = '#121212'; g.fillRect(x, y, w, h);
    g.fillStyle = '#f2c230'; g.fillRect(x, y, w, 40);
    g.fillStyle = '#f2c230'; g.fillRect(x, y + h - 16, w, 16);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let k = 0; k < 4; k++) {
      const cx = x + w * (k + 0.5) / 4;
      g.fillStyle = '#121212'; g.font = 'bold 26px Arial Black, Arial, sans-serif'; g.fillText('6V', cx, y + 21);
      g.fillStyle = '#f2c230'; g.font = 'bold 15px Arial, sans-serif'; g.fillText('HEAVY', cx, y + 60);
      g.fillText('DUTY', cx, y + 78);
      g.fillStyle = '#c9c9c9'; g.font = '9px Arial, sans-serif'; g.fillText('LANTERN BATTERY', cx, y + 98);
    }
    R.battery = rectUV(AS, x, y, w, h);
  }
  // scuffed dark metal (flashlight body) : 0,376 256x64
  {
    const x = 0, y = 376, w = 256, h = 64;
    const img = g.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const knurl = ((i + j) % 6 < 3) !== ((i - j + 600) % 6 < 3) ? 0.82 : 1.0;
      const v = (0.78 + fbm(i / 18, j / 18, 3, 9) * 0.3) * knurl;
      const k = (j * w + i) * 4;
      img.data[k] = img.data[k + 1] = img.data[k + 2] = v * 255; img.data[k + 3] = 255;
    }
    g.putImageData(img, x, y);
    R.knurl = rectUV(AS, x, y, w, h);
  }
  ATLAS = { canvas: c, map: canvasTex(c), R };
  return ATLAS;
}

// ---------------------------------------------------------------
//  FLASHLIGHT — points along -Z. Origin = where your fist holds it.
// ---------------------------------------------------------------
let flashGeo = null;
function flashlightGeometry() {
  if (flashGeo) return flashGeo;
  const A = gearAtlas();
  const M = new Mesher();
  const prof = [
    [0, 0], [0.0095, 0], [0.0135, 0.002], [0.0152, 0.008], [0.0155, 0.016], // rubber tail cap
    [0.0146, 0.018], [0.0146, 0.021], [0.0158, 0.023], // groove
    [0.0158, 0.112], [0.0162, 0.119], [0.0212, 0.142], [0.0238, 0.152], [0.0244, 0.16], [0.0244, 0.171], [0.0236, 0.176], // body → head
    [0.0212, 0.176], [0.0206, 0.173], [0.0206, 0.173], [0, 0.173], // bezel lip + lens
  ];
  const g = lathe(prof, 20);
  // stand it along -Z: tail at +0.085, lens at -0.088
  const m = new THREE.Matrix4().makeTranslation(0, 0, 0.085).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  const zone = (p) => {
    const y = 0.085 - p.z; // 0 at tail → 0.176 at the front
    const r = Math.hypot(p.x, p.y);
    if (y > 0.1725 && r < 0.0207) return 'lens';
    if (y < 0.0165) return 'rubber';
    if (y > 0.166) return 'bezel';
    if (y > 0.115) return 'head';
    if (y > 0.035 && y < 0.105) return 'knurl';
    return 'body';
  };
  M.add(g, {
    matrix: m,
    color: (p) => {
      const z = zone(p);
      return z === 'lens' ? [1.0, 0.94, 0.82] : z === 'rubber' ? [0.05, 0.05, 0.05] : z === 'bezel' ? [0.62, 0.62, 0.64] : [0.1, 0.1, 0.11];
    },
    pbr: (p) => {
      const z = zone(p);
      return z === 'lens' ? [0.05, 0.0, 1] : z === 'rubber' ? [0.85, 0, 0] : z === 'bezel' ? [0.28, 1, 0] : z === 'knurl' ? [0.55, 0.7, 0] : [0.38, 0.7, 0];
    },
    uvFn: (u, v, p) => (zone(p) === 'knurl' ? [A.R.knurl[0] + u * (A.R.knurl[2] - A.R.knurl[0]), A.R.knurl[1] + ((0.085 - p.z - 0.035) / 0.07) * (A.R.knurl[3] - A.R.knurl[1])] : [A.R.white[0] + 0.01, A.R.white[1] + 0.01]),
  });
  // rubber switch on top near the tail
  M.add(rbox([0, 0.0158, 0.058], [0.006, 0.0035, 0.008], 0.003), { color: [0.06, 0.06, 0.06], pbr: [0.8, 0, 0], uv: A.R.white });
  // a short wrist strap ring at the tail
  M.add(tube([0, 0, 0.088], [0, 0, 0.094], () => 0.006, { radial: 8, rings: 2 }), { color: [0.1, 0.1, 0.1], pbr: [0.5, 0.8, 0], uv: A.R.white });
  flashGeo = M.build();
  return flashGeo;
}

// returns { group, lens (Object3D at the front, light goes here), setOn(on), far, dispose }
export function makeFlashlight(far, litK) {
  const A = gearAtlas();
  const emis = { value: 0 };
  const farU = far || { value: new THREE.Color(0.05, 0.05, 0.05) };
  const mat = litMaterial({ map: A.map, vertexColors: true, roughness: 1, metalness: 0 }, 'flashlight', farU, emis, litK);
  const mesh = new THREE.Mesh(flashlightGeometry(), mat);
  mesh.castShadow = false;
  const group = new THREE.Group();
  group.add(mesh);
  const lens = new THREE.Object3D();
  lens.position.set(0, 0, -0.092);
  group.add(lens);
  return {
    group, mesh, lens, far: farU, emis,
    setOn(on, k = 1) { emis.value = on ? 3.2 * k : 0; },
    dispose() { mat.dispose(); },
  };
}

// ---------------------------------------------------------------
//  ITEMS
// ---------------------------------------------------------------
const itemGeos = {};
export function itemGeometry(type) {
  if (itemGeos[type]) return itemGeos[type];
  const A = gearAtlas();
  const M = new Mesher({ farc: true });
  const W = A.R.white;
  if (type === 'fuse') {
    // lying on its side along X: ceramic tube + brass end caps + knife blades + glowing core window
    const L = 0.13, r = 0.021;
    const rot = new THREE.Matrix4().makeRotationZ(-Math.PI / 2); // lathe Y axis → +X
    const lift = (m) => new THREE.Matrix4().makeTranslation(0, 0.025, 0).multiply(m);
    const body = lathe([[0, -L / 2], [r, -L / 2], [r, -0.012], [r * 0.9, -0.012], [r * 0.9, 0.012], [r, 0.012], [r, L / 2], [0, L / 2]], 22);
    // the recessed window in the middle glows orange
    const band = (p) => { const rr = Math.hypot(p.y - 0.025, p.z); return Math.abs(p.x) < 0.0122 && rr < 0.0199 && rr > 0.015; };
    M.add(body, {
      matrix: lift(rot),
      color: (p) => (band(p) ? [1.0, 0.5, 0.12] : [1, 1, 1]),
      pbr: (p) => (band(p) ? [0.25, 0, 1] : [0.55, 0, 0]),
      uvFn: (u, v, p) => (band(p) ? [W[0], W[1]] : [A.R.fuse[0] + u * (A.R.fuse[2] - A.R.fuse[0]), A.R.fuse[1] + clamp01((p.x + L / 2) / L) * (A.R.fuse[3] - A.R.fuse[1])]),
    });
    for (const s of [-1, 1]) {
      const cap = lathe([[0, 0], [0.0236, 0], [0.0236, 0.026], [0.02, 0.028], [0, 0.028]], 20);
      const m = new THREE.Matrix4().makeTranslation(s * (L / 2 - 0.004), 0.025, 0).multiply(new THREE.Matrix4().makeRotationZ(-s * Math.PI / 2));
      M.add(cap, { matrix: m, color: [0.78, 0.6, 0.3], pbr: [0.3, 1, 0], uv: W });
      M.add(rbox([s * (L / 2 + 0.036), 0.025, 0], [0.018, 0.012, 0.0022], 0.0015), { color: [0.85, 0.55, 0.38], pbr: [0.3, 1, 0], uv: W });
    }
  } else if (type === 'battery') {
    // 6V lantern battery: label on the sides, yellow top, two coil-spring terminals
    const hx = 0.034, hy = 0.056;
    const g = rbox([0, hy, 0], [hx, hy, hx], 0.006, { inner: 2 });
    M.add(g, {
      color: (p, n) => (Math.abs(n.y) > 0.8 ? (n.y > 0 ? [0.95, 0.76, 0.19] : [0.1, 0.1, 0.1]) : [1, 1, 1]),
      pbr: [0.5, 0, 0],
      uvFn: (u, v, p, n) => {
        if (Math.abs(n.y) > 0.8) return [W[0], W[1]];
        const a = (Math.atan2(p.x, p.z) / (Math.PI * 2) + 0.5);
        return [A.R.battery[0] + a * (A.R.battery[2] - A.R.battery[0]), A.R.battery[1] + clamp01(p.y / (hy * 2)) * (A.R.battery[3] - A.R.battery[1])];
      },
    });
    for (const sx of [-0.016, 0.016]) {
      const pts = [];
      for (let i = 0; i <= 64; i++) { const a = (i / 64) * Math.PI * 2 * 4.5, h = (i / 64) * 0.017; pts.push(new THREE.Vector3(sx + Math.cos(a) * 0.0055, hy * 2 + h, Math.sin(a) * 0.0055)); }
      const spring = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 96, 0.0011, 5, false);
      M.add(spring, { color: [0.72, 0.72, 0.74], pbr: [0.3, 1, 0], uv: W });
    }
  } else {
    // ALMOND WATER: PET bottle with ridges, label, cap; milky liquid inside (opaque look)
    const pts = [[0, 0], [0.024, 0], [0.03, 0.004], [0.0325, 0.012], [0.0325, 0.03], [0.0305, 0.036], [0.0325, 0.042], [0.0325, 0.12],
      [0.0305, 0.126], [0.0325, 0.132], [0.0325, 0.142], [0.026, 0.165], [0.016, 0.18], [0.0125, 0.188], [0.0125, 0.194], [0.0145, 0.195], [0.0145, 0.197], [0.0125, 0.197], [0.0125, 0.2]];
    const bottle = lathe(pts, 22);
    M.add(bottle, {
      color: (p) => (p.y > 0.044 && p.y < 0.118 ? [1, 1, 1] : [0.86, 0.85, 0.8]),
      pbr: (p) => (p.y > 0.044 && p.y < 0.118 ? [0.55, 0, 0] : [0.08, 0, 0.05]),
      uvFn: (u, v, p) => (p.y > 0.044 && p.y < 0.118 ? [A.R.water[0] + u * (A.R.water[2] - A.R.water[0]), A.R.water[1] + ((p.y - 0.044) / 0.074) * (A.R.water[3] - A.R.water[1])] : [W[0], W[1]]),
    });
    const cap = lathe([[0, 0.199], [0.0148, 0.199], [0.0152, 0.201], [0.0152, 0.218], [0.0138, 0.221], [0, 0.221]], 18);
    M.add(cap, { color: [0.18, 0.42, 0.75], pbr: [0.4, 0, 0], uv: W });
  }
  itemGeos[type] = M.build();
  return itemGeos[type];
}

// soft round glow (sprites, floor light pools)
let glowTex = null;
export function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

// 4-point sparkle (items catch the light now and then)
let sparkTex = null;
export function sparkTexture() {
  if (sparkTex) return sparkTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.translate(32, 32);
  for (const [a, l] of [[0, 30], [Math.PI / 2, 30], [Math.PI / 4, 14], [-Math.PI / 4, 14]]) {
    g.save(); g.rotate(a);
    const gr = g.createLinearGradient(-l, 0, l, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(-l, -1.5, l * 2, 3);
    g.restore();
  }
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, 8);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(-8, -8, 16, 16);
  sparkTex = new THREE.CanvasTexture(c);
  return sparkTex;
}

// flashlight beam pattern (the bright hot spot + ring you see from a real flashlight)
let cookieTex = null;
export function flashCookie() {
  if (cookieTex) return cookieTex;
  const N = 128;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1, r = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    let v = 0.2 + 0.25 * Math.max(0, 1 - r);                                       // dim spill
    v += 0.95 * Math.exp(-Math.pow(r / 0.26, 2));                                   // hot spot
    v += 0.28 * Math.exp(-Math.pow((r - 0.42) / 0.05, 2));                          // reflector ring
    v += 0.12 * Math.exp(-Math.pow((r - 0.62) / 0.08, 2));
    v *= 0.94 + 0.06 * Math.sin(a * 9 + r * 20);                                    // reflector facets
    v *= 1 - 0.1 * fbm(x / 9, y / 9, 3, 77);                                         // dust on the lens
    v *= r > 0.96 ? Math.max(0, 1 - (r - 0.96) / 0.04) : 1;
    const k = (y * N + x) * 4;
    img.data[k] = clamp01(v) * 255; img.data[k + 1] = clamp01(v * 0.97) * 255; img.data[k + 2] = clamp01(v * 0.9) * 255; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  cookieTex = new THREE.CanvasTexture(c);
  cookieTex.colorSpace = THREE.SRGBColorSpace;
  return cookieTex;
}

