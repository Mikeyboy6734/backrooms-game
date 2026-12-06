// =============================================================
//  kit.js — a tiny toolkit for building smooth 3D shapes in code
//  (no model files!). People, items, cars and props are all made
//  from these: tubes, blobs (ellipsoids), rounded boxes, lathes.
//
//  Mesher glues many parts into ONE geometry (one draw call) and
//  can store extra per-vertex data: color, shininess/metal/glow,
//  skin weights (for bendy characters) and baked light.
// =============================================================
import * as THREE from 'three';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
export const vec = (a) => (a && a.isVector3 ? a.clone() : new THREE.Vector3(a[0], a[1], a[2]));
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
export const sgnPow = (x, p) => Math.sign(x) * Math.pow(Math.abs(x), p);

// ---------------------------------------------------------------
//  surface(): a grid of (cols+1) x (rows+1) points. fn(u, v, out)
//  writes a point. u goes around (closed seam), v goes along.
// ---------------------------------------------------------------
export function surface(cols, rows, fn, o = {}) {
  const pos = new Float32Array((cols + 1) * (rows + 1) * 3), uv = new Float32Array((cols + 1) * (rows + 1) * 2);
  const out = [0, 0, 0];
  let k = 0, q = 0;
  for (let j = 0; j <= rows; j++) {
    const v = o.vMap ? o.vMap(j / rows, j) : j / rows;
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      fn(u, v, out);
      pos[k++] = out[0]; pos[k++] = out[1]; pos[k++] = out[2];
      uv[q++] = u; uv[q++] = v;
    }
  }
  const idx = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 2, d = a + cols + 1;
    if (o.flip) idx.push(a, b, c, a, c, d); else idx.push(a, c, b, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  fixSeams(g, cols, rows, o.closed !== false);
  return g;
}

// average normals across the u-seam and at the poles (no visible lines)
function fixSeams(g, cols, rows, closed) {
  const n = g.attributes.normal.array, p = g.attributes.position.array;
  const W = cols + 1;
  if (closed) {
    for (let j = 0; j <= rows; j++) {
      const a = (j * W) * 3, b = (j * W + cols) * 3;
      let x = n[a] + n[b], y = n[a + 1] + n[b + 1], z = n[a + 2] + n[b + 2];
      const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
      n[a] = n[b] = x; n[a + 1] = n[b + 1] = y; n[a + 2] = n[b + 2] = z;
    }
  }
  // collapsed rows (poles / pointy ends): one shared normal
  for (let j = 0; j <= rows; j++) {
    const a = j * W * 3;
    let same = true;
    for (let i = 1; i <= cols && same; i++) {
      const b = (j * W + i) * 3;
      if (Math.abs(p[a] - p[b]) + Math.abs(p[a + 1] - p[b + 1]) + Math.abs(p[a + 2] - p[b + 2]) > 1e-6) same = false;
    }
    if (!same) continue;
    let x = 0, y = 0, z = 0;
    for (let i = 0; i <= cols; i++) { const b = (j * W + i) * 3; x += n[b]; y += n[b + 1]; z += n[b + 2]; }
    const l = Math.hypot(x, y, z) || 1;
    for (let i = 0; i <= cols; i++) { const b = (j * W + i) * 3; n[b] = x / l; n[b + 1] = y / l; n[b + 2] = z / l; }
  }
}

// rings bunched up near the ends (round caps look round)
export const endsMap = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);

