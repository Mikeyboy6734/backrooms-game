// =============================================================
//  audio.js — 100% generated sound (no audio files!)
//  fluorescent hum, footsteps, the entity, stingers, heartbeat...
//  Every level has its own echo (reverb), footstep surface and
//  background noises (drips, pipe clanks, steam, water...).
// =============================================================
import { levelOf } from '../shared/levels.js';

export class AudioSys {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.voices = [];
    this.hbT = 0;
    this.lvl = null;
    this.surface = 'carpet';
    this.humMul = 1;
    this.ambT = 4;
    this.bed = null;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.ratio.value = 6;
    comp.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.connect(comp);
    this.amb = ctx.createGain(); this.amb.connect(this.master);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);
    // room echo (changes per level)
    this.verb = ctx.createConvolver();
    this.verbWet = ctx.createGain(); this.verbWet.gain.value = 0.2;
    this.sfx.connect(this.verb); this.verb.connect(this.verbWet); this.verbWet.connect(this.master);
    // far-away background sounds: ambience volume + echo
    this.ambFx = ctx.createGain(); this.ambFx.gain.value = 1;
    this.ambFx.connect(this.amb); this.ambFx.connect(this.verb);
    // white noise buffer
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    this.startHum();
    this.startDrone();
    if (this.lvl !== null) this.setLevel(this.lvl, true);
  }

  // ---------------- levels ----------------
  setLevel(lvl, force = false) {
    const same = this.lvl === lvl && this._applied;
    this.lvl = lvl;
    const lk = levelOf(lvl).look;
    this.surface = lk.surface; this.humMul = lk.hum;
    if (!this.ctx || (same && !force)) return;
    this._applied = true;
    this.verb.buffer = this.makeIR(lk.reverb[0]);
    this.verbWet.gain.setTargetAtTime(lk.reverb[1], this.now(), 0.2);
    this.startBed(lvl);
    this.ambT = 2 + Math.random() * 3;
  }

  // made-up "impulse response" = the echo of a room
  makeIR(sec) {
    const ctx = this.ctx, rate = ctx.sampleRate, len = Math.floor(rate * Math.max(0.3, sec));
    const b = ctx.createBuffer(2, len, rate);
    const pre = Math.floor(rate * 0.012);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = i < pre ? 0 : (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * 0.6;
      }
    }
    return b;
  }

  // constant background noise for each level (vents, machines, water)
  startBed(lvl) {
    const ctx = this.ctx;
    if (this.bed) {
      const old = this.bed;
      old.out.gain.setTargetAtTime(0, this.now(), 0.3);
      setTimeout(() => { for (const n of old.srcs) { try { n.stop(); } catch { /* ignore */ } } old.out.disconnect(); }, 1500);
    }
    const out = ctx.createGain(); out.gain.value = 0; out.connect(this.amb);
    const srcs = [];
    const noise = (type, f, q, vol, lfoF = 0, lfoD = 0) => {
      const n = this.noiseSrc(true);
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; if (q) fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = vol;
      n.connect(fl); fl.connect(g); g.connect(out);
      n.start(0, Math.random() * 1.5); srcs.push(n);
      if (lfoF) {
        const l = ctx.createOscillator(); l.frequency.value = lfoF;
        const lg = ctx.createGain(); lg.gain.value = lfoD;
        l.connect(lg); lg.connect(g.gain); l.start(); srcs.push(l);
      }
    };
    const sine = (f, vol) => {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = vol;
      o.connect(g); g.connect(out); o.start(); srcs.push(o);
    };
    if (lvl === 1) { noise('lowpass', 380, 0, 0.09, 0.05, 0.04); sine(90, 0.012); }
    else if (lvl === 2) { noise('lowpass', 110, 0, 0.3, 0.13, 0.08); sine(50, 0.05); sine(100, 0.02); noise('highpass', 5200, 0, 0.007); }
    else if (lvl === 3) { noise('lowpass', 520, 0, 0.06, 0.27, 0.045); noise('bandpass', 2400, 0.7, 0.012, 1.1, 0.008); }
    out.gain.setTargetAtTime(1, this.now(), 0.8);
    this.bed = { out, srcs };
  }

  // random far-away sounds around you (call every frame)
  updateAmbience(dt, x, z) {
    if (!this.ctx || this.lvl === null) return;
    this.ambT -= dt;
    if (this.ambT > 0) return;
    const L = this.lvl;
    this.ambT = [9, 4, 4.5, 3.2][L] * (0.5 + Math.random());
    const a = Math.random() * Math.PI * 2, d = 5 + Math.random() * 16;
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    const r = Math.random();
    if (L === 0) { if (r < 0.7) this.zap(px, 2.6, pz); else this.thudAt(px, 0, pz, 0.25); }
    else if (L === 1) { if (r < 0.6) this.drip(px, 0.1, pz); else if (r < 0.85) this.thudAt(px, 0, pz, 0.35); else this.clank(px, 2.5, pz); }
    else if (L === 2) { if (r < 0.45) this.clank(px, 1.6, pz); else if (r < 0.8) this.hiss(px, 2, pz); else this.thudAt(px, 0, pz, 0.4); }
    else { if (r < 0.6) this.drip(px, 0.1, pz); else this.splash(0.3, this.spot(px, 0.1, pz)); }
  }

  // a 3D panner for one sound, removed after `secs`
  spot(x, y, z, secs = 3) {
    const p = this.makePanner(2, 60, 1.0);
    this.setPannerPos(p, x, y, z);
    p.connect(this.ambFx);
    setTimeout(() => p.disconnect(), secs * 1000);
    return p;
  }
  drip(x, y, z) {
    const ctx = this.ctx, t = this.now(), p = this.spot(x, y, z);
    for (let k = 0; k < 2; k++) {
      const o = ctx.createOscillator(); o.type = 'sine';
      const f = 1300 + Math.random() * 900;
      o.frequency.setValueAtTime(f, t + k * 0.09); o.frequency.exponentialRampToValueAtTime(f * 0.4, t + k * 0.09 + 0.07);
      const g = ctx.createGain(); this.env(g, t + k * 0.09, 0.002, k ? 0.06 : 0.22, 0.1);
      o.connect(g); g.connect(p); o.start(t + k * 0.09); o.stop(t + k * 0.09 + 0.2);
    }
  }
  clank(x, y, z) {
    const ctx = this.ctx, t = this.now(), p = this.spot(x, y, z);
    const base = 160 + Math.random() * 180;
    [[1, 0.2, 1.2], [2.76, 0.12, 0.8], [5.4, 0.07, 0.5], [8.9, 0.04, 0.3]].forEach(([m, v, dec]) => {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = base * m;
      const g = ctx.createGain(); this.env(g, t, 0.002, v, dec);
      o.connect(g); g.connect(p); o.start(t); o.stop(t + dec + 0.1);
    });
    const n = this.noiseSrc(); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2500;
    const g = ctx.createGain(); this.env(g, t, 0.001, 0.25, 0.05);
    n.connect(bp); bp.connect(g); g.connect(p); n.start(t, Math.random(), 0.1);
  }
  hiss(x, y, z) {
    const ctx = this.ctx, t = this.now(), dur = 0.8 + Math.random() * 1.6, p = this.spot(x, y, z, dur + 2);
    const n = this.noiseSrc(); const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.25); g.gain.setValueAtTime(0.16, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(hp); hp.connect(g); g.connect(p); n.start(t, Math.random() * 0.5, dur + 0.1);
  }
  zap(x, y, z) {
    const ctx = this.ctx, t = this.now(), p = this.spot(x, y, z);
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 120;
    const g = ctx.createGain(); this.env(g, t, 0.003, 0.08, 0.18);
    o.connect(g); g.connect(p); o.start(t); o.stop(t + 0.25);
    const n = this.noiseSrc(); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 2;
    const g2 = ctx.createGain(); this.env(g2, t, 0.002, 0.14, 0.12);
    n.connect(bp); bp.connect(g2); g2.connect(p); n.start(t, Math.random(), 0.2);
  }
  splash(vol, dest) {
    const ctx = this.ctx, t = this.now();
    const n = this.noiseSrc(); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(1300 + Math.random() * 400, t); bp.frequency.exponentialRampToValueAtTime(380, t + 0.22);
    const g = ctx.createGain(); this.env(g, t, 0.01, vol * 0.7, 0.24);
    n.connect(bp); bp.connect(g); g.connect(dest); n.start(t, Math.random() * 1.5, 0.35);
    const n2 = this.noiseSrc(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
    const g2 = ctx.createGain(); this.env(g2, t + 0.02, 0.03, vol * 0.5, 0.28);
    n2.connect(lp); lp.connect(g2); g2.connect(dest); n2.start(t, Math.random() * 1.5, 0.4);
  }

  applyVolumes() {
    if (!this.ctx) return;
    const s = this.settings.data;
    this.master.gain.value = s.volMaster;
    this.amb.gain.value = s.volAmbience;
    this.sfx.gain.value = s.volSfx;
  }
  setMuted(m) { if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.settings.data.volMaster, this.ctx.currentTime, 0.1); }

  now() { return this.ctx.currentTime; }

  noiseSrc(loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise; s.loop = loop;
    return s;
  }

  makePanner(ref = 1.5, max = 50, roll = 1.3) {
    const p = this.ctx.createPanner();
    p.panningModel = this.settings.data.spatialAudio === 'hrtf' ? 'HRTF' : 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = roll;
    return p;
  }
  setPannerPos(p, x, y, z) {
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    else p.setPosition(x, y, z);
  }

  // ---------------- ambience ----------------
  startHum() {
    const ctx = this.ctx;
    this.humGain = ctx.createGain(); this.humGain.gain.value = 0;
    this.humGain.connect(this.amb);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.connect(this.humGain);
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 120;
    const g1 = ctx.createGain(); g1.gain.value = 0.35; o1.connect(g1); g1.connect(lp);
    const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 60;
    const g2 = ctx.createGain(); g2.gain.value = 0.6; o2.connect(g2); g2.connect(this.humGain);
    const o3 = ctx.createOscillator(); o3.type = 'sine'; o3.frequency.value = 3140;
    const g3 = ctx.createGain(); g3.gain.value = 0.012; o3.connect(g3); g3.connect(this.humGain);
    const n = this.noiseSrc(true);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 240; bp.Q.value = 6;
    const gn = ctx.createGain(); gn.gain.value = 0.25;
    n.connect(bp); bp.connect(gn); gn.connect(this.humGain);
    o1.start(); o2.start(); o3.start(); n.start();
  }
  setHum(level) {
    if (!this.ctx) return;
    this.humGain.gain.setTargetAtTime(Math.min(1, level) * 0.11 * this.humMul, this.now(), 0.15);
  }

  startDrone() {
    const ctx = this.ctx;
    const n = this.noiseSrc(true);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160;
    const g = ctx.createGain(); g.gain.value = 0.25;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06;
    const lg = ctx.createGain(); lg.gain.value = 0.15;
    lfo.connect(lg); lg.connect(g.gain);
    n.connect(lp); lp.connect(g); g.connect(this.amb);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 41;
    const og = ctx.createGain(); og.gain.value = 0.05;
    o.connect(og); og.connect(this.amb);
    n.start(); lfo.start(); o.start();
    // chase music bus
    this.chaseGain = ctx.createGain(); this.chaseGain.gain.value = 0; this.chaseGain.connect(this.sfx);
    const c1 = ctx.createOscillator(); c1.type = 'sawtooth'; c1.frequency.value = 55;
    const c2 = ctx.createOscillator(); c2.type = 'sawtooth'; c2.frequency.value = 58.3;
    const cl = ctx.createBiquadFilter(); cl.type = 'lowpass'; cl.frequency.value = 300;
    const trem = ctx.createOscillator(); trem.frequency.value = 6;
    const tg = ctx.createGain(); tg.gain.value = 0.5;
    const cg = ctx.createGain(); cg.gain.value = 0.5;
    trem.connect(tg); tg.connect(cg.gain);
    c1.connect(cl); c2.connect(cl); cl.connect(cg); cg.connect(this.chaseGain);
    c1.start(); c2.start(); trem.start();
  }
  setChase(level) {
    if (!this.ctx) return;
    this.chaseGain.gain.setTargetAtTime(level * 0.22, this.now(), 0.4);
  }

  // ---------------- one-shots ----------------
  env(gainNode, t, a, peak, dec) {
    peak = Math.max(0.0002, peak);
    gainNode.gain.setValueAtTime(0.0001, t);
    gainNode.gain.exponentialRampToValueAtTime(peak, t + a);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }

  footstep(vol = 0.3, panner = null) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const dest = panner || this.sfx;
    const surf = this.surface;
    if (surf === 'water') { this.splash(vol * 1.1, dest); return; }
    if (surf === 'concrete' || surf === 'metal') {
      // hard floor: sharp scuff + heel thump (+ ringing for metal grating)
      const n = this.noiseSrc();
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = (surf === 'metal' ? 1500 : 2300) + Math.random() * 500; bp.Q.value = 0.9;
      const g = ctx.createGain(); this.env(g, t, 0.002, vol * 0.55, 0.06);
      n.connect(bp); bp.connect(g); g.connect(dest); n.start(t, Math.random() * 1.5, 0.12);
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.07);
      const og = ctx.createGain(); this.env(og, t, 0.002, vol * 0.45, 0.07);
      o.connect(og); og.connect(dest); o.start(t); o.stop(t + 0.12);
      if (surf === 'metal') {
        for (const f of [380, 1040, 1730]) {
          const r = ctx.createOscillator(); r.type = 'triangle'; r.frequency.value = f * (0.92 + Math.random() * 0.16);
          const rg = ctx.createGain(); this.env(rg, t, 0.002, vol * 0.1, 0.2);
          r.connect(rg); rg.connect(dest); r.start(t); r.stop(t + 0.3);
        }
      }
      return;
    }
    const n = this.noiseSrc();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500 + Math.random() * 400;
    const g = ctx.createGain();
    this.env(g, t, 0.005, vol * 0.5, 0.11);
    n.connect(lp); lp.connect(g); g.connect(dest);
    n.start(t, Math.random() * 1.5, 0.2);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
    const og = ctx.createGain(); this.env(og, t, 0.004, vol * 0.6, 0.1);
    o.connect(og); og.connect(dest); o.start(t); o.stop(t + 0.15);
  }

  footstepAt(x, y, z, vol) {
    if (!this.ctx) return;
    const p = this.makePanner(1.5, 30, 1.4);
    this.setPannerPos(p, x, y, z);
    p.connect(this.sfx);
    this.footstep(vol, p);
    setTimeout(() => p.disconnect(), 400);
  }

  thudAt(x, y, z, vol = 0.8) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const p = this.makePanner(2.5, 60, 1.1);
    this.setPannerPos(p, x, y, z); p.connect(this.sfx);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.25);
    const g = ctx.createGain(); this.env(g, t, 0.005, vol, 0.3);
    o.connect(g); g.connect(p); o.start(t); o.stop(t + 0.4);
    const n = this.noiseSrc(); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    const ng = ctx.createGain(); this.env(ng, t, 0.005, vol * 0.6, 0.2);
    n.connect(lp); lp.connect(ng); ng.connect(p); n.start(t, Math.random(), 0.3);
    setTimeout(() => p.disconnect(), 800);
  }

  tone(freq, type, t, dur, vol, dest = this.sfx) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = this.ctx.createGain(); this.env(g, t, 0.01, vol, dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  pickup() { if (!this.ctx) return; const t = this.now(); this.tone(880, 'sine', t, 0.12, 0.2); this.tone(1320, 'sine', t + 0.07, 0.18, 0.2); }
  fuse() {
    if (!this.ctx) return;
    const t = this.now();
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 'triangle', t + i * 0.09, 0.35, 0.22));
  }
  exitOpen() {
    if (!this.ctx) return;
    const t = this.now();
    for (let i = 0; i < 6; i++) this.tone(i % 2 ? 660 : 440, 'square', t + i * 0.22, 0.18, 0.07);
    this.tone(55, 'sawtooth', t, 2.0, 0.2);
  }
  click() { if (!this.ctx) return; const t = this.now(); this.tone(2400, 'square', t, 0.02, 0.05); this.tone(1200, 'square', t + 0.03, 0.02, 0.04); }
  blip() { if (!this.ctx) return; this.tone(1500, 'sine', this.now(), 0.06, 0.06); }
  drink() {
    if (!this.ctx) return;
    const t = this.now();
    for (let i = 0; i < 4; i++) this.tone(300 + Math.random() * 200, 'sine', t + i * 0.16, 0.1, 0.12);
  }
  denied() { if (!this.ctx) return; const t = this.now(); this.tone(180, 'square', t, 0.15, 0.08); this.tone(140, 'square', t + 0.12, 0.2, 0.08); }

  stinger(vol = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4000, t); lp.frequency.exponentialRampToValueAtTime(300, t + 2.5);
    lp.connect(this.sfx);
    for (const f of [98, 103.8, 146.8, 207.7, 311]) this.tone(f, 'sawtooth', t, 2.4, 0.09 * vol, lp);
    const n = this.noiseSrc(); const g = ctx.createGain(); this.env(g, t, 0.01, 0.35 * vol, 0.8);
    n.connect(g); g.connect(lp); n.start(t, 0, 1);
  }

  death() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3;
    bp.frequency.setValueAtTime(3000, t); bp.frequency.exponentialRampToValueAtTime(80, t + 2);
    const g = ctx.createGain(); this.env(g, t, 0.01, 0.9, 2.2);
    n.connect(bp); bp.connect(g); g.connect(this.sfx); n.start(t, 0, 2.4);
    const o = this.tone(220, 'sawtooth', t, 2.5, 0.25);
    o.frequency.exponentialRampToValueAtTime(30, t + 2.4);
  }

  whisper() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 9;
    const g = ctx.createGain(); g.gain.value = 0;
    const dur = 1.2 + Math.random();
    for (let i = 0; i < 8; i++) {
      bp.frequency.setValueAtTime(900 + Math.random() * 2500, t + (i * dur) / 8);
      g.gain.setValueAtTime(Math.random() * 0.25, t + (i * dur) / 8);
    }
    g.gain.setValueAtTime(0, t + dur);
    n.connect(bp); bp.connect(g);
    if (p) { p.pan.value = Math.random() * 2 - 1; g.connect(p); p.connect(this.sfx); } else g.connect(this.sfx);
    n.start(t, Math.random(), dur + 0.1);
  }

  breath(vol = 0.2) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = this.now();
    const n = this.noiseSrc();
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.8;
    const g = ctx.createGain(); this.env(g, t, 0.15, vol, 0.35);
    n.connect(bp); bp.connect(g); g.connect(this.sfx); n.start(t, Math.random(), 0.6);
  }

  heartbeat(dt, danger) {
    if (!this.ctx || danger <= 0.02) { this.hbT = 0; return; }
    this.hbT -= dt;
    if (this.hbT <= 0) {
      const bpm = 70 + danger * 110;
      this.hbT = 60 / bpm;
      const t = this.now(), v = 0.25 + danger * 0.5;
      this.tone(52, 'sine', t, 0.12, v);
      this.tone(48, 'sine', t + 0.16, 0.14, v * 0.75);
    }
  }

  // ---------------- the entity's voice (3D positioned) ----------------
  entityVoice() {
    if (!this.ctx) return null;
    const ctx = this.ctx;
    const panner = this.makePanner(3, 70, 1.15);
    panner.connect(this.sfx);
    const out = ctx.createGain(); out.gain.value = 0; out.connect(panner);
    const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 44;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 4.7;
    const lg = ctx.createGain(); lg.gain.value = 7;
    lfo.connect(lg); lg.connect(osc.frequency);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 4); }
    shaper.curve = curve;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const og = ctx.createGain(); og.gain.value = 0.5;
    osc.connect(shaper); shaper.connect(lp); lp.connect(og); og.connect(out);
    const n = this.noiseSrc(true);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 1.5;
    const blfo = ctx.createOscillator(); blfo.frequency.value = 0.35;
    const blg = ctx.createGain(); blg.gain.value = 350;
    blfo.connect(blg); blg.connect(bp.frequency);
    const ng = ctx.createGain(); ng.gain.value = 0.45;
    n.connect(bp); bp.connect(ng); ng.connect(out);
    osc.start(); lfo.start(); n.start(); blfo.start();
    const self = this;
    return {
      setPos(x, y, z) { self.setPannerPos(panner, x, y, z); },
      setMode(mode) {
        const t = ctx.currentTime;
        const vol = mode === 1 ? 0.9 : mode === 2 ? 0.5 : mode === 3 ? 0 : 0.25;
        out.gain.setTargetAtTime(vol, t, 0.3);
        osc.frequency.setTargetAtTime(mode === 1 ? 62 : 44, t, 0.5);
        lfo.frequency.setTargetAtTime(mode === 1 ? 9 : 4.7, t, 0.5);
      },
      stop() {
        try { osc.stop(); lfo.stop(); n.stop(); blfo.stop(); } catch { /* ignore */ }
        out.disconnect(); panner.disconnect();
      },
    };
  }

  updateListener(cam) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const p = cam.getWorldPosition(this._p || (this._p = new cam.position.constructor())); // world (VR: camera sits in a rig)
    const fwd = cam.getWorldDirection(this._v || (this._v = new cam.position.constructor()));
    if (L.positionX) {
      L.positionX.value = p.x; L.positionY.value = p.y; L.positionZ.value = p.z;
      L.forwardX.value = fwd.x; L.forwardY.value = fwd.y; L.forwardZ.value = fwd.z;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else {
      L.setPosition(p.x, p.y, p.z);
      L.setOrientation(fwd.x, fwd.y, fwd.z, 0, 1, 0);
    }
  }
}
