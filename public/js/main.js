// =============================================================
//  BACKROOMS: LOST SIGNAL — main.js (glues everything together)
// =============================================================
import * as THREE from 'three';
import { Settings, buildSettingsUI } from './settings.js';
import { buildTextures, disposeTextures } from './textures.js';
import { World, bakeUniform } from './world.js';
import { Player, Input } from './player.js';
import { RemotePlayer, EntityVisual } from './actors.js';
import { AudioSys } from './audio.js';
import { PostFX } from './postfx.js';
import { Net } from './net.js';
import { VRSystem } from './vr.js';
import { ViewModel } from './viewmodel.js';
import { flashCookie } from './gear.js';
import { Monster, prewarm } from './people.js';
import { generateMap, CELL, segBlocked, collideCircle } from '../shared/map.js';
import { levelOf, LEVELS } from '../shared/levels.js';

const $ = (id) => document.getElementById(id);
const r2 = (v) => Math.round(v * 100) / 100;
const COLORS = ['#ff5050', '#4fa3ff', '#5dff7a', '#ffd23f', '#d26bff', '#ff9a3c', '#3fffe6', '#ff6fc3'];
// ---------------- devices ----------------
// Works on PCs, Macs, Chromebooks, phones, tablets, game controllers AND VR headsets (WebXR).
// On a headset browser, VR MODE starts switched on.
const UA = navigator.userAgent || '';
const isVR = /OculusBrowser|Oculus|Quest|PicoBrowser|\bPico\b|Wolvic|Firefox Reality|\bVR\b|VIVE ?Browser|HTC Vive|Magic ?Leap|Helio|HoloLens|Lynx-?R|visionOS|Valve Index/i.test(UA);
const isPhoneOrTablet = /Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(UA) || (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1);
const coarseOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
// control mode: 'mouse' (keyboard + mouse), 'touch' (on-screen stick) or 'pad' (game controller).
// It switches by itself to whatever you touch last.
let ctl = coarseOnly || (isPhoneOrTablet && navigator.maxTouchPoints > 0) ? 'touch' : 'mouse';
document.body.classList.toggle('touch', ctl === 'touch');

// ---------------- core systems ----------------
const settings = new Settings();
if (settings.firstRun) settings.autoDetect();
const S = settings.data;
const input = new Input();
const audio = new AudioSys(settings);
const net = new Net();
const player = new Player();

// ---------------- three.js scene ----------------
const scene = new THREE.Scene();
const FOG = new THREE.Color(0x1f1b0e);
scene.background = FOG.clone();
scene.fog = new THREE.Fog(FOG, 10, 60);
const camera = new THREE.PerspectiveCamera(S.fov, innerWidth / innerHeight, 0.05, 120);
// the camera sits in a "rig": in VR the rig is your play space and the camera is your real head
const rig = new THREE.Group();
scene.add(rig);
rig.add(camera);
const camWorld = new THREE.Vector3(); // where your eyes are in the world (VR or not)
const ambient = new THREE.AmbientLight(0xfff0d0, 0.3);
scene.add(ambient);

// your flashlight
const flash = new THREE.SpotLight(0xfff3dc, 0, 32, 0.5, 0.55, 1.0);
flash.map = flashCookie(); // real flashlight beam pattern (hot spot + ring)
flash.position.set(0.2, -0.14, 0.05);
camera.add(flash);
flash.target.position.set(0.04, -0.1, -4);
camera.add(flash.target);

// VR headset support (WebXR)
const vr = new VRSystem({ scene, camera, rig, settings, getRenderer: () => renderer });
vr.setFlashlight(flash, flash.target);
// your own arm + flashlight in first person
const vm = new ViewModel(camera);
const tmpC = new THREE.Color();

const world = new World(scene);
EntityVisual.world = world;
// textures are made by code for each level (cached: the last 2 levels)
const texCache = new Map();
function texFor(lvl) {
  let t = texCache.get(lvl);
  if (t) { texCache.delete(lvl); texCache.set(lvl, t); return t; }
  t = buildTextures(S, lvl);
  texCache.set(lvl, t);
  for (const [k, v] of texCache) { if (texCache.size <= 2) break; if (k !== lvl) { disposeTextures(v); texCache.delete(k); } }
  return t;
}
function clearTexCache() { for (const v of texCache.values()) disposeTextures(v); texCache.clear(); }
let tex = null;
let look = levelOf(0).look, curLvl = 0;
let expo = 1; // camera exposure (auto-exposure moves it)
let renderer = null, post = null;
let curScale = S.renderScale;
let remoteSpots = [];

function pixelRatio() { return Math.min(window.devicePixelRatio || 1, 2) * curScale; }