// ---------------------------------------------------------------
//  tube(a, b, prof): a limb / pipe / bottle from point a to b.
//  prof(t) = radius (or [sideRadius, frontRadius]) at 0..1 along.
//  o.capA / o.capB = length of the rounded end caps (meters)
//  o.ref = which way the tube's "side" points (sets where u=0 is)
//  o.shape(theta, t) = extra multiplier for the cross section
//  o.offset(t) = [dx,dy,dz] bend / shift along the way
// ---------------------------------------------------------------
export function tube(a, b, prof, o = {}) {
  const A = vec(a), B = vec(b), D = B.clone().sub(A), L = D.length();
  D.normalize();
  const ref = o.ref ? vec(o.ref) : (Math.abs(D.y) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0));
  const S = ref.clone().addScaledVector(D, -ref.dot(D)).normalize();
  const F = new THREE.Vector3().crossVectors(S, D).normalize();
  const ca = (o.capA || 0) / L, cb = (o.capB || 0) / L;
  const cap = (t) => {
    let k = 1;
    if (ca > 0 && t < ca) { const x = 1 - t / ca; k *= Math.sqrt(Math.max(0, 1 - x * x)); }
    if (cb > 0 && t > 1 - cb) { const x = 1 - (1 - t) / cb; k *= Math.sqrt(Math.max(0, 1 - x * x)); }
    return k;
  };
  const ph = o.phase || 0;
  return surface(o.radial || 12, o.rings || 8, (u, t, out) => {
    const r = prof(t);
    let rs = Array.isArray(r) ? r[0] : r, rf = Array.isArray(r) ? r[1] : r;
    const k = cap(t);
    const th = u * Math.PI * 2 + ph;
    const cs = Math.cos(th), sn = Math.sin(th);
    const m = o.shape ? o.shape(th, t) : 1;
    rs *= k * m; rf *= k * m;
    const off = o.offset ? o.offset(t) : null;
    const zs = o.zShift ? o.zShift(th, t) : 0;
    out[0] = A.x + D.x * L * t + S.x * cs * rs + F.x * sn * rf + (off ? off[0] : 0) + D.x * zs;
    out[1] = A.y + D.y * L * t + S.y * cs * rs + F.y * sn * rf + (off ? off[1] : 0) + D.y * zs;
    out[2] = A.z + D.z * L * t + S.z * cs * rs + F.z * sn * rf + (off ? off[2] : 0) + D.z * zs;
  }, { vMap: o.vMap || ((ca > 0 || cb > 0) ? endsMap : null) });
}

// ---------------------------------------------------------------
//  blob(c, r): an ellipsoid. u=0 at the BACK (+z), u=0.5 at the
//  FRONT (-z), v=0 top, v=1 bottom. o.deform(d, out) can sculpt it
//  (d = unit direction). Used for heads, hands, shoes, rocks...
// ---------------------------------------------------------------
export function blob(c, r, o = {}) {
  const d = [0, 0, 0];
  return surface(o.cols || 16, o.rows || 12, (u, v, out) => {
    const th = v * Math.PI, ph = u * Math.PI * 2;
    d[0] = Math.sin(th) * Math.sin(ph); d[1] = Math.cos(th); d[2] = Math.sin(th) * Math.cos(ph);
    if (o.deform) o.deform(d, out, u, v);
    else { out[0] = d[0] * r[0]; out[1] = d[1] * r[1]; out[2] = d[2] * r[2]; }
    out[0] += c[0]; out[1] += c[1]; out[2] += c[2];
  }, { vMap: o.vMap });
}

