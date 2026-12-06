// =============================================================
//  postfx.js — bloom + the VHS tape effect (both optional)
//
//  VHS levels:  1 = Light   (cheap: grain, soft color, scanlines)
//               2 = Full    (+ blurry late color, edge halos, light
//                            trails, tracking lines, tape dropouts)
//               3 = Heavy   (worn-out tape: everything stronger)
// =============================================================
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// bright lights leave smeary "comet tails" on old camcorder sensors
const TRAIL_FRAG = /* glsl */`
  uniform sampler2D tDiffuse, tPrev;
  uniform float uDecay;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float l = max(c.r, max(c.g, c.b));
    vec3 hi = c * smoothstep(0.6, 0.97, l);
    vec3 p = texture2D(tPrev, vUv).rgb * uDecay;
    gl_FragColor = vec4(max(hi, p), 1.0);
  }`;

const VHS_FRAG = /* glsl */`
  uniform sampler2D tDiffuse, tTrail;
  uniform float uTime, uDistort, uDead, uGain, uTrailK;
  uniform vec2 uRes;
  uniform vec3 uGrade;
  varying vec2 vUv;

  float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(float x) { float i = floor(x), f = fract(x); return mix(h12(vec2(i, 7.1)), h12(vec2(i + 1.0, 7.1)), f * f * (3.0 - 2.0 * f)); }
  vec3 toYIQ(vec3 c) { return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312))); }
  vec3 toRGB(vec3 c) { return vec3(c.x + 0.956 * c.y + 0.621 * c.z, c.x - 0.272 * c.y - 0.647 * c.z, c.x - 1.106 * c.y + 1.703 * c.z); }
  float maxc(vec3 c) { return max(c.r, max(c.g, c.b)); }

  void main() {
    float t = uTime;
    float L = float(VHS_LEVEL);
    float heavy = L >= 3.0 ? 1.0 : 0.0;
    float D = clamp(uDistort, 0.0, 1.0);

    // ---- slightly curved picture, like an old TV
    vec2 cc = vUv - 0.5;
    float bend = (L >= 2.0 ? 0.05 : 0.03) + heavy * 0.02;
    vec2 uv = 0.5 + cc * (1.0 + bend * dot(cc, cc)) / (1.0 + bend * 0.25);
    float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);

    // ---- wobbly lines + tracking errors
    float line = floor(uv.y * 240.0);
    float fr = floor(t * 30.0);
    float jit = (h12(vec2(line, fr)) - 0.5) * (0.0006 + D * 0.003 + heavy * 0.0008) * (L >= 2.0 ? 1.0 : 0.5);
    jit += sin(uv.y * 5.0 + t * 1.7) * (0.0005 + heavy * 0.0007) + sin(uv.y * 63.0 + t * 9.0) * 0.00012 * L;
    float bandY = fract(t * (0.043 + heavy * 0.03) + 0.3);
    float bandW = 0.03 + heavy * 0.045 + D * 0.08;
    float band = smoothstep(bandW, 0.0, abs(uv.y - bandY));
    band *= (L >= 2.0 ? (0.2 + heavy * 0.8) * smoothstep(0.35, 0.75, vnoise(t * 0.5)) : 0.0) + D;
    jit += band * (h12(vec2(line * 3.1, fr)) - 0.5) * 0.03;
    // head-switching noise along the very bottom
    float hs = L >= 2.0 ? smoothstep(0.028 + heavy * 0.02, 0.0, uv.y) : 0.0;
    jit += hs * (0.01 + 0.03 * h12(vec2(line, fr + 3.0)));
    uv.x += jit;
    uv = clamp(uv, 0.0005, 0.9995);

    // ---- VHS color: sharp-ish brightness, blurry color that lags to the right
    float px = (1.0 / 640.0) * (1.0 + D * 1.5);
    vec3 c0 = texture2D(tDiffuse, uv).rgb;
    vec3 cl = texture2D(tDiffuse, uv - vec2(px, 0.0)).rgb;
    vec3 cr = texture2D(tDiffuse, uv + vec2(px, 0.0)).rgb;
    float Y = toYIQ(c0 * 0.5 + (cl + cr) * 0.25).x;
  #if VHS_LEVEL >= 2
    vec3 cl2 = texture2D(tDiffuse, uv - vec2(px * 3.0, 0.0)).rgb;
    vec3 cr2 = texture2D(tDiffuse, uv + vec2(px * 3.0, 0.0)).rgb;
    float Yw = toYIQ((cl2 + cr2 + cl + cr + c0) * 0.2).x;
    Y += (Y - Yw) * (0.6 + heavy * 0.5);   // edge-sharpening halos
    vec2 iq = vec2(0.0);
    float cd = px * (2.5 + heavy * 2.5 + D * 5.0);
    for (int k = -3; k <= 3; k++) iq += toYIQ(texture2D(tDiffuse, uv + vec2(float(k) * px * 1.7 - cd, 0.0)).rgb).yz;
    iq /= 7.0;
  #else
    vec2 iq = toYIQ((texture2D(tDiffuse, uv - vec2(px * 2.5, 0.0)).rgb + cl + c0) / 3.0).yz;
  #endif
    iq *= (L >= 2.0 ? 0.86 : 0.93) - heavy * 0.16;   // faded tape colors
    if (heavy > 0.5) iq = mat2(0.985, 0.17, -0.17, 0.985) * iq; // slight hue drift
    // colored "chroma noise" streaks
    float cn = vnoise(uv.x * 90.0 + h12(vec2(line, fr)) * 50.0) - 0.5;
    iq += vec2(cn, -cn * 0.7) * (0.012 + 0.025 * uGain + heavy * 0.03 + D * 0.05) * (L >= 2.0 ? 1.0 : 0.5);
    vec3 col = toRGB(vec3(Y, iq));

  #if VHS_LEVEL >= 2
    // light trails: only the part that is "left behind"
    vec3 hiNow = c0 * smoothstep(0.6, 0.97, maxc(c0));
    col += max(texture2D(tTrail, uv).rgb - hiNow, 0.0) * uTrailK;
  #endif

    // ---- tape noise
    float grain = (0.03 + 0.022 * L) * (0.6 + 0.7 * uGain) + D * 0.08;
    float gn = h12(floor(vUv * vec2(uRes.x * 0.5, min(uRes.y, 540.0))) + fract(t * 23.0) * 917.0) - 0.5;
    float ln = h12(vec2(line, fr + 11.0)) - 0.5;   // whole lines a bit brighter/darker
    col += gn * grain + ln * grain * 0.35;
    col += band * (h12(vec2(floor(uv.x * 220.0), line + fr)) - 0.25) * 0.4;
    col = mix(col, vec3(h12(vec2(floor(uv.x * 320.0), line + fr))), hs * 0.3);
    // dropouts: short white streaks where the tape is damaged
    float dp = 0.9997 - heavy * 0.0008 - D * 0.002;
    if (L >= 2.0 && h12(vec2(line, fr * 1.7)) > dp) {
      float x0 = h12(vec2(line, fr + 9.0)), len = 0.02 + 0.12 * h12(vec2(fr, line));
      col = mix(col, vec3(0.92), step(x0, vUv.x) * step(vUv.x, x0 + len) * 0.85);
    }

    // ---- scanlines, slow hum bar, grade, washed-out blacks, vignette
    col *= 0.955 + 0.045 * sin(vUv.y * 480.0 * 3.14159);
    col *= 1.0 + (0.02 + heavy * 0.03) * sin((vUv.y - t * 0.11) * 6.2832);
    col *= uGrade;
    col = col * (0.94 - heavy * 0.05) + 0.028 + heavy * 0.018;
    float vig = smoothstep(0.95, 0.3, length(cc * vec2(1.0, 0.9)));
    col *= mix(1.0, vig, 0.7);
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(col, vec3(lum * 1.25, lum * 0.28, lum * 0.22), uDead);
    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * inside, 1.0);
  }`;