function createRenderer() {
  if (renderer) {
    renderer.setAnimationLoop(null);
    post.dispose();
    renderer.domElement.removeEventListener('click', requestLock);
    renderer.dispose();
    renderer.domElement.remove();
  }
  renderer = new THREE.WebGLRenderer({ antialias: !!S.antialias, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; // soft highlights like a real camera sensor
  renderer.toneMappingExposure = expo;
  renderer.info.autoReset = false;
  renderer.xr.enabled = true; // VR headsets
  $('game').appendChild(renderer.domElement);
  renderer.domElement.addEventListener('click', requestLock);
  post = new PostFX(renderer, scene, camera);
  applyShadows();
  resize(true);
  renderer.setAnimationLoop(frame); // the game loop (also drives VR headsets at their own refresh rate)
}

function resize(reconfig = false) {
  if (renderer.xr.isPresenting) return; // the headset decides the size in VR
  let w = innerWidth;
  const h = innerHeight, pr = pixelRatio();
  // optional 4:3 "old TV" picture with black bars
  const a43 = S.aspect43 && w / h > 4 / 3 + 0.01;
  document.body.classList.toggle('a43', a43);
  if (a43) w = Math.round(h * 4 / 3);
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (reconfig) post.configure(settings, w, h, pr); else post.setSize(w, h, pr);
}
window.addEventListener('resize', () => resize());

function applyShadows() {
  const on = S.shadows !== 'off';
  renderer.shadowMap.enabled = on;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  flash.castShadow = on;
  const size = S.shadows === 'high' ? 1024 : 512;
  if (flash.shadow.mapSize.x !== size) {
    flash.shadow.mapSize.set(size, size);
    if (flash.shadow.map) { flash.shadow.map.dispose(); flash.shadow.map = null; }
  }
  flash.shadow.radius = S.shadows === 'high' ? 3 : 1;
  flash.shadow.bias = -0.0006;
  flash.shadow.normalBias = 0.03;
  flash.shadow.camera.near = 0.2;
  flash.shadow.camera.far = 30;
  world.applyShadowFlags(S);
  scene.traverse((o) => {
    if (o.material) for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m.needsUpdate = true;
  });
}

function setRemoteSpots(n) {
  for (const s of remoteSpots) { scene.remove(s); scene.remove(s.target); s.dispose(); }
  remoteSpots = [];
  for (let i = 0; i < n; i++) {
    const s = new THREE.SpotLight(0xfff3dc, 0, 24, 0.5, 0.55, 1.0);
    s.map = flashCookie();
    scene.add(s); scene.add(s.target);
    remoteSpots.push(s);
  }
}

function applyView() {
  scene.fog.near = S.viewDist * look.fogNear;
  scene.fog.far = S.viewDist;
  camera.far = S.viewDist + 8;
  camera.fov = S.fov;
  camera.updateProjectionMatrix();
}

// ---------------- camcorder screen (OSD date/time, 4:3) ----------------
const MON = ['JAN.', 'FEB.', 'MAR.', 'APR.', 'MAY', 'JUN.', 'JUL.', 'AUG.', 'SEP.', 'OCT.', 'NOV.', 'DEC.'];
const pad2 = (n) => String(n).padStart(2, '0');
let osdT = 0;
function updateOSD(nowMs) {
  if (nowMs - osdT < 400 || !S.osd || !S.vhs || G.state !== 'playing') return;
  osdT = nowMs;
  const d = new Date();
  let h = d.getHours();
  const ap = h < 12 ? 'AM' : 'PM';
  h = h % 12 || 12;
  $('osd-time').textContent = `${ap} ${h}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  $('osd-date').textContent = `${MON[d.getMonth()]} ${pad2(d.getDate())} 1996`;
}
function applyCamUI() {
  show('osd', S.vhs > 0 && S.osd);
  document.body.classList.toggle('vhs-on', S.vhs > 0);
  if (renderer) resize();
}
function buildLevelSelect() {
  const sel = $('in-level');
  sel.innerHTML = '';
  for (const L of LEVELS) {
    const o = document.createElement('option');
    o.value = String(L.num);
    o.textContent = `LEVEL ${L.num} · ${L.title}`;
    sel.appendChild(o);
  }
  sel.value = String(S.startLevel | 0);
  const ds = $('in-diff');
  ds.value = S.difficulty || 'normal';
  ds.onchange = () => settings.set('difficulty', ds.value);
  sel.onchange = () => {
    settings.set('startLevel', Number(sel.value) | 0);
    if (G.state === 'menu') buildMenuWorld();
  };
}

// each level has its own fog, air color, light color and exposure
function applyLook(lvl) {
  curLvl = lvl;
  look = levelOf(lvl).look;
  FOG.setHex(look.fog);
  scene.background.copy(FOG);
  scene.fog.color.copy(FOG);
  ambient.color.setHex(look.ambientCol);
  ambient.intensity = look.ambient * (S.lighting === 'realistic' ? 0.7 : 1);
  dust.material.color.setHex(lvl === 3 ? 0xeefcff : lvl === 2 ? 0xffd0a0 : 0xfff0c0);
  world.setDynamicLights(S.lighting === 'realistic' ? 0 : S.dynLights);
  if (post && post.setGrade) post.setGrade(look.grade);
  audio.setLevel(lvl);
  applyView();
}

// reflections: snapshot the room around the spawn (realistic lighting only)
function captureEnv() {
  if (!renderer) return;
  const fi = flash.intensity, bu = bakeUniform.value, dv = dust.visible;
  flash.intensity = 0; bakeUniform.value = 1; dust.visible = false;
  for (const s of remoteSpots) s.intensity = 0;
  const hid = [];
  for (const r of G.remotes.values()) if (r.group.visible) { r.group.visible = false; hid.push(r.group); }
  if (G.fake) G.fake.group.visible = false;
  world.makeEnv(renderer, S);
  for (const g of hid) g.visible = true;
  flash.intensity = fi; bakeUniform.value = bu; dust.visible = dv;
}

// rebuild the current level's 3D (when lighting mode or textures change)
function rebuildWorld() {
  const m = G.map || G.menuMap;
  if (!m) return;
  const items = [...world.items.values()].map((x) => x.userData.item);
  tex = texFor(m.lvl || 0);
  world.build(m, S, tex);
  for (const it of items) world.addItem(it);
  world.setExitOpen(G.map ? G.exitOpen : false, true);
  applyLook(m.lvl || 0);
  captureEnv();
}

// floating dust
const dust = (() => {
  const N = 380;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 22; pos[i * 3 + 1] = Math.random() * 2.9; pos[i * 3 + 2] = (Math.random() - 0.5) * 22; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ color: 0xfff0c0, size: 0.022, transparent: true, opacity: 0.5, depthWrite: false });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  scene.add(p);
  return p;
})();
function updateDust(dt, t) {
  if (!dust.visible) return;
  const a = dust.geometry.attributes.position.array;
  const cx = camWorld.x, cz = camWorld.z;
  for (let i = 0; i < a.length; i += 3) {
    a[i] += Math.sin(t * 0.3 + i) * dt * 0.05;
    a[i + 1] += Math.cos(t * 0.2 + i * 0.7) * dt * 0.03 - dt * 0.01;
    if (a[i + 1] < 0) a[i + 1] += G.dustH;
    if (a[i] - cx > 11) a[i] -= 22; else if (cx - a[i] > 11) a[i] += 22;
    if (a[i + 2] - cz > 11) a[i + 2] -= 22; else if (cz - a[i + 2] > 11) a[i + 2] += 22;
  }
  dust.geometry.attributes.position.needsUpdate = true;
}

// ---------------- game state ----------------
const G = {
  state: 'menu', mode: '', id: -1, room: '', map: null,
  round: 0, fuses: 0, need: 3, lives: 0, exitOpen: false, roundState: 'playing',
  infos: new Map(), remotes: new Map(), ents: [], snaps: [],
  spectate: -1, deathT: 0, respawnAt: 0, levelStart: 0,
  pendingPick: new Map(), sendT: 0, pingT: 0, ping: 0,
  whisperT: 10, halluT: 12, hallu: 0, flickT: 0, signalT: 0,
  fake: null, joinTimer: null, lvl: 0, loop: 0, dustH: 2.9,
};

// ---------------- UI helpers ----------------
const panels = ['menu', 'pause', 'settings', 'howto', 'loading'];
function show(id, on = true) { $(id).classList.toggle('hidden', !on); }
function anyPanel() { return panels.some((p) => !$(p).classList.contains('hidden')); }
let bigTimer = null;
function bigMsg(title, sub = '', secs = 4) {
  $('big-title').textContent = title;
  $('big-sub').textContent = sub;
  show('big-msg');
  clearTimeout(bigTimer);
  if (secs > 0) bigTimer = setTimeout(() => show('big-msg', false), secs * 1000);
  vr.message(title, sub, secs);
}
function hideBig() { show('big-msg', false); vr.clearMessage(); }
function feed(text, color) {
  const d = document.createElement('div');
  d.textContent = text;
  if (color) d.style.color = color;
  const f = $('feed');
  f.appendChild(d);
  while (f.children.length > 5) f.firstChild.remove();
  setTimeout(() => d.remove(), 6200);
  vr.feed(text, color);
}
function chatLine(name, color, msg) {
  const d = document.createElement('div');
  const n = document.createElement('b');
  n.textContent = name + ': ';
  n.style.color = color;
  d.appendChild(n);
  d.appendChild(document.createTextNode(msg));
  const log = $('chat-log');
  log.appendChild(d);
  while (log.children.length > 30) log.firstChild.remove();
  vr.feed(`${name}: ${msg}`, color);
}

// ---------------- menu ----------------
const sw = $('swatches');
for (const c of COLORS) {
  const b = document.createElement('div');
  b.className = 'sw' + (S.color === c ? ' sel' : '');
  b.style.background = c;
  b.onclick = () => { settings.set('color', c); for (const x of sw.children) x.classList.toggle('sel', x === b); };
  sw.appendChild(b);
}
$('in-name').value = S.name || '';
$('in-room').value = S.room || 'LEVEL0';
$('in-server').value = S.server || '';
$('in-name').oninput = (e) => settings.set('name', e.target.value.slice(0, 16));
$('in-room').oninput = (e) => settings.set('room', e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12));
$('in-server').oninput = (e) => settings.set('server', e.target.value.trim());

const servedByUs = location.protocol === 'http:' || location.protocol === 'https:';
function serverURL() {
  let s = (S.server || '').trim();
  if (!s) {
    if (!servedByUs) return null;
    return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
  }

  // Accept Railway domains pasted as https://..., wss://..., or bare hosts.
  // If the game page is HTTPS, never allow a saved ws:// URL to cause a
  // mixed-content WebSocket failure.
  if (/^https:\/\//i.test(s)) s = 'wss://' + s.slice(8);
  else if (/^http:\/\//i.test(s)) s = 'ws://' + s.slice(7);
  else if (!/^wss?:\/\//i.test(s)) s = (location.protocol === 'https:' ? 'wss://' : 'ws://') + s;

  try {
    const u = new URL(s);
    // A one-word saved value such as the old placeholder "agg" is not a
    // public hostname. Fall back to this Railway service's own domain so the
    // browser connects to wss://<current-host>/ws instead of wss://agg/ws.
    if (!u.hostname.includes('.') && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      return `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;
    }
    if (location.protocol === 'https:' && u.protocol === 'ws:') u.protocol = 'wss:';
    if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol === 'http:') u.protocol = 'ws:';
    if (!/^wss?:$/.test(u.protocol)) return null;
    if (!/\/ws\/?$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/$/, '') + '/ws';
    return u.toString();
  } catch {
    return null;
  }
}
// is the game server running here?
(async () => {
  if (!servedByUs) { $('menu-status').textContent = 'Multiplayer needs the server (see README). SOLO works right now!'; return; }
  try {
    const r = await fetch('status', { cache: 'no-store' });
    const j = await r.json();
    if (!j.ok) throw new Error();
    const total = j.rooms.reduce((a, x) => a + x.players, 0);
    $('menu-status').textContent = `🟢 Server online · ${total} player${total === 1 ? '' : 's'} in the backrooms`;
  } catch {
    if (!S.server) $('menu-status').textContent = 'No multiplayer server found here — play SOLO, or run server.js (see README).';
  }
})();

$('btn-join').onclick = () => playClick('online');
$('btn-solo').onclick = () => playClick('solo');
let settingsReturn = 'menu';
$('btn-settings').onclick = () => openSettings('menu');
$('btn-psettings').onclick = () => openSettings('pause');
$('btn-howto').onclick = () => { show('menu', false); show('howto'); howtoReturn = 'menu'; };
$('btn-phowto').onclick = () => { show('pause', false); show('howto'); howtoReturn = 'pause'; };
let howtoReturn = 'menu';
$('btn-howto-close').onclick = () => { show('howto', false); show(howtoReturn); };
$('btn-settings-close').onclick = () => { show('settings', false); show(settingsReturn); clearInterval(perfTimer); };
$('btn-resume').onclick = () => { show('pause', false); resumePlay(); };
$('btn-leave').onclick = () => leaveGame('');

// settings panel
let perfTimer = null;
let lastFps = 0;
function perfFooter() {
  const d = document.createElement('div');
  d.className = 'perf-footer';
  const upd = () => {
    if (!renderer) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const i = renderer.info;
    d.innerHTML = `📊 <b>Live stats</b><br>FPS: ${lastFps} · Resolution: ${size.x}×${size.y} (${Math.round(curScale * 100)}%)<br>` +
      `Draw calls: ${i.render.calls} · Triangles: ${(i.render.triangles / 1000).toFixed(1)}k · Textures: ${i.memory.textures}<br>` +
      `Tip: Render Resolution, View Distance, Shadows and Dynamic Lights matter the most.`;
  };
  upd();
  clearInterval(perfTimer);
  perfTimer = setInterval(upd, 500);
  return d;
}
const settingsUI = buildSettingsUI($('settings-body'), settings, { perfFooter });
function openSettings(from) {
  settingsReturn = from;
  show(from, false);
  settingsUI.refresh();
  show('settings');
}

