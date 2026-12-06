// =============================================================
//  textures.js — every texture is drawn with code (no image files!)
//  Each level gets its own set: color + bumps (normal map) +
//  shininess (roughness map). Size = "Texture Quality" setting.
// =============================================================
import * as THREE from 'three';
import { mulberry32 } from '../shared/map.js';
import { levelOf } from '../shared/levels.js';

// ---------------- noise helpers ----------------
// tileable value noise: noise(x, y, P) repeats every P units (P <= 256)
function makeNoise(seed) {
  const rng = mulberry32(seed);
  const T = 256;
  const g = new Float32Array(T * T);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return (x, y, P, Py = P) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const x0 = ((xi % P) + P) % P, y0 = ((yi % Py) + Py) % Py;
    const x1 = (x0 + 1) % P, y1 = (y0 + 1) % Py;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = g[y0 * T + x0], b = g[y0 * T + x1], c = g[y1 * T + x0], d = g[y1 * T + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
// fractal noise in 0..1, tiles perfectly over u,v in [0,1)
function fbm(noise, u, v, cells, oct) {
  let s = 0, amp = 0.5, f = cells, tot = 0;
  for (let o = 0; o < oct; o++) { s += noise(u * f, v * f, Math.min(256, f)) * amp; tot += amp; amp *= 0.5; f *= 2; }
  return s / tot;
}
// fbm with different cell counts on each axis (for streaks); cx, cy must divide 256
function fbm2(noise, u, v, cx, cy, oct) {
  let s = 0, amp = 0.5, fx = cx, fy = cy, tot = 0;
  for (let o = 0; o < oct; o++) {
    s += noise(u * fx, v * fy, Math.min(256, fx), Math.min(256, fy)) * amp; tot += amp; amp *= 0.5; fx *= 2; fy *= 2;
  }
  return s / tot;
}
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
// cheap integer hash -> 0..1
const ih = (a, b, s = 0) => { let h = (a * 374761393 + b * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
// ridged noise: thin lines where the noise crosses 0.5 (cracks, veins)
const ridge = (n) => 1 - Math.abs(n * 2 - 1);

function canvasOf(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// pixel generator: fn(u, v, o) fills o.r/g/b (0..1), o.h (height) and o.ro (roughness)
function gen(size, fn) {
  const c = canvasOf(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size), d = img.data;
  const height = new Float32Array(size * size), rough = new Float32Array(size * size);
  const o = { r: 0, g: 0, b: 0, h: 0, ro: 0.8 };
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      o.r = o.g = o.b = 0.5; o.h = 0; o.ro = 0.8;
      fn(u, v, o);
      const i = (y * size + x) * 4, j = y * size + x;
      d[i] = clamp01(o.r) * 255; d[i + 1] = clamp01(o.g) * 255; d[i + 2] = clamp01(o.b) * 255; d[i + 3] = 255;
      height[j] = o.h; rough[j] = clamp01(o.ro);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { color: c, height, rough, size };
}

function finish(canvas, settings, isColor = true) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = settings.anisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

// turn a height field into a normal map
function normalFromHeight(height, size, strength) {
  const c = canvasOf(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = height[y * size + ((x - 1 + size) % size)], r = height[y * size + ((x + 1) % size)];
      const u = height[((y - 1 + size) % size) * size + x], dn = height[((y + 1) % size) * size + x];
      let nx = (l - r) * strength, ny = (dn - u) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
function roughCanvas(rough, size) {
  const c = canvasOf(size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size), d = img.data;
  for (let i = 0; i < size * size; i++) { const v = rough[i] * 255; d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return c;
}

// =============================================================
//  LEVEL 0 — THE LOBBY
// =============================================================
// wallpaper: texture covers 2m wide x the full wall height H
function lobbyWall(size, H) {
  const n1 = makeNoise(11), n2 = makeNoise(12), n3 = makeNoise(13), n4 = makeNoise(14);
  const rng = mulberry32(15);
  return gen(size, (u, v, o) => {
    const hf = (1 - v) * H; // height above floor (m)
    // classic pattern: thin vertical double stripes + small chevrons between them
    const su = (u * 10) % 1;
    const stripe = (Math.abs(su - 0.47) < 0.012 || Math.abs(su - 0.53) < 0.012) ? 1 : 0;
    const mu = ((u * 10 + 0.5) % 1) - 0.5, mv = ((v * 10 * H / 2 * 1.0) % 1) - 0.5;
    const chev = Math.abs(Math.abs(mu) * 1.4 - mv * 0.9 - 0.1) < 0.05 && Math.abs(mu) < 0.22 ? 1 : 0;
    const grain = fbm(n1, u, v, 64, 3);
    const cy = Math.max(2, Math.round(3 * H / 2)); // keep blobs round on a wall that is H tall, 2m wide
    const blot = fbm2(n2, u, v, 3, cy, 4);
    const fine = rng();
    let r = 0.79, g = 0.71, b = 0.41;
    const pat = stripe * 0.06 + chev * 0.045;
    r -= pat; g -= pat; b -= pat * 0.7;
    const gr = (grain - 0.5) * 0.1 + (fine - 0.5) * 0.035;
    r += gr; g += gr; b += gr * 0.8;
    // sun-faded, uneven paper tone
    const tone = (fbm2(n4, u, v, 2, Math.max(2, Math.round(cy * 2 / 3)), 3) - 0.5) * 0.07;
    r += tone; g += tone * 0.95; b += tone * 0.6;
    // water damage: faint blotches with a thin "tide line", mostly leaking down from the ceiling
    const leak = 0.25 + 0.75 * Math.min(1, hf / H * 1.3);
    const st = sstep(0.63, 0.72, blot) * leak, rim = Math.max(0, 1 - Math.abs(blot - 0.645) / 0.008) * 0.55 * leak;
    r -= st * 0.06 + rim * 0.09; g -= st * 0.075 + rim * 0.1; b -= st * 0.05 + rim * 0.07;
    // mildew specks inside the stains
    if (st > 0.3 && fine > 0.985) { r -= 0.25; g -= 0.25; b -= 0.18; }
    // roll seams every 0.5m
    const seam = Math.abs(((u * 4) % 1) - 0.5) > 0.497 ? 1 : 0;
    r -= seam * 0.08; g -= seam * 0.08; b -= seam * 0.06;
    // grime creeping up from the floor + dirty line at the ceiling
    const grime = Math.max(0, 1 - hf / 0.8) * (0.55 + fbm2(n3, u, v, 8, cy * 3, 3) * 0.6);
    const top = Math.max(0, 1 - (H - hf) / 0.25) * 0.5;
    r -= grime * 0.17 + top * 0.08; g -= grime * 0.18 + top * 0.08; b -= grime * 0.12 + top * 0.05;
    o.h = grain * 0.35 + stripe * 0.25 + chev * 0.25 + seam * 0.6 - st * 0.15;
    o.ro = 0.86 - st * 0.12;
    // wooden baseboard
    if (hf < 0.14) {
      const k = hf < 0.012 || hf > 0.125 ? 0.72 : 1;
      const wood = fbm2(n1, u, v, 2, 64, 3);
      r = (0.38 + wood * 0.08) * k; g = (0.29 + wood * 0.06) * k; b = (0.16 + wood * 0.03) * k;
      o.h = hf > 0.125 ? 0.1 : 1.0; o.ro = 0.55;
    }
    o.r = r; o.g = g; o.b = b;
  });
}

// moist carpet: covers 2m x 2m
function lobbyFloor(size) {
  const n1 = makeNoise(21), n2 = makeNoise(22), n3 = makeNoise(23), n4 = makeNoise(25);
  const rng = mulberry32(24);
  return gen(size, (u, v, o) => {
    const fiber = n1(u * 256, v * 256, 256);
    const fine = rng();
    const loops = (Math.sin(u * Math.PI * 2 * 160) * Math.sin(v * Math.PI * 2 * 160) + 1) * 0.5;
    const large = fbm(n2, u, v, 2, 4);
    const mid = fbm(n3, u, v, 8, 2);
    let r = 0.60, g = 0.51, b = 0.27;
    const f = (fiber - 0.5) * 0.14 + (fine - 0.5) * 0.1 + (loops - 0.5) * 0.03;
    r += f; g += f; b += f * 0.7;
    // damp patches: darker + a little shiny
    const damp = sstep(0.42, 0.78, large);
    r -= damp * 0.11; g -= damp * 0.1; b -= damp * 0.05;
    // old stains
    const stain = sstep(0.66, 0.74, fbm(n4, u, v, 3, 3));
    r -= stain * 0.06; g -= stain * 0.07; b -= stain * 0.04;
    const wear = (mid - 0.5) * 0.08;
    r += wear; g += wear; b += wear * 0.5;
    o.r = r; o.g = g; o.b = b;
    o.h = fiber * 0.5 + fine * 0.35 + loops * 0.15;
    o.ro = 0.97 - damp * 0.42;
  });
}

// acoustic ceiling tiles: covers 1.2m x 1.2m = 2x2 tiles + metal T-bar grid
function lobbyCeil(size) {
  const n1 = makeNoise(31), n2 = makeNoise(32), n3 = makeNoise(34);
  const rng = mulberry32(33);
  return gen(size, (u, v, o) => {
    const tu = (u * 2) % 1, tv = (v * 2) % 1;
    const tid = Math.floor(u * 2) + Math.floor(v * 2) * 2;
    const e = 0.012;
    const grid = tu < e || tv < e || tu > 1 - e || tv > 1 - e;
    const bevel = !grid && (tu < e * 2.2 || tv < e * 2.2 || tu > 1 - e * 2.2 || tv > 1 - e * 2.2);
    // fissured mineral fibre: worm-like pits
    const fis = ridge(fbm(n1, u, v, 32, 3));
    const pit = fis > 0.93 ? 1 : 0;
    const speck = rng() < 0.04 ? 1 : 0;
    const n = n3(u * 128, v * 128, 128);
    const stainN = fbm(n2, u, v, 2, 4);
    const stain = sstep(0.6, 0.72, stainN), ring = Math.max(0, 1 - Math.abs(stainN - 0.62) / 0.008);
    let r = 0.84, g = 0.81, b = 0.68;
    const tile = (ih(tid, 7) - 0.5) * 0.05; // tiles are slightly different shades
    r += tile + (n - 0.5) * 0.05; g += tile + (n - 0.5) * 0.05; b += tile * 0.8 + (n - 0.5) * 0.04;
    r -= pit * 0.16 + speck * 0.08; g -= pit * 0.16 + speck * 0.08; b -= pit * 0.14 + speck * 0.07;
    r -= stain * 0.14 + ring * 0.14; g -= stain * 0.17 + ring * 0.17; b -= stain * 0.24 + ring * 0.2;
    o.h = 0.8 - pit * 0.6 - speck * 0.3;
    o.ro = 0.97;
    if (bevel) { r *= 0.88; g *= 0.88; b *= 0.88; o.h = 0.45; }
    if (grid) { r = 0.66; g = 0.64; b = 0.58; o.h = 0.0; o.ro = 0.45; }
    o.r = r; o.g = g; o.b = b;
  });
}

// =============================================================
//  LEVEL 1 — THE PARKING LEVELS (concrete)
// =============================================================
function garageWall(size, H) {
  const n1 = makeNoise(41), n2 = makeNoise(42), n3 = makeNoise(43), n4 = makeNoise(44);
  const rng = mulberry32(45);
  return gen(size, (u, v, o) => {
    const hf = (1 - v) * H;
    const base = fbm(n1, u, v, 4, 5);
    const fine = rng();
    let r = 0.56, g = 0.56, b = 0.54;
    const t = (base - 0.5) * 0.16 + (fine - 0.5) * 0.06;
    r += t; g += t; b += t;
    // formwork panel joints + tie holes
    const pu = (u * 2) % 1, pvm = (hf / 1.2) % 1;
    const joint = Math.abs(pu - 0.5) > 0.496 || Math.abs(pvm - 0.5) > 0.494;
    const hx = ((u * 4) % 1) - 0.5, hy = ((hf / 0.6) % 1) - 0.5;
    const tie = hx * hx + hy * hy * 0.2 < 0.0011;
    // little bug-holes
    const bug = fine > 0.992;
    // water / rust streaks running down from the top
    const streak = fbm2(n2, u, v, 64, 2, 3);
    const run = sstep(0.62, 0.8, streak) * (0.35 + v * 0.65);
    r -= run * 0.12; g -= run * 0.11; b -= run * 0.08;
    // white efflorescence near the floor
    const eff = sstep(0.55, 0.75, fbm(n3, u, v, 8, 3)) * Math.max(0, 1 - hf / 0.7);
    r += eff * 0.14; g += eff * 0.14; b += eff * 0.14;
    if (joint) { r -= 0.07; g -= 0.07; b -= 0.07; }
    if (tie || bug) { r -= 0.18; g -= 0.18; b -= 0.17; }
    // painted band near the floor (faded yellow line + grey dado)
    if (hf > 0.92 && hf < 1.06) {
      const chip = fbm(n4, u, v, 16, 3) > 0.62;
      if (!chip) { r = mix(r, 0.8, 0.75); g = mix(g, 0.62, 0.75); b = mix(b, 0.14, 0.75); }
    } else if (hf <= 0.92) {
      const chip = fbm(n4, u, v, 12, 3) > 0.66;
      if (!chip) { r = mix(r, 0.36, 0.6); g = mix(g, 0.38, 0.6); b = mix(b, 0.39, 0.6); }
    }
    const grime = Math.max(0, 1 - hf / 0.35) * 0.18;
    r -= grime; g -= grime; b -= grime * 0.9;
    o.r = r; o.g = g; o.b = b;
    o.h = base * 0.5 + fine * 0.15 - (joint ? 0.5 : 0) - (tie || bug ? 0.7 : 0);
    o.ro = 0.92 - run * 0.15;
  });
}

// smooth concrete slab with cracks, oil stains, painted lines and puddles: covers 4m x 4m
function garageFloor(size) {
  const n1 = makeNoise(51), n2 = makeNoise(52), n3 = makeNoise(53), n4 = makeNoise(54), n5 = makeNoise(55);
  const rng = mulberry32(56);
  return gen(size, (u, v, o) => {
    const base = fbm(n1, u, v, 4, 5);
    const fine = rng();
    let r = 0.44, g = 0.44, b = 0.42;
    const t = (base - 0.5) * 0.14 + (fine - 0.5) * 0.05;
    r += t; g += t; b += t;
    // trowel swirls
    const sw = fbm(n5, u, v, 16, 2);
    r += (sw - 0.5) * 0.05; g += (sw - 0.5) * 0.05; b += (sw - 0.5) * 0.05;
    // cracks
    const cr = ridge(fbm(n2, u, v, 3, 4));
    const crack = cr > 0.992 && fbm(n5, u + 0.37, v, 4, 2) > 0.45 ? 1 : 0; // thin, broken hairline cracks
    // saw-cut control joints every 4m (tile edge)
    const joint = u < 0.002 || v < 0.002;
    // oil stains
    const oil = sstep(0.62, 0.74, fbm(n3, u, v, 3, 4));
    r -= oil * 0.16; g -= oil * 0.16; b -= oil * 0.14;
    // faded parking line
    const line = Math.abs(u - 0.75) < 0.012 && fbm(n4, u, v, 32, 2) < 0.66;
    if (line) { r = mix(r, 0.85, 0.55); g = mix(g, 0.84, 0.55); b = mix(b, 0.78, 0.55); }
    // puddles: darker, mirror-smooth
    const pud = sstep(0.6, 0.64, fbm(n4, u, v, 2, 4));
    r -= pud * 0.1; g -= pud * 0.1; b -= pud * 0.09;
    if (joint) { r -= 0.15; g -= 0.15; b -= 0.14; } else if (crack) { r -= 0.09; g -= 0.09; b -= 0.085; }
    o.r = r; o.g = g; o.b = b;
    o.h = (base * 0.4 + fine * 0.1) * (1 - pud) - (crack || joint ? 0.6 : 0);
    o.ro = mix(0.72 - oil * 0.2, 0.04, pud);
  });
}

// concrete ceiling slab with board-form marks: covers 3m x 3m
function garageCeil(size) {
  const n1 = makeNoise(61), n2 = makeNoise(62), n3 = makeNoise(63);
  const rng = mulberry32(64);
  return gen(size, (u, v, o) => {
    const base = fbm(n1, u, v, 4, 4);
    const fine = rng();
    const board = Math.floor(v * 20);
    const bt = (ih(board, 3) - 0.5) * 0.06;
    const grainW = fbm2(n2, u, v, 2, 64, 3);
    const gap = ((v * 20) % 1) < 0.03;
    let c = 0.47 + (base - 0.5) * 0.12 + bt + (grainW - 0.5) * 0.06 + (fine - 0.5) * 0.04;
    const st = sstep(0.62, 0.72, fbm(n3, u, v, 2, 4));
    c -= st * 0.1;
    if (gap) c -= 0.06;
    o.r = c; o.g = c; o.b = c * 0.98;
    o.h = grainW * 0.4 + base * 0.3 - (gap ? 0.4 : 0);
    o.ro = 0.95;
  });
}

// =============================================================
//  LEVEL 2 — THE MAINTENANCE TUNNELS
// =============================================================
// painted concrete block wall (40x20cm blocks): covers 2m x 2m
function tunnelWall(size) {
  const n1 = makeNoise(71), n2 = makeNoise(72), n3 = makeNoise(73), n4 = makeNoise(74);
  const rng = mulberry32(75);
  return gen(size, (u, v, o) => {
    const row = Math.floor(v * 10);
    const off = row % 2 ? 0.5 : 0;
    const bu = (u * 5 + off) % 1, bv = (v * 10) % 1;
    const bid = Math.floor(u * 5 + off) + row * 13;
    const mortar = bu < 0.03 || bu > 0.97 || bv < 0.06 || bv > 0.94;
    const fine = rng();
    const pores = fbm(n1, u, v, 64, 2);
    // paint: dirty grey-green, peeling in places
    const peel = fbm(n2, u, v, 6, 4) > 0.64;
    let r, g, b;
    if (peel) { const c = 0.42 + (pores - 0.5) * 0.12 + (fine - 0.5) * 0.08; r = c; g = c; b = c * 0.97; }
    else { r = 0.43; g = 0.47; b = 0.41; const tb = (ih(bid, 5) - 0.5) * 0.03; r += tb; g += tb; b += tb; r += (fine - 0.5) * 0.03; g += (fine - 0.5) * 0.03; b += (fine - 0.5) * 0.03; }
    if (mortar) { r = 0.36; g = 0.37; b = 0.34; }
    // rust + water streaks
    const streak = fbm2(n3, u, v, 32, 2, 3);
    const rust = sstep(0.62, 0.8, streak) * (0.4 + v * 0.6);
    r += rust * 0.03; g -= rust * 0.045; b -= rust * 0.065;
    // soot / grime
    const soot = sstep(0.58, 0.85, fbm(n4, u, v, 3, 4)) * 0.09;
    r -= soot; g -= soot; b -= soot * 0.95;
    o.r = r; o.g = g; o.b = b;
    o.h = mortar ? 0 : 0.6 + pores * 0.3 - (peel ? 0.12 : 0);
    o.ro = peel ? 0.95 : 0.7;
  });
}

// steel diamond plate, dirty + rusty: covers 2m x 2m
function tunnelFloor(size) {
  const n1 = makeNoise(81), n2 = makeNoise(82), n3 = makeNoise(83);
  const rng = mulberry32(84);
  return gen(size, (u, v, o) => {
    const k = 32;
    const a = ((u * k + v * k) % 1) - 0.5, bq = ((u * k - v * k + 64) % 1) - 0.5;
    const cu = ((u * k) % 1) - 0.5, cv = ((v * k) % 1) - 0.5;
    const diag = (Math.floor(u * k) + Math.floor(v * k)) % 2 === 0;
    const lug = diag ? Math.abs(a) < 0.1 && Math.abs(cu) < 0.36 && Math.abs(cv) < 0.36 : Math.abs(bq) < 0.1 && Math.abs(cu) < 0.36 && Math.abs(cv) < 0.36;
    const fine = rng();
    const dirt = fbm(n1, u, v, 4, 5);
    const rust = sstep(0.63, 0.8, fbm(n2, u, v, 6, 4));
    const wet = sstep(0.6, 0.66, fbm(n3, u, v, 2, 4));
    let c = 0.3 + (fine - 0.5) * 0.05 + (dirt - 0.5) * 0.12;
    let r = c, g = c, b = c * 1.02;
    if (lug) { r += 0.06; g += 0.06; b += 0.06; }
    r += rust * 0.07; g -= rust * 0.02; b -= rust * 0.07;
    r -= wet * 0.06; g -= wet * 0.06; b -= wet * 0.05;
    o.r = r; o.g = g; o.b = b;
    o.h = (lug ? 1 : 0) + dirt * 0.2;
    o.ro = mix(lug ? 0.45 : 0.7, 0.9, rust) * (1 - wet * 0.75);
  });
}

function tunnelCeil(size) {
  const n1 = makeNoise(91), n2 = makeNoise(92);
  const rng = mulberry32(93);
  return gen(size, (u, v, o) => {
    const base = fbm(n1, u, v, 4, 5), fine = rng();
    const soot = sstep(0.45, 0.8, fbm(n2, u, v, 3, 4));
    let c = 0.33 + (base - 0.5) * 0.12 + (fine - 0.5) * 0.05 - soot * 0.08;
    o.r = c; o.g = c * 0.98; o.b = c * 0.95;
    o.h = base * 0.6 + fine * 0.2;
    o.ro = 0.95;
  });
}

// pipes: u = along the pipe (1m), v = around the pipe. 3 paint colors stacked in v.
function pipeTex(size) {
  const n1 = makeNoise(101), n2 = makeNoise(102);
  const rng = mulberry32(103);
  const paints = [[0.42, 0.12, 0.09], [0.4, 0.41, 0.4], [0.2, 0.3, 0.22]];
  return gen(size, (u, v, o) => {
    const band = Math.min(2, Math.floor(v * 3));
    const p = paints[band];
    const fine = rng();
    const rust = sstep(0.55, 0.78, fbm(n1, u, v, 8, 4));
    const dirt = fbm(n2, u, v, 4, 3);
    // flange / joint every 1m
    const flange = u < 0.035 || u > 0.965;
    let r = p[0], g = p[1], b = p[2];
    const t = (dirt - 0.5) * 0.12 + (fine - 0.5) * 0.04;
    r += t; g += t; b += t;
    r = mix(r, 0.36, rust); g = mix(g, 0.19, rust); b = mix(b, 0.1, rust);
    if (flange) { r *= 0.8; g *= 0.8; b *= 0.8; }
    o.r = r; o.g = g; o.b = b;
    o.h = (flange ? 0.6 : 0) + rust * 0.3 + fine * 0.05;
    o.ro = mix(0.45, 0.9, rust);
  });
}

// =============================================================
//  LEVEL 3 — THE POOLROOMS (tiles everywhere)
// =============================================================
// glossy ceramic tiles (12.5cm): covers 2m x 2m
function poolTiles(size, opts) {
  const n1 = makeNoise(opts.seed), n2 = makeNoise(opts.seed + 1);
  const rng = mulberry32(opts.seed + 2);
  const N = 16;
  return gen(size, (u, v, o) => {
    const tu = (u * N) % 1, tv = (v * N) % 1;
    const id = Math.floor(u * N) + Math.floor(v * N) * 97;
    const gw = 0.055;
    const grout = tu < gw || tv < gw;
    const edge = Math.min(tu - gw, 1 - tu, tv - gw, 1 - tv);
    const fine = rng();
    const shade = (ih(id, opts.seed) - 0.5) * 0.04;
    let r = opts.col[0] + shade, g = opts.col[1] + shade, b = opts.col[2] + shade;
    // the odd accent tile
    if (opts.accent && ih(id, 99) < 0.03) { r = opts.accent[0]; g = opts.accent[1]; b = opts.accent[2]; }
    const dirt = sstep(0.55, 0.8, fbm(n1, u, v, 4, 4));
    r -= dirt * 0.06; g -= dirt * 0.05; b -= dirt * 0.04;
    const n = (fbm(n2, u, v, 32, 2) - 0.5) * 0.03 + (fine - 0.5) * 0.015;
    r += n; g += n; b += n;
    o.h = grout ? 0 : Math.min(1, edge * 14) * 0.9;
    o.ro = 0.06 + dirt * 0.08;
    if (grout) {
      const gd = 0.5 - dirt * 0.12 + (fine - 0.5) * 0.05;
      r = gd; g = gd * 1.0; b = gd * 0.97; o.ro = 0.85;
    }
    o.r = r; o.g = g; o.b = b;
  });
}

// ripples for the water surface (normal map only)
function waterHeight(size) {
  const n1 = makeNoise(121), n2 = makeNoise(122);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    h[y * size + x] = fbm(n1, u, v, 4, 4) * 0.7 + fbm(n2, u, v, 16, 2) * 0.3;
  }
  return h;
}

// =============================================================
//  LIGHT FIXTURES (glowing parts)
// =============================================================
function fixtureTex(kind, size) {
  const s = Math.min(size, 256);
  const c = canvasOf(s), ctx = c.getContext('2d');
  if (kind === 'panel') {
    // prismatic diffuser + frame
    ctx.fillStyle = '#fffdf3'; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(160,150,120,0.35)'; ctx.lineWidth = Math.max(1, s / 160);
    const cells = 16;
    for (let i = 0; i <= cells; i++) {
      const p = (i / cells) * s;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(s, p); ctx.stroke();
    }
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,0.25)'); g.addColorStop(1, 'rgba(120,110,80,0.25)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    // dead bugs in the diffuser
    const rng = mulberry32(5);
    ctx.fillStyle = 'rgba(40,30,10,0.55)';
    for (let i = 0; i < 6; i++) ctx.fillRect(rng() * s, rng() * s, s / 90 + rng() * s / 60, s / 120 + rng() * s / 90);
    ctx.strokeStyle = '#8c846c'; ctx.lineWidth = s / 18; ctx.strokeRect(0, 0, s, s);
  } else if (kind === 'tube') {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, '#9aa'); g.addColorStop(0.3, '#fff'); g.addColorStop(0.7, '#fff'); g.addColorStop(1, '#9aa');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(60,60,50,0.6)'; ctx.fillRect(0, 0, s * 0.04, s); ctx.fillRect(s * 0.96, 0, s * 0.04, s);
  } else if (kind === 'bulb') {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, '#fff4d0'); g.addColorStop(1, '#c89050');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
  } else {
    // square recessed light: frosted glass with a fine grid
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, s, s);
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.05, s / 2, s / 2, s * 0.72);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(150,170,175,0.45)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(150,170,175,0.5)'; ctx.lineWidth = s / 40; ctx.strokeRect(s * 0.02, s * 0.02, s * 0.96, s * 0.96);
  }
  return c;
}

// ---------------- small helpers for props ----------------
export function makeLabelTexture(text, opts = {}) {
  const c = document.createElement('canvas');
  const w = opts.w || 256, h = opts.h || 64;
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (opts.bg) { ctx.fillStyle = opts.bg; ctx.fillRect(0, 0, w, h); }
  ctx.font = `bold ${opts.font || 36}px "Courier New", monospace`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (opts.stroke) { ctx.lineWidth = 6; ctx.strokeStyle = opts.stroke; ctx.strokeText(text, w / 2, h / 2); }
  ctx.fillStyle = opts.color || '#fff';
  ctx.fillText(text, w / 2, h / 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------- public: build all textures for one level ----------------
export function buildTextures(settings, lvl = 0) {
  const size = settings.texQuality;
  const L = levelOf(lvl), H = L.gen.H;
  const t0 = performance.now();
  let wall, floor, ceil, extra = {};
  if (L.num === 0) { wall = lobbyWall(size, H); floor = lobbyFloor(size); ceil = lobbyCeil(size); }
  else if (L.num === 1) { wall = garageWall(size, H); floor = garageFloor(size); ceil = garageCeil(size); }
  else if (L.num === 2) {
    wall = tunnelWall(size); floor = tunnelFloor(size); ceil = tunnelCeil(size);
    extra.pipe = pipeTex(Math.min(size, 512));
  } else {
    wall = poolTiles(size, { seed: 111, col: [0.84, 0.87, 0.86], accent: [0.5, 0.74, 0.8] });
    floor = poolTiles(size, { seed: 114, col: [0.72, 0.88, 0.9], accent: [0.3, 0.62, 0.7] });
    ceil = poolTiles(size, { seed: 117, col: [0.85, 0.86, 0.85] });
  }
  const out = {
    lvl,
    wall: finish(wall.color, settings), floor: finish(floor.color, settings), ceiling: finish(ceil.color, settings),
    panel: finish(fixtureTex(L.look.fixture, size), settings),
  };
  const realistic = settings.lighting === 'realistic';
  if (settings.normalMaps) {
    const k = size / 512;
    out.wallN = finish(normalFromHeight(wall.height, size, 2.5 * k), settings, false);
    out.floorN = finish(normalFromHeight(floor.height, size, 3.5 * k), settings, false);
    out.ceilingN = finish(normalFromHeight(ceil.height, size, 3.0 * k), settings, false);
  }
  if (realistic) {
    out.wallR = finish(roughCanvas(wall.rough, size), settings, false);
    out.floorR = finish(roughCanvas(floor.rough, size), settings, false);
    out.ceilingR = finish(roughCanvas(ceil.rough, size), settings, false);
  }
  if (extra.pipe) {
    out.pipe = finish(extra.pipe.color, settings);
    if (settings.normalMaps) out.pipeN = finish(normalFromHeight(extra.pipe.height, extra.pipe.size, 2.0), settings, false);
    if (realistic) out.pipeR = finish(roughCanvas(extra.pipe.rough, extra.pipe.size), settings, false);
  }
  if (L.gen.water) {
    const ws = Math.min(size, 512);
    out.waterN = finish(normalFromHeight(waterHeight(ws), ws, 6 * ws / 512), settings, false);
  }
  out.ms = performance.now() - t0;
  return out;
}

export function disposeTextures(t) {
  if (!t) return;
  for (const k of Object.keys(t)) if (t[k] && t[k].isTexture) t[k].dispose();
}
