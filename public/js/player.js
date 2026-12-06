// =============================================================
//  player.js — input (keyboard + mouse, touch, game controller) and YOUR character
// =============================================================
import { collideCircle } from '../shared/map.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();
    this.mdx = 0; this.mdy = 0;
    this.locked = false;
    this.enabled = true;   // false while typing in chat
    this.blocked = false;  // true while a menu is open
    // touch state (set by the on-screen stick + buttons in main.js)
    this.tmx = 0; this.tmy = 0; this.tRun = false;
    // game controller state
    this.pad = null; this.padPrev = []; this.padKeys = new Set();
    this.padMove = [0, 0]; this.padLook = [0, 0]; this.padRun = false; this.padRunLatch = false;
    // VR headset controllers (set by vr.js)
    this.vrMove = [0, 0]; this.vrRun = false; this.vrCrouch = false;
    const typing = () => {
      const a = document.activeElement;
      return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
    };
    window.addEventListener('keydown', (e) => {
      if (typing()) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); });
    this.dragLook = false; // fallback when the browser won't lock the mouse: hold a button + drag to look
    document.addEventListener('mousemove', (e) => {
      if (!this.locked && !(this.dragLook && e.buttons)) return;
      // ignore giant spikes some browsers send on lock
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.mdx += e.movementX; this.mdy += e.movementY;
    });
  }
  get on() { return this.enabled && !this.blocked; }
  down(c) { return this.on && (this.keys.has(c) || this.padKeys.has(c)); }
  hit(c) { const h = this.pressed.has(c); this.pressed.delete(c); return this.on && h; }
  look() { const r = [this.mdx, this.mdy]; this.mdx = 0; this.mdy = 0; return this.on ? r : [0, 0]; }
  addLook(dx, dy) { this.mdx += dx; this.mdy += dy; }
  endFrame() { this.pressed.clear(); }

  // ---- game controller (Xbox / PlayStation / Switch Pro / Steam Deck ...) ----
  // standard mapping: 0 A/Cross 1 B/Circle 2 X/Square 3 Y/Triangle 4 LB 5 RB 6 LT 7 RT
  // 8 Back/Share 9 Start/Options 10 L3 11 R3 12-15 D-pad up/down/left/right
  // returns {active, edges[]} so main.js can switch to controller mode + drive menus
  pollPad() {
    let gp = null;
    try {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      for (const p of pads) if (p && p.connected && p.buttons.length >= 10) { gp = p; break; }
    } catch { /* blocked */ }
    this.pad = gp;
    this.padKeys.clear();
    this.padMove[0] = this.padMove[1] = this.padLook[0] = this.padLook[1] = 0;
    this.padRun = false;
    if (!gp) { this.padPrev = []; return { active: false, edges: [] }; }
    const dz = (v) => { v = v || 0; const a = Math.abs(v); return a < 0.16 ? 0 : Math.sign(v) * (a - 0.16) / 0.84; };
    const lx = dz(gp.axes[0]), ly = dz(gp.axes[1]), rx = dz(gp.axes[2]), ry = dz(gp.axes[3]);
    const b = gp.buttons.map((x) => !!x && (x.pressed || x.value > 0.5));
    const edges = b.map((v, i) => v && !this.padPrev[i]);
    this.padPrev = b;
    this.padMove[0] = lx; this.padMove[1] = ly;
    this.padLook[0] = rx; this.padLook[1] = ry;
    if (edges[10]) this.padRunLatch = true;               // click left stick = run until you stop
    if (Math.hypot(lx, ly) < 0.2) this.padRunLatch = false;
    this.padRun = b[7] || b[5] || this.padRunLatch;       // RT / RB held = run
    if (b[6]) this.padKeys.add('ControlLeft');            // LT held = crouch
    if (b[8]) this.padKeys.add('Tab');                    // Back/View held = player list
    const tap = { 0: 'KeyE', 1: 'KeyC', 2: 'KeyF', 3: 'KeyQ', 11: 'KeyF', 12: 'KeyF', 13: 'KeyQ' };
    for (const i in tap) if (edges[i]) this.pressed.add(tap[i]);
    const active = Math.hypot(lx, ly) > 0.3 || Math.hypot(rx, ry) > 0.3 || b.some(Boolean);
    return { active, edges };
  }
}

