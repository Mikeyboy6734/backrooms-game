// =============================================================
//  people.js — realistic people (your friends) and THE ENTITY.
//  Each one is a single bendy ("skinned") mesh made from code:
//  body, clothes, face, hair, hands, shoes and a backpack, plus a
//  skeleton that a procedural animator moves every frame (walk,
//  run, crouch, aim the flashlight, look up/down, collapse).
// =============================================================
import * as THREE from 'three';
import {
  Mesher, tube, blob, rbox, rectUV, paint, normalCanvas, canvasTex, fbm, vnoise, hash2, clamp01, sstep, lerp,
} from './kit.js';
import { litMaterial } from './world.js';
import { makeFlashlight, glowTexture } from './gear.js';

// ---------------- skeleton ----------------
export const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'jaw', 'upperArmL', 'foreArmL', 'handL', 'upperArmR', 'foreArmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', jaw: 'head',
  upperArmL: 'chest', foreArmL: 'upperArmL', handL: 'foreArmL', upperArmR: 'chest', foreArmR: 'upperArmR', handR: 'foreArmR',
  thighL: 'hips', shinL: 'thighL', footL: 'shinL', thighR: 'hips', shinR: 'thighR', footR: 'shinR',
};
const BI = Object.fromEntries(BONES.map((n, i) => [n, i]));
// joints given for the LEFT side (-x); the right side (+x) is mirrored. Characters face -z.
function joints(base) {
  const j = { ...base };
  for (const k of Object.keys(base)) if (k.endsWith('L')) { const p = base[k]; j[k.slice(0, -1) + 'R'] = [-p[0], p[1], p[2]]; }
  return j;
}
const PJ = joints({
  hips: [0, 0.975, 0], spine: [0, 1.095, 0], chest: [0, 1.27, 0], neck: [0, 1.475, 0.005], head: [0, 1.585, 0.01], jaw: [0, 1.6, -0.01],
  upperArmL: [-0.186, 1.425, 0.005], foreArmL: [-0.205, 1.14, 0.015], handL: [-0.216, 0.895, 0.005],
  thighL: [-0.092, 0.925, 0], shinL: [-0.098, 0.505, 0.012], footL: [-0.101, 0.088, 0.03],
});
const PJF = joints({
  hips: [0, 0.965, 0], spine: [0, 1.085, 0], chest: [0, 1.255, 0], neck: [0, 1.455, 0.005], head: [0, 1.56, 0.01], jaw: [0, 1.575, -0.01],
  upperArmL: [-0.172, 1.405, 0.005], foreArmL: [-0.19, 1.13, 0.015], handL: [-0.2, 0.895, 0.005],
  thighL: [-0.094, 0.915, 0], shinL: [-0.098, 0.5, 0.012], footL: [-0.1, 0.086, 0.03],
});
// the entity: 2.6 m, long limbs, hunched
const EJ = joints({
  hips: [0, 1.4, 0.02], spine: [0, 1.58, 0.03], chest: [0, 1.84, 0.05], neck: [0, 2.15, 0.03], head: [0, 2.27, 0.02], jaw: [0, 2.31, 0.02],
  upperArmL: [-0.245, 2.08, 0.05], foreArmL: [-0.275, 1.6, 0.06], handL: [-0.29, 1.12, 0.05],
  thighL: [-0.1, 1.36, 0.02], shinL: [-0.108, 0.74, 0.04], footL: [-0.112, 0.1, 0.06],
});

function makeRig(J) {
  const bones = {}, list = [];
  for (const n of BONES) {
    const b = new THREE.Bone();
    b.name = n;
    const p = J[n], par = PARENT[n];
    if (par) { const q = J[par]; b.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]); bones[par].add(b); }
    else b.position.set(p[0], p[1], p[2]);
    bones[n] = b; list.push(b);
  }
  return { bones, list, root: bones.hips };
}

// ---------------- skin weights ----------------
const w1 = (n) => () => [[BI[n], 1]];
// limb from joint a to joint b: blends into the parent near a and the child near b
function segW(a, b, self, parent, child, ba = 0.2, bb = 0.2, pMax = 0.5) {
  const ax = a[0], ay = a[1], az = a[2], dx = b[0] - ax, dy = b[1] - ay, dz = b[2] - az;
  const L2 = dx * dx + dy * dy + dz * dz;
  return (p) => {
    const t = clamp01(((p.x - ax) * dx + (p.y - ay) * dy + (p.z - az) * dz) / L2);
    if (parent && t < ba) { const w = pMax * (1 - sstep(0, ba, t)); return [[BI[parent], w], [BI[self], 1 - w]]; }
    if (child && t > 1 - bb) { const w = 0.5 * sstep(1 - bb, 1, t); return [[BI[child], w], [BI[self], 1 - w]]; }
    return [[BI[self], 1]];
  };
}
function torsoW(J) {
  const yS = J.spine[1], yC = J.chest[1], yN = J.neck[1], yA = J.upperArmL[1];
  return (p) => {
    const y = p.y;
    let out;
    if (y < yS - 0.04) out = [['hips', 1]];
    else if (y < yS + 0.05) { const k = sstep(yS - 0.04, yS + 0.05, y); out = [['hips', 1 - k], ['spine', k]]; }
    else if (y < yC - 0.03) out = [['spine', 1]];
    else if (y < yC + 0.08) { const k = sstep(yC - 0.03, yC + 0.08, y); out = [['spine', 1 - k], ['chest', k]]; }
    else out = [['chest', 1]];
    const ax = Math.abs(p.x), aw = Math.abs(J.upperArmL[0]);
    if (y > yC + 0.06 && ax > aw * 0.62) {
      const k = sstep(aw * 0.62, aw * 1.02, ax) * sstep(yC + 0.06, yA - 0.02, y) * 0.5;
      out = [['chest', 1 - k], [p.x < 0 ? 'upperArmL' : 'upperArmR', k]];
    }
    if (y > yN - 0.03 && ax < 0.09) { const k = sstep(yN - 0.03, yN + 0.07, y) * 0.65; out = [['chest', 1 - k], ['neck', k]]; }
    return out.map(([n, w]) => [BI[n], w]);
  };
}

// smooth curve through knots [[x, a, b, c...], ...] (catmull-rom)
function knots(K) {
  const n = K.length;
  return (x) => {
    if (x <= K[0][0]) return K[0].slice(1);
    if (x >= K[n - 1][0]) return K[n - 1].slice(1);
    let i = 1;
    while (K[i][0] < x) i++;
    const p0 = K[Math.max(0, i - 2)], p1 = K[i - 1], p2 = K[i], p3 = K[Math.min(n - 1, i + 1)];
    const t = (x - p1[0]) / (p2[0] - p1[0]), t2 = t * t, t3 = t2 * t;
    const out = [];
    for (let k = 1; k < p1.length; k++) {
      out.push(0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3));
    }
    return out;
  };
}
// vertical body part: knots [[y, width, depth, zShift], ...]
function trunk(K, y0, y1, o = {}) {
  const f = knots(K);
  return tube([0, y0, 0], [0, y1, 0], (t) => { const k = f(lerp(y0, y1, t)); return [k[1], k[0]]; }, {
    radial: o.radial || 24, rings: o.rings || 20, capA: o.capA, capB: o.capB, shape: o.shape,
    offset: (t) => [0, 0, f(lerp(y0, y1, t))[2] || 0], vMap: o.vMap || ((t) => t),
  });
}

// ---------------- texture atlas layout (512 x 512) ----------------
const AT = 512;
const PR = {
  HEAD: [0, 0, 256, 256], TORSO: [256, 0, 256, 128], SLEEVE: [256, 128, 256, 64], RIB: [256, 192, 128, 64], PACK: [384, 192, 128, 64],
  PANTS: [0, 256, 256, 64], LEG: [0, 320, 256, 64], SHOE: [256, 256, 128, 64], SOLE: [384, 256, 128, 32], LACE: [384, 288, 128, 32],
  SKIN: [256, 320, 128, 64], HAIR: [384, 320, 128, 64], EYE: [256, 384, 64, 64], GEAR: [320, 384, 64, 64], STRAP: [384, 384, 64, 64],
  DARK: [448, 384, 64, 64],
};
const UV = Object.fromEntries(Object.entries(PR).map(([k, [x, y, w, h]]) => [k, rectUV(AT, x + 2, y + 2, w - 4, h - 4)]));
const FLIPV = (u, v) => [u, 1 - v];

const PBR = {
  skin: [0.55, 0, 0], knit: [0.96, 0, 0], denim: [0.9, 0, 0], shoe: [0.62, 0, 0], sole: [0.82, 0, 0], lace: [0.9, 0, 0],
  hair: [0.5, 0, 0], eye: [0.07, 0, 0], pack: [0.7, 0, 0], strap: [0.85, 0, 0], gear: [0.32, 0.15, 0],
};