class VHSPass extends Pass {
  constructor(level) {
    super();
    this.level = level;
    this.trails = level >= 2;
    this.mat = new THREE.ShaderMaterial({
      defines: { VHS_LEVEL: level },
      uniforms: {
        tDiffuse: { value: null }, tTrail: { value: null },
        uTime: { value: 0 }, uDistort: { value: 0 }, uDead: { value: 0 }, uGain: { value: 1 },
        uTrailK: { value: level >= 3 ? 1.0 : 0.85 },
        uRes: { value: new THREE.Vector2(1280, 720) },
        uGrade: { value: new THREE.Vector3(1, 1, 1) },
      },
      vertexShader: VERT, fragmentShader: VHS_FRAG, depthTest: false, depthWrite: false,
    });
    this.trailMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tPrev: { value: null }, uDecay: { value: 0.8 } },
      vertexShader: VERT, fragmentShader: TRAIL_FRAG, depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
    this.rtA = null; this.rtB = null;
    this.dt = 1 / 60;
  }

  setSize(w, h) {
    this.mat.uniforms.uRes.value.set(w, h);
    if (!this.trails) return;
    const tw = Math.max(1, Math.floor(w / 2)), th = Math.max(1, Math.floor(h / 2));
    if (!this.rtA) {
      const o = { type: THREE.HalfFloatType, depthBuffer: false };
      this.rtA = new THREE.WebGLRenderTarget(tw, th, o);
      this.rtB = new THREE.WebGLRenderTarget(tw, th, o);
    } else { this.rtA.setSize(tw, th); this.rtB.setSize(tw, th); }
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.mat.uniforms;
    if (this.trails && this.rtA) {
      const tu = this.trailMat.uniforms;
      tu.tDiffuse.value = readBuffer.texture;
      tu.tPrev.value = this.rtA.texture;
      tu.uDecay.value = Math.pow(this.level >= 3 ? 0.86 : 0.8, this.dt * 60);
      this.quad.material = this.trailMat;
      renderer.setRenderTarget(this.rtB);
      this.quad.render(renderer);
      const t = this.rtA; this.rtA = this.rtB; this.rtB = t;
      u.tTrail.value = this.rtA.texture;
    }
    u.tDiffuse.value = readBuffer.texture;
    this.quad.material = this.mat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (!this.renderToScreen && this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  dispose() {
    this.mat.dispose(); this.trailMat.dispose(); this.quad.dispose();
    if (this.rtA) { this.rtA.dispose(); this.rtB.dispose(); }
  }
}

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer; this.scene = scene; this.camera = camera;
    this.composer = null;
    this.enabled = false;
    this.distort = 0; this.dead = 0; this.gain = 1;
    this.grade = new THREE.Vector3(1, 1, 1);
    this.time = 0;
  }

  setGrade(g) { this.grade.set(g[0], g[1], g[2]); }

  configure(settings, w, h, pr) {
    this.dispose();
    const s = settings.data;
    const vhs = Number(s.vhs) || 0;
    this.enabled = s.bloom || vhs > 0;
    if (!this.enabled) return;
    const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)), {
      type: THREE.HalfFloatType, samples: s.antialias ? 4 : 0,
    });
    const c = this.composer = new EffectComposer(this.renderer, rt);
    c.setPixelRatio(pr);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (s.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(w * 0.5, h * 0.5), 0.42, 0.4, 1.0);
      c.addPass(this.bloom);
    }
    c.addPass(new OutputPass());
    if (vhs > 0) {
      this.vhs = new VHSPass(vhs);
      c.addPass(this.vhs);
    }
    c.setSize(w, h);
  }

  setSize(w, h, pr) {
    if (!this.composer) return;
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
  }

  render(dt) {
    this.time += dt;
    if (!this.enabled) { this.renderer.render(this.scene, this.camera); return; }
    if (this.vhs) {
      const u = this.vhs.mat.uniforms;
      this.vhs.dt = Math.max(0.001, dt);
      u.uTime.value = this.time % 1000;
      u.uDistort.value = this.distort;
      u.uDead.value = this.dead;
      u.uGain.value = this.gain;
      u.uGrade.value.copy(this.grade);
    }
    this.composer.render(dt);
  }

  dispose() {
    if (this.composer) {
      for (const p of this.composer.passes) if (p.dispose) p.dispose();
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
    }
    this.composer = null; this.bloom = null; this.vhs = null;
  }
}
