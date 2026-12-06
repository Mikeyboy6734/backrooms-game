// =============================================================
//  vr.js — play in a VR headset (WebXR: Quest, Pico, Vive,
//  Index, Windows MR, Vision Pro...).
//
//  • Your real head is the camera. Walk around your room for real
//    (walls still stop you), or use the thumbstick.
//  • Flashlight hand: the flashlight is IN your hand — aim it!
//  • Other hand: a little screen on your wrist shows fuses, lives,
//    battery, sanity...
//  • Comfort: snap or smooth turning, a dark "tunnel" while moving,
//    seated mode.
// =============================================================
import * as THREE from 'three';
import { makeFlashlight } from './gear.js';
import { appearance, personMaterialFor, fpArmGeometry, fpHandGeometry, sleeveGeometry } from './people.js';
import { orient, ROD_R } from './viewmodel.js';

const PAD0 = () => ({ ok: false, sx: 0, sy: 0, b: [], prev: [], edge: [] });

export class VRSystem {
  constructor({ scene, camera, rig, settings, getRenderer }) {
    this.scene = scene; this.camera = camera; this.rig = rig;
    this.settings = settings; this.getRenderer = getRenderer;
    this.supported = false;
    this.session = null;
    this.presenting = false;
    this.refType = 'local-floor';
    this.heightOffset = 0;
    this.hands = [null, null];          // per controller index: { ray, grip, src, hand }
    this.pads = { main: PAD0(), off: PAD0() };
    this.events = [];
    this.pinches = [];
    this.snapReady = true;
    this.move = 0; this.turn = 0; this.blink = 0;
    this.exitHold = 0;
    this.poseT = 0; this.calibrated = false;
    this.msg = { title: '', sub: '', until: 0 };
    this.prompt = '';
    this.feedLines = [];
    this.hudT = 0;
    this._wired = null;
    this.flash = null; this.flashTarget = null;
    this._v = new THREE.Vector3(); this._q = new THREE.Quaternion();
    this.buildFx();
    this.buildPanels();
    this.buildModels();
  }

  // ---------- can this browser do VR at all? ----------
  async checkSupport() {
    try {
      if (!navigator.xr || !navigator.xr.isSessionSupported) return false;
      this.supported = await navigator.xr.isSessionSupported('immersive-vr');
    } catch { this.supported = false; }
    return this.supported;
  }