// ---------------- hands ----------------
// built in hand space: wrist at 0, fingers toward -y, palm facing +x (left hand), thumb toward -z.
const POSES = {
  relaxed: { f: [[0.22, 0.32, 0.22], [0.25, 0.36, 0.25], [0.3, 0.38, 0.27], [0.34, 0.4, 0.3]], thumb: [[0.42, -0.55, -0.72], [0.3, -0.85, -0.43], [0.26, -0.93, -0.25]] },
  grip: { f: [[1.32, 1.45, 0.95], [1.36, 1.5, 0.95], [1.38, 1.5, 0.95], [1.42, 1.48, 0.95]], thumb: [[0.55, -0.45, -0.7], [0.85, -0.25, -0.46], [0.86, 0.2, -0.47]] },
  claw: { f: [[0.45, 0.62, 0.55], [0.5, 0.66, 0.58], [0.55, 0.7, 0.6], [0.6, 0.72, 0.62]], thumb: [[0.5, -0.5, -0.7], [0.45, -0.8, -0.4], [0.5, -0.8, -0.3]] },
};
function handParts(pose, o = {}) {
  const P = POSES[pose];
  const s = o.scale || 1;
  const parts = [];
  // palm (slightly tapered toward the wrist)
  parts.push(rbox([0.001 * s, -0.047 * s, 0], [0.0128 * s, 0.045 * s, 0.038 * s], 0.0115 * s, {
    rs: o.hi ? 3 : 2,
    deform: (p) => { const k = sstep(-0.0 * s, -0.06 * s, p.y); p.z *= 0.86 + 0.14 * k; if (p.x > 0) p.x *= 0.92; },
  }));
  const zs = [-0.027, -0.0092, 0.0092, 0.0262], lens = (o.long ? [0.16, 0.18, 0.17, 0.14] : [0.073, 0.081, 0.076, 0.061]);
  const rads = o.long ? [0.0072, 0.0074, 0.007, 0.0064] : [0.0091, 0.0094, 0.009, 0.0079];
  for (let f = 0; f < 4; f++) {
    let px = 0.003 * s, py = -0.088 * s, pz = zs[f] * s;
    let ang = 0;
    const segL = [0.46, 0.3, 0.24];
    for (let k = 0; k < 3; k++) {
      ang += P.f[f][k];
      const L = lens[f] * segL[k] * s;
      const spread = (zs[f] * 0.12) * s;
      const nx = px + Math.sin(ang) * L, ny = py - Math.cos(ang) * L, nz = pz + spread;
      const r0 = rads[f] * s * (1 - k * 0.1), r1 = rads[f] * s * (1 - (k + 1) * 0.1);
      parts.push({ g: tube([px, py, pz], [nx, ny, nz], (t) => lerp(r0, r1, t), { radial: o.hi ? 9 : 6, rings: o.hi ? 5 : 3, capA: r0 * 0.9, capB: r1 * 0.95, ref: [1, 0, 0] }), k, f });
      px = nx; py = ny; pz = nz;
    }
    if (o.claws) parts.push({ g: tube([px, py, pz], [px + Math.sin(ang + 0.5) * 0.035, py - Math.cos(ang + 0.5) * 0.035, pz], (t) => lerp(0.0052, 0.0004, t), { radial: 6, rings: 3, capA: 0.004 }), claw: true });
  }
  // thumb
  let tx = 0.012 * s, ty = -0.02 * s, tz = -0.03 * s;
  const tl = [0.036, 0.03, 0.024];
  for (let k = 0; k < 3; k++) {
    const d = P.thumb[k], dl = Math.hypot(d[0], d[1], d[2]);
    const L = tl[k] * s * (o.long ? 1.6 : 1);
    const nx = tx + d[0] / dl * L, ny = ty + d[1] / dl * L, nz = tz + d[2] / dl * L;
    const r0 = (0.0118 - k * 0.0012) * s, r1 = (0.0106 - k * 0.0012) * s;
    parts.push({ g: tube([tx, ty, tz], [nx, ny, nz], (t) => lerp(r0, r1, t), { radial: o.hi ? 9 : 6, rings: o.hi ? 5 : 3, capA: r0 * 0.9, capB: r1 * 0.9, ref: [1, 0, 0] }) });
    tx = nx; ty = ny; tz = nz;
  }
  return parts.map((p) => (p.isBufferGeometry ? { g: p } : p));
}
export function handGeometry(pose, region = 'SKIN', mirror = false) {
  const M = new Mesher();
  const m = mirror ? new THREE.Matrix4().makeScale(-1, 1, 1) : null;
  for (const p of handParts(pose)) M.add(p.g, { matrix: m, uv: UV[region], pbr: PBR.skin });
  return M.build();
}

// ---------------- head sculpting ----------------
const EYE_A = 0.37, EYE_B = 0.035;
function headDeform(R, female) {
  return (d, out) => {
    const al = Math.atan2(d[0], -d[2]), be = Math.asin(Math.max(-1, Math.min(1, d[1])));
    let x = d[0] * R[0], y = d[1] * R[1], z = d[2] * R[2];
    if (d[1] < 0) { const k = -d[1]; x *= 1 - 0.27 * k * k; z *= 1 - 0.1 * k; } // jaw narrows toward the chin
    if (d[2] < 0) z *= 0.93 + 0.07 * Math.abs(d[0]);                               // flatter face
    if (d[2] > 0) z *= 1 + 0.06 * Math.max(0, d[1] + 0.2);                          // back of the skull
    if (d[1] < -0.25 && d[2] < 0) z -= 0.011 * sstep(0.25, 0.8, -d[1]) * -d[2] * sstep(0.5, 0, Math.abs(al)); // chin
    // eye sockets
    const fa = Math.abs(al);
    const es = Math.exp(-(((fa - EYE_A) / 0.15) ** 2 + ((be - EYE_B) / 0.11) ** 2));
    const k = 1 - es * 0.07;
    x *= k; z *= k;
    // brow + cheekbones
    const br = Math.exp(-(((fa - 0.36) / 0.25) ** 2 + ((be - 0.2) / 0.07) ** 2)) * 0.045;
    const ck = Math.exp(-(((fa - 0.62) / 0.2) ** 2 + ((be + 0.12) / 0.12) ** 2)) * 0.035;
    const lp = Math.exp(-((al / 0.2) ** 2 + ((be + 0.77) / 0.09) ** 2)) * 0.04; // lips
    const kk = 1 + br + ck + lp;
    x *= kk; z *= kk;
    if (female) { x *= 0.97; y *= 0.98; }
    out[0] = x; out[1] = y; out[2] = z;
  };
}
// angles (around, up) → point on the sculpted head
function headPoint(C, R, al, be, female, push = 0) {
  const d = [Math.cos(be) * Math.sin(al), Math.sin(be), -Math.cos(be) * Math.cos(al)];
  const out = [0, 0, 0];
  headDeform(R, female)(d, out);
  const l = Math.hypot(out[0], out[1], out[2]);
  return [C[0] + out[0] * (1 + push / l), C[1] + out[1] * (1 + push / l), C[2] + out[2] * (1 + push / l)];
}
// where hair grows (1) or not (0), by angle around the head (al) and up (be)
const HAIRLINE = knots([[0, 0.8], [0.45, 0.74], [0.8, 0.6], [1.2, 0.42], [1.55, 0.3], [1.9, 0.12], [2.4, -0.38], [Math.PI, -0.62]]);
function hairline(al) { return HAIRLINE(Math.abs(al))[0]; }