settings.onChange((keys) => {
  const has = (...k) => k.some((x) => keys.includes(x));
  if (!renderer) return;
  if (has('antialias') && !vr.presenting) createRenderer();
  else {
    if (has('bloom', 'vhs')) post.configure(settings, innerWidth, innerHeight, pixelRatio());
    if (has('shadows')) applyShadows();
  }
  if (has('lighting', 'props')) { clearTexCache(); rebuildWorld(); }
  else if (has('texQuality', 'normalMaps', 'anisotropy')) {
    clearTexCache();
    tex = texFor(curLvl);
    world.setMaterials(S, tex);
  }
  if (has('dynLights')) world.setDynamicLights(S.lighting === 'realistic' ? 0 : S.dynLights);
  if (has('vhs', 'osd', 'aspect43')) applyCamUI();
  if (has('remoteLights')) setRemoteSpots(S.remoteLights);
  if (has('renderScale', 'dynamicRes')) { curScale = S.renderScale; resize(); }
  if (has('viewDist', 'fov')) applyView();
  if (has('particles')) dust.visible = S.particles;
  if (has('volMaster', 'volAmbience', 'volSfx')) audio.applyVolumes();
  if (has('showFps')) show('hud-tr', S.showFps);
  if (has('touchSize')) applyTouchSize();
});

// ---------------- pointer lock ----------------
function requestLock() {
  if (G.state !== 'playing' || anyPanel()) return;
  audio.init();
  show('click-to-play', false);
  if (ctl !== 'mouse' || G.noLock) return; // touch / controller / drag-look need no mouse lock
  const el = renderer.domElement;
  const fail = (err) => {
    G.lockFails = (G.lockFails || 0) + 1;
    // some browsers + embedded pages never allow mouse lock: fall back to "hold + drag to look"
    if (!el.requestPointerLock || G.lockFails >= 2 || /sandbox|support|security/i.test(String(err && (err.name + err.message)))) {
      G.noLock = true; input.dragLook = true;
      feed('Mouse lock is blocked here, so hold a mouse button and drag to look.', '#ffd75e');
    } else show('click-to-play');
  };
  if (!el.requestPointerLock) { fail(); return; }
  try {
    const p = el.requestPointerLock();
    if (p && p.catch) p.catch(fail);
  } catch (e) { fail(e); }
}
$('click-to-play').onclick = () => { show('click-to-play', false); requestLock(); };
document.addEventListener('pointerlockchange', () => {
  input.locked = !!renderer && document.pointerLockElement === renderer.domElement;
  if (input.locked) { G.lockFails = 0; show('click-to-play', false); show('pause', false); }
  else if (G.state === 'playing' && !anyPanel() && ctl === 'mouse' && !G.noLock) { closeChat(); showPause(); }
});
document.addEventListener('pointerlockerror', () => { if (G.state === 'playing' && ctl === 'mouse' && !G.noLock) { G.lockFails = (G.lockFails || 0) + 1; if (G.lockFails >= 2) { G.noLock = true; input.dragLook = true; show('click-to-play', false); } else show('click-to-play'); } });
// Esc pauses / resumes when the mouse is not locked (touch, controller, drag-look)
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || G.state !== 'playing' || chatOpen) return;
  if (ctl === 'mouse' && !G.noLock) return; // the browser handles Esc for mouse lock
  if (!$('pause').classList.contains('hidden')) { show('pause', false); resumePlay(); }
  else if (!anyPanel()) showPause();
});

// ---------------- control modes (mouse / touch / controller) ----------------
function setCtl(mode) {
  if (ctl === mode) return;
  ctl = mode;
  document.body.classList.toggle('touch', mode === 'touch');
  document.body.classList.toggle('pad', mode === 'pad');
  applyCtlUI();
}
function applyCtlUI() {
  const playing = G.state === 'playing';
  show('touch', playing && ctl === 'touch');
  if (ctl !== 'touch') { input.tmx = 0; input.tmy = 0; input.tRun = false; }
  if (ctl !== 'mouse') {
    show('click-to-play', false);
    if (document.pointerLockElement) document.exitPointerLock();
  } else if (playing && !input.locked && !G.noLock && !anyPanel()) show('click-to-play');
  $('key-drink').textContent = keyName('drink');
  lastPrompt = null;
}
// what to call each button on the current device
const KEYNAMES = { use: ['E', 'USE', 'Ⓐ'], drink: ['Q', 'DRINK', 'Ⓨ'], next: ['click / Space', 'tap', 'Ⓐ'] };
function keyName(a) { const k = KEYNAMES[a]; return ctl === 'vr' ? vr.names()[a] : ctl === 'touch' ? k[1] : ctl === 'pad' ? k[2] : k[0]; }
// whatever you touch last decides the mode
window.addEventListener('pointerdown', (e) => {
  audio.init();
  if (!vr.presenting) setCtl(e.pointerType === 'mouse' ? 'mouse' : 'touch');
}, true);
document.addEventListener('gesturestart', (e) => e.preventDefault()); // no pinch-zoom on iPhone/iPad
document.addEventListener('dblclick', (e) => e.preventDefault());

function goFullscreen() {
  // phones + tablets: go fullscreen and sideways if the browser allows it
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req || document.fullscreenElement || document.webkitFullscreenElement) return;
  try {
    Promise.resolve(req.call(el, { navigationUI: 'hide' }))
      .then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'))
      .catch(() => {});
  } catch { /* not allowed here */ }
}

// walls + props (cars, chairs...) for real-life walking in VR
function collideAll(m, p, r) { collideCircle(m, p, r); if (m.props) m.props.pushOut(p, r); }

// ---------------- VR (WebXR) ----------------
let ctlBeforeVR = 'mouse';
function vrError(e) {
  const why = String((e && (e.message || e.name)) || e || 'unknown error');
  const msg = `⚠️ Could not start VR (${why}). Playing on the screen instead.`;
  if (G.state === 'menu') $('menu-status').textContent = msg; else feed(msg, '#ffb060');
}
// PLAY buttons: with VR MODE on, the headset starts right from this click (browsers need a click for VR)
function playClick(mode) {
  if (S.vrMode && vr.supported && !vr.presenting) vr.enter().catch(vrError);
  startGame(mode);
}
vr.onStart = () => {
  if (G.state === 'menu') { vr.exit(); return; } // the game didn't start after all
  ctlBeforeVR = ctl === 'vr' ? 'mouse' : ctl;
  setCtl('vr');
  for (const id of ['pause', 'settings', 'howto', 'click-to-play', 'touch']) show(id, false);
  clearInterval(perfTimer);
  // VR draws everything twice (one picture per eye), so standalone headsets get a speed boost
  if (S.vrPerf) {
    settings.pushTemp({ lighting: 'fast', shadows: 'off', viewDist: Math.min(S.viewDist, 46), dynLights: Math.min(S.dynLights, 2), remoteLights: Math.min(S.remoteLights, 1) });
  }
  if (G.state === 'playing') vr.faceYaw(player.yaw); // keep looking the same way as on the screen
  const n = vr.names();
  const L = levelOf(G.lvl);
  vr.message(G.state === 'playing' ? `LEVEL ${L.num}: ${L.title}` : 'VR MODE 🥽',
    `Stick: walk · Other stick: turn · Trigger: flashlight (aim it!)\n${n.use} = use exit · ${n.crouch} = crouch · ${n.drink} = drink · hold ${n.exit} = leave VR\nLook at your wrist for fuses, lives + battery.`, 9);
};
vr.onEnd = () => {
  settings.popTemp();
  player.vr = false;
  input.vrMove[0] = input.vrMove[1] = 0; input.vrRun = false; input.vrCrouch = false;
  resize(true);
  if (G.state === 'playing') showPause(); // (before setCtl so the "click to play" box doesn't pop up too)
  setCtl(ctlBeforeVR);
};
function enterVRFromPause() {
  if (!vr.supported || vr.presenting) return;
  vr.enter().catch(vrError);
}
function setupVRButtons() {
  const b = $('btn-vr');
  const paint = () => { b.textContent = `🥽 VR MODE: ${S.vrMode ? 'ON' : 'OFF'}`; b.classList.toggle('on', !!S.vrMode); };
  b.onclick = () => { settings.set('vrMode', !S.vrMode); paint(); };
  $('btn-pvr').onclick = () => enterVRFromPause();
  paint();
  vr.checkSupport().then((ok) => {
    show('btn-vr', ok);
    if (ok && isVR && !S.vrAsked) { settings.set('vrAsked', true); settings.set('vrMode', true); paint(); }
    // headsets only allow VR on secure (https) pages: point them to the server's https address
    if (!ok && isVR && !window.isSecureContext && servedByUs) {
      fetch('status', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
        if (!j.https) return;
        const url = `https://${location.hostname}:${j.https}${location.pathname}`;
        const n = $('vr-note');
        n.innerHTML = '🥽 VR needs the secure link. Open <a></a> and tap <b>Advanced → Proceed</b>.';
        const a = n.querySelector('a'); a.href = url; a.textContent = url;
        show('vr-note');
      }).catch(() => {});
    }
  });
}
function showPause() {
  if (G.state !== 'playing' || vr.presenting) return;
  show('btn-pvr', vr.supported);
  $('pause-note').textContent = G.mode === 'solo' ? 'Solo game — the entity is still out there...' : 'The game keeps going for your friends!';
  show('pause');
}
function resumePlay() {
  if (ctl === 'mouse') requestLock();
}