// a box with rounded edges and corners (radius r). Each face gets uv 0..1
// (or meters if o.uvMeters). o.deform(p) may bend the finished points.
const FACES = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
];
function edgeCoords(h, r, inner, rs = 3) {
  const out = [];
  const rr = Math.min(r, h * 0.999);
  const ns = rr > 0 ? rs : 0;
  for (let k = 0; k < ns; k++) out.push(-h + (rr * k) / ns);
  const a = -h + rr, b = h - rr;
  for (let k = 0; k <= inner; k++) out.push(a + ((b - a) * k) / inner);
  for (let k = ns - 1; k >= 0; k--) out.push(h - (rr * k) / ns);
  return out;
}
export function rbox(c, half, r = 0.02, o = {}) {
  const pos = [], nrm = [], uv = [], idx = [];
  const H = half, R = Math.min(r, H[0], H[1], H[2]);
  const inner = o.inner || 1;
  const p = new THREE.Vector3(), inn = new THREE.Vector3(), d = new THREE.Vector3();
  for (const [N, U, V] of FACES) {
    const hu = Math.abs(U[0]) * H[0] + Math.abs(U[1]) * H[1] + Math.abs(U[2]) * H[2];
    const hv = Math.abs(V[0]) * H[0] + Math.abs(V[1]) * H[1] + Math.abs(V[2]) * H[2];
    const hn = Math.abs(N[0]) * H[0] + Math.abs(N[1]) * H[1] + Math.abs(N[2]) * H[2];
    const cu = edgeCoords(hu, R, inner, o.rs || 3), cv = edgeCoords(hv, R, inner, o.rs || 3);
    const base = pos.length / 3;
    for (let j = 0; j < cv.length; j++) for (let i = 0; i < cu.length; i++) {
      p.set(N[0] * hn + U[0] * cu[i] + V[0] * cv[j], N[1] * hn + U[1] * cu[i] + V[1] * cv[j], N[2] * hn + U[2] * cu[i] + V[2] * cv[j]);
      inn.set(Math.max(-H[0] + R, Math.min(H[0] - R, p.x)), Math.max(-H[1] + R, Math.min(H[1] - R, p.y)), Math.max(-H[2] + R, Math.min(H[2] - R, p.z)));
      d.copy(p).sub(inn);
      if (d.lengthSq() < 1e-12) d.set(N[0], N[1], N[2]); else d.normalize();
      p.copy(inn).addScaledVector(d, R);
      if (o.deform) o.deform(p, d);
      pos.push(p.x + c[0], p.y + c[1], p.z + c[2]); nrm.push(d.x, d.y, d.z);
      if (o.uvMeters) uv.push((cu[i] + hu) * o.uvMeters, (cv[j] + hv) * o.uvMeters);
      else uv.push((cu[i] + hu) / (2 * hu), (cv[j] + hv) / (2 * hv));
    }
    const W = cu.length;
    for (let j = 0; j < cv.length - 1; j++) for (let i = 0; i < W - 1; i++) {
      const a = base + j * W + i, b = a + 1, cc = a + W + 1, dd = a + W;
      idx.push(a, b, cc, a, cc, dd);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  if (o.deform) g.computeVertexNormals();
  return g;
}

// lathe: spin a profile [[radius, y], ...] around the Y axis (bottles, barrels, cans)
// repeat a point to get a sharp edge there.
export function lathe(pts, segs = 16, o = {}) {
  const n = pts.length - 1;
  return surface(segs, n, (u, v, out) => {
    const j = Math.round(v * n);
    const [r, y] = pts[j];
    const th = u * Math.PI * 2 + (o.phase || 0);
    out[0] = Math.sin(th) * r * (o.sx || 1); out[1] = y; out[2] = Math.cos(th) * r * (o.sz || 1);
  }, { flip: true, vMap: (t) => t });
}

// a flat box with simple uv (sharp edges) — wraps THREE.BoxGeometry
export function box(c, size) {
  const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
  g.translate(c[0], c[1], c[2]);
  return g;
}
export function cyl(c, r, h, segs = 12, rTop = r) {
  const g = new THREE.CylinderGeometry(rTop, r, h, segs);
  g.translate(c[0], c[1], c[2]);
  return g;
}

// ---------------------------------------------------------------
//  Mesher: merges parts into ONE BufferGeometry with extra data.
//  add(geo, { matrix, uv:[u0,v0,u1,v1], color:[r,g,b] | fn,
//             pbr:[roughness, metalness, glow], skin: fn(p) -> [[bone,w],..],
//             farc: [r,g,b,ao] | fn })
// ---------------------------------------------------------------
export class Mesher {
  constructor(o = {}) {
    this.skin = !!o.skin; this.far = !!o.farc;
    this.P = []; this.N = []; this.U = []; this.C = []; this.R = []; this.SI = []; this.SW = []; this.F = []; this.I = [];
    this.vc = 0;
  }
  add(geo, o = {}) {
    const p = geo.attributes.position, n = geo.attributes.normal, t = geo.attributes.uv;
    if (!n) geo.computeVertexNormals();
    const nn = geo.attributes.normal;
    const m = o.matrix || null;
    const nm = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
    const flipW = m ? m.determinant() < 0 : false;
    const rect = o.uv || null;
    const gc = geo.attributes.color, gp = geo.attributes.pbr, tint = o.tint || null;
    const col = o.color || (gc ? null : [1, 1, 1]), pbr = o.pbr || (gp ? null : [0.8, 0, 0]);
    const base = this.vc;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i); if (m) _v.applyMatrix4(m);
      _w.fromBufferAttribute(nn, i); if (nm) _w.applyMatrix3(nm).normalize();
      this.P.push(_v.x, _v.y, _v.z); this.N.push(_w.x, _w.y, _w.z);
      let uu = t ? t.getX(i) : 0.5, vv = t ? t.getY(i) : 0.5;
      if (o.uvFn) { const r = o.uvFn(uu, vv, _v, _w); uu = r[0]; vv = r[1]; }
      if (rect) { uu = rect[0] + uu * (rect[2] - rect[0]); vv = rect[1] + vv * (rect[3] - rect[1]); }
      this.U.push(uu, vv);
      let cr, cg, cb;
      if (col) { const cc = typeof col === 'function' ? col(_v, _w) : col; cr = cc[0]; cg = cc[1]; cb = cc[2]; }
      else { cr = gc.getX(i); cg = gc.getY(i); cb = gc.getZ(i); }
      if (tint && cr > 0.995 && cg > 0.995 && cb > 0.995) { cr = tint[0]; cg = tint[1]; cb = tint[2]; } // pure white = "paint me
      this.C.push(cr, cg, cb);
      if (pbr) { const pp = typeof pbr === 'function' ? pbr(_v, _w) : pbr; this.R.push(pp[0], pp[1], pp[2] || 0); }
      else this.R.push(gp.getX(i), gp.getY(i), gp.getZ(i));
      if (this.skin) {
        const ws = o.skin ? o.skin(_v) : [[0, 1]];
        let tot = 0;
        for (let k = 0; k < 4; k++) tot += ws[k] ? ws[k][1] : 0;
        for (let k = 0; k < 4; k++) {
          this.SI.push(ws[k] ? ws[k][0] : 0);
          this.SW.push(ws[k] ? ws[k][1] / (tot || 1) : 0);
        }
      }
      if (this.far) {
        const f = typeof o.farc === 'function' ? o.farc(_v, _w) : (o.farc || [0, 0, 0, 1]);
        this.F.push(f[0], f[1], f[2], f[3] ?? 1);
      }
      this.vc++;
    }
    const pushTri = (a, b, c) => { if (flipW) this.I.push(a + base, c + base, b + base); else this.I.push(a + base, b + base, c + base); };
    if (geo.index) { const ix = geo.index; for (let k = 0; k < ix.count; k += 3) pushTri(ix.getX(k), ix.getX(k + 1), ix.getX(k + 2)); }
    else for (let k = 0; k < p.count; k += 3) pushTri(k, k + 1, k + 2);
    if (o.keep !== true) geo.dispose();
    return this;
  }
  get empty() { return this.vc === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('pbr', new THREE.Float32BufferAttribute(this.R, 3));
    if (this.skin) {
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.SI, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.SW, 4));
    }
    if (this.far) g.setAttribute('farc', new THREE.Float32BufferAttribute(this.F, 4));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// matrix helper: position + rotation (x,y,z euler) + scale
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export function mtx(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx, order = 'XYZ') {
  _e.set(rx, ry, rz, order); _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
}