// ---------------- person geometry (cached per style) ----------------
const geoCache = new Map();
function personGeometry(st) {
  const key = `${st.build}|${st.hair}|${st.pack ? 1 : 0}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const F = st.build === 'f';
  const J = F ? PJF : PJ;
  const M = new Mesher({ skin: true });
  const add = (g, region, pbr, skin, extra = {}) => M.add(g, { uv: UV[region], pbr, skin, ...extra });
  const tW = torsoW(J);
  const sx = F ? 0.92 : 1, hx = F ? 1.05 : 1;

  // ---- jeans (hips) ----
  add(trunk([
    [0.795, 0.14 * hx, 0.1, 0.004], [0.83, 0.16 * hx, 0.112, 0.008], [0.88, 0.171 * hx, 0.12, 0.013], [0.95, 0.167 * hx, 0.115, 0.006], [1.03, 0.154, 0.106, 0],
  ], 0.795, 1.03, { capA: 0.05, rings: 12, vMap: (t) => t }), 'PANTS', PBR.denim, tW);
  // ---- hoodie ----
  const hood = trunk([
    [0.925, 0.178 * hx, 0.13, 0.006], [1.0, 0.171, 0.123, 0.004], [1.1, 0.163 * (F ? 0.95 : 1), 0.116, 0],
    [1.2, 0.172 * sx, 0.12, -0.004], [1.3, 0.183 * sx, F ? 0.13 : 0.125, F ? -0.012 : -0.008], [1.38, 0.19 * sx, 0.12, -0.004],
    [1.43, 0.186 * sx, 0.108, 0], [1.475, 0.13 * sx, 0.088, 0.005], [1.51, 0.074, 0.066, 0.008], [1.528, 0.064, 0.06, 0.008],
  ], 0.925, 1.528, { rings: 22 });
  add(hood, 'TORSO', PBR.knit, tW);
  // waistband (rib)
  add(tube([0, 0.918, 0.006], [0, 0.97, 0.005], () => [0.133, 0.18 * hx], { radial: 24, rings: 3, capA: 0, vMap: (t) => t }), 'RIB', PBR.knit, tW);
  // hood lying behind the neck (unless it's up)
  if (st.hair !== 'hood') {
    const pts = [[-0.115, 1.455, -0.045], [-0.125, 1.5, 0.045], [-0.07, 1.53, 0.1], [0, 1.535, 0.12], [0.07, 1.53, 0.1], [0.125, 1.5, 0.045], [0.115, 1.455, -0.045]]
      .map((p) => new THREE.Vector3(p[0] * sx, p[1] - (F ? 0.02 : 0), p[2]));
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.036, 10, false), 'RIB', PBR.knit, (p) => [[BI.chest, 0.75], [BI.neck, 0.25]]);
    // drawstrings
    for (const s of [-1, 1]) {
      const a = new THREE.Vector3(s * 0.032, 1.462 - (F ? 0.02 : 0), -0.104), b = new THREE.Vector3(s * 0.038, 1.33 - (F ? 0.02 : 0), -0.13);
      add(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 4, 0.0035, 5, false), 'LACE', PBR.lace, w1('chest'));
      add(blob([b.x, b.y - 0.006, b.z], [0.0045, 0.009, 0.0045], { cols: 6, rows: 5 }), 'LACE', PBR.lace, w1('chest'));
    }
  }
  // ---- neck ----
  add(tube([0, J.neck[1] - 0.035, 0.006], [0, J.head[1] + 0.06, 0.016], (t) => lerp(0.053, 0.047, t) * (F ? 0.9 : 1), { radial: 14, rings: 6, capB: 0.02 }), 'SKIN', PBR.skin,
    (p) => {
      const k = sstep(J.neck[1] - 0.02, J.head[1] + 0.03, p.y);
      return k < 0.5 ? [[BI.chest, 1 - k * 2], [BI.neck, k * 2]] : [[BI.neck, 2 - k * 2], [BI.head, k * 2 - 1]];
    });
  // ---- head ----
  const HC = [0, J.head[1] + 0.083, -0.004], HR = F ? [0.08, 0.108, 0.094] : [0.083, 0.112, 0.098];
  add(blob(HC, HR, { cols: 32, rows: 22, deform: headDeform(HR, F) }), 'HEAD', PBR.skin, w1('head'), { uvFn: FLIPV });
  // ears
  for (const s of [-1, 1]) {
    const ex = s * (HR[0] * 0.98);
    const m = new THREE.Matrix4().makeTranslation(ex, HC[1] - 0.006, HC[2] + 0.014).multiply(new THREE.Matrix4().makeRotationY(s * 0.35)).multiply(new THREE.Matrix4().makeRotationX(-0.12));
    add(blob([0, 0, 0], [0.0085, 0.029, 0.018], { cols: 10, rows: 8, deform: (d, out) => { out[0] = d[0] * 0.0085 * (d[2] > 0 ? 1.3 : 0.7); out[1] = d[1] * 0.029; out[2] = d[2] * 0.018; } }), 'SKIN', PBR.skin, w1('head'), { matrix: m });
  }
  // nose: bridge + tip + nostril wings
  {
    const top = headPoint(HC, HR, 0, 0.03, F, -0.004), tip = headPoint(HC, HR, 0, -0.31, F, 0.019);
    add(tube(top, tip, (t) => lerp(0.0052, 0.0088, t), { radial: 10, rings: 6, capA: 0.004, capB: 0.0085, ref: [0, 0, -1], shape: (th) => 1 + 0.25 * Math.cos(th) }), 'SKIN', PBR.skin, w1('head'));
    for (const s of [-1, 1]) {
      const w = headPoint(HC, HR, s * 0.12, -0.33, F, 0.006);
      add(blob(w, [0.0072, 0.0058, 0.0075], { cols: 8, rows: 6 }), 'SKIN', PBR.skin, w1('head'));
    }
  }
  // eyeballs
  for (const s of [-1, 1]) {
    const p = headPoint(HC, HR, s * EYE_A, EYE_B, F, -0.0078);
    add(blob(p, [0.0112, 0.0112, 0.0112], { cols: 12, rows: 8 }), 'EYE', PBR.eye, w1('head'), { uvFn: FLIPV });
    // upper eyelid (a little skin shelf over the eye)
    const lid = headPoint(HC, HR, s * EYE_A, EYE_B + 0.095, F, -0.0032);
    add(blob(lid, [0.0148, 0.0048, 0.009], { cols: 8, rows: 5 }), 'SKIN', PBR.skin, w1('head'));
  }
  // ---- hair ----
  const hairShell = (mask, scale, region, pbr) => {
    const def = headDeform(HR, F);
    add(blob(HC, HR, {
      cols: 26, rows: 18,
      deform: (d, out) => {
        def(d, out);
        const al = Math.atan2(d[0], -d[2]), be = Math.asin(Math.max(-1, Math.min(1, d[1])));
        const m = mask(al, be, d);
        const s = lerp(0.975, scale(al, be, d), m);
        out[0] *= s; out[1] *= s; out[2] *= s;
      },
    }), region, pbr, w1('head'), { uvFn: FLIPV });
  };
  if (st.hair === 'short' || st.hair === 'long') {
    hairShell((al, be) => sstep(hairline(al) - 0.03, hairline(al) + 0.07, be), (al, be, d) => 1.06 + 0.035 * Math.max(0, d[1]) + 0.012 * vnoise(al * 6, be * 6, 3), 'HAIR', PBR.hair);
    if (st.hair === 'long') {
      // long hair falling down the back
      const f = knots([[0, 0.075, 0.03], [0.5, 0.085, 0.026], [0.85, 0.075, 0.02], [1, 0.05, 0.012]]);
      add(tube([0, HC[1] - 0.01, HC[2] + 0.075], [0, J.chest[1] + 0.06, 0.16], (t) => { const k = f(t); return [k[1], k[0]]; }, {
        radial: 14, rings: 10, capB: 0.02, offset: (t) => [0, 0, Math.sin(t * Math.PI) * 0.03],
      }), 'HAIR', PBR.hair, (p) => {
        const k = sstep(HC[1] - 0.05, J.chest[1] + 0.1, p.y);
        return k > 0.5 ? [[BI.head, (k - 0.5) * 2], [BI.neck, 1 - (k - 0.5) * 2]] : [[BI.neck, k * 2], [BI.chest, 1 - k * 2]];
      }, { uvFn: (u, v) => [u, v] });
    }
  } else if (st.hair === 'beanie') {
    hairShell((al, be) => sstep(hairline(al) - 0.04, hairline(al) + 0.06, be), () => 1.05, 'HAIR', PBR.hair); // hair under the hat
    hairShell((al, be) => sstep(0.2 + 0.18 * Math.cos(al), 0.26 + 0.18 * Math.cos(al), be),
      (al, be) => 1.1 + 0.035 * (1 - sstep(0.26 + 0.18 * Math.cos(al), 0.42 + 0.18 * Math.cos(al), be)), 'RIB', PBR.knit);
  } else if (st.hair === 'hood') {
    const face = (al, be) => Math.max(0, 1 - sstep(0.75, 1.05, Math.abs(al))) * sstep(-1.25, -0.9, be) * (1 - sstep(0.52, 0.72, be));
    hairShell((al, be) => sstep(hairline(al) - 0.04, hairline(al) + 0.06, be), () => 1.045, 'HAIR', PBR.hair);
    hairShell((al, be) => (1 - face(al, be)) * sstep(-1.35, -0.95, be + (Math.abs(al) > 2 ? 0.4 : 0)),
      (al, be, d) => 1.2 + 0.05 * Math.max(0, d[1]) + 0.04 * Math.max(0, d[2]), 'RIB', PBR.knit);
  }
  // ---- arms (sleeves) + hands ----
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? -1 : 1;
    const sh = J['upperArm' + side], el = J['foreArm' + side], wr = J['hand' + side];
    const a0 = [sh[0] - s * 0.02, sh[1] + 0.012, sh[2]];
    add(tube(a0, [el[0], el[1] - 0.015, el[2]], (t) => lerp(0.06, 0.05, t) * (1 + 0.06 * Math.sin(t * Math.PI)) * (F ? 0.9 : 1), { radial: 14, rings: 9, capA: 0.05, capB: 0.03 }),
      'SLEEVE', PBR.knit, segW(sh, el, 'upperArm' + side, 'chest', 'foreArm' + side, 0.22, 0.22, 0.45));
    add(tube([el[0], el[1] + 0.02, el[2]], [wr[0], wr[1] + 0.01, wr[2]], (t) => lerp(0.05, 0.041, t) * (1 + 0.05 * Math.sin(t * 2.6)) * (F ? 0.9 : 1), { radial: 14, rings: 8, capA: 0.03 }),
      'SLEEVE', PBR.knit, segW(el, wr, 'foreArm' + side, 'upperArm' + side, 'hand' + side, 0.22, 0.1));
    // cuff
    add(tube([wr[0], wr[1] + 0.05, wr[2]], [wr[0], wr[1] + 0.004, wr[2]], () => 0.042 * (F ? 0.9 : 1), { radial: 14, rings: 2 }), 'RIB', PBR.knit, w1('foreArm' + side));
    // wrist + hand
    add(tube([wr[0], wr[1] + 0.03, wr[2]], [wr[0], wr[1] - 0.025, wr[2]], () => [0.024, 0.03].map((v) => v * (F ? 0.9 : 1)), { radial: 10, rings: 3, ref: [0, 0, 1] }), 'SKIN', PBR.skin,
      (p) => [[BI['foreArm' + side], p.y > wr[1] ? 0.6 : 0.2], [BI['hand' + side], p.y > wr[1] ? 0.4 : 0.8]]);
    const m = new THREE.Matrix4().makeTranslation(wr[0], wr[1], wr[2]);
    if (s > 0) m.multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
    if (F) m.multiply(new THREE.Matrix4().makeScale(0.9, 0.92, 0.9));
    for (const p of handParts(side === 'R' ? 'grip' : 'relaxed')) add(p.g, 'SKIN', PBR.skin, (q) => [[BI['hand' + side], 1]], { matrix: m });
  }
  // ---- legs (jeans) + shoes ----
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? -1 : 1;
    const hp = J['thigh' + side], kn = J['shin' + side], an = J['foot' + side];
    add(tube([hp[0] - s * 0.005, hp[1] + 0.06, hp[2] + 0.005], [kn[0], kn[1] - 0.01, kn[2]], (t) => lerp(0.093, 0.064, t) * hx * (1 + 0.04 * Math.sin(t * Math.PI)), { radial: 16, rings: 10, capA: 0.06 }),
      'LEG', PBR.denim, segW(hp, kn, 'thigh' + side, 'hips', 'shin' + side, 0.25, 0.2, 0.5));
    add(tube([kn[0], kn[1] + 0.03, kn[2]], [an[0], an[1] + 0.03, an[2] - 0.004], (t) => lerp(0.064, 0.058, t) * (1 + 0.05 * Math.sin(t * 2.2)), { radial: 16, rings: 9, capA: 0.04 }),
      'LEG', PBR.denim, segW(kn, an, 'shin' + side, 'thigh' + side, 'foot' + side, 0.2, 0.08));
    // sneaker
    const sc = [an[0], 0.048, an[2] - 0.075];
    add(blob(sc, [0.046, 0.06, 0.13], {
      cols: 18, rows: 12,
      deform: (d, out) => {
        out[0] = d[0] * 0.045 * (d[2] < 0 ? 1.0 : 0.92); out[2] = d[2] * 0.132;
        out[1] = d[1] < 0 ? d[1] * 0.026 : d[1] * (0.074 - 0.04 * sstep(-0.3, 0.85, -d[2]));
      },
    }), 'SHOE', PBR.shoe, (p) => (p.y > 0.085 ? [[BI['foot' + side], 0.7], [BI['shin' + side], 0.3]] : [[BI['foot' + side], 1]]), { uvFn: FLIPV });
    add(rbox([sc[0], 0.013, sc[2]], [0.049, 0.013, 0.136], 0.01, { inner: 2, rs: 2 }), 'SOLE', PBR.sole, w1('foot' + side));
  }
  // ---- backpack ----
  if (st.pack) {
    const cy = J.chest[1] - 0.03;
    add(rbox([0, cy, 0.2], [0.145 * sx, 0.19, 0.072], 0.05, { inner: 2, rs: 2, deform: (p) => { p.z += 0.02 * (1 - (p.y / 0.19) ** 2) * (1 - (p.x / 0.145) ** 2); } }), 'PACK', PBR.pack, w1('chest'));
    add(rbox([0, cy - 0.08, 0.282], [0.1 * sx, 0.075, 0.026], 0.022, { rs: 2 }), 'PACK', PBR.pack, w1('chest'));
    add(rbox([0, cy + 0.2, 0.17], [0.03, 0.02, 0.012], 0.008, { rs: 1 }), 'STRAP', PBR.strap, w1('chest')); // grab handle
    for (const s of [-1, 1]) {
      const pts = [[0.075, cy + 0.17, 0.135], [0.095, J.upperArmL[1] + 0.045, 0.05], [0.1, J.upperArmL[1] + 0.025, -0.065], [0.105, J.chest[1] + 0.07, -0.128], [0.13, J.chest[1] - 0.09, -0.112], [0.165, J.spine[1] + 0.01, -0.02], [0.13, cy - 0.17, 0.13]]
        .map((p) => new THREE.Vector3(s * p[0] * sx, p[1], p[2]));
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 22, 0.011, 5, false), 'STRAP', PBR.strap, w1('chest'));
    }
  }
  const g = M.build();
  geoCache.set(key, g);
  return g;
}

// ---------------- textures: generic tiles (made once) ----------------
let TILES = null;
function tiles() {
  if (TILES) return TILES;
  const T = {};
  T.knit = paint(256, 128, (x, y, o) => {
    const n = fbm(x / 8, y / 8, 3, 11, 32), fold = fbm(x / 40, y / 22, 2, 12, 6.4);
    const rib = 0.5 + 0.5 * Math.sin(x * Math.PI / 2);
    const v = 0.8 + 0.1 * n + 0.025 * rib - 0.09 * fold;
    o[0] = o[1] = o[2] = v; o[3] = n * 0.4 + rib * 0.15 - fold * 0.6;
  });
  T.denim = paint(256, 64, (x, y, o) => {
    const tw = ((x + y * 2) % 6) < 3 ? 1 : 0;
    const n = fbm(x / 6, y / 6, 2, 21, 256 / 6 | 0), streak = fbm(x / 2.5, y / 32, 2, 22, 102);
    const v = 0.74 + 0.07 * tw + 0.1 * n + 0.1 * (streak - 0.5);
    o[0] = o[1] = o[2] = v; o[3] = tw * 0.3 + n * 0.3;
  });
  T.canvas = paint(128, 64, (x, y, o) => { const n = vnoise(x / 1.5, y / 1.5, 31); const v = 0.82 + 0.1 * n; o[0] = o[1] = o[2] = v; o[3] = n * 0.4; });
  T.rubber = paint(128, 32, (x, y, o) => { const g = (y % 8) < 2 ? 0.7 : 1; const v = (0.78 + 0.08 * vnoise(x / 3, y / 3, 41)) * g; o[0] = o[1] = o[2] = v; o[3] = g; });
  T.hair = paint(128, 64, (x, y, o) => {
    const s = fbm(x / 1.4, y / 16, 3, 51, 91), c = fbm(x / 8, y / 8, 2, 52, 16);
    const v = 0.55 + 0.5 * s * (0.7 + 0.3 * c);
    o[0] = o[1] = o[2] = v; o[3] = s;
  });
  T.skin = paint(128, 64, (x, y, o) => { const n = fbm(x / 5, y / 5, 3, 61, 25); const v = 0.93 + 0.07 * n; o[0] = v; o[1] = v * 0.99; o[2] = v * 0.98; o[3] = n * 0.15; });
  T.nylon = paint(128, 64, (x, y, o) => {
    const grid = (x % 9 === 0 || y % 9 === 0) ? 1 : 0;
    const n = vnoise(x / 2, y / 2, 71);
    const v = 0.78 + 0.06 * n + 0.07 * grid;
    o[0] = o[1] = o[2] = v; o[3] = grid * 0.5 + n * 0.2;
  });
  T.web = paint(64, 64, (x, y, o) => { const v = 0.75 + 0.15 * ((y % 4) < 2 ? 1 : 0) + 0.06 * vnoise(x, y, 81); o[0] = o[1] = o[2] = v; o[3] = (y % 4) < 2 ? 0.4 : 0; });
  // shared normal map for everyone
  const nc = document.createElement('canvas'); nc.width = nc.height = AT;
  const ng = nc.getContext('2d');
  ng.fillStyle = 'rgb(128,128,255)'; ng.fillRect(0, 0, AT, AT);
  const put = (tile, R, k) => ng.drawImage(normalCanvas(tile.height, tile.w, tile.h, k), R[0], R[1], R[2], R[3]);
  put(T.knit, PR.TORSO, 3); put(T.knit, PR.SLEEVE, 3); put(T.knit, PR.RIB, 4); put(T.nylon, PR.PACK, 2);
  put(T.denim, PR.PANTS, 3); put(T.denim, PR.LEG, 3); put(T.canvas, PR.SHOE, 2); put(T.rubber, PR.SOLE, 2);
  put(T.hair, PR.HAIR, 2.5); put(T.web, PR.STRAP, 2);
  T.normal = canvasTex(nc, false);
  TILES = T;
  return T;
}

const hex = (c) => '#' + new THREE.Color(c[0], c[1], c[2]).getHexString();
function faceCanvas(app) {
  const sk = app.skin, hc = app.hairCol, F = app.build === 'f';
  const lipC = [sk[0] * 0.78, sk[1] * 0.5, sk[2] * 0.5];
  const shell = app.hair;
  return paint(256, 256, (x, y, o) => {
    const u = (x + 0.5) / 256, v = (y + 0.5) / 256;
    const th = v * Math.PI, ph = u * Math.PI * 2;
    const dx = Math.sin(th) * Math.sin(ph), dz = Math.sin(th) * Math.cos(ph);
    const be = Math.PI / 2 - th, al = Math.atan2(dx, -dz), fa = Math.abs(al);
    const G = (a, b) => Math.exp(-(a * a + b * b));
    const n = fbm(x / 8, y / 8, 3, 91, 32);
    let r = sk[0] * (0.93 + 0.08 * n), g = sk[1] * (0.93 + 0.08 * n), b = sk[2] * (0.93 + 0.08 * n);
    // warm/red areas: cheeks, nose, ears
    const red = G((fa - 0.6) / 0.22, (be + 0.3) / 0.17) * 0.6 + G(al / 0.1, (be + 0.3) / 0.1) * 0.5 + G((fa - Math.PI / 2) / 0.25, be / 0.3) * 0.4;
    r *= 1 + 0.06 * red; g *= 1 - 0.07 * red; b *= 1 - 0.07 * red;
    // soft shading baked in: eye sockets, under the brow, nose sides, under the chin
    let sh = 1 - 0.22 * G((fa - EYE_A) / 0.16, (be - EYE_B) / 0.11) - 0.1 * G((fa - 0.13) / 0.06, (be + 0.15) / 0.18)
      - 0.25 * sstep(-1.05, -1.45, be) - 0.12 * G((fa - 0.3) / 0.08, (be + 0.55) / 0.08);
    r *= sh; g *= sh; b *= sh;
    // eyebrows
    const browY = 0.255 + 0.05 * Math.cos((fa - 0.37) * 3.2) - (F ? -0.01 : 0);
    const brow = (fa > 0.15 && fa < 0.62) ? sstep(F ? 0.022 : 0.032, 0.006, Math.abs(be - browY)) * sstep(0.15, 0.22, fa) * sstep(0.62, 0.52, fa) * (0.75 + 0.25 * vnoise(x / 1.5, y / 1.5, 92)) : 0;
    r = lerp(r, hc[0] * 0.7, brow); g = lerp(g, hc[1] * 0.7, brow); b = lerp(b, hc[2] * 0.7, brow);
    // eyelid line + lashes
    const lid = (fa > 0.25 && fa < 0.5) ? sstep(0.018, 0.004, Math.abs(be - (EYE_B + 0.075 - 0.08 * ((fa - EYE_A) / 0.13) ** 2))) : 0;
    r *= 1 - 0.5 * lid; g *= 1 - 0.5 * lid; b *= 1 - 0.5 * lid;
    // lips
    const lw = 0.23;
    if (fa < lw) {
      const k = 1 - (fa / lw) ** 2;
      const up = sstep(0.06 * k + 0.005, 0.0, be + 0.765) * (be > -0.765 ? 1 : 0);
      const lo = sstep(0.075 * k + 0.005, 0.0, -(be + 0.765)) * (be <= -0.765 ? 1 : 0);
      const lip = Math.max(up * 0.9, lo) * sstep(lw, lw * 0.7, fa);
      r = lerp(r, lipC[0], lip * (F ? 0.85 : 0.6)); g = lerp(g, lipC[1], lip * (F ? 0.85 : 0.6)); b = lerp(b, lipC[2], lip * (F ? 0.85 : 0.6));
      const line = sstep(0.01, 0.0, Math.abs(be + 0.765)) * sstep(lw, lw * 0.6, fa);
      r *= 1 - 0.55 * line; g *= 1 - 0.6 * line; b *= 1 - 0.6 * line;
    }
    // nostrils
    const nos = G((fa - 0.075) / 0.03, (be + 0.37) / 0.03);
    r *= 1 - 0.6 * nos; g *= 1 - 0.65 * nos; b *= 1 - 0.65 * nos;
    // stubble
    if (app.beard && !F) {
      const area = sstep(-0.42, -0.62, be) * sstep(1.75, 1.3, fa) * (1 - sstep(0.012, 0.0, Math.abs(be + 0.765)) * 0) - G(al / 0.13, (be + 0.77) / 0.06) * 0.6;
      const dots = vnoise(x * 1.3, y * 1.3, 93) > 0.45 ? 1 : 0.4;
      const k = clamp01(area) * dots * 0.55;
      r = lerp(r, hc[0] * 0.5, k); g = lerp(g, hc[1] * 0.5, k); b = lerp(b, hc[2] * 0.5, k);
    }
    // scalp hair (under the hair mesh, also shows on buzz cuts)
    {
      const hl = hairline(al) - (shell === 'buzz' ? 0.04 : 0);
      const hm = sstep(hl - 0.02, hl + 0.05, be);
      const hn = 0.6 + 0.4 * fbm(x / 1.2, y / 6, 2, 94, 213);
      const k = hm * (shell === 'buzz' ? 0.8 : 1);
      r = lerp(r, hc[0] * hn, k); g = lerp(g, hc[1] * hn, k); b = lerp(b, hc[2] * hn, k);
    }
    o[0] = r; o[1] = g; o[2] = b;
  }).canvas;
}

function personAtlas(app) {
  const T = tiles();
  const c = document.createElement('canvas'); c.width = c.height = AT;
  const g = c.getContext('2d');
  g.fillStyle = '#808080'; g.fillRect(0, 0, AT, AT);
  const tint = (tile, R, col, bright = 1.12) => {
    g.drawImage(tile.canvas, R[0], R[1], R[2], R[3]);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = hex(col.map((v) => Math.min(1, v * bright)));
    g.fillRect(R[0], R[1], R[2], R[3]);
    g.globalCompositeOperation = 'source-over';
  };
  tint(T.knit, PR.TORSO, app.top); tint(T.knit, PR.SLEEVE, app.top); tint(T.knit, PR.RIB, app.top.map((v) => v * 0.88));
  tint(T.nylon, PR.PACK, app.pack); tint(T.web, PR.STRAP, [0.12, 0.12, 0.13]);
  tint(T.denim, PR.PANTS, app.pants); tint(T.denim, PR.LEG, app.pants);
  tint(T.canvas, PR.SHOE, app.shoe); tint(T.rubber, PR.SOLE, app.sole); tint(T.canvas, PR.LACE, [0.92, 0.91, 0.88]);
  tint(T.skin, PR.SKIN, app.skin, 1.0);
  tint(T.hair, PR.HAIR, app.hairCol, 1.0);
  g.fillStyle = '#26282b'; g.fillRect(PR.GEAR[0], PR.GEAR[1], PR.GEAR[2], PR.GEAR[3]);
  g.fillStyle = '#0d0d0d'; g.fillRect(PR.DARK[0], PR.DARK[1], PR.DARK[2], PR.DARK[3]);
  // --- hoodie details: pocket, side seams, hem ribbing, shoulder seams
  {
    const [x, y, w, h] = PR.TORSO;
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1.5;
    g.strokeRect(x + w * 0.36, y + h * 0.66, w * 0.28, h * 0.27);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + w * 0.36, y + h * 0.66, w * 0.28, 3);
    for (const sx of [0.25, 0.75]) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x + w * sx - 1, y, 2, h); }
    g.fillStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < w; i += 3) g.fillRect(x + i, y + h * 0.93, 1, h * 0.07);
    g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(x, y + h * 0.2, w, 2);
  }
  {
    const [x, y, w, h] = PR.SLEEVE;
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y, 2, h); g.fillRect(x + w - 2, y, 2, h);
    g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 1;
    for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x + w * 0.35, y + h * (0.35 + k * 0.05)); g.quadraticCurveTo(x + w * 0.5, y + h * (0.42 + k * 0.05), x + w * 0.65, y + h * (0.35 + k * 0.05)); g.stroke(); }
  }
  // --- jeans details: pockets, seams, waistband
  {
    const [x, y, w, h] = PR.PANTS;
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, y, w, h * 0.18);
    g.strokeStyle = 'rgba(230,190,120,0.55)'; g.lineWidth = 1;
    for (const px of [0.06, 0.8]) g.strokeRect(x + w * px, y + h * 0.28, w * 0.14, h * 0.4);
    for (const px of [0.33, 0.67]) { g.beginPath(); g.moveTo(x + w * px - 12, y + h * 0.2); g.quadraticCurveTo(x + w * px, y + h * 0.42, x + w * px + 10, y + h * 0.2); g.stroke(); }
    g.fillStyle = 'rgba(30,20,12,0.85)'; g.fillRect(x, y + 1, w, 5); // belt
    g.fillStyle = 'rgba(200,180,120,0.9)'; g.fillRect(x + w * 0.49, y, 5, 7);
  }
  {
    const [x, y, w, h] = PR.LEG;
    g.strokeStyle = 'rgba(230,190,120,0.45)'; g.lineWidth = 1;
    for (const px of [0.25, 0.75]) { g.beginPath(); g.moveTo(x + w * px, y); g.lineTo(x + w * px, y + h); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x + w * 0.4, y + h * 0.42, w * 0.2, h * 0.14); // worn knees
  }
  // --- sneakers: laces + stripe + toe cap
  {
    const [x, y, w, h] = PR.SHOE;
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x + w * 0.42, y + h * 0.08, w * 0.16, h * 0.38);
    g.strokeStyle = '#ecebe6'; g.lineWidth = 2;
    for (let k = 0; k < 5; k++) { const yy = y + h * (0.12 + k * 0.07); g.beginPath(); g.moveTo(x + w * 0.44, yy); g.lineTo(x + w * 0.56, yy + 3); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,0.35)';
    for (const px of [0.25, 0.75]) { g.beginPath(); g.ellipse(x + w * px, y + h * 0.5, w * 0.08, h * 0.08, 0.4, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x + w * 0.3, y + h * 0.62); g.quadraticCurveTo(x + w * 0.5, y + h * 0.5, x + w * 0.7, y + h * 0.62); g.stroke();
  }
  // --- face
  g.drawImage(faceCanvas(app), PR.HEAD[0], PR.HEAD[1]);
  // --- eyes: white + iris + pupil (front of the eyeball = middle of the square)
  {
    const [x, y, w, h] = PR.EYE;
    g.fillStyle = '#efe9e2'; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(200,120,110,0.35)'; g.fillRect(x, y, w * 0.12, h); g.fillRect(x + w * 0.88, y, w * 0.12, h);
    const cx = x + w / 2, cy = y + h / 2;
    g.fillStyle = hex(app.eye.map((v) => v * 0.6)); g.beginPath(); g.ellipse(cx, cy, 5.6, 11.2, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = hex(app.eye); g.beginPath(); g.ellipse(cx, cy, 4.6, 9.2, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#080808'; g.beginPath(); g.ellipse(cx, cy, 2.0, 4.0, 0, 0, Math.PI * 2); g.fill();
  }
  const map = canvasTex(c);
  return { map, normal: T.normal, canvas: c };
}

// ---------------- appearance from name + id (everyone sees the same look) ----------------
const SKINS = [[0.84, 0.67, 0.56], [0.8, 0.62, 0.5], [0.74, 0.55, 0.42], [0.66, 0.47, 0.35], [0.53, 0.37, 0.26], [0.41, 0.28, 0.2], [0.31, 0.21, 0.15]];
const HAIRS = [[0.08, 0.06, 0.05], [0.18, 0.12, 0.08], [0.32, 0.21, 0.12], [0.55, 0.4, 0.22], [0.75, 0.6, 0.35], [0.45, 0.17, 0.08], [0.2, 0.2, 0.2]];
const PANTS = [[0.2, 0.27, 0.42], [0.13, 0.17, 0.27], [0.1, 0.1, 0.11], [0.45, 0.4, 0.3], [0.3, 0.32, 0.3], [0.32, 0.4, 0.55]];
const SHOES = [[0.92, 0.92, 0.9], [0.12, 0.12, 0.13], [0.55, 0.15, 0.13], [0.3, 0.3, 0.33], [0.85, 0.8, 0.7]];
const PACKS = [[0.15, 0.2, 0.15], [0.12, 0.12, 0.14], [0.45, 0.12, 0.1], [0.12, 0.2, 0.38], [0.45, 0.35, 0.2]];
const EYES = [[0.33, 0.2, 0.1], [0.2, 0.12, 0.06], [0.25, 0.42, 0.6], [0.3, 0.45, 0.28], [0.45, 0.35, 0.2]];
const HAIRSTYLES = ['short', 'short', 'long', 'beanie', 'hood', 'buzz'];
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function appearance(name, id, color) {
  let seed = hashStr(String(name) + '#' + id);
  const r = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(r() * a.length)];
  const c = new THREE.Color(color || '#4fa3ff');
  // the hoodie is your player color (a bit more like real dyed cotton)
  const hsl = {}; c.getHSL(hsl); c.setHSL(hsl.h, Math.min(0.75, hsl.s * 0.85), Math.min(0.55, hsl.l * 0.85));
  const build = r() < 0.45 ? 'f' : 'm';
  const hair = pick(HAIRSTYLES);
  return {
    build, hair, beard: build === 'm' && r() < 0.35,
    skin: pick(SKINS), hairCol: pick(HAIRS), pants: pick(PANTS), shoe: pick(SHOES), sole: [0.88, 0.87, 0.84], pack: pick(PACKS), eye: pick(EYES),
    top: [c.r, c.g, c.b], height: (build === 'f' ? 0.96 : 1.0) + (r() - 0.5) * 0.06,
    packOn: r() < 0.7,
  };
}

// ---------------- a real person (other players) ----------------
const _v1 = new THREE.Vector3(), _q1 = new THREE.Quaternion();
export class Person {
  constructor(app) {
    this.app = app;
    const st = { build: app.build, hair: app.hair, pack: app.packOn };
    this.J = app.build === 'f' ? PJF : PJ;
    const geo = personGeometry(st);
    this.far = { value: new THREE.Color(0.06, 0.06, 0.06) };
    this.tex = personAtlas(app);
    this.mat = litMaterial({ map: this.tex.map, normalMap: this.tex.normal, roughness: 1, metalness: 0 }, 'person', this.far);
    this.mat.normalScale.set(0.8, 0.8);
    this.group = new THREE.Group();
    this.body = new THREE.Group();          // tilts when they fall
    this.group.add(this.body);
    const rig = makeRig(this.J);
    this.b = rig.bones;
    this.body.add(rig.root);
    this.body.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(rig.list);
    this.mesh = new THREE.SkinnedMesh(geo, this.mat);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.body.add(this.mesh);
    this.bindHips = this.b.hips.position.clone();
    this.group.scale.setScalar(app.height);
    // flashlight in the right fist (tilted through the fist, light out of the thumb side)
    this.torch = makeFlashlight(this.far);
    this.torch.group.position.set(-0.027, -0.083, -0.002);
    this.torch.group.rotation.x = -0.75;
    this.b.handR.add(this.torch.group);
    // VR headset (only for players in VR)
    const hs = new Mesher();
    hs.add(rbox([0, 0.088, -0.118], [0.086, 0.046, 0.045], 0.02, { inner: 2 }), { uv: UV.GEAR, pbr: PBR.gear });
    hs.add(tube([-0.083, 0.095, -0.09], [0.083, 0.095, -0.09], () => 0.004, { radial: 6, rings: 2 }), { uv: UV.GEAR, pbr: PBR.gear });
    const strap = [];
    for (let i = 0; i <= 16; i++) { const a = Math.PI * (i / 16); strap.push(new THREE.Vector3(Math.cos(a) * 0.092, 0.1 + Math.sin(a) * 0.012, -0.085 + Math.sin(a) * 0.2)); }
    hs.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(strap), 24, 0.008, 5, false), { uv: UV.STRAP, pbr: PBR.strap });
    this.headset = new THREE.Mesh(hs.build(), this.mat);
    this.headset.visible = false;
    this.b.head.add(this.headset);
    this.twitch = 0;
  }

  // st: { t, speed, phase, crouch (0..1), run (0..1), flash, pitch, dead (-1 or 0..), vr }
  pose(st) {
    const B = this.b;
    for (const n of BONES) B[n].rotation.set(0, 0, 0);
    B.hips.position.copy(this.bindHips);
    this.body.rotation.set(0, 0, 0); this.body.position.set(0, 0, 0);
    const c = st.crouch || 0;
    const amp = clamp01(st.speed / 3.0) * (1 - 0.4 * c), run = st.run || 0;
    const sw = Math.sin(st.phase), cw = Math.cos(st.phase);
    const legA = (0.42 + 0.32 * run) * amp;
    const kL = (0.07 + Math.pow(Math.max(0, cw), 1.4) * (0.85 + 0.75 * run)) * amp;
    const kR = (0.07 + Math.pow(Math.max(0, -cw), 1.4) * (0.85 + 0.75 * run)) * amp;
    B.thighL.rotation.x = sw * legA; B.thighR.rotation.x = -sw * legA;
    B.shinL.rotation.x = -kL; B.shinR.rotation.x = -kR;
    B.footL.rotation.x = -(sw * legA - kL) * 0.65 + Math.max(0, -sw) * 0.25 * amp;
    B.footR.rotation.x = -(-sw * legA - kR) * 0.65 + Math.max(0, sw) * 0.25 * amp;
    B.thighL.rotation.z = -0.03; B.thighR.rotation.z = 0.03;
    // hips bob, twist and sway
    B.hips.position.y -= 0.028 * amp * Math.abs(sw) + 0.02 * run;
    B.hips.rotation.y = -0.1 * sw * amp;
    B.hips.rotation.z = 0.035 * cw * amp;
    B.spine.rotation.x = -0.05 * amp - 0.17 * run;
    B.chest.rotation.y = 0.16 * sw * amp;
    // arms swing against the legs
    const armA = (0.3 + 0.45 * run) * amp;
    B.upperArmL.rotation.x = -sw * armA; B.upperArmR.rotation.x = sw * armA;
    B.upperArmL.rotation.z = -0.08; B.upperArmR.rotation.z = 0.08;
    B.foreArmL.rotation.x = 0.14 + 0.2 * amp + 0.95 * run + Math.max(0, -sw) * 0.15 * amp;
    B.foreArmR.rotation.x = 0.14 + 0.2 * amp + 0.95 * run + Math.max(0, sw) * 0.15 * amp;
    // standing still: breathing + weight shift
    const idle = 1 - clamp01(st.speed / 1.2);
    const br = Math.sin(st.t * 1.7);
    B.chest.rotation.x += br * 0.014 * idle;
    B.hips.rotation.z += Math.sin(st.t * 0.33) * 0.018 * idle;
    B.hips.position.x += Math.sin(st.t * 0.33) * 0.012 * idle;
    B.upperArmL.rotation.z -= (0.02 + br * 0.008) * idle; B.upperArmR.rotation.z += (0.02 + br * 0.008) * idle;
    // crouch
    if (c > 0.001) {
      B.hips.position.y -= 0.37 * c; B.hips.position.z += 0.14 * c;
      B.thighL.rotation.x += 1.15 * c; B.thighR.rotation.x += 1.15 * c;
      B.shinL.rotation.x -= 1.75 * c; B.shinR.rotation.x -= 1.75 * c;
      B.footL.rotation.x += 0.6 * c; B.footR.rotation.x += 0.6 * c;
      B.spine.rotation.x -= 0.3 * c; B.chest.rotation.x -= 0.12 * c;
      B.upperArmL.rotation.x += 0.45 * c; B.upperArmR.rotation.x += 0.45 * c;
      B.foreArmL.rotation.x += 0.35 * c; B.foreArmR.rotation.x += 0.35 * c;
    }
    // look up/down (keep the head level when leaning)
    const lean = B.spine.rotation.x + B.chest.rotation.x;
    const p = Math.max(-1.1, Math.min(1.1, st.pitch || 0));
    B.neck.rotation.x = -lean * 0.65 + p * 0.38;
    B.head.rotation.x = p * 0.5;
    // flashlight: right arm up, aiming where they look
    if (st.flash) {
      const E = 1.28 + p * 0.75;
      B.upperArmR.rotation.set(E - lean, 0.12, -0.2);
      B.foreArmR.rotation.set(0.18, 0, 0);
      B.handR.rotation.set(p - E - 0.18 + 0.75, 0, 0.05);
    } else {
      B.handR.rotation.x = 0.25;
    }
    // collapse when taken
    if (st.dead >= 0) {
      const k = clamp01(st.dead / 0.9);
      const kb = clamp01(k / 0.35);
      B.hips.position.y -= 0.3 * kb;
      B.thighL.rotation.x += 0.9 * kb; B.thighR.rotation.x += 0.7 * kb;
      B.shinL.rotation.x -= 1.4 * kb; B.shinR.rotation.x -= 1.2 * kb;
      B.neck.rotation.x -= 0.4 * kb;
      const fall = clamp01((k - 0.3) / 0.7);
      this.body.rotation.x = -fall * fall * 1.35;
      this.body.position.y = -fall * 0.05;
      B.upperArmL.rotation.x += 1.2 * fall; B.upperArmR.rotation.x += 1.0 * fall;
      B.upperArmL.rotation.z -= 0.5 * fall; B.upperArmR.rotation.z += 0.5 * fall;
    }
    this.headset.visible = !!st.vr;
  }

  // where the flashlight is + which way it points (world space)
  torchRay(pos, dir) {
    this.torch.lens.getWorldPosition(pos);
    this.torch.lens.getWorldQuaternion(_q1);
    dir.set(0, 0, -1).applyQuaternion(_q1);
  }

  dispose() {
    this.mat.dispose(); this.tex.map.dispose(); this.torch.dispose();
    this.headset.geometry.dispose();
    this.skeleton.dispose();
  }
}

// =================================================================
//   THE ENTITY — 2.6 m tall, starved, wet black skin, ribs, a jaw
//   that opens way too wide, long clawed fingers, glowing eyes.
// =================================================================
let ENT = null;
function entityAssets() {
  if (ENT) return ENT;
  const J = EJ;
  // ---- texture: dark wet skin with ribs, veins, sinews; mouth + teeth + claws
  const R = {
    BODY: [0, 0, 256, 256], LIMB: [256, 0, 256, 128], HEAD: [256, 128, 256, 128], MOUTH: [0, 256, 128, 64], TOOTH: [128, 256, 128, 64], CLAW: [256, 256, 128, 64],
  };
  const U = Object.fromEntries(Object.entries(R).map(([k, [x, y, w, h]]) => [k, rectUV(AT, x + 2, y + 2, w - 4, h - 4)]));
  const c = document.createElement('canvas'); c.width = c.height = AT;
  const g = c.getContext('2d');
  const H = new Float32Array(AT * AT);
  const region = (Rr, fn) => {
    const [x0, y0, w, h] = Rr;
    const t = paint(w, h, (x, y, o) => fn(x / w, y / h, o, x, y));
    g.drawImage(t.canvas, x0, y0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[(y0 + y) * AT + x0 + x] = t.height[y * w + x];
  };
  const skinCol = (o, n, k = 1) => { o[0] = (0.035 + 0.03 * n) * k; o[1] = (0.032 + 0.026 * n) * k; o[2] = (0.03 + 0.024 * n) * k; };
  region(R.BODY, (u, v, o, x, y) => {
    const n = fbm(x / 10, y / 10, 4, 201, 25.6);
    const ribY = 1 - v; // torso v: 0 bottom → 1 top
    const front = Math.max(0, -Math.cos(u * Math.PI * 2));
    const ribs = (ribY > 0.42 && ribY < 0.8) ? Math.pow(Math.max(0, Math.sin((ribY - 0.42) * Math.PI * 2 * 4.2)), 3) * (0.4 + 0.6 * Math.abs(Math.sin(u * Math.PI * 2))) : 0;
    const spine = Math.pow(Math.max(0, Math.cos(u * Math.PI * 2)), 30) * Math.pow(Math.abs(Math.sin(ribY * Math.PI * 14)), 2);
    const vein = Math.pow(1 - Math.abs(fbm(x / 22, y / 22, 3, 202, 11.6) * 2 - 1), 12);
    skinCol(o, n, 1 + ribs * 0.8 + spine * 0.6);
    o[0] += vein * 0.04; o[3] = ribs * 0.9 + spine * 0.7 + vein * 0.3 + n * 0.2 - front * 0;
  });
  region(R.LIMB, (u, v, o, x, y) => {
    const n = fbm(x / 8, y / 8, 4, 211, 32);
    const sinew = Math.pow(Math.abs(Math.sin(u * Math.PI * 2 * 3 + fbm(x / 30, y / 12, 2, 212, 8.5) * 3)), 6);
    skinCol(o, n, 1 + sinew * 0.6);
    o[3] = sinew * 0.6 + n * 0.25;
  });
  region(R.HEAD, (u, v, o, x, y) => {
    const n = fbm(x / 7, y / 7, 4, 221, 36.6);
    const th = v * Math.PI, ph = u * Math.PI * 2;
    const dx = Math.sin(th) * Math.sin(ph), dz = Math.sin(th) * Math.cos(ph);
    const be = Math.PI / 2 - th, al = Math.atan2(dx, -dz), fa = Math.abs(al);
    skinCol(o, n);
    // stretched mouth slit (grin) + dark eye pits + nostril slits
    const mline = -0.42 + 0.16 * (fa / 1.3) ** 2;
    const mouth = fa < 1.3 ? sstep(0.03, 0.0, Math.abs(be - mline)) * sstep(1.3, 1.1, fa) : 0;
    const pit = Math.exp(-(((fa - 0.33) / 0.13) ** 2 + ((be - 0.12) / 0.1) ** 2));
    const nos = Math.exp(-(((fa - 0.05) / 0.02) ** 2 + ((be + 0.14) / 0.05) ** 2));
    const k = 1 - Math.max(mouth, pit * 0.9, nos * 0.8);
    o[0] = o[0] * k + mouth * 0.08; o[1] *= k; o[2] *= k;
    o[3] = n * 0.3 - mouth * 0.5 - pit * 0.6;
  });
  region(R.MOUTH, (u, v, o, x, y) => { const n = fbm(x / 6, y / 6, 3, 231, 21); o[0] = 0.16 + 0.08 * n; o[1] = 0.02; o[2] = 0.025; o[3] = n; });
  region(R.TOOTH, (u, v, o, x, y) => { const n = fbm(x / 5, y / 5, 2, 241, 25.6); o[0] = 0.62 + 0.15 * n; o[1] = 0.56 + 0.12 * n; o[2] = 0.4 + 0.1 * n; o[3] = n * 0.3; });
  region(R.CLAW, (u, v, o, x, y) => { const n = fbm(x / 4, y / 8, 2, 251, 32); o[0] = o[1] = o[2] = 0.05 + 0.04 * n; o[3] = n * 0.3; });
  const map = canvasTex(c);
  const normal = canvasTex(normalCanvas(H, AT, AT, 3.5), false);

  // ---- geometry
  const M = new Mesher({ skin: true });
  const P = { skin: [0.32, 0, 0], mouth: [0.4, 0, 0], tooth: [0.35, 0, 0], claw: [0.18, 0.1, 0] };
  const add = (gg, r, pbr, skin, extra = {}) => M.add(gg, { uv: U[r], pbr, skin, ...extra });
  const tW = torsoW(J);
  add(trunk([
    [1.28, 0.1, 0.075, 0.03], [1.36, 0.125, 0.085, 0.025], [1.45, 0.118, 0.08, 0.025], [1.55, 0.083, 0.06, 0.032], [1.65, 0.1, 0.07, 0.04],
    [1.75, 0.145, 0.1, 0.032], [1.85, 0.165, 0.11, 0.028], [1.95, 0.17, 0.112, 0.034], [2.05, 0.172, 0.1, 0.05], [2.12, 0.135, 0.085, 0.055],
    [2.18, 0.06, 0.05, 0.045], [2.21, 0.045, 0.042, 0.038],
  ], 1.28, 2.21, {
    capA: 0.05, rings: 34, radial: 24, vMap: (t) => t,
    shape: (th, t) => {
      const y = lerp(1.28, 2.21, t);
      const front = Math.max(0, -Math.cos(th)) + 0.4 * Math.abs(Math.sin(th));
      const rib = (y > 1.7 && y < 2.02) ? Math.pow(Math.max(0, Math.sin((y - 1.7) * Math.PI * 2 * 4.2)), 2) * 0.05 * front : 0;
      const spine = Math.pow(Math.max(0, Math.cos(th)), 24) * Math.pow(Math.abs(Math.sin(y * Math.PI * 14)), 2) * 0.12;
      const belly = (y > 1.5 && y < 1.68) ? -0.12 * Math.max(0, -Math.cos(th)) * Math.sin((y - 1.5) / 0.18 * Math.PI) : 0;
      return 1 + rib + spine + belly;
    },
  }), 'BODY', P.skin, tW);
  // neck
  add(tube([0, 2.12, 0.04], [0, 2.36, 0.0], (t) => lerp(0.045, 0.038, t), { radial: 12, rings: 7, capB: 0.02, shape: (th) => 1 + 0.08 * Math.pow(Math.abs(Math.sin(th * 2)), 4) }), 'LIMB', P.skin,
    (p) => { const k = sstep(2.13, 2.33, p.y); return k < 0.5 ? [[BI.chest, 1 - k * 2], [BI.neck, k * 2]] : [[BI.neck, 2 - k * 2], [BI.head, k * 2 - 1]]; });
  // head: long skull, deep eye pits, sunken cheeks; below the grin line belongs to the jaw
  const HC = [0, 2.4, -0.03], HR = [0.074, 0.135, 0.104];
  const mline = (al) => -0.42 + 0.16 * (Math.min(1.3, Math.abs(al)) / 1.3) ** 2;
  const eDef = (d, out) => {
    const al = Math.atan2(d[0], -d[2]), be = Math.asin(Math.max(-1, Math.min(1, d[1]))), fa = Math.abs(al);
    let x = d[0] * HR[0], y = d[1] * HR[1], z = d[2] * HR[2];
    if (d[1] < 0) { const k = -d[1]; x *= 1 - 0.4 * Math.pow(k, 1.4); }
    if (d[2] > 0) z *= 1 + 0.25 * Math.max(0, d[1]);
    const pit = Math.exp(-(((fa - 0.33) / 0.14) ** 2 + ((be - 0.12) / 0.11) ** 2));
    const cheek = Math.exp(-(((fa - 0.62) / 0.22) ** 2 + ((be + 0.18) / 0.16) ** 2));
    const browR = Math.exp(-(((fa - 0.3) / 0.25) ** 2 + ((be - 0.27) / 0.06) ** 2));
    const k = 1 - pit * 0.16 - cheek * 0.1 + browR * 0.06;
    x *= k; z *= k;
    out[0] = x; out[1] = y; out[2] = z;
  };
  add(blob(HC, HR, { cols: 36, rows: 28, deform: eDef }), 'HEAD', P.skin, (p) => {
    const dx = p.x - HC[0], dy = p.y - HC[1], dz = p.z - HC[2];
    const al = Math.atan2(dx, -dz), be = Math.asin(Math.max(-1, Math.min(1, dy / Math.hypot(dx, dy, dz))));
    const jaw = Math.abs(al) < 1.45 && be < mline(al) - 0.005 ? 1 : 0;
    return jaw ? [[BI.jaw, 1]] : [[BI.head, 1]];
  }, { uvFn: FLIPV });
  // inside of the mouth + teeth along the grin
  add(blob([0, 2.35, -0.05], [0.042, 0.026, 0.042], { cols: 12, rows: 8 }), 'MOUTH', P.mouth, w1('head'));
  add(blob([0, 2.325, -0.055], [0.038, 0.014, 0.038], { cols: 12, rows: 6 }), 'MOUTH', P.mouth, w1('jaw'));
  const surf = (al, be, push) => {
    const d = [Math.cos(be) * Math.sin(al), Math.sin(be), -Math.cos(be) * Math.cos(al)], o = [0, 0, 0];
    eDef(d, o);
    const l = Math.hypot(o[0], o[1], o[2]);
    return [HC[0] + o[0] * (1 + push / l), HC[1] + o[1] * (1 + push / l), HC[2] + o[2] * (1 + push / l)];
  };
  for (let i = -8; i <= 8; i++) {
    const al = i * 0.105, be = mline(al);
    const len = 0.018 - Math.abs(i) * 0.0009;
    const up = surf(al, be + 0.035, -0.006), upT = [up[0], up[1] - len, up[2]];
    add(tube(up, upT, (t) => lerp(0.0042, 0.0003, t), { radial: 5, rings: 2 }), 'TOOTH', P.tooth, w1('head'));
    const lo = surf(al, be - 0.035, -0.006), loT = [lo[0], lo[1] + len * 0.85, lo[2]];
    add(tube(lo, loT, (t) => lerp(0.004, 0.0003, t), { radial: 5, rings: 2 }), 'TOOTH', P.tooth, w1('jaw'));
  }
  // arms: thin, knobby elbows, long clawed hands
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? -1 : 1;
    const sh = J['upperArm' + side], el = J['foreArm' + side], wr = J['hand' + side];
    add(tube([sh[0] - s * 0.03, sh[1] + 0.02, sh[2]], el, (t) => lerp(0.048, 0.034, t) * (1 + 0.15 * Math.exp(-(((t - 0.3) / 0.15) ** 2))), { radial: 12, rings: 10, capA: 0.045, capB: 0.03 }),
      'LIMB', P.skin, segW(sh, el, 'upperArm' + side, 'chest', 'foreArm' + side, 0.2, 0.2, 0.45));
    add(blob(el, [0.04, 0.045, 0.04], { cols: 10, rows: 8 }), 'LIMB', P.skin, (p) => [[BI['upperArm' + side], 0.5], [BI['foreArm' + side], 0.5]]);
    add(tube(el, wr, (t) => lerp(0.036, 0.024, t) * (1 + 0.12 * Math.exp(-(((t - 0.25) / 0.15) ** 2))), { radial: 12, rings: 10, capA: 0.03, capB: 0.02 }),
      'LIMB', P.skin, segW(el, wr, 'foreArm' + side, 'upperArm' + side, 'hand' + side, 0.15, 0.12));
    const m = new THREE.Matrix4().makeTranslation(wr[0], wr[1], wr[2]);
    if (s > 0) m.multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
    m.multiply(new THREE.Matrix4().makeScale(1.05, 1.25, 1.05));
    for (const p of handParts('claw', { long: true, claws: true })) add(p.g, p.claw ? 'CLAW' : 'LIMB', p.claw ? P.claw : P.skin, w1('hand' + side), { matrix: m });
  }
  // legs + long bony feet with claws
  for (const side of ['L', 'R']) {
    const s = side === 'L' ? -1 : 1;
    const hp = J['thigh' + side], kn = J['shin' + side], an = J['foot' + side];
    add(tube([hp[0] - s * 0.01, hp[1] + 0.06, hp[2]], kn, (t) => lerp(0.065, 0.042, t) * (1 + 0.1 * Math.sin(t * Math.PI)), { radial: 12, rings: 10, capA: 0.06, capB: 0.04 }),
      'LIMB', P.skin, segW(hp, kn, 'thigh' + side, 'hips', 'shin' + side, 0.25, 0.2, 0.5));
    add(blob([kn[0], kn[1], kn[2] - 0.01], [0.046, 0.05, 0.045], { cols: 10, rows: 8 }), 'LIMB', P.skin, (p) => [[BI['thigh' + side], 0.5], [BI['shin' + side], 0.5]]);
    add(tube(kn, an, (t) => lerp(0.043, 0.026, t), { radial: 12, rings: 10, capA: 0.03, capB: 0.025 }), 'LIMB', P.skin, segW(kn, an, 'shin' + side, 'thigh' + side, 'foot' + side, 0.15, 0.1));
    add(blob([an[0], 0.045, an[2] - 0.08], [0.036, 0.034, 0.14], { cols: 14, rows: 10, deform: (d, out) => { out[0] = d[0] * 0.036 * (d[2] < 0 ? 1.15 : 0.8); out[1] = d[1] < 0 ? d[1] * 0.02 : d[1] * 0.04 * (1 - 0.5 * sstep(0, 1, -d[2])); out[2] = d[2] * 0.14; } }),
      'LIMB', P.skin, (p) => (p.y > 0.08 ? [[BI['foot' + side], 0.7], [BI['shin' + side], 0.3]] : [[BI['foot' + side], 1]]));
    for (let k = -1; k <= 1; k++) {
      const a = [an[0] + k * 0.022, 0.02, an[2] - 0.2], b = [an[0] + k * 0.03, 0.006, an[2] - 0.26];
      add(tube(a, b, (t) => lerp(0.008, 0.0005, t), { radial: 6, rings: 3 }), 'CLAW', P.claw, w1('foot' + side));
    }
  }
  ENT = { geo: M.build(), map, normal, J, HC };
  return ENT;
}

export class Monster {
  constructor() {
    const A = entityAssets();
    this.far = { value: new THREE.Color(0.05, 0.05, 0.05) };
    this.mat = litMaterial({ map: A.map, normalMap: A.normal, roughness: 1, metalness: 0 }, 'entity', this.far);
    this.mat.normalScale.set(1.2, 1.2);
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    this.group.add(this.body);
    const rig = makeRig(A.J);
    this.b = rig.bones;
    this.body.add(rig.root);
    this.body.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(rig.list);
    this.mesh = new THREE.SkinnedMesh(A.geo, this.mat);
    this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.body.add(this.mesh);
    this.bindHips = this.b.hips.position.clone();
    // glowing eyes deep in the pits
    this.eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.8, 2.4), toneMapped: false, fog: false });
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffe8c8, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const eyeG = new THREE.SphereGeometry(0.0115, 10, 8);
    this.eyes = [];
    const hb = A.J.head;
    for (const s of [-1, 1]) {
      const al = s * 0.33, be = 0.12;
      const d = [Math.cos(be) * Math.sin(al), Math.sin(be), -Math.cos(be) * Math.cos(al)];
      const p = [A.HC[0] + d[0] * 0.066, A.HC[1] + d[1] * 0.12, A.HC[2] + d[2] * 0.083];
      const e = new THREE.Mesh(eyeG, this.eyeMat);
      e.position.set(p[0] - hb[0], p[1] - hb[1], p[2] - hb[2]);
      const gl = new THREE.Sprite(this.glowMat);
      gl.scale.setScalar(0.13);
      gl.position.copy(e.position); gl.position.z -= 0.01;
      this.b.head.add(e, gl);
      this.eyes.push(e, gl);
    }
    this.eyeGeo = eyeG;
    // shadowy smoke clinging to it
    const N = 26;
    this.smoke = new Float32Array(N * 4);
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) this.resetPuff(i, Math.random());
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.smokeMat = new THREE.PointsMaterial({ color: 0x000000, map: glowTexture(), size: 0.75, transparent: true, opacity: 0.32, depthWrite: false, sizeAttenuation: true });
    this.puffs = new THREE.Points(sg, this.smokeMat);
    this.puffs.frustumCulled = false;
    this.group.add(this.puffs);
    this.twitch = { t: 1, x: 0, y: 0, z: 0 };
    this.scanT = 0; this.scanA = 0; this.scanTo = 0;
  }
  resetPuff(i, age = 0) {
    const s = this.smoke;
    s[i * 4] = (Math.random() - 0.5) * 0.6; s[i * 4 + 1] = Math.random() * 2.2; s[i * 4 + 2] = (Math.random() - 0.5) * 0.5 + 0.1; s[i * 4 + 3] = age;
  }
  // st: { t, dt, speed, phase, mode (0 wander, 1 chase, 2 search), jitter, scream (0..1) }
  pose(st) {
    const B = this.b, t = st.t, dt = st.dt || 0.016;
    for (const n of BONES) B[n].rotation.set(0, 0, 0);
    B.hips.position.copy(this.bindHips);
    const chase = st.mode === 1 ? 1 : 0, search = st.mode === 2 ? 1 : 0;
    const amp = clamp01(st.speed / 2.2), run = clamp01((st.speed - 2.6) / 1.6);
    const sw = Math.sin(st.phase), cw = Math.cos(st.phase);
    // twitches: sudden snaps of the head and shoulders
    const tw = this.twitch;
    tw.t -= dt;
    if (tw.t <= 0) {
      tw.t = (chase ? 0.25 : 0.8) + Math.random() * (chase ? 0.6 : 2.4);
      const k = st.jitter ? 1 : 0.35;
      tw.x = (Math.random() - 0.5) * 0.5 * k; tw.y = (Math.random() - 0.5) * 0.9 * k; tw.z = (Math.random() - 0.5) * 0.9 * k;
    }
    const dec = Math.exp(-dt * 7);
    tw.x *= dec; tw.y *= dec; tw.z *= dec;
    // hunched posture
    B.spine.rotation.x = -0.3 - 0.35 * chase - 0.1 * run;
    B.chest.rotation.x = -0.26 - 0.15 * chase;
    B.chest.rotation.z = 0.06 + Math.sin(t * 0.4) * 0.04;
    B.neck.rotation.x = 0.62 + 0.4 * chase;
    B.head.rotation.x = 0.08 + tw.x;
    B.head.rotation.z = Math.sin(t * 0.37) * 0.22 + tw.z + 0.12;
    B.head.rotation.y = tw.y;
    // searching: snaps its head left and right
    if (search) {
      this.scanT -= dt;
      if (this.scanT <= 0) { this.scanT = 0.45 + Math.random() * 0.7; this.scanTo = (Math.random() - 0.5) * 2.0; }
      this.scanA += (this.scanTo - this.scanA) * Math.min(1, dt * 14);
      B.neck.rotation.y = this.scanA * 0.5; B.head.rotation.y += this.scanA * 0.5;
    }
    // legs: long slow strides (a slight limp) / a loping run when chasing
    const legA = (0.5 + 0.4 * run) * amp;
    const kL = (0.12 + Math.pow(Math.max(0, cw), 1.3) * (1.0 + 0.8 * run)) * amp;
    const kR = (0.12 + Math.pow(Math.max(0, -cw), 1.3) * (1.0 + 0.8 * run)) * amp * 0.85;
    B.thighL.rotation.x = sw * legA * 1.05 + 0.12 * chase; B.thighR.rotation.x = -sw * legA * 0.85 + 0.12 * chase;
    B.shinL.rotation.x = -kL - 0.15; B.shinR.rotation.x = -kR - 0.15;
    B.footL.rotation.x = -(B.thighL.rotation.x + B.shinL.rotation.x) * 0.7; B.footR.rotation.x = -(B.thighR.rotation.x + B.shinR.rotation.x) * 0.7;
    B.hips.position.y -= 0.05 * amp * Math.abs(sw) + 0.08 + 0.06 * chase;
    B.hips.rotation.y = -0.12 * sw * amp;
    B.hips.rotation.z = 0.06 * cw * amp + 0.03;
    // arms: dangling + swaying; reaching forward when chasing
    const lean = B.spine.rotation.x + B.chest.rotation.x;
    const reach = chase * (1.25 - lean * 0.5);
    B.upperArmL.rotation.x = 0.15 - sw * 0.3 * amp + reach + Math.sin(t * 9) * 0.1 * chase;
    B.upperArmR.rotation.x = 0.15 + sw * 0.3 * amp + reach + Math.sin(t * 9 + 2) * 0.1 * chase;
    B.upperArmL.rotation.z = -0.12 - 0.06 * Math.sin(t * 0.8); B.upperArmR.rotation.z = 0.12 + 0.06 * Math.sin(t * 0.8 + 1);
    B.foreArmL.rotation.x = 0.35 - 0.2 * chase + Math.max(0, sw) * 0.2 * amp;
    B.foreArmR.rotation.x = 0.35 - 0.2 * chase + Math.max(0, -sw) * 0.2 * amp;
    if (search) B.upperArmL.rotation.x += 0.55;
    B.handL.rotation.x = 0.2 + 0.3 * chase; B.handR.rotation.x = 0.2 + 0.3 * chase;
    // jaw: hangs a little, gapes when chasing / screaming
    const gape = Math.max(st.scream || 0, chase * (0.5 + 0.2 * Math.sin(t * 13)));
    B.jaw.rotation.x = 0.05 + gape * 0.75 + Math.sin(t * 2.1) * 0.03;
    // eyes
    const glow = chase ? 4.4 : 2.7;
    this.eyeMat.color.setRGB(glow, glow * (chase ? 0.5 : 0.92), glow * (chase ? 0.4 : 0.8));
    this.glowMat.color.setRGB(1, chase ? 0.45 : 0.9, chase ? 0.35 : 0.78);
    this.glowMat.opacity = chase ? 0.85 : 0.5;
    // smoke drifts up and fades
    const s = this.smoke, pos = this.puffs.geometry.attributes.position.array;
    for (let i = 0; i < s.length / 4; i++) {
      s[i * 4 + 3] += dt * (0.35 + 0.3 * chase);
      if (s[i * 4 + 3] >= 1) this.resetPuff(i, 0);
      const a = s[i * 4 + 3];
      pos[i * 3] = s[i * 4] * (1 + a * 0.8); pos[i * 3 + 1] = s[i * 4 + 1] + a * 0.5; pos[i * 3 + 2] = s[i * 4 + 2] + a * (0.4 + 0.6 * chase);
    }
    this.puffs.geometry.attributes.position.needsUpdate = true;
    this.smokeMat.opacity = 0.22 + 0.18 * chase;
  }
  dispose() {
    this.mat.dispose(); this.eyeMat.dispose(); this.glowMat.dispose(); this.eyeGeo.dispose();
    this.puffs.geometry.dispose(); this.smokeMat.dispose(); this.skeleton.dispose();
  }
}

// a sleeve + hand for the first-person view (rigid, lit like the world)
// just the hand + wrist (VR: the sleeve is a separate piece so the wrist can bend)
export function fpHandGeometry(pose = 'grip', mirror = false) {
  const M = new Mesher();
  const m = mirror ? new THREE.Matrix4().makeScale(-1, 1, 1) : new THREE.Matrix4();
  for (const p of handParts(pose, { hi: true })) M.add(p.g, { matrix: m, uv: UV.SKIN, pbr: PBR.skin });
  M.add(tube([0, 0.035, 0], [0, -0.025, 0], () => [0.024, 0.03], { radial: 12, rings: 3, ref: [0, 0, 1] }), { matrix: m, uv: UV.SKIN, pbr: PBR.skin });
  return M.build();
}
// a hoodie sleeve going up +y from the wrist (cuff at the wrist)
export function sleeveGeometry() {
  const M = new Mesher();
  M.add(tube([0, 0.004, 0], [0, 0.052, 0], () => 0.043, { radial: 16, rings: 2 }), { uv: UV.RIB, pbr: PBR.knit });
  M.add(tube([0, 0.03, 0], [0, 0.32, 0], (t) => lerp(0.042, 0.052, t), { radial: 16, rings: 6, capB: 0.03 }), { uv: UV.SLEEVE, pbr: PBR.knit });
  return M.build();
}
export function fpArmGeometry(app, pose = 'grip', mirror = false) {
  const M = new Mesher();
  const m = mirror ? new THREE.Matrix4().makeScale(-1, 1, 1) : new THREE.Matrix4();
  const hand = handParts(pose, { hi: true });
  for (const p of hand) M.add(p.g, { matrix: m, uv: UV.SKIN, pbr: PBR.skin });
  M.add(tube([0, 0.03, 0], [0, -0.025, 0], () => [0.024, 0.03], { radial: 10, rings: 3, ref: [0, 0, 1] }), { matrix: m, uv: UV.SKIN, pbr: PBR.skin });
  M.add(tube([0, 0.05, 0], [0, 0.004, 0], () => 0.043, { radial: 14, rings: 2 }), { matrix: m, uv: UV.RIB, pbr: PBR.knit });
  M.add(tube([0, 0.3, 0], [0, 0.03, 0], (t) => lerp(0.05, 0.042, t), { radial: 14, rings: 6, capA: 0.03 }), { matrix: m, uv: UV.SLEEVE, pbr: PBR.knit });
  return M.build();
}
// material for first-person hands / VR hands (uses a person's texture)
export function personMaterialFor(app, far, litK) {
  const tex = personAtlas(app);
  const mat = litMaterial({ map: tex.map, normalMap: tex.normal, roughness: 1, metalness: 0 }, 'person', far, undefined, litK);
  mat.normalScale.set(0.8, 0.8);
  mat.userData.tex = tex;
  return mat;
}
// build the expensive shared stuff ahead of time (while the level loads) so nothing stutters later
export function prewarm() { tiles(); entityAssets(); }
export { hash2 };
