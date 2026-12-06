// =============================================================
//  world.js — turns the generated map into 3D: walls, floors,
//  ceilings, light fixtures, pipes, water, items, exit door.
//
//  Lighting (hundreds of ceiling lights, so no real-time lights):
//   • "Fast": all light is baked into the vertices (cheap).
//   • "Realistic": the 3x3 nearest lights are calculated PER PIXEL
//     on the GPU (sharp light pools, shiny wet floors, flickers that
//     really darken the room) + far lights baked + reflections.
// =============================================================
import * as THREE from 'three';
import {
  CELL, WALL_T, PILLAR_HALF, L_NONE, L_ON, L_FLICKER, L_OFF,
  isWallE, isWallS, hasPillar, bakeLight, lightLevel, mulberry32,
} from '../shared/map.js';
import { levelOf } from '../shared/levels.js';
import { makeLabelTexture } from './textures.js';
import { itemGeometry, gearAtlas, glowTexture, sparkTexture } from './gear.js';
import { Props, propAtlas } from './props.js';

const CHUNK = 8; // cells per chunk side
const BAKE_AMB = 0.035;
const hash = (n) => { const s = Math.sin(n) * 43758.5453; return s - Math.floor(s); };

export function flickerValue(t, seed, gentle) {
  if (gentle) {
    const k = Math.floor(t * 1.3 + seed * 13.7);
    return hash(k * 7.13 + seed * 101.3) > 0.35 ? 1 : 0.45;
  }
  const k = Math.floor(t * 9 + seed * 13.7);
  const h = hash(k * 7.13 + seed * 101.3);
  let on = h > 0.33 ? 1 : 0.04;
  if (Math.sin(t * 0.6 + seed * 6.1) > 0.55) on *= (h > 0.85 ? 1 : 0.06);
  return on;
}

// shared uniform so we can dim ALL light at once (entity nearby!)
export const bakeUniform = { value: 1 };
// uniforms shared by every "realistic" material
const NU = {
  uLightTex: { value: null },
  uMapSize: { value: new THREE.Vector2(1, 1) },
  uCell: { value: CELL },
  uLightY: { value: 2.85 },
  uLightR: { value: 8 },
  uLightCol: { value: new THREE.Color(1, 0.95, 0.78) },
  uLightPow: { value: 1 },
  uSpecK: { value: 1 },
  uFlatAmb: { value: new THREE.Color(0.08, 0.08, 0.07) },
  uEnvDiffuse: { value: 0 },
};

// ---- GLSL: the 3x3 nearest ceiling lights, with walls blocking light ----
const NEAR_GLSL = /* glsl */`
uniform sampler2D uLightTex;
uniform vec2 uMapSize;
uniform float uCell, uLightY, uLightR, uLightPow, uSpecK, uEnvDiffuse, uBake;
uniform vec3 uLightCol, uFlatAmb;
varying vec3 vWPos;
varying vec3 vWNrm;
bool outside(vec2 c) { return c.x < 0.0 || c.y < 0.0 || c.x >= uMapSize.x || c.y >= uMapSize.y; }
float wallE(vec2 c) { return outside(c) ? 1.0 : texelFetch(uLightTex, ivec2(c), 0).g; }
float wallS(vec2 c) { return outside(c) ? 1.0 : texelFetch(uLightTex, ivec2(c), 0).b; }
float lightAt(vec2 c) { return outside(c) ? 0.0 : texelFetch(uLightTex, ivec2(c), 0).r; }
void nearLights(vec3 P, vec3 Ng, vec3 N, vec3 V, float rough, inout float diff, inout float spec) {
  vec2 c = floor((P.xz + Ng.xz * 0.06) / uCell);
  float eE = wallE(c), eW = wallE(c - vec2(1.0, 0.0)), eS = wallS(c), eN = wallS(c - vec2(0.0, 1.0));
  float r2 = max(rough * rough, 0.0064);
  float shin = clamp(2.0 / (r2 * r2) - 2.0, 1.0, 3000.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 n = c + vec2(float(i), float(j));
      float L = lightAt(n);
      if (L < 0.004) continue;
      float vis = 1.0;
      if (i != 0 || j != 0) {
        float wx = i == 1 ? eE : (i == -1 ? eW : 0.0);
        float wy = j == 1 ? eS : (j == -1 ? eN : 0.0);
        if (j == 0) vis = 1.0 - wx;
        else if (i == 0) vis = 1.0 - wy;
        else {
          vec2 a = c + vec2(float(i), 0.0);
          vec2 b = c + vec2(0.0, float(j));
          float wa = j == 1 ? wallS(a) : wallS(a - vec2(0.0, 1.0));
          float wb = i == 1 ? wallE(b) : wallE(b - vec2(1.0, 0.0));
          vis = max((1.0 - wx) * (1.0 - wa), (1.0 - wy) * (1.0 - wb));
        }
        if (vis < 0.01) continue;
      }
      vec3 lp = vec3((n.x + 0.5) * uCell, uLightY, (n.y + 0.5) * uCell);
      vec3 Ld = lp - P;
      float d = length(Ld);
      Ld /= max(d, 1e-4);
      float att = clamp(1.0 - d / uLightR, 0.0, 1.0);
      att *= att;
      float ndl = max(dot(N, Ld), 0.0);
      float k = L * vis * att;
      diff += k * (0.3 + 0.7 * ndl);
      vec3 Hh = normalize(Ld + V);
      float fres = 0.04 + 0.96 * pow(1.0 - max(dot(V, Hh), 0.0), 5.0);
      spec += k * ndl * fres * pow(max(dot(N, Hh), 0.0), shin) * (shin + 8.0) / 25.0;
    }
  }
}
`;

function injectVertex(shader, baked, pbr) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\n' + (baked ? 'attribute vec4 farc;\nvarying vec4 vFar;\n' : '') + (pbr ? 'attribute vec3 pbr;\nvarying vec3 vPbr;\n' : ''))
    .replace('#include <project_vertex>', `#include <project_vertex>
  #ifdef USE_INSTANCING
    vWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
    vWNrm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
  #else
    vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vWNrm = normalize(mat3(modelMatrix) * objectNormal);
  #endif
  ${baked ? 'vFar = farc;' : ''}${pbr ? 'vPbr = pbr;' : ''}`);
}

// per-vertex roughness / metalness / glow (models built with kit.js Mesher)
function injectPbr(shader) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vPbr;\nuniform float uEmisK;\n')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor *= vPbr.x;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = vPbr.y;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vPbr.z * uEmisK;');
}