  // must be called straight from a click / tap (browsers require it)
  enter() {
    if (this.session || !navigator.xr) return Promise.resolve(false);
    let req;
    try {
      req = navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'layers'] });
    } catch (e) { return Promise.reject(e); }
    return req.then(async (session) => {
      this.session = session;
      const r = this.getRenderer();
      let type = 'local-floor';
      try { await session.requestReferenceSpace('local-floor'); } catch { type = 'local'; }
      this.refType = type;
      const s = this.settings.data;
      r.xr.setReferenceSpaceType(type);
      r.xr.setFramebufferScaleFactor(s.vrPerf ? 0.9 : 1.0);
      r.xr.setFoveation(s.vrPerf ? 1 : 0.4);
      this.wire(r);
      session.addEventListener('end', () => this.handleEnd());
      this.calibrated = false; this.poseT = 0; this.poseFrames = 0;
      this.pendingYaw = null; this.skipWalk = true;
      // forget the flat-screen camera pose: from now on the headset moves the camera
      this.camera.position.set(0, 0, 0); this.camera.rotation.set(0, 0, 0);
      this.heightOffset = type === 'local' ? 1.6 : 0;
      await r.xr.setSession(session);
      this.presenting = true;
      this.fx.visible = true;
      this.attachModels();
      if (this.onStart) this.onStart();
      return true;
    }).catch((e) => {
      console.warn('[vr] could not start', e);
      this.session = null;
      throw e;
    });
  }

  exit() { if (this.session) this.session.end().catch(() => {}); }

  handleEnd() {
    this.session = null;
    this.presenting = false;
    this.fx.visible = false;
    this.msgPanel.visible = false;
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.pads.main = PAD0(); this.pads.off = PAD0();
    this.move = this.turn = this.blink = 0; this.exitHold = 0;
    this.attachModels();
    // three.js puts the normal screen back right after this event, so wait a moment
    if (this.onEnd) setTimeout(() => this.onEnd(), 0);
  }

  // ---------- controllers ----------
  wire(r) {
    if (this._wired === r) return;
    this._wired = r;
    for (const h of this.hands) if (h) { h.ray.removeFromParent(); h.grip.removeFromParent(); } // old renderer's controllers
    for (let i = 0; i < 2; i++) {
      const ray = r.xr.getController(i), grip = r.xr.getControllerGrip(i);
      this.rig.add(ray, grip);
      const h = { ray, grip, src: null, hand: '' };
      this.hands[i] = h;
      ray.addEventListener('connected', (e) => { h.src = e.data; h.hand = e.data.handedness; this.attachModels(); });
      ray.addEventListener('disconnected', () => { h.src = null; h.hand = ''; this.attachModels(); });
      // hand tracking (no controllers): pinch = the main button of that hand
      ray.addEventListener('select', () => { if (h.src && !h.src.gamepad) this.pinches.push(h); });
    }
  }

  // which controller holds the flashlight ("main") and which wears the watch ("off")
  roles() {
    const want = this.settings.data.vrHand === 'left' ? 'left' : 'right';
    let main = null, off = null;
    for (const h of this.hands) {
      if (!h || !h.src) continue;
      if (h.hand === want) main = h; else off = h;
    }
    if (!main && off) { main = off; off = null; }
    return { main, off };
  }

  buildModels() {
    // the flashlight you hold, gripped by a real-looking hand
    this.far = { value: new THREE.Color(0.1, 0.1, 0.1) };
    this.litK = { value: 0.75 };
    this.torch = new THREE.Group();
    this.flashModel = makeFlashlight(this.far, this.litK);
    this.torch.add(this.flashModel.group);
    // the flashlight sits diagonally in the fist, so the wrist is behind + below it and the
    // forearm runs back toward your body (not straight down)
    const g = -0.75, tH = new THREE.Vector3(0, Math.sin(g), -Math.cos(g));
    this.qMain = orient(tH, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0.14, -0.62, 0.78));
    // the sleeve bends a little more at the wrist, toward your elbow
    this.qSleeve = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.2, -0.38, 0.9).normalize());
    // the other hand (wears the wrist screen)
    this.qOff = orient(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -0.35, -0.94), new THREE.Vector3(0, 0.94, -0.35));
    this.glove = new THREE.Group();
    this.setLook('Wanderer', 0, '#4fa3ff');
  }

  // your skin tone + sleeve color on the VR hands
  setLook(name, id, color) {
    const key = name + '|' + id + '|' + color;
    if (this.lookKey === key) return;
    this.lookKey = key;
    const app = appearance(name, id, color);
    if (this.handMat) { this.handMat.userData.tex.map.dispose(); this.handMat.dispose(); }
    for (const m of [this.handR, this.handL, this.sleeveR]) if (m) { m.removeFromParent(); m.geometry.dispose(); }
    this.handMat = personMaterialFor(app, this.far, this.litK);
    this.handR = new THREE.Mesh(fpHandGeometry('grip', true), this.handMat);
    this.handR.quaternion.copy(this.qMain);
    this.handR.position.copy(ROD_R).applyQuaternion(this.qMain).negate();
    this.sleeveR = new THREE.Mesh(sleeveGeometry(), this.handMat);
    this.sleeveR.quaternion.copy(this.qSleeve);
    this.sleeveR.position.copy(this.handR.position); // starts at the wrist
    this.torch.add(this.handR, this.sleeveR);
    this.handL = new THREE.Mesh(fpArmGeometry(app, 'relaxed', false), this.handMat);
    this.handL.quaternion.copy(this.qOff);
    this.handL.position.set(0, -0.047, 0).applyQuaternion(this.qOff).negate();
    this.glove.add(this.handL);
  }
  setFar(c) { this.far.value.copy(c); }

  attachModels() {
    const { main, off } = this.roles();
    if (main && this.presenting) {
      main.ray.add(this.torch);
      if (this.flash) {
        main.ray.add(this.flash); main.ray.add(this.flashTarget);
        this.flash.position.set(0, 0, -0.03);
        this.flashTarget.position.set(0, 0, -5);
      }
    } else {
      // no controller (hand tracking, or leaving VR): the flashlight goes back on your head
      this.torch.removeFromParent();
      this.homeFlash();
    }
    if (off && this.presenting) { off.grip.add(this.glove); off.grip.add(this.hud); this.hud.visible = true; }
    else { this.hud.removeFromParent(); this.glove.removeFromParent(); }
  }

  // your flashlight light moves into your hand while in VR
  setFlashlight(light, target) {
    this.flash = light; this.flashTarget = target;
    this.flashHome = { parent: light.parent, p: light.position.clone(), t: target.position.clone() };
    if (this.presenting) this.attachModels();
  }
  homeFlash() {
    const h = this.flashHome;
    if (!this.flash || !h || this.flash.parent === h.parent) return;
    h.parent.add(this.flash); h.parent.add(this.flashTarget);
    this.flash.position.copy(h.p); this.flashTarget.position.copy(h.t);
  }

  // button names on Quest-style controllers: right hand = A/B, left hand = X/Y
  names() {
    const right = this.settings.data.vrHand !== 'left';
    return { use: right ? 'A' : 'X', crouch: right ? 'B' : 'Y', drink: right ? 'X' : 'A', exit: right ? 'Y' : 'B', next: right ? 'A' : 'X' };
  }

  poll() {
    const read = (h, pad) => {
      pad.ok = !!(h && h.src && h.src.gamepad);
      pad.prev = pad.b;
      if (!pad.ok) { pad.sx = pad.sy = 0; pad.b = []; pad.edge = []; return; }
      const gp = h.src.gamepad;
      const ax = gp.axes.length >= 4 ? [gp.axes[2], gp.axes[3]] : [gp.axes[0] || 0, gp.axes[1] || 0];
      const dz = (v) => { const a = Math.abs(v || 0); return a < 0.18 ? 0 : Math.sign(v) * (a - 0.18) / 0.82; };
      pad.sx = dz(ax[0]); pad.sy = dz(ax[1]);
      pad.b = gp.buttons.map((x) => !!x && (x.pressed || x.value > 0.6));
      pad.edge = pad.b.map((v, i) => v && !pad.prev[i]);
    };
    const { main, off } = this.roles();
    read(main, this.pads.main);
    read(off, this.pads.off);
  }

  // ---------- head + body ----------
  headWorld(out) { return this.camera.getWorldPosition(out); }
  headYawPitch() {
    const d = this.camera.getWorldDirection(this._v);
    return [Math.atan2(-d.x, -d.z), Math.asin(Math.max(-1, Math.min(1, d.y)))];
  }
  handYaw() {
    const { off } = this.roles();
    if (!off) return this.headYawPitch()[0];
    const d = off.ray.getWorldDirection(this._v); // three: +Z of the object; the ray points along -Z
    return Math.atan2(d.x, d.z);
  }
  hasPose() { const r = this.getRenderer(); return !!(r && r.xr.getFrame && r.xr.getFrame()); }

  // put the room (rig) so your head is exactly where the player is
  placeAt(x, z) {
    const l = this.camera.position, a = this.rig.rotation.y;
    const c = Math.cos(a), s = Math.sin(a);
    this.rig.position.set(x - (c * l.x + s * l.z), this.heightOffset, z - (-s * l.x + c * l.z));
    this.rig.updateMatrixWorld(true);
  }
  // turn the room so you face `yaw` (used when you spawn)
  // (also tells update() that you were teleported, so it's not counted as walking)
  // (waits until the headset has told us where your head points)
  faceYaw(yaw) {
    if (!this.presenting) return;
    this.pendingYaw = yaw;
    this.skipWalk = true;
  }

  // called every frame in VR before player.update. Moves the player when you walk in real life,
  // turns with the stick, fills input.vr* and returns the yaw to move toward.
  update(dt, player, map, input, collide, canMove) {
    const s = this.settings.data;
    this.poll();
    const M = this.pads.main, O = this.pads.off;
    this.events.length = 0;
    // seated / no-floor: lift the view so you feel standing height
    if (this.hasPose()) { this.poseT += dt; this.poseFrames++; }
    if (this.pendingYaw != null && this.poseFrames >= 2) {
      const [hy] = this.headYawPitch();
      this.rig.rotation.y += this.pendingYaw - hy;
      this.pendingYaw = null;
      this.skipWalk = true;
    }
    if (!this.calibrated && this.poseT > 0.4) {
      this.calibrated = true;
      if (s.vrSeated) this.heightOffset = Math.max(0, 1.6 - this.camera.position.y);
      else if (this.refType !== 'local') this.heightOffset = 0;
    }
    // ---- real-life walking: the head moved, so move the player (walls block it) ----
    if (canMove && this.hasPose() && !this.skipWalk) {
      const hw = this.headWorld(this._v);
      const dx = hw.x - player.x, dz = hw.z - player.z, d = Math.hypot(dx, dz);
      if (d > 0.0005 && d < 1.5) {
        const p = { x: player.x, z: player.z };
        const n = Math.ceil(d / 0.1);
        for (let i = 0; i < n; i++) { p.x += dx / n; p.z += dz / n; collide(map, p, 0.32); }
        player.x = p.x; player.z = p.z;
      }
    }
    // ---- turning (main-hand stick) ----
    this.turn = 0;
    if (s.vrTurn === 'smooth') {
      const rate = (s.vrTurnSpeed || 120) * Math.PI / 180;
      this.rig.rotation.y -= M.sx * rate * dt;
      this.turn = Math.abs(M.sx);
    } else {
      if (Math.abs(M.sx) < 0.3) this.snapReady = true;
      else if (this.snapReady && Math.abs(M.sx) > 0.7) {
        this.snapReady = false;
        this.rig.rotation.y -= Math.sign(M.sx) * (s.vrSnap || 30) * Math.PI / 180;
        this.blink = s.vrComfort ? 0.09 : 0;
      }
    }
    this.rig.rotation.y = Math.atan2(Math.sin(this.rig.rotation.y), Math.cos(this.rig.rotation.y));
    this.placeAt(player.x, player.z); // turn around your head, not around the room's corner
    this.skipWalk = false;
    // ---- thumbstick walking (off-hand stick) ----
    input.vrMove[0] = canMove ? O.sx : 0;
    input.vrMove[1] = canMove ? -O.sy : 0;
    if (O.edge[3]) this.runLatch = true;
    if (Math.hypot(O.sx, O.sy) < 0.2) this.runLatch = false;
    input.vrRun = !!(O.b[0] || this.runLatch);
    const headY = this.camera.position.y + this.heightOffset;
    input.vrCrouch = this.calibrated && headY < 1.12;
    this.move = canMove ? Math.min(1, Math.hypot(O.sx, O.sy)) * (input.vrRun ? 1 : 0.75) : 0;
    // ---- buttons ----
    const { main } = this.roles();
    for (const h of this.pinches) this.events.push(h === main ? 'flash' : 'use');
    this.pinches.length = 0;
    if (M.edge[0]) this.events.push('flash');
    if (M.edge[4]) this.events.push('use');
    if (M.edge[5]) this.events.push('crouch');
    if (O.edge[4]) this.events.push('drink');
    if (O.b[5]) {
      this.exitHold += dt;
      if (this.exitHold > 1.2) { this.exitHold = 0; this.events.push('exit'); }
    } else this.exitHold = 0;
    return s.vrMoveDir === 'hand' ? this.handYaw() : this.headYawPitch()[0];
  }

  // after player.update: keep your head on the player + copy the head's direction to the player
  afterMove(player) {
    this.placeAt(player.x, player.z);
    const [yaw, pitch] = this.headYawPitch();
    player.yaw = yaw; player.pitch = pitch;
  }

  // ---------- comfort + danger overlay ----------
  buildFx() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uVig: { value: 0 }, uTint: { value: new THREE.Color(0, 0, 0) }, uTintA: { value: 0 } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform float uVig, uTintA; uniform vec3 uTint; varying vec3 vDir;
        void main() {
          float ang = acos(clamp(-normalize(vDir).z, -1.0, 1.0));
          float inner = mix(1.5, 0.42, uVig);
          float v = uVig > 0.01 ? smoothstep(inner, inner + 0.4, ang) : 0.0;
          float a = max(v, uTintA);
          vec3 c = uTint * (uTintA / max(a, 0.001));
          gl_FragColor = vec4(c, a);
        }`,
      transparent: true, depthTest: false, depthWrite: false, side: THREE.BackSide,
    });
    this.fx = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 16), mat);
    this.fx.renderOrder = 998;
    this.fx.frustumCulled = false;
    this.fx.visible = false;
    this.camera.add(this.fx);
  }

  // danger 0..1, dead 0..1, comfort tunnel follows how fast you move/turn
  updateFx(dt, danger, dead) {
    const s = this.settings.data, u = this.fx.material.uniforms;
    const want = s.vrComfort ? Math.min(1, Math.max(this.move, this.turn) * 0.85) : 0;
    u.uVig.value += (want - u.uVig.value) * Math.min(1, dt * 6);
    this.blink = Math.max(0, this.blink - dt);
    let a = Math.max(dead * 0.55, danger * 0.3);
    u.uTint.value.setRGB(dead * 0.45, 0, 0);
    if (this.blink > 0) { a = 1; u.uTint.value.setRGB(0, 0, 0); }
    u.uTintA.value = a;
  }

  // ---------- text panels (HTML can't show inside a headset) ----------
  buildPanels() {
    const mk = (w, h, cw, ch) => {
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false }));
      m.renderOrder = 999; m.frustumCulled = false;
      return { c, ctx: c.getContext('2d'), tex, m };
    };
    // wrist watch screen
    const hud = mk(0.15, 0.094, 512, 320);
    this.hudC = hud; this.hud = hud.m;
    this.hud.position.set(0, 0.055, 0.045);
    this.hud.rotation.x = -1.0;
    this.hud.visible = false;
    // floating message board in front of your eyes
    const mp = mk(1.5, 0.82, 1024, 560);
    this.msgC = mp; this.msgPanel = mp.m;
    this.msgPanel.position.set(0, -0.1, -1.6);
    this.msgPanel.visible = false;
    this.camera.add(this.msgPanel);
    this._msgKey = '';
  }

  message(title, sub, secs) { this.msg = { title, sub, until: secs > 0 ? performance.now() + secs * 1000 : Infinity }; }
  clearMessage() { this.msg.until = 0; }
  setPrompt(html) { this.prompt = String(html || '').replace(/<[^>]*>/g, ''); }
  feed(text, color) { this.feedLines.push({ text, color: color || '#e8e2c8', t: performance.now() }); if (this.feedLines.length > 3) this.feedLines.shift(); }

  drawMessage() {
    const now = performance.now();
    this.feedLines = this.feedLines.filter((f) => now - f.t < 6000);
    const showMsg = now < this.msg.until;
    const hold = this.exitHold > 0.05 ? `Keep holding to leave VR... ${(Math.ceil((1.2 - this.exitHold) * 10) / 10).toFixed(1)}s` : '';
    const key = [showMsg ? this.msg.title + '|' + this.msg.sub : '', this.prompt, hold, this.feedLines.map((f) => f.text).join('|')].join('#');
    if (key === this._msgKey) return;
    this._msgKey = key;
    const any = showMsg || this.prompt || hold || this.feedLines.length;
    this.msgPanel.visible = !!any && this.presenting;
    if (!any) return;
    const { ctx, c, tex } = this.msgC;
    const W = c.width, maxW = W - 60;
    ctx.clearRect(0, 0, W, c.height);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // word-wrap so nothing gets squished
    const wrap = (text, font) => {
      ctx.font = font;
      const out = [];
      for (const para of String(text).split('\n')) {
        let line = '';
        for (const w of para.split(' ')) {
          const t = line ? line + ' ' + w : w;
          if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
        }
        out.push(line);
      }
      return out;
    };
    const top = [];
    if (showMsg) {
      for (const l of wrap(this.msg.title, 'bold 60px "Courier New", monospace')) top.push({ t: l, f: 'bold 60px "Courier New", monospace', c: '#ffd75e', h: 70 });
      for (const l of wrap(this.msg.sub || '', '32px "Courier New", monospace').slice(0, 6)) if (l) top.push({ t: l, f: '32px "Courier New", monospace', c: '#ffffff', h: 40 });
    }
    if (this.prompt) for (const l of wrap(this.prompt, 'bold 38px "Courier New", monospace')) top.push({ t: l, f: 'bold 38px "Courier New", monospace', c: '#9dff9d', h: 48 });
    if (hold) top.push({ t: hold, f: 'bold 40px "Courier New", monospace', c: '#ffb060', h: 52 });
    const bottom = this.feedLines.map((f) => ({ t: f.text, f: '30px "Courier New", monospace', c: f.color, h: 38 }));
    const block = (lines, y0) => {
      if (!lines.length) return;
      const h = lines.reduce((a, l) => a + l.h, 0) + 24;
      ctx.fillStyle = 'rgba(10,8,3,0.62)';
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(10, y0, W - 20, h, 18) : ctx.rect(10, y0, W - 20, h); ctx.fill();
      let y = y0 + 12;
      for (const l of lines) { ctx.font = l.f; ctx.fillStyle = l.c; ctx.fillText(l.t, W / 2, y + l.h / 2, maxW); y += l.h; }
    };
    block(top.slice(0, 9), 6);
    const fb = bottom.reduce((a, l) => a + l.h, 0) + 24;
    block(bottom, c.height - fb - 6);
    tex.needsUpdate = true;
  }

  drawHud(d) {
    const { ctx, c, tex } = this.hudC;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = 'rgba(12,10,4,0.82)';
    ctx.strokeStyle = '#c9a93a'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(6, 6, 500, 308, 22) : ctx.rect(6, 6, 500, 308); ctx.fill(); ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd75e'; ctx.font = 'bold 30px "Courier New", monospace';
    ctx.fillText(d.level, 22, 46, 470);
    ctx.font = 'bold 26px "Courier New", monospace'; ctx.fillStyle = '#ffffff';
    ctx.fillText(`FUSES ${d.fuses}   LIVES ${d.lives}`, 22, 86, 470);
    ctx.fillStyle = '#ffb347';
    ctx.fillText(`SIGNAL ${'▮'.repeat(d.signal)}${'▯'.repeat(5 - d.signal)}`, 22, 122, 470);
    const bar = (label, v, y, col) => {
      ctx.fillStyle = '#bbb'; ctx.font = '22px "Courier New", monospace'; ctx.fillText(label, 22, y + 18);
      ctx.fillStyle = '#333'; ctx.fillRect(160, y, 320, 20);
      ctx.fillStyle = v < 0.2 ? '#ff4040' : col; ctx.fillRect(160, y, 320 * Math.max(0, Math.min(1, v)), 20);
    };
    bar('BATTERY', d.battery, 142, '#ffd75e');
    bar('SANITY', d.sanity, 172, '#b48cff');
    bar('STAMINA', d.stamina, 202, '#eeeeee');
    ctx.fillStyle = '#bfe6ff'; ctx.font = '22px "Courier New", monospace';
    ctx.fillText(`ALMOND WATER x${d.water}  (${this.names().drink} = drink)`, 22, 256, 470);
    ctx.fillStyle = '#e8e2c8'; ctx.font = '20px "Courier New", monospace';
    ctx.fillText(d.obj, 22, 292, 470);
    tex.needsUpdate = true;
  }

  // per frame (after the game update)
  tick(dt, hudData) {
    if (!this.presenting) return;
    this.hudT -= dt;
    if (this.hudT <= 0 && hudData) { this.hudT = 0.25; this.drawHud(hudData()); }
    this.drawMessage();
  }

  setLensOn(on) { this.flashModel.setOn(on); }
}