export class Player {
  constructor() {
    this.x = 0; this.z = 0; this.y = 0;
    this.yaw = 0; this.pitch = 0;
    this.vx = 0; this.vz = 0;
    this.crouch = false; this.crouchT = 0;
    this.sprinting = false;
    this.stamina = 1; this.exhausted = false; this.staminaDelay = 0;
    this.sanity = 100; this.battery = 100; this.flash = false; this.water = 0;
    this.alive = true; this.escaped = false;
    this.bobPhase = 0; this.bobAmt = 0;
    this.shake = 0;
    this.breathT = 0;
    this.light = 1;
    this.moving = false;
  }

  spawn(x, z) {
    this.x = x; this.z = z; this.vx = 0; this.vz = 0;
    this.alive = true; this.escaped = false;
    this.stamina = 1; this.exhausted = false;
    this.sanity = Math.max(this.sanity, 70);
    this.crouch = false;
  }

  resetForLevel() {
    this.sanity = 100; this.battery = 100; this.water = 0; this.flash = false;
  }

  get flags() { return (this.flash ? 1 : 0) | (this.crouch || this.isCrouching ? 2 : 0) | (this.sprinting ? 4 : 0) | (this.vr ? 32 : 0); }

  update(dt, input, map, settings, audio) {
    const s = settings.data;
    // ---- look ----
    let [dx, dy] = input.look();
    if (input.on) {
      // controller right stick: curved so small pushes = fine aim, full push = fast turn
      const [px, py] = input.padLook;
      const rate = 950 * dt;
      dx += px * Math.abs(px) * rate; dy += py * Math.abs(py) * rate * 0.7;
    }
    const sens = 0.0022 * s.sensitivity;
    this.yaw -= dx * sens;
    this.pitch -= dy * sens * (s.invertY ? -1 : 1);
    this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch));
    if (!this.alive || this.escaped) { this.sprinting = false; return; }

    // ---- toggles ----
    if (input.hit('KeyC')) this.crouch = !this.crouch;
    const crouchHeld = input.down('ControlLeft') || input.down('ControlRight') || (input.on && input.vrCrouch);
    const crouching = this.crouch || crouchHeld;

    // ---- move ----
    let f = (input.down('KeyW') || input.down('ArrowUp') ? 1 : 0) - (input.down('KeyS') || input.down('ArrowDown') ? 1 : 0);
    let r = (input.down('KeyD') || input.down('ArrowRight') ? 1 : 0) - (input.down('KeyA') || input.down('ArrowLeft') ? 1 : 0);
    if (input.on) { f += -input.tmy - input.padMove[1] + input.vrMove[1]; r += input.tmx + input.padMove[0] + input.vrMove[0]; }
    let len = Math.hypot(f, r);
    if (len > 1) { f /= len; r /= len; len = 1; }
    const wantRun = input.down('ShiftLeft') || input.down('ShiftRight') || (input.on && (input.tRun || input.padRun || input.vrRun));
    this.sprinting = wantRun && f > 0.3 && !crouching && !this.exhausted && this.stamina > 0 && len > 0.2;
    const speed = crouching ? 1.7 : this.sprinting ? 5.6 : 3.2;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = (-sy * f + cy * r) * speed, wz = (-cy * f - sy * r) * speed;
    const k = 1 - Math.exp(-dt * (len > 0.05 ? 11 : 14));
    this.vx += (wx - this.vx) * k;
    this.vz += (wz - this.vz) * k;

    const ox = this.x, oz = this.z;
    const stepLen = Math.hypot(this.vx, this.vz) * dt;
    const n = Math.max(1, Math.ceil(stepLen / 0.12));
    const p = { x: this.x, z: this.z };
    for (let i = 0; i < n; i++) {
      p.x += this.vx * dt / n; p.z += this.vz * dt / n;
      collideCircle(map, p, 0.32);
      if (map.props) map.props.pushOut(p, 0.32); // bump into cars, chairs, drums...
    }
    this.x = p.x; this.z = p.z;
    const moved = Math.hypot(this.x - ox, this.z - oz);
    this.moving = moved > 0.002;

    // ---- crouch height ----
    this.crouchT += ((crouching ? 1 : 0) - this.crouchT) * Math.min(1, dt * 10);
    this.isCrouching = crouching;

    // ---- stamina ----
    if (this.sprinting) {
      this.stamina -= dt / 6;
      this.staminaDelay = 0.9;
      if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; }
    } else {
      this.staminaDelay -= dt;
      if (this.staminaDelay <= 0) this.stamina = Math.min(1, this.stamina + dt / 8);
      if (this.exhausted && this.stamina > 0.4) this.exhausted = false;
    }
    if (this.exhausted) {
      this.breathT -= dt;
      if (this.breathT <= 0) { this.breathT = 0.85; audio.breath(0.25); }
    }

    // ---- head bob + footsteps ----
    const stride = this.sprinting ? 1.05 : crouching ? 0.6 : 0.78;
    const before = Math.floor(this.bobPhase / Math.PI);
    this.bobPhase += (moved / stride) * Math.PI;
    if (Math.floor(this.bobPhase / Math.PI) !== before) {
      audio.footstep(crouching ? 0.07 : this.sprinting ? 0.42 : 0.24);
    }
    this.bobAmt += ((this.moving ? (this.sprinting ? 1.5 : crouching ? 0.5 : 1) : 0) - this.bobAmt) * Math.min(1, dt * 8);

    // ---- flashlight battery ----
    if (this.flash) {
      this.battery -= dt * (100 / 170);
      if (this.battery <= 0) { this.battery = 0; this.flash = false; audio.click(); }
    }
    this.shake = Math.max(0, this.shake - dt * 1.5);
  }

  updateSanity(dt, light, entityDist, friendsNear) {
    if (!this.alive || this.escaped) return;
    this.light = light;
    let d = 0;
    const dark = light < 0.3;
    if (dark) d -= this.flash ? 0.45 : 1.6;
    else d += 0.35;
    if (entityDist < 14) d -= (1 - entityDist / 14) * 5;
    if (friendsNear) d += 0.3;
    this.sanity = Math.max(0, Math.min(100, this.sanity + d * dt));
  }

  applyCamera(cam, settings, t) {
    const s = settings.data;
    const eye = 1.62 - 0.6 * this.crouchT;
    const bob = s.headBob ? this.bobAmt : 0;
    const by = -Math.abs(Math.sin(this.bobPhase)) * 0.045 * bob;
    const roll = Math.sin(this.bobPhase) * 0.006 * bob;
    let shx = 0, shy = 0;
    if (s.screenShake && this.shake > 0) {
      shx = (Math.random() - 0.5) * this.shake * 0.08;
      shy = (Math.random() - 0.5) * this.shake * 0.08;
    }
    // low sanity = woozy camera
    const woozy = Math.max(0, 1 - this.sanity / 30);
    const sway = s.screenShake ? woozy * 0.03 : 0;
    // handheld camcorder: slow, uneven drift (more when running or scared)
    let hx = 0, hy = 0, hz = 0;
    if (s.camSway) {
      const k = 0.0035 + this.bobAmt * 0.003 + woozy * 0.004;
      hx = (Math.sin(t * 0.83) + Math.sin(t * 1.91 + 1.3) * 0.5 + Math.sin(t * 3.7 + 0.4) * 0.15) * k;
      hy = (Math.sin(t * 0.61 + 2.1) + Math.sin(t * 1.47 + 0.7) * 0.5 + Math.sin(t * 4.3 + 2.0) * 0.12) * k;
      hz = Math.sin(t * 0.43 + 0.9) * k * 0.8;
    }
    cam.position.set(this.x + shx, eye + by + shy, this.z);
    cam.rotation.order = 'YXZ';
    cam.rotation.y = this.yaw + Math.sin(t * 0.7) * sway + hy;
    cam.rotation.x = this.pitch + Math.sin(t * 0.9) * sway * 0.6 + hx;
    cam.rotation.z = roll + Math.sin(t * 0.5) * sway + hz;
  }
}