// realistic material: PBR + per-pixel nearby lights (+ baked far light if baked)
//  o.pbr: per-vertex roughness/metal/glow   o.far: uniform with extra far light (characters)
//  o.emisK: uniform that scales glowing parts
function nearMaterial(params, baked, key, o = {}) {
  const mat = new THREE.MeshStandardMaterial({ metalness: 0, ...params });
  const far = o.far || null;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, NU, { uBake: bakeUniform });
    if (far) { shader.uniforms.uCharFar = far; shader.uniforms.uLitK = o.litK || ONE; }
    if (o.pbr) shader.uniforms.uEmisK = o.emisK || ONE;
    injectVertex(shader, baked, !!o.pbr);
    if (o.pbr) injectPbr(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + NEAR_GLSL + (baked ? 'varying vec4 vFar;\n' : '') + (far ? 'uniform vec3 uCharFar;\nuniform float uLitK;\n' : ''))
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n\tiblIrradiance *= uEnvDiffuse;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  {
    float nd = 0.0, ns = 0.0;
    vec3 Nw = inverseTransformDirection(normal, viewMatrix);
    vec3 Vw = normalize(cameraPosition - vWPos);
    nearLights(vWPos, normalize(vWNrm), Nw, Vw, roughnessFactor, nd, ns);
    vec3 lc = uLightCol * uLightPow;
    ${baked ? 'float ao = vFar.a; vec3 bake = vFar.rgb + nd * lc * ao;' : `float ao = ${far ? 'uLitK' : '1.0'}; vec3 bake = (uFlatAmb${far ? ' + uCharFar' : ''} + nd * lc) * ao;`}
    bake = min(bake, vec3(1.6));
    reflectedLight.indirectDiffuse += bake * diffuseColor.rgb * uBake;
    reflectedLight.directSpecular += ns * lc * uSpecK * uBake * ao;
  }`);
  };
  mat.customProgramCacheKey = () => 'near-' + key + (baked ? '-b' : '-f') + (o.pbr ? '-p' : '') + (far ? '-c' : '');
  return mat;
}
const ONE = { value: 1 };
const ITEM_GLOW = { value: 1 };

// fast material: everything baked into vertex colors
function bakedMaterial(params) {
  const mat = new THREE.MeshLambertMaterial({ ...params, vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBake = bakeUniform;
    shader.fragmentShader = 'uniform float uBake;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', '')
      .replace('#include <lights_fragment_end>',
        '#include <lights_fragment_end>\n\treflectedLight.indirectDiffuse += vColor.rgb * diffuseColor.rgb * uBake;');
  };
  mat.customProgramCacheKey = () => 'baked-lambert';
  return mat;
}

// fast material for models: color per vertex, baked light in 'farc', glow in pbr.z
function bakedModelMaterial(params, key, emisK) {
  const { roughness, metalness, ...lam } = params; // (Lambert has no roughness / metalness)
  const mat = new THREE.MeshLambertMaterial({ ...lam, vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBake = bakeUniform;
    shader.uniforms.uEmisK = emisK || ONE;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 farc;\nvarying vec4 vFar;\nattribute vec3 pbr;\nvarying vec3 vPbr;\n')
      .replace('#include <project_vertex>', '#include <project_vertex>\n\tvFar = farc; vPbr = pbr;');
    shader.fragmentShader = 'uniform float uBake;\nuniform float uEmisK;\nvarying vec4 vFar;\nvarying vec3 vPbr;\n' + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vPbr.z * uEmisK;')
      .replace('#include <lights_fragment_end>',
        '#include <lights_fragment_end>\n\treflectedLight.indirectDiffuse += vFar.rgb * diffuseColor.rgb * uBake;');
  };
  mat.customProgramCacheKey = () => 'baked-model-' + key;
  return mat;
}

// ---- public material makers ----
// people, hands, held things: lit by the nearby ceiling lights per pixel (both lighting modes).
//  far = { value: THREE.Color } extra light from far-away lights (set each frame by the owner)
export function litMaterial(params, key, far, emisK, litK) {
  return nearMaterial(params, false, 'lit-' + key, { pbr: true, far: far || { value: new THREE.Color(0, 0, 0) }, emisK, litK });
}
// static models (props, items) with baked light in a 'farc' attribute
export function modelMaterial(pixel, params, key, emisK) {
  return pixel ? nearMaterial(params, true, 'model-' + key, { pbr: true, emisK }) : bakedModelMaterial(params, key, emisK);
}

// --------- geometry builder with per-vertex baked light ---------
class Geo {
  constructor(far) { this.far = far; this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; this.vc = 0; }
  vert(x, y, z, nx, ny, nz, u, v, col) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    if (this.far) this.c.push(col[0], col[1], col[2], col[3]); else this.c.push(col[0], col[1], col[2]);
    return this.vc++;
  }
  quad(o, u, v, su, sv, uvf, colf) {
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const base = this.vc;
    for (let j = 0; j <= sv; j++) {
      for (let i = 0; i <= su; i++) {
        const a = i / su, b = j / sv;
        const x = o[0] + u[0] * a + v[0] * b, y = o[1] + u[1] * a + v[1] * b, z = o[2] + u[2] * a + v[2] * b;
        const t = uvf(x, y, z);
        this.vert(x, y, z, nx, ny, nz, t[0], t[1], colf(x, y, z, nx, ny, nz, a, b));
      }
    }
    for (let j = 0; j < sv; j++) for (let i = 0; i < su; i++) {
      const a = base + j * (su + 1) + i, b = a + 1, c = a + su + 2, d = a + su + 1;
      this.idx.push(a, b, c, a, c, d);
    }
  }
  // pipe along an axis ('x' or 'z') from p0 for len meters. vBand = which paint color (0..2)
  pipe(p0, axis, len, r, vBand, colf) {
    const seg = 10, along = Math.max(1, Math.round(len / 1));
    const base = this.vc;
    for (let j = 0; j <= along; j++) {
      const t = (j / along) * len;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const cy = Math.cos(a), sy = Math.sin(a);
        let x, y, z, nx, ny, nz;
        if (axis === 'x') { x = p0[0] + t; y = p0[1] + cy * r; z = p0[2] + sy * r; nx = 0; ny = cy; nz = sy; }
        else { x = p0[0] + sy * r; y = p0[1] + cy * r; z = p0[2] + t; nx = sy; ny = cy; nz = 0; }
        const u = (axis === 'x' ? x : z), v = (vBand + 0.08 + (i / seg) * 0.84) / 3;
        this.vert(x, y, z, nx, ny, nz, u, v, colf(x, y, z, nx, ny, nz));
      }
    }
    for (let j = 0; j < along; j++) for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i, b = a + 1, c = a + seg + 2, d = a + seg + 1;
      if (axis === 'x') this.idx.push(a, b, c, a, c, d); else this.idx.push(a, c, b, a, d, c);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.far) g.setAttribute('farc', new THREE.Float32BufferAttribute(this.c, 4));
    else g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.vc > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// merge simple geometries (with translation) into one
function mergeParts(parts) {
  const pos = [], nrm = [], uv = [], idx = [];
  let off = 0;
  for (const [geo, x, y, z] of parts) {
    const g = geo.index ? geo : geo;
    const p = g.attributes.position, n = g.attributes.normal, t = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z);
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(t ? t.getX(i) : 0, t ? t.getY(i) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + off);
    else for (let i = 0; i < p.count; i++) idx.push(i + off);
    off += p.count;
    geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.chunks = [];
    this.items = new Map();
    this.flickers = [];
    this.dynLights = [];
    this.mats = null;
    this.map = null;
    this.exitOpen = false;
    this.time = 0;
    this.lightCache = new Map();
    this.farCache = new Map();
    this._assignT = 0;
    this.itemGeos = null;
    this.fixGeos = null;
    this.look = levelOf(0).look;
    this.pixel = false;
    this.env = null;
    this.water = null;
    this.lightTex = null;
  }

  // ---------------- materials ----------------
  makeMaterials(settings, tex) {
    const pixel = settings.lighting === 'realistic';
    const nm = settings.normalMaps;
    const lk = this.look;
    let m;
    if (pixel) {
      m = {
        wall: nearMaterial({ map: tex.wall, normalMap: nm ? tex.wallN : null, roughnessMap: tex.wallR || null, roughness: tex.wallR ? 1 : lk.rough.wall }, true, 'wall'),
        floor: nearMaterial({ map: tex.floor, normalMap: nm ? tex.floorN : null, roughnessMap: tex.floorR || null, roughness: tex.floorR ? 1 : lk.rough.floor }, true, 'floor'),
        ceiling: nearMaterial({ map: tex.ceiling, normalMap: nm ? tex.ceilingN : null, roughnessMap: tex.ceilingR || null, roughness: tex.ceilingR ? 1 : lk.rough.ceil }, true, 'ceil'),
        housing: nearMaterial({ color: 0x55534e, roughness: 0.55 }, false, 'housing'),
      };
      if (tex.pipe) m.pipe = nearMaterial({ map: tex.pipe, normalMap: nm ? tex.pipeN : null, roughnessMap: tex.pipeR || null, roughness: tex.pipeR ? 1 : 0.6 }, true, 'pipe');
      if (tex.waterN) {
        m.water = nearMaterial({ color: 0x0c2c31, transparent: true, opacity: 0.4, roughness: 0.03, normalMap: tex.waterN, depthWrite: false }, false, 'water');
        m.water.normalScale = new THREE.Vector2(0.35, 0.35);
      }
    } else {
      m = {
        wall: bakedMaterial({ map: tex.wall, normalMap: nm ? tex.wallN : null }),
        floor: bakedMaterial({ map: tex.floor, normalMap: nm ? tex.floorN : null }),
        ceiling: bakedMaterial({ map: tex.ceiling, normalMap: nm ? tex.ceilingN : null }),
        housing: new THREE.MeshLambertMaterial({ color: 0x4a4844, emissive: 0x15140f }),
      };
      if (tex.pipe) m.pipe = bakedMaterial({ map: tex.pipe, normalMap: nm ? tex.pipeN : null });
      if (tex.waterN) m.water = new THREE.MeshBasicMaterial({ color: 0x0d3a40, transparent: true, opacity: 0.28, depthWrite: false });
    }
    m.item = modelMaterial(pixel, { map: gearAtlas().map, vertexColors: true, roughness: 1, metalness: 0 }, 'item', ITEM_GLOW);
    m.prop = modelMaterial(pixel, { map: propAtlas().map, vertexColors: true, roughness: 1, metalness: 0 }, 'prop');
    m.panel = new THREE.MeshBasicMaterial({ map: tex.panel, toneMapped: false });
    m.cage = new THREE.MeshBasicMaterial({ color: 0x1a1612, wireframe: true });
    if (nm) {
      m.wall.normalScale = new THREE.Vector2(0.6, 0.6);
      m.floor.normalScale = new THREE.Vector2(0.9, 0.9);
      m.ceiling.normalScale = new THREE.Vector2(0.5, 0.5);
    }
    return m;
  }

  setMaterials(settings, tex) {
    const old = this.mats;
    this.mats = this.makeMaterials(settings, tex);
    for (const ch of this.chunks) {
      ch.wall.material = this.mats.wall;
      ch.floor.material = this.mats.floor;
      ch.ceil.material = this.mats.ceiling;
      if (ch.pipes && this.mats.pipe) ch.pipes.material = this.mats.pipe;
      for (const f of ch.fix) f.material = this.mats[f.userData.mat];
    }
    if (this.water && this.mats.water) this.water.material = this.mats.water;
    for (const it of this.items.values()) it.userData.body.material = this.mats.item;
    if (this.props) this.props.setMaterial(this.mats.prop);
    this.applyEnv();
    this.applyShadowFlags(settings);
    if (old) for (const k in old) old[k].dispose();
  }

  applyShadowFlags(settings) {
    const on = settings.shadows !== 'off';
    for (const ch of this.chunks) {
      ch.wall.castShadow = on; ch.wall.receiveShadow = on;
      ch.floor.receiveShadow = on; ch.ceil.receiveShadow = on;
      if (ch.pipes) { ch.pipes.castShadow = on; ch.pipes.receiveShadow = on; }
    }
  }

  // ---------------- build the level ----------------
  build(map, settings, tex) {
    this.clear();
    this.map = map;
    this.look = levelOf(map.lvl || 0).look;
    this.lightCache.clear();
    this.farCache.clear();
    const lk = this.look;
    // shared light uniforms for this level
    NU.uLightY.value = map.lightY || map.H - 0.05;
    NU.uLightR.value = map.bakeR || 8;
    NU.uLightCol.value.setRGB(lk.lightCol[0], lk.lightCol[1], lk.lightCol[2]);
    NU.uLightPow.value = lk.lightPow;
    NU.uMapSize.value.set(map.w, map.h);
    NU.uFlatAmb.value.setRGB(0.09 * lk.lightCol[0], 0.09 * lk.lightCol[1], 0.09 * lk.lightCol[2]);
    this.buildLightTex(map);
    this.pixel = settings.lighting === 'realistic';
    if (this.mats) for (const k in this.mats) this.mats[k].dispose();
    this.mats = this.makeMaterials(settings, tex);
    const t0 = performance.now();
    const ncx = Math.ceil(map.w / CHUNK), ncy = Math.ceil(map.h / CHUNK);
    for (let cy = 0; cy < ncy; cy++) for (let cx = 0; cx < ncx; cx++) this.buildChunk(map, cx, cy);
    if (tex.waterN && this.mats.water) this.buildWater(map, tex);
    this.applyShadowFlags(settings);
    this.buildExit(map);
    this.props = new Props(this, map, settings);
    this.buildTime = performance.now() - t0;
  }

  // light states + walls packed in a tiny texture the GPU reads per pixel
  buildLightTex(m) {
    if (this.lightTex) this.lightTex.dispose();
    const data = new Uint8Array(m.w * m.h * 4);
    for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
      const i = (y * m.w + x) * 4, s = m.light[y * m.w + x];
      data[i] = s === L_ON || s === L_FLICKER ? 255 : 0;
      data[i + 1] = isWallE(m, x, y) ? 255 : 0;
      data[i + 2] = isWallS(m, x, y) ? 255 : 0;
      data[i + 3] = 255;
    }
    const t = new THREE.DataTexture(data, m.w, m.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.lightTex = t;
    this.lightData = data;
    NU.uLightTex.value = t;
  }

  // baked color for one vertex. Fast mode: all lights. Realistic: far lights only + AO in alpha
  litColor(m, x, y, z, nx, ny, nz, ao) {
    const lk = this.look, T = lk.lightCol;
    const L = bakeLight(m, x + nx * 0.06, y, z + nz * 0.06, nx, ny, nz, this.pixel) * lk.lightPow;
    if (this.pixel) {
      const v = (L + BAKE_AMB) * ao;
      return [v * T[0], v * T[1], v * T[2], ao];
    }
    const v = Math.min(1.35, L + BAKE_AMB) * ao;
    return [v * T[0], v * T[1], v * T[2]];
  }

  buildChunk(m, ccx, ccy) {
    const x0 = ccx * CHUNK, y0 = ccy * CHUNK;
    const x1 = Math.min(m.w, x0 + CHUNK), y1 = Math.min(m.h, y0 + CHUNK);
    const H = m.H, ht = WALL_T / 2, lk = this.look;
    const px = this.pixel;
    const walls = new Geo(px), floor = new Geo(px), ceil = new Geo(px);
    const pipes = lk.pipes ? new Geo(px) : null;
    const self = this;
    const fs = lk.floorScale, cs = lk.ceilScale;

    // ---- floor + ceiling: one little 4x4 grid per cell (keeps light from leaking between rooms)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const X0 = x * CELL, Z0 = y * CELL, X1 = X0 + CELL, Z1 = Z0 + CELL;
        const wW = isWallE(m, x - 1, y), wE = isWallE(m, x, y), wN = isWallS(m, x, y - 1), wS = isWallS(m, x, y);
        const aoAt = (qx, qz) => {
          let ao = 1;
          if ((qx <= X0 + 0.01 && wW) || (qx >= X1 - 0.01 && wE) || (qz <= Z0 + 0.01 && wN) || (qz >= Z1 - 0.01 && wS)) ao = 0.62;
          const onCx = qx <= X0 + 0.01 ? x : qx >= X1 - 0.01 ? x + 1 : -1;
          const onCy = qz <= Z0 + 0.01 ? y : qz >= Z1 - 0.01 ? y + 1 : -1;
          if (onCx >= 0 && onCy >= 0 && hasPillar(m, onCx, onCy)) ao = 0.6;
          return ao;
        };
        const clampIn = (v, a) => Math.max(a + 0.15, Math.min(a + CELL - 0.15, v));
        floor.quad([X0, 0, Z1], [CELL, 0, 0], [0, 0, -CELL], 4, 4,
          (qx, qy, qz) => [qx / fs, -qz / fs],
          (qx, qy, qz) => self.litColor(m, clampIn(qx, X0), 0.02, clampIn(qz, Z0), 0, 1, 0, aoAt(qx, qz)));
        ceil.quad([X0, H, Z0], [CELL, 0, 0], [0, 0, CELL], 4, 4,
          (qx, qy, qz) => [qx / cs, qz / cs],
          (qx, qy, qz) => self.litColor(m, clampIn(qx, X0), H - 0.02, clampIn(qz, Z0), 0, -1, 0, 0.55 + aoAt(qx, qz) * 0.45));
      }
    }

    const wallUV = (along) => lk.wallUV === 'world'
      ? (qx, qy, qz) => [(along === 'z' ? qz : qx) / 2, qy / 2]
      : (qx, qy, qz) => [(along === 'z' ? qz : qx) / 2, qy / H];
    const wallCol = (qx, qy, qz, nx, ny, nz, a, b) => {
      const ao = b === 0 ? 0.7 : b === 1 ? 0.86 : 1;
      return self.litColor(m, qx, Math.max(0.05, Math.min(H - 0.05, qy)), qz, nx, ny, nz, ao);
    };
    // long wall faces: keep the light sample inside the wall's own cells (stops light leaking round corners)
    const clampCol = (axis, lo, hi) => (qx, qy, qz, nx, ny, nz, a, b) => {
      if (axis === 'z') qz = Math.max(lo + 0.15, Math.min(hi - 0.15, qz));
      else qx = Math.max(lo + 0.15, Math.min(hi - 0.15, qx));
      return wallCol(qx, qy, qz, nx, ny, nz, a, b);
    };
    const pipeCol = (lo, hi, axis) => (qx, qy, qz, nx, ny, nz) => {
      if (axis === 'z') qz = Math.max(lo + 0.15, Math.min(hi - 0.15, qz)); else qx = Math.max(lo + 0.15, Math.min(hi - 0.15, qx));
      return self.litColor(m, qx, qy, qz, nx, ny, nz, 0.9);
    };
    // pipes running along a wall face (tunnels level)
    const addPipes = (axis, fixed, side, a0, a1, seed) => {
      if (!pipes) return;
      const rr = mulberry32(seed);
      const n = 2 + Math.floor(rr() * 3);
      const heights = [H - 0.22, H - 0.42, 0.38, 1.2];
      for (let k = 0; k < n; k++) {
        const r = 0.045 + rr() * 0.05;
        const hgt = heights[(k + Math.floor(rr() * 4)) % 4];
        const off = fixed + side * (ht + 0.03 + r);
        const band = Math.floor(rr() * 3);
        if (axis === 'z') pipes.pipe([off, hgt, a0], 'z', a1 - a0, r, band, pipeCol(a0, a1, 'z'));
        else pipes.pipe([a0, hgt, off], 'x', a1 - a0, r, band, pipeCol(a0, a1, 'x'));
      }
    };
    const sv = 4;

    // ---- vertical walls (wallE). edge index xe from -1 .. w-1
    for (let xe = (x0 === 0 ? -1 : x0); xe < x1; xe++) {
      const X = (xe + 1) * CELL;
      let y = y0;
      while (y < y1) {
        if (!isWallE(m, xe, y)) { y++; continue; }
        const ya = y;
        while (y < y1 && isWallE(m, xe, y)) y++;
        const yb = y - 1;
        const cX = xe + 1;
        const startIsEnd = !(ya > 0 && isWallE(m, xe, ya - 1));
        const endIsEnd = !(yb < m.h - 1 && isWallE(m, xe, yb + 1));
        const perpStart = isWallS(m, cX - 1, ya - 1) || isWallS(m, cX, ya - 1);
        const perpEnd = isWallS(m, cX - 1, yb) || isWallS(m, cX, yb);
        let za = ya * CELL, zb = (yb + 1) * CELL;
        if (startIsEnd && perpStart) za -= ht;
        if (endIsEnd && perpEnd) zb += ht;
        const len = zb - za, segs = Math.max(1, Math.round(len));
        const cc = clampCol('z', ya * CELL, (yb + 1) * CELL);
        const hasE = X + ht < m.w * CELL, hasW = X - ht > 0;
        if (hasE) walls.quad([X + ht, 0, zb], [0, 0, -len], [0, H, 0], segs, sv, wallUV('z'), cc); // +x face
        if (hasW) walls.quad([X - ht, 0, za], [0, 0, len], [0, H, 0], segs, sv, wallUV('z'), cc);   // -x face
        if (startIsEnd && !perpStart) walls.quad([X + ht, 0, za], [-WALL_T, 0, 0], [0, H, 0], 1, sv, wallUV('x'), wallCol);
        if (endIsEnd && !perpEnd) walls.quad([X - ht, 0, zb], [WALL_T, 0, 0], [0, H, 0], 1, sv, wallUV('x'), wallCol);
        const sd = (xe + 7) * 9173 + ya * 131;
        if (pipes && hash(sd) < 0.9) {
          const side = (hasE && (!hasW || hash(sd + 1) < 0.5)) ? 1 : -1;
          addPipes('z', X, side, ya * CELL + ht, (yb + 1) * CELL - ht, sd);
        }
      }
    }
    // ---- horizontal walls (wallS). edge index ye from -1 .. h-1
    for (let ye = (y0 === 0 ? -1 : y0); ye < y1; ye++) {
      const Z = (ye + 1) * CELL;
      let x = x0;
      while (x < x1) {
        if (!isWallS(m, x, ye)) { x++; continue; }
        const xa = x;
        while (x < x1 && isWallS(m, x, ye)) x++;
        const xb = x - 1;
        const cY = ye + 1;
        const startIsEnd = !(xa > 0 && isWallS(m, xa - 1, ye));
        const endIsEnd = !(xb < m.w - 1 && isWallS(m, xb + 1, ye));
        const perpStart = isWallE(m, xa - 1, cY - 1) || isWallE(m, xa - 1, cY);
        const perpEnd = isWallE(m, xb, cY - 1) || isWallE(m, xb, cY);
        let xA = xa * CELL, xB = (xb + 1) * CELL;
        if (startIsEnd && perpStart) xA -= ht;
        if (endIsEnd && perpEnd) xB += ht;
        const len = xB - xA, segs = Math.max(1, Math.round(len));
        const cc = clampCol('x', xa * CELL, (xb + 1) * CELL);
        const hasS = Z + ht < m.h * CELL, hasN = Z - ht > 0;
        if (hasS) walls.quad([xA, 0, Z + ht], [len, 0, 0], [0, H, 0], segs, sv, wallUV('x'), cc); // +z face
        if (hasN) walls.quad([xB, 0, Z - ht], [-len, 0, 0], [0, H, 0], segs, sv, wallUV('x'), cc); // -z face
        if (startIsEnd && !perpStart) walls.quad([xA, 0, Z - ht], [0, 0, WALL_T], [0, H, 0], 1, sv, wallUV('z'), wallCol);
        if (endIsEnd && !perpEnd) walls.quad([xB, 0, Z + ht], [0, 0, -WALL_T], [0, H, 0], 1, sv, wallUV('z'), wallCol);
        const sd = (ye + 11) * 7919 + xa * 197;
        if (pipes && hash(sd) < 0.9) {
          const side = (hasS && (!hasN || hash(sd + 1) < 0.5)) ? 1 : -1;
          addPipes('x', Z, side, xa * CELL + ht, (xb + 1) * CELL - ht, sd);
        }
      }
    }
    // ---- pillars at corners
    const P = PILLAR_HALF, S = P * 2;
    const pUV = (along) => (qx, qy, qz) => [(along === 'z' ? qz : qx) / 2, lk.wallUV === 'world' ? qy / 2 : qy / H];
    for (let cy = y0; cy < y1; cy++) for (let cx = x0; cx < x1; cx++) {
      if (!hasPillar(m, cx, cy)) continue;
      const X = cx * CELL, Z = cy * CELL;
      walls.quad([X - P, 0, Z + P], [S, 0, 0], [0, H, 0], 1, sv, pUV('x'), wallCol);
      walls.quad([X + P, 0, Z - P], [-S, 0, 0], [0, H, 0], 1, sv, pUV('x'), wallCol);
      walls.quad([X + P, 0, Z + P], [0, 0, -S], [0, H, 0], 1, sv, pUV('z'), wallCol);
      walls.quad([X - P, 0, Z - P], [0, 0, S], [0, H, 0], 1, sv, pUV('z'), wallCol);
    }

    const group = new THREE.Group();
    const wallMesh = new THREE.Mesh(walls.vc ? walls.build() : new THREE.BufferGeometry(), this.mats.wall);
    const floorMesh = new THREE.Mesh(floor.build(), this.mats.floor);
    const ceilMesh = new THREE.Mesh(ceil.build(), this.mats.ceiling);
    if (!walls.vc) wallMesh.visible = false;
    group.add(wallMesh, floorMesh, ceilMesh);
    let pipeMesh = null;
    if (pipes && pipes.vc && this.mats.pipe) { pipeMesh = new THREE.Mesh(pipes.build(), this.mats.pipe); group.add(pipeMesh); }

    // ---- light fixtures (instanced: one draw call per part per chunk)
    const fix = this.buildFixtures(m, x0, y0, x1, y1, group);

    this.root.add(group);
    const cxw = (x0 + x1) / 2 * CELL, czw = (y0 + y1) / 2 * CELL;
    this.chunks.push({ group, wall: wallMesh, floor: floorMesh, ceil: ceilMesh, pipes: pipeMesh, fix, cx: cxw, cz: czw, r: Math.hypot(x1 - x0, y1 - y0) * CELL / 2 });
  }

  fixtureGeos() {
    const kind = this.look.fixture;
    if (this.fixGeos && this.fixGeos.kind === kind && this.fixGeos.H === this.map.H) return this.fixGeos;
    if (this.fixGeos) for (const k in this.fixGeos) if (this.fixGeos[k] && this.fixGeos[k].dispose) this.fixGeos[k].dispose();
    const H = this.map.H, ly = this.map.lightY;
    const g = { kind, H };
    if (kind === 'panel') {
      g.glow = new THREE.BoxGeometry(1.2, 0.05, 0.62); g.glowY = H - 0.02;
      g.housing = new THREE.BoxGeometry(1.3, 0.03, 0.72); g.housingY = H - 0.012;
    } else if (kind === 'tube') {
      // hanging fluorescent fixture: housing + 2 rods to the ceiling, glowing tube underneath
      const drop = H - ly;
      g.glow = new THREE.BoxGeometry(1.5, 0.045, 0.13); g.glowY = ly;
      g.housing = mergeParts([
        [new THREE.BoxGeometry(1.62, 0.08, 0.24), 0, 0.06, 0],
        [new THREE.BoxGeometry(0.02, drop, 0.02), -0.6, drop / 2 + 0.06, 0],
        [new THREE.BoxGeometry(0.02, drop, 0.02), 0.6, drop / 2 + 0.06, 0],
      ]);
      g.housingY = ly;
    } else if (kind === 'bulb') {
      // bare bulb in a wire cage on a cord
      const drop = H - ly;
      g.glow = new THREE.SphereGeometry(0.075, 12, 8); g.glowY = ly;
      g.housing = mergeParts([
        [new THREE.CylinderGeometry(0.035, 0.04, 0.09, 10), 0, 0.08, 0],
        [new THREE.CylinderGeometry(0.006, 0.006, drop, 4), 0, drop / 2 + 0.1, 0],
        [new THREE.CylinderGeometry(0.06, 0.06, 0.01, 10), 0, drop + 0.09, 0],
      ]);
      g.housingY = ly;
      g.cage = new THREE.IcosahedronGeometry(0.11, 1); g.cageY = ly;
    } else {
      g.glow = new THREE.BoxGeometry(0.9, 0.04, 0.9); g.glowY = H - 0.025;
      g.housing = new THREE.BoxGeometry(1.02, 0.02, 1.02); g.housingY = H - 0.01;
    }
    this.fixGeos = g;
    return g;
  }

  buildFixtures(m, x0, y0, x1, y1, group) {
    const cells = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m.light[y * m.w + x] !== L_NONE) cells.push([x, y]);
    if (!cells.length) return [];
    const G = this.fixtureGeos(), lk = this.look, pc = lk.panelCol;
    const glow = new THREE.InstancedMesh(G.glow, this.mats.panel, cells.length);
    glow.userData.mat = 'panel';
    const housing = new THREE.InstancedMesh(G.housing, this.mats.housing, cells.length);
    housing.userData.mat = 'housing';
    let cage = null;
    if (G.cage) { cage = new THREE.InstancedMesh(G.cage, this.mats.cage, cells.length); cage.userData.mat = 'cage'; }
    const mtx = new THREE.Matrix4(), col = new THREE.Color();
    cells.forEach(([x, y], k) => {
      const s = m.light[y * m.w + x];
      const rot = lk.fixture === 'panel' ? (((x * 7 + y * 13) % 5 === 0) ? Math.PI / 2 : 0) : lk.fixture === 'tube' ? (m.seed % 2 ? 0 : Math.PI / 2) : 0;
      const wx = (x + 0.5) * CELL, wz = (y + 0.5) * CELL;
      mtx.makeRotationY(rot).setPosition(wx, G.glowY, wz); glow.setMatrixAt(k, mtx);
      mtx.makeRotationY(rot).setPosition(wx, G.housingY, wz); housing.setMatrixAt(k, mtx);
      if (cage) { mtx.makeRotationY(hash(x * 3 + y) * 3).setPosition(wx, G.cageY, wz); cage.setMatrixAt(k, mtx); }
      if (s === L_ON) col.setRGB(pc[0], pc[1], pc[2]);
      else if (s === L_OFF) col.setRGB(0.09, 0.085, 0.075);
      else { col.setRGB(pc[0], pc[1], pc[2]); this.flickers.push({ mesh: glow, i: k, cx: x, cy: y, x: wx, z: wz, seed: hash(x * 31.7 + y * 17.3) * 10, v: 1 }); }
      glow.setColorAt(k, col);
    });
    const out = [glow, housing];
    if (cage) out.push(cage);
    for (const im of out) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      group.add(im);
    }
    return out;
  }

  // shallow warm water over the whole level (Poolrooms)
  buildWater(m, tex) {
    const W = m.w * CELL, D = m.h * CELL;
    const geo = new THREE.PlaneGeometry(W, D, 1, 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(W / 2, 0.11, D / 2);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W / 3, uv.getY(i) * D / 3);
    this.water = new THREE.Mesh(geo, this.mats.water);
    this.water.renderOrder = 2;
    this.water.receiveShadow = false;
    this.root.add(this.water);
    this.waterTex = tex.waterN;
  }

  // reflections: capture the level around the spawn into an environment map
  makeEnv(renderer, settings) {
    if (this.env) { this.env.dispose(); this.env = null; }
    if (!this.pixel || !this.map) { this.applyEnv(); return; }
    const m = this.map;
    const pos = new THREE.Vector3((m.spawn.x + 0.5) * CELL, Math.min(1.6, m.H * 0.55), (m.spawn.y + 0.5) * CELL);
    const pm = new THREE.PMREMGenerator(renderer);
    const hidden = [];
    for (const it of this.items.values()) if (it.visible) { it.visible = false; hidden.push(it); }
    if (this.water) this.water.visible = false;
    const fog = this.scene.fog;
    this.scene.fog = null;
    try {
      this.env = pm.fromScene(this.scene, 0, 0.1, 60, { position: pos, size: settings.texQuality >= 1024 ? 256 : 128 });
    } catch (e) { console.warn('env map failed', e); this.env = null; }
    this.scene.fog = fog;
    if (this.water) this.water.visible = true;
    for (const it of hidden) it.visible = true;
    pm.dispose();
    this.applyEnv();
  }

  applyEnv() {
    if (!this.mats) return;
    const e = this.env ? this.env.texture : null, k = this.look.env;
    const set = (mat, i) => { if (!mat || !mat.isMeshStandardMaterial) return; mat.envMap = e; mat.envMapIntensity = i; mat.needsUpdate = true; };
    set(this.mats.wall, k.wall); set(this.mats.floor, k.floor); set(this.mats.ceiling, k.ceil);
    set(this.mats.pipe, 0.5); set(this.mats.housing, 0.3); set(this.mats.water, 1.0);
    set(this.mats.item, 0.7); set(this.mats.prop, 0.6);
  }

  // ---------------- exit door ----------------
  buildExit(m) {
    const e = m.exit;
    const g = new THREE.Group();
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x2b2b28, emissive: 0x111110 });
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x55605a, emissive: 0x1a1d1b });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.35, 0.08), frameMat);
    frame.position.set(0, 1.175, 0.04);
    g.add(frame);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.15), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.05, 0.05), toneMapped: false }));
    glow.position.set(0, 1.08, 0.085);
    g.add(glow);
    const hinge = new THREE.Group();
    hinge.position.set(-0.6, 0, 0.1);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.15, 0.05), doorMat);
    door.position.set(0.6, 1.08, 0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.06, 0.06), new THREE.MeshLambertMaterial({ color: 0x999999, emissive: 0x222222 }));
    bar.position.set(0.6, 1.0, 0.05);
    hinge.add(door, bar);
    g.add(hinge);
    const signTexLocked = makeLabelTexture('EXIT', { color: '#ff3030', bg: '#120404', font: 44 });
    const signTexOpen = makeLabelTexture('EXIT', { color: '#40ff70', bg: '#031206', font: 44 });
    const signMat = new THREE.MeshBasicMaterial({ map: signTexLocked, toneMapped: false });
    signMat.color.setScalar(1.6);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.2, 0.08), signMat);
    sign.position.set(0, Math.min(2.55, m.H - 0.2), 0.1);
    g.add(sign);
    const light = new THREE.PointLight(0xff3030, 0, 7, 2);
    light.position.set(0, Math.min(2.2, m.H - 0.3), 0.8);
    g.add(light);
    // place on the wall
    const off = 0.005;
    if (e.side === 'W') { g.position.set(e.px + off, 0, e.pz); g.rotation.y = Math.PI / 2; }
    if (e.side === 'E') { g.position.set(e.px - off, 0, e.pz); g.rotation.y = -Math.PI / 2; }
    if (e.side === 'N') { g.position.set(e.px, 0, e.pz + off); g.rotation.y = 0; }
    if (e.side === 'S') { g.position.set(e.px, 0, e.pz - off); g.rotation.y = Math.PI; }
    this.root.add(g);
    // fuse box next to the door: one slot per fuse the team needs, LEDs go green as fuses come in
    const panel = new THREE.Group();
    panel.position.set(1.2, Math.min(1.25, m.H - 1.0), 0.0);
    const steel = new THREE.MeshStandardMaterial({ color: 0x6e726c, roughness: 0.5, metalness: 0.55, emissive: 0x0c0d0c });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.66, 0.1), steel);
    body.position.z = 0.05;
    const plateTex = makeLabelTexture('POWER', { color: '#111', bg: '#d9b62a', font: 30, w: 128, h: 40 });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.06), new THREE.MeshBasicMaterial({ map: plateTex }));
    plate.position.set(0, 0.27, 0.102);
    const clen = Math.max(0.1, m.H - panel.position.y - 0.33);
    const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, clen, 8), steel);
    conduit.position.set(0.12, 0.33 + clen / 2, 0.04);
    panel.add(body, plate, conduit);
    g.add(panel);
    this.exit = { group: g, hinge, glow, sign, signMat, signTexLocked, signTexOpen, light, open: 0, panel, plateTex, slots: [], need: 0, fuses: 0 };
    this.setExitOpen(false, true);
  }

  // show how many fuses the team has in the fuse box by the exit
  setFuses(fuses, need) {
    const ex = this.exit;
    if (!ex) return;
    if (ex.need !== need) {
      for (const s of ex.slots) { ex.panel.remove(s.g); s.fuse.geometry.dispose(); s.led.material.dispose(); }
      ex.slots = [];
      ex.need = need;
      const fg = itemGeometry('fuse');
      const T = this.look.lightCol, k = 0.55;
      for (let i = 0; i < need; i++) {
        const sg = new THREE.Group();
        const y = 0.17 - i * (0.42 / Math.max(1, need - 1 || 1)) * (need > 1 ? 1 : 0);
        sg.position.set(-0.03, need > 1 ? y : 0, 0.1);
        const slot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.02), new THREE.MeshBasicMaterial({ color: 0x0b0b0b }));
        const geo = fg.clone();
        const far = geo.attributes.farc;
        for (let j = 0; j < far.count; j++) far.setXYZW(j, k * T[0], k * T[1], k * T[2], 1);
        const fuse = new THREE.Mesh(geo, this.mats.item);
        fuse.scale.setScalar(1.1);
        fuse.position.set(0, -0.025, -0.01);
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.15, 0.1), toneMapped: false }));
        led.position.set(0.19, 0, 0.012);
        sg.add(slot, fuse, led);
        ex.panel.add(sg);
        ex.slots.push({ g: sg, fuse, led });
      }
    }
    ex.fuses = fuses;
    ex.slots.forEach((s, i) => {
      const on = i < fuses;
      s.fuse.visible = on;
      s.led.material.color.setRGB(on ? 0.15 : 2.4, on ? 2.4 : 0.15, 0.1);
    });
  }

  setExitOpen(open, instant = false) {
    this.exitOpen = open;
    const ex = this.exit;
    if (!ex) return;
    ex.signMat.map = open ? ex.signTexOpen : ex.signTexLocked;
    ex.signMat.needsUpdate = true;
    ex.light.color.set(open ? 0xbfffd0 : 0xff3030);
    ex.light.intensity = open ? 5 : 2.5;
    if (instant) ex.open = open ? 1 : 0;
  }

  // ---------------- items (realistic models: see gear.js) ----------------
  makeItemMesh(it) {
    const g = new THREE.Group();
    const geo = itemGeometry(it.type).clone();
    // light baked in for this spot (realistic mode: far lights only, near ones are per pixel)
    const lk = this.look, T = lk.lightCol;
    const L = this.map ? bakeLight(this.map, it.x, 0.35, it.z, 0, 1, 0, this.pixel) * lk.lightPow : 0.6;
    const v = this.pixel ? L + BAKE_AMB : Math.min(1.35, L + BAKE_AMB + 0.08);
    const far = geo.attributes.farc;
    for (let i = 0; i < far.count; i++) far.setXYZW(i, v * T[0], v * T[1], v * T[2], 1);
    const body = new THREE.Mesh(geo, this.mats.item);
    body.castShadow = true;
    body.scale.setScalar(1.3); // a little bigger than life so you can spot them
    g.add(body);
    if (!this.itemFx) {
      this.itemFx = {
        glow: new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff8a2a, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
        spark: new THREE.SpriteMaterial({ map: sparkTexture(), color: 0xfff6dc, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
        pool: new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0xff7a1e, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
        poolGeo: new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
      };
    }
    const F = this.itemFx;
    if (it.type === 'fuse') {
      const glow = new THREE.Sprite(F.glow); glow.scale.setScalar(0.42); glow.position.y = 0.03; g.add(glow);
      const pool = new THREE.Mesh(F.poolGeo, F.pool); pool.position.y = 0.012; pool.renderOrder = 3; g.add(pool);
      g.userData.glow = glow;
    }
    const spark = new THREE.Sprite(F.spark);
    spark.position.y = it.type === 'fuse' ? 0.05 : it.type === 'battery' ? 0.12 : 0.2;
    spark.scale.setScalar(0);
    g.add(spark);
    g.userData.spark = spark;
    g.userData.body = body;
    return g;
  }

  addItem(it) {
    if (this.items.has(it.id)) return;
    const mesh = this.makeItemMesh(it);
    // never inside a prop (a car, a barrel...) — slide it out a little if needed
    const p = { x: it.x, z: it.z };
    if (this.props) this.props.pushOut(p, 0.18);
    mesh.position.set(p.x, 0, p.z);
    mesh.rotation.y = ((it.id * 2.399) % (Math.PI * 2));
    mesh.userData.item = it;
    mesh.userData.phase = Math.random() * 6;
    mesh.userData.sparkT = 1 + Math.random() * 4;
    this.root.add(mesh);
    this.items.set(it.id, mesh);
  }

  removeItem(id) {
    const mesh = this.items.get(id);
    if (!mesh) return;
    this.root.remove(mesh);
    mesh.userData.body.geometry.dispose();
    this.items.delete(id);
  }

  // ---------------- dynamic flicker lights (fast mode only) ----------------
  setDynamicLights(n) {
    for (const l of this.dynLights) { this.scene.remove(l); l.dispose(); }
    this.dynLights = [];
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(this.look.dynCol || 0xfff0c8, 0, 11, 2);
      l.userData.f = null;
      this.scene.add(l);
      this.dynLights.push(l);
    }
    this._assignT = 0;
  }

  lightAt(x, z) {
    if (!this.map) return 1;
    const k = (Math.floor(x * 2) * 4096 + Math.floor(z * 2));
    let v = this.lightCache.get(k);
    if (v === undefined) {
      v = lightLevel(this.map, x, z) * this.look.lightPow;
      if (this.lightCache.size > 20000) this.lightCache.clear();
      this.lightCache.set(k, v);
    }
    return v;
  }

  // light from FAR-away ceiling lights at a spot (people + hands add the near ones per pixel)
  farAt(x, z, out) {
    if (!this.map) { out.setRGB(0.12, 0.12, 0.11); return out; }
    const k = (Math.floor(x * 2) * 4096 + Math.floor(z * 2));
    let v = this.farCache.get(k);
    if (v === undefined) {
      v = bakeLight(this.map, x, 1.2, z, 0, 1, 0, true) * this.look.lightPow;
      if (this.farCache.size > 20000) this.farCache.clear();
      this.farCache.set(k, v);
    }
    const T = this.look.lightCol, f = Math.min(1.2, v) * 0.85;
    out.setRGB(f * T[0], f * T[1], f * T[2]);
    return out;
  }

  // nearest flickering light strength at a spot (for sanity / avatar shading)
  flickerAt(x, z) {
    let best = 0;
    for (const f of this.flickers) {
      const d = Math.hypot(f.x - x, f.z - z);
      if (d < 6) best = Math.max(best, f.v * (1 - d / 6));
    }
    return best;
  }

  // ---------------- per-frame ----------------
  update(dt, camPos, settings) {
    this.time += dt;
    const t = this.time;
    const viewD = settings.viewDist;
    for (const ch of this.chunks) {
      const d = Math.hypot(ch.cx - camPos.x, ch.cz - camPos.z) - ch.r;
      ch.group.visible = d < viewD;
    }
    // flickering fixtures (and, in realistic mode, the light they throw)
    const gentle = settings.reduceFlicker;
    const col = new THREE.Color();
    const touched = new Set();
    const pc = this.look.panelCol;
    let texDirty = false;
    for (const f of this.flickers) {
      const d = Math.hypot(f.x - camPos.x, f.z - camPos.z);
      if (d > viewD + 4) continue;
      const v = flickerValue(t, f.seed, gentle);
      if (v !== f.v) {
        f.v = v;
        col.setRGB(0.09 + (pc[0] - 0.09) * v, 0.085 + (pc[1] - 0.085) * v, 0.075 + (pc[2] - 0.075) * v);
        f.mesh.setColorAt(f.i, col);
        touched.add(f.mesh);
        if (this.lightData && this.map) { this.lightData[(f.cy * this.map.w + f.cx) * 4] = Math.round(v * 255); texDirty = true; }
      }
    }
    for (const m of touched) m.instanceColor.needsUpdate = true;
    if (texDirty && this.lightTex) this.lightTex.needsUpdate = true;

    // fast mode: move a few real lights to the closest flickering fixtures
    this._assignT -= dt;
    if (this.dynLights.length && this._assignT <= 0) {
      this._assignT = 0.25;
      const near = [];
      if (!this.pixel) for (const f of this.flickers) {
        const d = Math.hypot(f.x - camPos.x, f.z - camPos.z);
        if (d < Math.min(26, viewD)) near.push([d, f]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < this.dynLights.length; i++) {
        const l = this.dynLights[i];
        const f = near[i] ? near[i][1] : null;
        l.userData.f = f;
        if (f && this.map) l.position.set(f.x, this.map.H + 0.04, f.z); // just above the ceiling so it isn't blown out
      }
    }
    for (const l of this.dynLights) {
      const f = l.userData.f;
      l.intensity = f ? f.v * 20 * this.look.lightPow : 0;
    }

    // water ripples drift
    if (this.waterTex) { this.waterTex.offset.x = t * 0.011; this.waterTex.offset.y = t * 0.007; }

    // items: resting on the floor (floating in the Poolrooms); the fuse glows, others glint now and then
    const floatY = this.map && this.map.lvl === 3;
    ITEM_GLOW.value = 1.25 + Math.sin(t * 3.1) * 0.35;
    for (const mesh of this.items.values()) {
      const d = Math.hypot(mesh.position.x - camPos.x, mesh.position.z - camPos.z);
      mesh.visible = d < viewD;
      if (!mesh.visible) continue;
      const u = mesh.userData;
      if (floatY) { mesh.position.y = 0.09 + Math.sin(t * 1.3 + u.phase) * 0.012; mesh.rotation.z = Math.sin(t * 0.9 + u.phase) * 0.05; }
      if (u.glow) u.glow.scale.setScalar(0.38 + Math.sin(t * 3.1 + u.phase) * 0.05);
      u.sparkT -= dt;
      if (u.sparkT <= 0) u.sparkT = 2.5 + Math.random() * 4;
      const k = u.sparkT < 0.35 ? Math.sin((u.sparkT / 0.35) * Math.PI) : 0;
      u.spark.scale.setScalar(k * (u.item.type === 'fuse' ? 0.16 : 0.22));
    }

    // exit door animation
    if (this.exit) {
      const ex = this.exit;
      const target = this.exitOpen ? 1 : 0;
      ex.open += (target - ex.open) * Math.min(1, dt * 1.5);
      ex.hinge.rotation.y = -ex.open * 1.6;
      const b = this.exitOpen ? 2.2 : 0.05;
      ex.glow.material.color.setRGB(b, b, b * 0.95);
      if (!this.exitOpen) ex.light.intensity = 1.5 + Math.sin(t * 4) * 1.0;
    }
  }

  clear() {
    if (this.props) { this.props.dispose(); this.props = null; }
    for (const ch of this.chunks) {
      this.root.remove(ch.group);
      ch.wall.geometry.dispose(); ch.floor.geometry.dispose(); ch.ceil.geometry.dispose();
      if (ch.pipes) ch.pipes.geometry.dispose();
      for (const f of ch.fix) f.dispose();
    }
    this.chunks = [];
    this.flickers = [];
    for (const id of [...this.items.keys()]) this.removeItem(id);
    if (this.water) { this.root.remove(this.water); this.water.geometry.dispose(); this.water = null; this.waterTex = null; }
    if (this.exit) {
      this.root.remove(this.exit.group);
      this.exit.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); });
      this.exit.signTexLocked.dispose(); this.exit.signTexOpen.dispose(); this.exit.plateTex.dispose();
      this.exit = null;
    }
    for (const l of this.dynLights) l.userData.f = null;
  }
}

export { CHUNK, L_FLICKER, L_ON, L_OFF, mulberry32 };