// ---------------- chat ----------------
let chatOpen = false;
function openChat() {
  if (G.mode === 'solo') { feed('(Chat is for multiplayer)'); return; }
  chatOpen = true;
  $('chat').classList.add('open');
  input.enabled = false;
  input.keys.clear();
  setTimeout(() => $('chat-input').focus(), 0);
}
function closeChat() {
  chatOpen = false;
  $('chat').classList.remove('open');
  input.enabled = true;
  $('chat-input').blur();
}
$('chat-input').addEventListener('blur', () => { if (chatOpen) setTimeout(() => { if (chatOpen && document.activeElement !== $('chat-input')) closeChat(); }, 120); });
$('chat-input').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const v = e.target.value.trim();
    if (v) net.send({ t: 'chat', msg: v });
    e.target.value = '';
    closeChat();
  } else if (e.key === 'Escape') { e.target.value = ''; closeChat(); }
});

// ---------------- actions ----------------
function toggleFlash() {
  if (!player.alive || player.escaped) return;
  if (player.battery <= 0) { audio.denied(); feed('Flashlight battery is dead! Find a battery.', '#ffd75e'); return; }
  player.flash = !player.flash;
  audio.click();
  vm.click();
}
function drink() {
  if (!player.alive || player.escaped) return;
  if (player.water <= 0) { audio.denied(); return; }
  player.water--;
  player.sanity = Math.min(100, player.sanity + 40);
  audio.drink();
  vm.drink();
  feed('*glug glug* You feel calmer.', '#bfe6ff');
}
function nearExit() {
  if (!G.map) return false;
  const e = G.map.exit;
  return Math.hypot(e.px - player.x, e.pz - player.z) < 2.7;
}
function useAction() {
  if (!player.alive || player.escaped) { nextSpectate(); return; }
  if (nearExit()) {
    if (G.exitOpen) net.send({ t: 'esc' });
    else { audio.denied(); feed(`The exit is locked. Need ${Math.max(0, G.need - G.fuses)} more fuse(s).`, '#ff8080'); }
  }
}

// ---------------- touch controls (phones + tablets) ----------------
function setupTouch() {
  const zone = $('stick-zone'), base = $('stick-base'), knob = $('stick-knob');
  const opt = { passive: false };
  let sid = null, ox = 0, oy = 0;
  const R = () => 55 * S.touchSize;
  const stickEnd = () => {
    sid = null; input.tmx = 0; input.tmy = 0; input.tRun = false;
    knob.style.transform = ''; base.classList.remove('active'); base.style.left = ''; base.style.top = '';
  };
  zone.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (sid !== null) return;
    const t = e.changedTouches[0];
    sid = t.identifier; ox = t.clientX; oy = t.clientY;
    const half = base.offsetWidth / 2 || 65, zr = zone.getBoundingClientRect();
    base.classList.add('active');
    base.style.left = (ox - zr.left - half) + 'px'; base.style.top = (oy - zr.top - half) + 'px';
  }, opt);
  zone.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier !== sid) continue;
      let dx = t.clientX - ox, dy = t.clientY - oy;
      const l = Math.hypot(dx, dy), r = R();
      if (l > r) { dx *= r / l; dy *= r / l; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      input.tmx = dx / r; input.tmy = dy / r;
      input.tRun = l > r * 1.6 || runHeld; // push the stick far = run
    }
  }, opt);
  const zEnd = (e) => { for (const t of e.changedTouches) if (t.identifier === sid) stickEnd(); };
  zone.addEventListener('touchend', zEnd); zone.addEventListener('touchcancel', zEnd);

  const look = $('look-zone');
  let lid = null, lx = 0, ly = 0;
  look.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (lid !== null) return;
    const t = e.changedTouches[0]; lid = t.identifier; lx = t.clientX; ly = t.clientY;
    if (!player.alive || player.escaped) nextSpectate();
  }, opt);
  look.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === lid) {
      input.addLook((t.clientX - lx) * 1.4, (t.clientY - ly) * 1.4);
      lx = t.clientX; ly = t.clientY;
    }
  }, opt);
  const lEnd = (e) => { for (const t of e.changedTouches) if (t.identifier === lid) lid = null; };
  look.addEventListener('touchend', lEnd); look.addEventListener('touchcancel', lEnd);

  let runHeld = false;
  for (const b of document.querySelectorAll('.tbtn')) {
    const act = b.dataset.act;
    b.addEventListener('touchstart', (e) => {
      e.preventDefault(); e.stopPropagation(); audio.init();
      if (act === 'run') { runHeld = true; input.tRun = true; b.classList.add('on'); }
      if (act === 'crouch') player.crouch = !player.crouch;
      if (act === 'flash') toggleFlash();
      if (act === 'use') useAction();
      if (act === 'drink') drink();
      if (act === 'chat') openChat();
      if (act === 'list') G.showList = !G.showList;
      if (act === 'menu') { stickEnd(); showPause(); }
    }, opt);
    const up = (e) => {
      e.preventDefault();
      if (act === 'run') { runHeld = false; input.tRun = false; b.classList.remove('on'); }
    };
    b.addEventListener('touchend', up, opt); b.addEventListener('touchcancel', up, opt);
  }
}
setupTouch();
function applyTouchSize() { document.documentElement.style.setProperty('--ts', String(S.touchSize || 1)); }
applyTouchSize();

// ---------------- controller: menus ----------------
// D-pad / left stick moves a yellow box between buttons, A presses, B goes back,
// left/right changes sliders + lists, LB/RB switch settings tabs.
let navEl = null, navDir = 0, navRep = 0;
function openPanel() {
  for (const id of ['settings', 'howto', 'pause', 'menu']) if (!$(id).classList.contains('hidden')) return $(id);
  return null;
}
function navList(root) {
  return [...root.querySelectorAll('button, input, select, .sw')].filter((el) => el.offsetParent !== null && !el.disabled);
}
function navMove(list, dir) {
  if (!navEl) return list[0];
  const a = navEl.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = 1e9;
  for (const el of list) {
    if (el === navEl) continue;
    const b = el.getBoundingClientRect();
    const dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
    const main = dir === 1 ? -dy : dir === 2 ? dy : dir === 3 ? -dx : dx;
    const cross = dir <= 2 ? Math.abs(dx) : Math.abs(dy);
    if (main <= 4) continue;
    const score = main + cross * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best || navEl;
}
function padMenus(dt, edges) {
  const cur = $('pad-cursor');
  const root = ctl === 'pad' ? openPanel() : null;
  if (!root || !input.pad) { cur.classList.add('hidden'); return; }
  const gp = input.pad, b = input.padPrev;
  const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
  const dir = b[12] || ay < -0.6 ? 1 : b[13] || ay > 0.6 ? 2 : b[14] || ax < -0.6 ? 3 : b[15] || ax > 0.6 ? 4 : 0;
  let step = false;
  if (dir !== navDir) { navDir = dir; navRep = 0.4; step = dir !== 0; }
  else if (dir) { navRep -= dt; if (navRep <= 0) { navRep = 0.1; step = true; } }
  const list = navList(root);
  if (!list.includes(navEl)) navEl = root.querySelector('button.big') || list.find((el) => el.tagName === 'BUTTON') || list[0] || null;
  if (step && navEl) {
    const isRange = navEl.type === 'range', isSel = navEl.tagName === 'SELECT';
    if ((dir === 3 || dir === 4) && (isRange || isSel)) {
      const d = dir === 4 ? 1 : -1;
      if (isRange) {
        const st = parseFloat(navEl.step) || 1;
        navEl.value = Math.min(parseFloat(navEl.max), Math.max(parseFloat(navEl.min), parseFloat(navEl.value) + d * st));
        navEl.dispatchEvent(new Event('input'));
      } else {
        navEl.selectedIndex = Math.min(navEl.options.length - 1, Math.max(0, navEl.selectedIndex + d));
        navEl.dispatchEvent(new Event('change'));
      }
    } else navEl = navMove(list, dir);
  }
  if (edges[0] && navEl) {
    if (navEl.tagName === 'INPUT' && navEl.type !== 'range') navEl.focus();
    else if (navEl.tagName === 'SELECT') { navEl.selectedIndex = (navEl.selectedIndex + 1) % navEl.options.length; navEl.dispatchEvent(new Event('change')); }
    else if (navEl.tagName !== 'INPUT') navEl.click();
  }
  if (edges[1] || edges[9]) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') document.activeElement.blur();
    else if (root.id === 'settings') $('btn-settings-close').click();
    else if (root.id === 'howto') $('btn-howto-close').click();
    else if (root.id === 'pause') $('btn-resume').click();
  }
  if ((edges[4] || edges[5]) && root.id === 'settings') {
    const tabs = [...root.querySelectorAll('.tab-btn')];
    const i = tabs.findIndex((t) => t.classList.contains('active'));
    const nt = tabs[(i + (edges[5] ? 1 : tabs.length - 1)) % tabs.length];
    if (nt) { nt.click(); navEl = nt; }
  }
  if (navEl && navEl.isConnected) {
    navEl.scrollIntoView({ block: 'nearest' });
    const r = navEl.getBoundingClientRect();
    cur.style.left = (r.left - 4) + 'px'; cur.style.top = (r.top - 4) + 'px';
    cur.style.width = (r.width + 8) + 'px'; cur.style.height = (r.height + 8) + 'px';
    cur.classList.remove('hidden');
  } else cur.classList.add('hidden');
}