// atlas rectangle helper: pixel rect (x, y from TOP, w, h) on a S x S canvas → uv rect
export const rectUV = (S, x, y, w, h) => [x / S, 1 - (y + h) / S, (x + w) / S, 1 - y / S];

// ---------------------------------------------------------------
//  noise for painting textures (value noise; px = period in x so a
//  texture can wrap around a tube without a seam)
// ---------------------------------------------------------------
export function hash2(x, y, s = 0) {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, y, s = 0, px = 0) {
  let xi = Math.floor(x); const yi = Math.floor(y), xf = x - xi, yf = y - yi;
  let xj = xi + 1;
  if (px > 0) { xi = ((xi % px) + px) % px; xj = ((xj % px) + px) % px; }
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xj, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xj, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, oct = 4, s = 0, px = 0) {
  let t = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { t += vnoise(x * f, y * f, s + i * 17, px ? px * f : 0) * a; n += a; a *= 0.5; f *= 2; }
  return t / n;
}

// paint a w x h image with fn(x, y, out) → out = [r,g,b,height] (0..1). returns { canvas, height }
export function paint(w, h, fn) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h), d = img.data;
  const hgt = new Float32Array(w * h);
  const o = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    o[0] = o[1] = o[2] = 0.5; o[3] = 0;
    fn(x, y, o);
    const i = (y * w + x) * 4;
    d[i] = clamp01(o[0]) * 255; d[i + 1] = clamp01(o[1]) * 255; d[i + 2] = clamp01(o[2]) * 255; d[i + 3] = 255;
    hgt[y * w + x] = o[3];
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: c, height: hgt, w, h };
}
// height field → normal map canvas (wraps at the edges)
export function normalCanvas(height, w, h, strength = 2) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = height[y * w + ((x - 1 + w) % w)], r = height[y * w + ((x + 1) % w)];
    const u = height[((y - 1 + h) % h) * w + x], dn = height[((y + 1) % h) * w + x];
    let nx = (l - r) * strength, ny = (dn - u) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const i = (y * w + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
export function canvasTex(c, color = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}