// ---------------- start / leave ----------------
async function startGame(mode) {
  if (G.state !== 'menu') return;
  audio.init();
  if (ctl === 'touch' && isPhoneOrTablet) goFullscreen();
  if (mode === 'online' && !serverURL()) {
    $('menu-status').textContent = '❌ No server. Type a server address (like 192.168.1.5:3000) or play SOLO.';
    return;
  }
  show('menu', false);
  show('loading');
  G.state = 'loading';
  $('load-text').textContent = mode === 'solo' ? 'Noclipping out of reality...' : 'Connecting to the backrooms...';
  await new Promise((r) => setTimeout(r, 30)); // let the loading screen show
  try { prewarm(); } catch (e) { console.warn(e); }
  try {
    if (mode === 'online') await net.connect(serverURL());
    else net.startLocal(S.startLevel | 0, S.difficulty);
  } catch (e) {
    backToMenu(`❌ ${e.message}. Is the server running? (double-click start.bat / start.sh)`);
    return;
  }
  G.mode = mode;
  net.send({ t: 'join', name: S.name || 'Wanderer', color: S.color, room: S.room || 'LEVEL0', lvl: S.startLevel | 0, diff: S.difficulty });
  clearTimeout(G.joinTimer);
  G.joinTimer = setTimeout(() => { if (G.state !== 'playing') leaveGame('❌ The server did not answer.'); }, 9000);
}

function backToMenu(status = '') {
  G.state = 'menu';
  if (vr.presenting) vr.exit(); // menus are on the screen, not in the headset
  show('loading', false); show('hud', false); show('pause', false); show('click-to-play', false); show('touch', false); hideBig();
  G.showList = false;
  show('menu');
  if (status) $('menu-status').textContent = status;
  buildMenuWorld();
}

function leaveGame(status) {
  net.close();
  clearTimeout(G.joinTimer);
  for (const r of G.remotes.values()) r.dispose();
  G.remotes.clear(); G.infos.clear();
  clearEntities();
  if (document.pointerLockElement) document.exitPointerLock();
  player.flash = false;
  audio.setChase(0);
  bakeUniform.value = 1;
  closeChat();
  backToMenu(status);
}
net.onclose = () => { if (G.state === 'playing' || G.state === 'loading') leaveGame('⚠️ Lost connection to the server.'); };

function clearEntities() {
  for (const e of G.ents) { e.vis.dispose(); if (e.voice) e.voice.stop(); }
  G.ents = [];
}

// a slowly spinning view of a small level behind the main menu
function buildMenuWorld() {
  const lvl = S.startLevel | 0;
  const m = generateMap(4242, 10, 2, lvl);
  G.menuMap = m;
  G.map = null;
  tex = texFor(lvl);
  world.build(m, S, tex);
  applyLook(lvl);
  G.dustH = m.H;
  expo = look.exposure;
  captureEnv();
}

// ---------------- level loading ----------------
function loadLevel(msg) {
  $('load-text').textContent = 'Generating level...';
  const lvl = msg.lvl | 0;
  G.lvl = lvl; G.loop = msg.loop | 0;
  G.map = generateMap(msg.seed, msg.size, msg.need, lvl);
  G.round = msg.round; G.fuses = msg.fuses; G.need = msg.need; G.lives = msg.lives;
  G.exitOpen = msg.exitOpen; G.roundState = msg.state;
  clearEntities();
  tex = texFor(lvl);
  world.build(G.map, S, tex);
  applyLook(lvl);
  for (const it of msg.items) world.addItem(it);
  world.setExitOpen(G.exitOpen, true);
  world.setFuses(G.fuses, G.need);
  EntityVisual.ceil = G.map.H;
  G.dustH = G.map.H;
  expo = look.exposure;
  const L = levelOf(lvl);
  $('hud-level').textContent = `LEVEL ${L.num} · ${L.title}`;
  captureEnv();
  G.snaps = [];
  G.pendingPick.clear();
  G.levelStart = performance.now();
  G.spectate = -1;
  player.resetForLevel();
  player.spawn(msg.spawn.x, msg.spawn.z);
  player.yaw = openYaw(player.x, player.z); player.pitch = 0;
  vr.faceYaw(player.yaw);
}

// face the direction with the longest clear view (so you don't spawn staring at a wall)
function openYaw(x, z) {
  let best = 0, bestD = -1;
  const off = Math.random() * Math.PI * 2;
  for (let i = 0; i < 16; i++) {
    const a = off + (i * Math.PI) / 8;
    let d = 1;
    for (; d <= 18; d++) if (segBlocked(G.map, x, z, x - Math.sin(a) * d, z - Math.cos(a) * d)) break;
    if (d > bestD) { bestD = d; best = a; }
  }
  return best;
}

// ---------------- network handlers ----------------
net.on('welcome', (m) => {
  clearTimeout(G.joinTimer);
  G.id = m.id; G.room = m.room;
  G.infos.clear();
  for (const p of m.players) G.infos.set(p.id, p);
  loadLevel(m);
  G.state = 'playing';
  show('loading', false); show('hud'); show('hud-tr', S.showFps);
  G.diff = m.diff || 'normal';
  const dn = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD', nightmare: 'NIGHTMARE' }[G.diff] || '';
  $('hud-room').textContent = (G.mode === 'solo' ? 'SOLO' : `ROOM ${G.room} · ${location.host}`) + ` · ${dn}`;
  applyCtlUI();
  const L = levelOf(G.lvl);
  bigMsg(`LEVEL ${L.num}: ${L.title}`, L.sub + '\n' + (G.mode === 'solo' ? 'Find the fuses. Power the exit. Survive.' : `Room ${G.room} · ${m.players.length} wanderer(s) here`), 6);
});
net.on('full', () => leaveGame('❌ That room is full (8 players max). Try another room code.'));
net.on('level', (m) => {
  loadLevel(m);
  for (const info of G.infos.values()) { info.alive = true; info.escaped = false; }
  const L = levelOf(G.lvl);
  bigMsg(`LEVEL ${L.num}: ${L.title}`, `${L.sub}\n${G.loop > 0 ? `Lap ${G.loop + 1} · it's faster now... · ` : ''}Round ${m.round}`, 6);
});
net.on('pj', (m) => { G.infos.set(m.p.id, m.p); });
net.on('pl', (m) => {
  G.infos.delete(m.id);
  const r = G.remotes.get(m.id);
  if (r) { r.dispose(); G.remotes.delete(m.id); }
});
net.on('snap', (m) => {
  const ps = new Map();
  for (const a of m.ps) ps.set(a[0], a);
  G.snaps.push({ t: performance.now() / 1000, ps, en: m.en });
  if (G.snaps.length > 40) G.snaps.splice(0, G.snaps.length - 40);
});
net.on('take', (m) => {
  world.removeItem(m.id);
  G.pendingPick.delete(m.id);
  if (m.by === G.id) {
    if (m.type === 'fuse') audio.fuse();
    else audio.pickup();
    if (m.type === 'water') { player.water = Math.min(3, player.water + 1); feed(`Picked up ALMOND WATER (${keyName('drink')} to drink)`, '#bfe6ff'); }
    if (m.type === 'battery') { player.battery = Math.min(100, player.battery + 55); feed('Flashlight recharged!', '#ffd75e'); }
  } else if (m.type === 'fuse') audio.pickup();
});
net.on('item', (m) => { if (G.state === 'playing') world.addItem(m.item); });
net.on('team', (m) => { G.fuses = m.fuses; G.need = m.need; G.lives = m.lives; world.setFuses(G.fuses, G.need); });
net.on('exit', () => {
  G.exitOpen = true;
  world.setExitOpen(true);
  audio.exitOpen();
  bigMsg('THE EXIT IS POWERED', 'Follow the SIGNAL to the green EXIT sign!', 5);
});
net.on('caught', (m) => {
  G.lives = m.lives;
  const info = G.infos.get(m.id); if (info) info.alive = false;
  if (m.id === G.id) {
    player.alive = false; player.flash = false;
    G.deathT = 0;
    G.respawnAt = m.respawn > 0 ? performance.now() / 1000 + m.respawn : 0;
    audio.death();
    jumpscare();
    player.shake = 1.5;
    const show = () => { if (!player.alive) bigMsg('YOU WERE TAKEN', m.respawn > 0 ? `Team lives left: ${m.lives}` : 'No lives left... spectating', m.respawn > 0 ? m.respawn - (G.scared ? 1 : 0) : 6); };
    if (G.scared) setTimeout(show, 1000); else show();
  }
});
net.on('respawn', (m) => {
  const info = G.infos.get(m.id); if (info) info.alive = true;
  if (m.id === G.id) {
    player.spawn(m.x, m.z);
    G.scared = false;
    player.yaw = openYaw(m.x, m.z); player.pitch = 0;
    vr.faceYaw(player.yaw);
    hideBig();
    feed('You wake up back where you started...', '#d8c27a');
  }
});
net.on('esc', (m) => {
  const info = G.infos.get(m.id); if (info) info.escaped = true;
  if (m.id === G.id) {
    player.escaped = true; player.flash = false;
    audio.fuse();
    bigMsg('YOU ESCAPED!', `Spectating your team... (${keyName('next')} to switch)`, 6);
  }
});
net.on('round', (m) => {
  G.roundState = m.result;
  const nl = levelOf(m.nextLvl ?? G.lvl);
  if (m.result === 'won') bigMsg('LEVEL CLEARED', `Going deeper... LEVEL ${nl.num}: ${nl.title} in ${m.next} seconds`, m.next);
  else bigMsg('THE BACKROOMS WIN', `Out of lives. Trying LEVEL ${nl.num} again in ${m.next} seconds...`, m.next);
});
net.on('spot', (m) => {
  if (m.id === G.id) {
    if (player.alive) { audio.stinger(1); player.shake = Math.max(player.shake, 0.8); }
  } else {
    const e = G.ents[m.e];
    if (e && e.vis.x !== null && Math.hypot(e.vis.x - player.x, e.vis.z - player.z) < 22) audio.stinger(0.4);
  }
});
net.on('chat', (m) => { chatLine(m.name, m.color, m.msg); audio.blip(); });
net.on('sys', (m) => { feed(m.msg); });
net.on('pong', (m) => { G.ping = Math.round(performance.now() - m.ts); });

// ---------------- jumpscare: it lunges at your face when it gets you ----------------
const scare = { m: null, t: -1 };
function jumpscare() {
  G.scared = !!S.jumpscares;
  if (!S.jumpscares) return;
  if (!scare.m) {
    scare.m = new Monster(); scare.m.group.rotation.y = Math.PI; camera.add(scare.m.group);
    // a light right in its face so you SEE it (wet skin, teeth...)
    scare.light = new THREE.PointLight(0xffd8c8, 0, 3, 2);
    camera.add(scare.light); scare.light.position.set(0.18, -0.12, -0.12);
  }
  scare.light.intensity = 2.4;
  scare.t = 0;
  scare.m.group.visible = true;
  audio.stinger(1.4);
  player.shake = 2.2;
}
function updateScare(dt, t) {
  if (!scare.m || scare.t < 0) return;
  scare.t += dt;
  const g = scare.m.group;
  if (scare.t > 1.0) { scare.t = -1; g.visible = false; scare.light.intensity = 0; return; }
  scare.light.intensity = 2.4 * (1 - Math.max(0, scare.t - 0.75) / 0.25);
  scare.m.pose({ t, dt, speed: 0.6, phase: t * 9, mode: 1, jitter: true, scream: 1 });
  scare.m.far.value.setRGB(0.32, 0.16, 0.14);
  // put its face right in front of yours, then lunge
  g.position.set(0, 0, 0);
  g.updateMatrixWorld(true);
  const hp = scare.m.b.head.getWorldPosition(tmpV);
  camera.worldToLocal(hp);
  const lunge = 1 - Math.pow(1 - Math.min(1, scare.t / 0.2), 3);
  const z = -1.5 + lunge * 1.02, j = scare.t < 0.85 ? 0.025 : 0;
  g.position.set(-hp.x + (Math.random() - 0.5) * j, -hp.y - 0.13 + (Math.random() - 0.5) * j, z - hp.z);
  post.distort = Math.max(post.distort, 0.55);
}

// ---------------- snapshot interpolation ----------------
function lerpAngle(a, b, k) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
function sample(renderT) {
  const s = G.snaps;
  if (!s.length) return null;
  if (renderT <= s[0].t) return { a: s[0], b: s[0], k: 0 };
  for (let i = s.length - 1; i >= 0; i--) {
    if (s[i].t <= renderT) {
      const a = s[i], b = s[i + 1] || s[i];
      const k = b === a ? 0 : Math.min(1, (renderT - a.t) / (b.t - a.t));
      return { a, b, k };
    }
  }
  return null;
}

function updateActors(dt, t) {
  const smp = sample(performance.now() / 1000 - 0.11);
  if (!smp) return;
  const { a, b, k } = smp;
  const seen = new Set();
  for (const [id, pb] of b.ps) {
    if (id === G.id) continue;
    seen.add(id);
    const pa = a.ps.get(id) || pb;
    let r = G.remotes.get(id);
    if (!r) {
      const info = G.infos.get(id) || { id, name: '???', color: '#cccccc' };
      r = new RemotePlayer(info, scene);
      G.remotes.set(id, r);
    }
    r.setState(pa[1] + (pb[1] - pa[1]) * k, pa[2] + (pb[2] - pa[2]) * k, pa[3] + (pb[3] - pa[3]) * k,
      lerpAngle(pa[4], pb[4], k), pa[5] + (pb[5] - pa[5]) * k, pb[6]);
    const moved = r.update(dt, world, camWorld);
    if (r.alive && !r.escaped) {
      r.stepAcc += moved;
      const stride = (r.flags & 4) ? 1.05 : (r.flags & 2) ? 0.6 : 0.78;
      if (r.stepAcc > stride) {
        r.stepAcc = 0;
        if (Math.hypot(r.x - player.x, r.z - player.z) < 25) audio.footstepAt(r.x, 0.1, r.z, (r.flags & 4) ? 0.5 : (r.flags & 2) ? 0.1 : 0.3);
      }
    }
  }
  for (const [id, r] of G.remotes) if (!seen.has(id)) r.group.visible = false;

  // entities
  const en = b.en;
  while (G.ents.length > en.length) { const e = G.ents.pop(); e.vis.dispose(); if (e.voice) e.voice.stop(); }
  while (G.ents.length < en.length) {
    const vis = new EntityVisual(scene);
    G.ents.push({ vis, voice: audio.entityVoice(), mode: -1 });
  }
  for (let i = 0; i < en.length; i++) {
    const eb = en[i], ea = a.en[i] || eb;
    const e = G.ents[i];
    const x = ea[0] + (eb[0] - ea[0]) * k, z = ea[1] + (eb[1] - ea[1]) * k;
    const yaw = lerpAngle(ea[2], eb[2], k);
    const mode = eb[3];
    const moved = e.vis.update(dt, x, z, yaw, mode, t, S.screenShake);
    if (!e.voice && audio.ctx) e.voice = audio.entityVoice();
    if (e.voice) {
      e.voice.setPos(x, 1.8, z);
      if (e.mode !== mode) e.voice.setMode(mode);
    }
    e.mode = mode;
    if (mode !== 3) {
      e.vis.stepAcc += moved;
      if (e.vis.stepAcc > 1.35) { e.vis.stepAcc = 0; audio.thudAt(x, 0, z, mode === 1 ? 0.9 : 0.45); }
    }
  }
}

function nextSpectate() {
  const alive = [...G.remotes.values()].filter((r) => r.alive && !r.escaped);
  if (!alive.length) return;
  const i = alive.findIndex((r) => r.id === G.spectate);
  G.spectate = alive[(i + 1) % alive.length].id;
}

// ---------------- main game update ----------------
const tmpV = new THREE.Vector3(), tmpD = new THREE.Vector3();
let hudT = 0;
function updateGame(dt, t) {
  const now = performance.now() / 1000;
  // ---- keys ----
  if (!chatOpen) {
    if (input.hit('KeyF')) toggleFlash();
    if (input.hit('KeyQ')) drink();
    if (input.hit('KeyE')) useAction();
    if ((input.hit('KeyT') || input.hit('Enter')) && G.mode !== 'solo') openChat();
    if (input.hit('Space') && (!player.alive || player.escaped)) nextSpectate();
    show('playerlist', input.down('Tab') || !!G.showList);
  }
  // ---- VR: real walking, stick turning, controller buttons ----
  const inVR = vr.presenting;
  player.vr = inVR;
  if (inVR) {
    const canMove = player.alive && !player.escaped && !chatOpen;
    const moveYaw = vr.update(dt, player, G.map, input, collideAll, canMove);
    if (canMove) player.yaw = moveYaw;
    for (const ev of vr.events) {
      if (ev === 'flash') toggleFlash();
      else if (ev === 'use') useAction();
      else if (ev === 'crouch' && player.alive) { player.crouch = !player.crouch; audio.click(); }
      else if (ev === 'drink') drink();
      else if (ev === 'exit') vr.exit();
    }
  }
  player.update(dt, input, G.map, settings, audio);
  if (inVR && player.alive && !player.escaped) vr.afterMove(player);

  // ---- remote players + entities ----
  updateActors(dt, t);

  // nearest (visible) entity
  let entD = 999, nearestChase = 999;
  for (const e of G.ents) {
    if (e.mode === 3 || e.vis.x === null) continue;
    const d = Math.hypot(e.vis.x - player.x, e.vis.z - player.z);
    if (d < entD) entD = d;
    if (e.mode === 1 && d < nearestChase) nearestChase = d;
  }
  if (!player.alive || player.escaped) { entD = 999; nearestChase = 999; }

  // ---- sanity ----
  const light = world.lightAt(player.x, player.z) + world.flickerAt(player.x, player.z) * 0.6;
  let friends = false;
  for (const r of G.remotes.values()) if (r.alive && !r.escaped && Math.hypot(r.x - player.x, r.z - player.z) < 7) friends = true;
  player.updateSanity(dt, light, entD, friends);
  // camcorder auto-exposure: dark = brighter + noisier, bright = dimmer
  let eT = look.exposure;
  if (S.autoExposure) {
    const seen = light * bakeUniform.value + (player.flash && player.alive ? 0.55 : 0);
    eT *= Math.max(0.85, Math.min(1.75, 0.8 / (0.28 + seen)));
  }
  expo += (eT - expo) * Math.min(1, dt * 0.7);

  // ---- send my state ----
  G.sendT -= dt;
  if (G.sendT <= 0) {
    G.sendT = 0.05;
    net.send({ t: 's', x: r2(player.x), y: 0, z: r2(player.z), yw: r2(player.yaw), pt: r2(player.pitch), f: player.flags, l: r2(light), san: Math.round(player.sanity) });
  }
  // ---- item pickup (auto) ----
  let prompt = '';
  if (player.alive && !player.escaped) {
    for (const [id, mesh] of world.items) {
      const it = mesh.userData.item;
      const d = Math.hypot(it.x - player.x, it.z - player.z);
      if (d > 1.4) continue;
      if (it.type === 'water' && player.water >= 3) { prompt = `Almond water — pockets full (drink with ${keyName('drink')})`; continue; }
      if (it.type === 'battery' && player.battery > 92) { prompt = 'Battery — flashlight already full'; continue; }
      const last = G.pendingPick.get(id) || 0;
      if (now - last > 0.5) { G.pendingPick.set(id, now); net.send({ t: 'pick', id }); }
    }
    if (nearExit()) prompt = G.exitOpen ? `<span class="ok">[${keyName('use')}] ESCAPE THE BACKROOMS</span>` : `<span class="no">EXIT LOCKED — ${Math.max(0, G.need - G.fuses)} more fuse(s) needed</span>`;
  }

  G.pingT -= dt;
  if (G.pingT <= 0 && G.mode === 'online') { G.pingT = 2; net.send({ t: 'ping', ts: performance.now() }); }

  // ---- camera ----
  // (in VR your real head is the camera: we only move the play space around)
  if (player.alive && !player.escaped) {
    if (!inVR) player.applyCamera(camera, settings, t);
  } else if (!player.alive && !player.escaped && G.respawnAt > 0) {
    // death cam: slump to the floor
    G.deathT += dt;
    const k = Math.min(1, Math.max(0, G.deathT - (G.scared ? 0.95 : 0)) / 1.2);
    if (!inVR) {
      camera.position.set(player.x, 1.6 - 1.3 * k, player.z);
      camera.rotation.set(player.pitch * (1 - k) - 0.3 * k, player.yaw, 1.2 * k, 'YXZ');
    }
    const left = Math.max(0, Math.ceil(G.respawnAt - now));
    prompt = `Respawning in ${left}...`;
  } else {
    // spectate a teammate
    const alive = [...G.remotes.values()].filter((r) => r.alive && !r.escaped);
    let r = G.remotes.get(G.spectate);
    if (!r || !r.alive || r.escaped) { r = alive[0]; G.spectate = r ? r.id : -1; }
    if (r) {
      if (inVR) vr.placeAt(r.x, r.z);
      else {
        camera.position.set(r.x, r.y + ((r.flags & 2) ? 1.05 : 1.62), r.z);
        camera.rotation.set(r.pitch, r.yaw, 0, 'YXZ');
      }
      r.group.visible = false;
      prompt = `Spectating <b style="color:${r.color.getStyle()}">${escapeHtml(r.name)}</b> · ${keyName('next')} = next`;
    } else if (G.map) {
      const e = G.map.exit;
      if (!inVR) {
        camera.position.set(e.px + Math.sin(t * 0.2) * 3, 2.2, e.pz + Math.cos(t * 0.2) * 3);
        camera.lookAt(e.px, 1.2, e.pz);
      }
      prompt = player.escaped ? 'You escaped! Waiting for the next level...' : 'Waiting for the next level...';
    }
  }
  if (G.roundState !== 'playing') prompt = '';
  camera.updateMatrixWorld();
  camera.getWorldPosition(camWorld);

  // ---- flashlights ----
  let fi = 0;
  if (player.flash && player.alive && !player.escaped) {
    fi = 10;
    if (player.battery < 15 && Math.random() < 0.12) fi *= 0.15;
  }
  flash.intensity = fi;
  // ---- your hand + flashlight (the light comes out of the lens in your hand) ----
  {
    const me = G.infos.get(G.id);
    if (me) { vm.setLook(me.name, G.id, me.color); vr.setLook(me.name, G.id, me.color); }
    vm.update({
      dt, t, yaw: player.yaw, pitch: player.pitch, bob: player.bobPhase, bobAmt: player.bobAmt * (S.headBob ? 1 : 0.4),
      sprint: player.sprinting, crouch: player.isCrouching, flash: fi > 0, flashK: fi / 10,
      show: !inVR && player.alive && !player.escaped, far: world.farAt(player.x, player.z, tmpC),
    });
    if (!inVR) { vm.lensPose(tmpV, tmpD); flash.position.copy(tmpV); flash.target.position.copy(tmpV).addScaledVector(tmpD, 5); }
    vr.setFar(world.farAt(player.x, player.z, tmpC));
  }
  if (remoteSpots.length) {
    const cands = [...G.remotes.values()].filter((r) => r.flashOn && r.group.visible)
      .map((r) => [Math.hypot(r.x - camWorld.x, r.z - camWorld.z), r]).sort((p, q) => p[0] - q[0]);
    for (let i = 0; i < remoteSpots.length; i++) {
      const s = remoteSpots[i];
      const c = cands[i];
      if (!c || c[0] > S.viewDist) { s.intensity = 0; continue; }
      const r = c[1];
      // the light comes out of the flashlight in their hand
      r.torchRay(tmpV, tmpD);
      s.position.copy(tmpV);
      s.target.position.copy(tmpV).addScaledVector(tmpD, 5);
      s.intensity = 8;
    }
  }

  // ---- horror effects ----
  const danger = entD < 18 ? 1 - entD / 18 : 0;
  const lowSan = Math.max(0, 1 - player.sanity / 40);
  G.flickT -= dt;
  if (G.flickT <= 0) {
    G.flickT = S.reduceFlicker ? 0.5 : 0.08;
    if (entD < 13) {
      const strength = 1 - entD / 13;
      if (S.reduceFlicker) bakeUniform.value = 1 - strength * 0.45;
      else bakeUniform.value = Math.random() < 0.15 + strength * 0.35 ? 0.12 + Math.random() * 0.4 : 1 - strength * 0.25;
    } else bakeUniform.value += (1 - bakeUniform.value) * 0.5;
  }
  const deadK = (!player.alive && !player.escaped && scare.t < 0) ? 1 : 0;
  post.distort += (Math.min(1, danger * 0.9 + lowSan * 0.6 + G.hallu) - post.distort) * Math.min(1, dt * 4);
  post.dead += (deadK * 0.85 - post.dead) * Math.min(1, dt * 2);
  $('vignette').style.opacity = Math.min(1, danger * 0.9 + lowSan * 0.5 + deadK * 0.6).toFixed(2);
  if (inVR) { vr.updateFx(dt, Math.min(1, danger * 0.9 + lowSan * 0.5), post.dead); vr.setLensOn(fi > 0); }
  updateScare(dt, t);

  // sanity tricks
  if (player.alive && !player.escaped && player.sanity < 35) {
    G.whisperT -= dt;
    if (G.whisperT <= 0) { G.whisperT = 6 + Math.random() * 9; audio.whisper(); }
  }
  G.hallu = Math.max(0, G.hallu - dt * 2);
  if (!G.fake) { G.fake = new EntityVisual(scene); G.fake.group.visible = false; G.fakeT = 0; }
  G.fakeT -= dt;
  if (G.fakeT <= 0) G.fake.group.visible = false;
  if (player.alive && !player.escaped && player.sanity < 20) {
    G.halluT -= dt;
    if (G.halluT <= 0) {
      G.halluT = 9 + Math.random() * 12;
      const ang = player.yaw + (Math.random() - 0.5) * 0.9;
      const dist = 8 + Math.random() * 6;
      const fx = player.x - Math.sin(ang) * dist, fz = player.z - Math.cos(ang) * dist;
      if (fx > 1 && fz > 1 && fx < G.map.w * CELL - 1 && fz < G.map.h * CELL - 1 && !segBlocked(G.map, player.x, player.z, fx, fz)) {
        G.fake.update(0, fx, fz, Math.atan2(player.x - fx, player.z - fz), 0, t, false);
        G.fake.group.visible = true;
        G.fakeT = 0.3;
        G.hallu = 0.8;
        audio.whisper();
      }
    }
  }

  // ---- audio ----
  audio.updateListener(camera);
  audio.setHum(Math.min(1, light) * bakeUniform.value);
  audio.setChase(nearestChase < 30 ? 1 - nearestChase / 30 : 0);
  audio.heartbeat(dt, danger);
  audio.updateAmbience(dt, player.x, player.z);

  // ---- world ----
  world.update(dt, camWorld, S);
  updateDust(dt, t);

  // ---- HUD (10x per second) ----
  hudT -= dt;
  if (hudT <= 0) { hudT = 0.1; updateHUD(prompt, now); }
  if (inVR) vr.tick(dt, vrHudData);
  input.endFrame();
}
// what the little screen on your VR wrist shows
function vrHudData() {
  return {
    level: $('hud-level').textContent, fuses: `${Math.min(G.fuses, G.need)}/${G.need}`, lives: G.lives,
    signal: G.sigBars || 0, battery: player.battery / 100, sanity: player.sanity / 100, stamina: player.stamina,
    water: player.water, obj: $('hud-obj').textContent,
  };
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

let lastPrompt = null;
function updateHUD(prompt, now) {
  $('hud-round').textContent = G.round > 1 ? `· ROUND ${G.round}` : '';
  $('hud-fuses').textContent = `${Math.min(G.fuses, G.need)}/${G.need}`;
  $('hud-lives').textContent = '♥'.repeat(Math.min(G.lives, 12)) || '0';
  let obj;
  if (player.escaped) obj = 'You escaped! 🎉';
  else if (!player.alive) obj = '...';
  else if (G.exitOpen) obj = 'The EXIT is open — find it and escape!';
  else obj = `Find ${G.need - Math.min(G.fuses, G.need)} more FUSE${G.need - G.fuses === 1 ? '' : 'S'} to power the exit`;
  $('hud-obj').textContent = obj;
  // signal meter
  let target = null, best = 1e9;
  if (G.exitOpen && G.map) { target = G.map.exit; best = Math.hypot(target.px - player.x, target.pz - player.z); }
  else for (const mesh of world.items.values()) {
    const it = mesh.userData.item;
    if (it.type !== 'fuse') continue;
    const d = Math.hypot(it.x - player.x, it.z - player.z);
    if (d < best) best = d;
  }
  const bars = best < 8 ? 5 : best < 16 ? 4 : best < 26 ? 3 : best < 40 ? 2 : best < 60 ? 1 : 0;
  G.sigBars = bars;
  $('hud-signal').textContent = '▮'.repeat(bars) + '▯'.repeat(5 - bars);
  G.signalT -= 0.1;
  if (bars >= 4 && G.signalT <= 0 && player.alive && !player.escaped) { G.signalT = bars === 5 ? 0.8 : 1.6; audio.blip(); }

  const setBar = (id, v) => { const el = $(id); el.style.width = (Math.max(0, Math.min(1, v)) * 100).toFixed(1) + '%'; el.classList.toggle('low', v < 0.2); };
  setBar('bar-stam', player.stamina);
  setBar('bar-san', player.sanity / 100);
  setBar('bar-bat', player.battery / 100);
  $('hud-water').textContent = player.water;
  if (prompt !== lastPrompt) { $('prompt').innerHTML = prompt; lastPrompt = prompt; vr.setPrompt(prompt); }
  if (S.showFps) {
    $('hud-fps').textContent = `${lastFps} FPS · ${Math.round(curScale * 100)}% res${G.mode === 'online' ? ` · ${G.ping} ms` : ''}`;
  }
  const sec = Math.floor((performance.now() - G.levelStart) / 1000);
  const hh = String(Math.floor(sec / 3600)).padStart(2, '0'), mm = String(Math.floor(sec / 60) % 60).padStart(2, '0'), ss = String(sec % 60).padStart(2, '0');
  $('rec-time').textContent = `${hh}:${mm}:${ss}`;
  if (ctl === 'touch') {
    document.querySelector('.tbtn[data-act="flash"]').classList.toggle('on', player.flash);
    document.querySelector('.tbtn[data-act="crouch"]').classList.toggle('on', player.crouch);
    document.querySelector('.tbtn[data-act="list"]').classList.toggle('on', !!G.showList);
  }
  if (input.down('Tab') || G.showList) {
    const pl = $('playerlist');
    let html = `<h3>WANDERERS · ${escapeHtml(G.room)}</h3>`;
    for (const info of G.infos.values()) {
      const r = G.remotes.get(info.id);
      let status = 'alive';
      if (info.id === G.id) status = player.escaped ? 'ESCAPED' : player.alive ? 'alive (you)' : 'taken';
      else if (r) status = r.escaped ? 'ESCAPED' : r.alive ? 'alive' : 'taken';
      html += `<div class="pl"><span style="color:${escapeHtml(info.color)}">■ ${escapeHtml(info.name)}</span><span>${status}</span></div>`;
    }
    pl.innerHTML = html;
  }
}
document.addEventListener('mousedown', (e) => { if (G.state === 'playing' && (input.locked || (G.noLock && e.target === renderer.domElement)) && (!player.alive || player.escaped)) nextSpectate(); });

// ---------------- menu backdrop ----------------
function updateMenu(dt, t) {
  const m = G.menuMap;
  if (!m) return;
  const cx = (m.spawn.x + 0.5) * CELL, cz = (m.spawn.y + 0.5) * CELL;
  if (vr.presenting) {
    // in the headset while the game loads: stand in the menu room
    vr.placeAt(cx, cz);
    vr.message('LOADING...', $('load-text').textContent, 0.3);
    vr.updateFx(dt, 0, 0);
    vr.tick(dt, null);
  } else {
    camera.position.set(cx, 1.6 + Math.sin(t * 0.8) * 0.03, cz);
    camera.rotation.set(Math.sin(t * 0.13) * 0.06, t * 0.08, 0, 'YXZ');
  }
  camera.updateMatrixWorld();
  camera.getWorldPosition(camWorld);
  flash.intensity = 0;
  vm.update({ dt, t, show: false });
  bakeUniform.value = 1;
  expo += (look.exposure - expo) * Math.min(1, dt);
  world.update(dt, camWorld, S);
  updateDust(dt, t);
  audio.updateListener(camera);
  audio.setHum(0.6);
  input.endFrame();
}

// ---------------- the loop ----------------
let lastT = performance.now(), lastFrame = 0, fpsFrames = 0, fpsTime = 0, upCool = 0;
function frame(nowMs) {
  const inVR = renderer.xr.isPresenting;
  if (!inVR && S.fpsCap > 0 && nowMs - lastFrame < 1000 / S.fpsCap - 1) return;
  lastFrame = nowMs;
  const dt = Math.min(0.1, Math.max(0, (nowMs - lastT) / 1000));
  lastT = nowMs;
  const t = nowMs / 1000;
  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 1) {
    lastFps = Math.round(fpsFrames / fpsTime);
    fpsFrames = 0; fpsTime = 0;
    upCool -= 1;
    if (S.dynamicRes && G.state === 'playing' && !inVR) {
      if (lastFps < S.targetFps - 4 && curScale > 0.35) { curScale = Math.max(0.35, curScale - 0.1); resize(); upCool = 3; }
      else if (lastFps >= S.targetFps - 1 && curScale < S.renderScale && upCool <= 0) { curScale = Math.min(S.renderScale, curScale + 0.05); resize(); }
    }
  }
  // controller + "is a menu open?" (menus block game input)
  const pad = input.pollPad();
  if (pad.active && ctl !== 'pad' && !inVR) setCtl('pad');
  const menuOpen = anyPanel();
  input.blocked = menuOpen || (G.state === 'playing' && ctl === 'mouse' && !input.locked && !G.noLock);
  padMenus(dt, pad.edges);
  if (G.state === 'playing' && !menuOpen && !chatOpen && pad.edges[9]) showPause();
  if (G.state === 'playing' && G.map) updateGame(dt, t);
  else updateMenu(dt, t);
  renderer.info.reset();
  renderer.toneMappingExposure = expo;
  if (inVR) {
    // VR: straight to the headset (screen effects like VHS can't work in stereo 3D)
    renderer.render(scene, camera);
    return;
  }
  post.gain = expo / look.exposure;
  updateOSD(nowMs);
  post.render(dt);
}

// ---------------- boot ----------------
try { createRenderer(); } catch (e) {
  show('menu', false);
  $('err').classList.remove('hidden');
  $('err').textContent = '😢 This device or browser can\'t run 3D graphics (WebGL). Update your browser, or turn on hardware acceleration in its settings.';
  throw e;
}
applyView();
setRemoteSpots(S.remoteLights);
dust.visible = S.particles;
buildLevelSelect();
applyCamUI();
buildMenuWorld();
setupVRButtons();
window.__game = { G, player, world, settings, scene, camera, rig, vr, vm, scare, jumpscare, get renderer() { return renderer; }, net, startGame };
