// =============================================================
//  settings.js — Quality + Optimization settings, presets, UI
// =============================================================

const KEY = 'backrooms_lost_signal_settings_v1';

// the settings that presets control
export const PRESETS = {
  potato: {
    renderScale: 0.5, dynamicRes: true, targetFps: 30, antialias: false, shadows: 'off', dynLights: 0, texQuality: 256,
    anisotropy: 1, normalMaps: false, lighting: 'fast', viewDist: 26, bloom: false, vhs: 1, particles: false,
    remoteLights: 0, spatialAudio: 'simple', fpsCap: 30, props: false,
  },
  low: {
    renderScale: 0.75, dynamicRes: true, targetFps: 45, antialias: false, shadows: 'off', dynLights: 1, texQuality: 256,
    anisotropy: 2, normalMaps: false, lighting: 'fast', viewDist: 38, bloom: false, vhs: 2, particles: false,
    remoteLights: 0, spatialAudio: 'simple', fpsCap: 60, props: true,
  },
  medium: {
    renderScale: 1, dynamicRes: true, targetFps: 55, antialias: true, shadows: 'off', dynLights: 3, texQuality: 512,
    anisotropy: 4, normalMaps: true, lighting: 'realistic', viewDist: 55, bloom: true, vhs: 2, particles: true,
    remoteLights: 1, spatialAudio: 'hrtf', fpsCap: 0, props: true,
  },
  high: {
    renderScale: 1, dynamicRes: false, targetFps: 60, antialias: true, shadows: 'low', dynLights: 6, texQuality: 1024,
    anisotropy: 8, normalMaps: true, lighting: 'realistic', viewDist: 80, bloom: true, vhs: 2, particles: true,
    remoteLights: 2, spatialAudio: 'hrtf', fpsCap: 0, props: true,
  },
  ultra: {
    renderScale: 1.25, dynamicRes: false, targetFps: 60, antialias: true, shadows: 'high', dynLights: 10, texQuality: 1024,
    anisotropy: 16, normalMaps: true, lighting: 'realistic', viewDist: 110, bloom: true, vhs: 2, particles: true,
    remoteLights: 3, spatialAudio: 'hrtf', fpsCap: 0, props: true,
  },
};

export const DEFAULTS = {
  preset: 'medium',
  ...PRESETS.medium,
  showFps: true,
  // camera look (not part of presets)
  autoExposure: true, osd: true, aspect43: false, camSway: true,
  startLevel: 0, difficulty: 'normal', jumpscares: true,
  // controls & comfort
  sensitivity: 1, invertY: false, fov: 75, headBob: true, reduceFlicker: false, screenShake: true, touchSize: 1,
  // VR headsets
  vrMode: false, vrTurn: 'snap', vrSnap: 30, vrTurnSpeed: 120, vrComfort: true, vrMoveDir: 'head',
  vrPerf: true, vrSeated: false, vrHand: 'right',
  // audio
  volMaster: 0.8, volAmbience: 0.7, volSfx: 0.9,
  // player
  name: '', color: '#4fa3ff', room: 'LEVEL0', server: '',
};

const fmtScale = (v) => `${Math.round(v * 100)}%`;
const fmtM = (v) => `${v} m`;

// UI description: tab, key, type, label, info
export const SCHEMA = [
  // ------------ QUALITY ------------
  { tab: 'quality', key: 'texQuality', type: 'select', label: 'Texture Quality', options: [[256, 'Low (256)'], [512, 'Medium (512)'], [1024, 'High (1024)']], info: 'Sharper walls, carpet and ceiling. Uses more video memory.' },
  { tab: 'quality', key: 'lighting', type: 'select', label: 'Lighting', options: [['fast', 'Fast (baked)'], ['realistic', 'Hyper-Realistic (per-pixel)']], info: 'Hyper-Realistic = real light pools from every ceiling light, wet shiny floors, reflections, and flickers that really go dark.' },
  { tab: 'quality', key: 'normalMaps', type: 'toggle', label: 'Surface Detail (bumps)', info: 'Bumpy carpet + wallpaper when light hits it.' },
  { tab: 'quality', key: 'shadows', type: 'select', label: 'Flashlight Shadows', options: [['off', 'Off'], ['low', 'Low'], ['high', 'High (soft)']], info: 'Real shadows from your flashlight. Looks scary, costs a lot.' },
  { tab: 'quality', key: 'bloom', type: 'toggle', label: 'Bloom (light glow)', info: 'Ceiling lights + items glow.' },
  { tab: 'quality', key: 'vhs', type: 'select', label: 'VHS Tape Effect', options: [[0, 'Off'], [1, 'Light'], [2, 'Full'], [3, 'Heavy (worn tape)']], info: 'Found-footage camcorder look: color bleed, smeary trails, tracking lines, tape noise, warped edges.' },
  { tab: 'quality', key: 'osd', type: 'toggle', label: 'Camcorder Date + Time', info: 'The old-school date stamp in the corner (needs the VHS effect).' },
  { tab: 'quality', key: 'aspect43', type: 'toggle', label: '4:3 Old TV Screen', info: 'Black bars on the sides, like a 90s tape on an old TV.' },
  { tab: 'quality', key: 'autoExposure', type: 'toggle', label: 'Camera Auto-Exposure', info: 'Like a real camcorder: dark rooms slowly brighten up (with more noise), bright rooms dim down.' },
  { tab: 'quality', key: 'antialias', type: 'toggle', label: 'Anti-Aliasing (MSAA)', info: 'Smooth jagged edges.' },
  { tab: 'quality', key: 'anisotropy', type: 'select', label: 'Texture Filtering', options: [[1, 'Off'], [2, '2x'], [4, '4x'], [8, '8x'], [16, '16x']], info: 'Keeps the floor sharp far away.' },
  { tab: 'quality', key: 'particles', type: 'toggle', label: 'Dust Particles', info: 'Floating dust in the air.' },
  { tab: 'quality', key: 'props', type: 'toggle', label: 'Props & Clutter', info: 'Parked cars, office chairs, boxes, drums, pool chairs... (you bump into them). Turn off for more FPS.' },
  { tab: 'quality', key: 'remoteLights', type: 'range', min: 0, max: 3, step: 1, label: 'Teammate Flashlights (real lights)', info: 'How many friends\' flashlights actually light up the walls.' },
  // ------------ OPTIMIZATION ------------
  { tab: 'perf', key: 'renderScale', type: 'range', min: 0.35, max: 1.5, step: 0.05, fmt: fmtScale, label: 'Render Resolution', info: 'Lower = way more FPS. Above 100% = super-sampling.' },
  { tab: 'perf', key: 'dynamicRes', type: 'toggle', label: 'Dynamic Resolution', info: 'Automatically lowers resolution when FPS drops.' },
  { tab: 'perf', key: 'targetFps', type: 'range', min: 25, max: 120, step: 5, label: 'Dynamic Res Target FPS' },
  { tab: 'perf', key: 'fpsCap', type: 'select', label: 'FPS Limit', options: [[0, 'Unlimited (VSync)'], [30, '30'], [60, '60'], [90, '90'], [144, '144']], info: 'Capping FPS saves battery and stops overheating.' },
  { tab: 'perf', key: 'viewDist', type: 'range', min: 18, max: 140, step: 2, fmt: fmtM, label: 'View Distance', info: 'Far areas are hidden in fog and not drawn at all.' },
  { tab: 'perf', key: 'dynLights', type: 'range', min: 0, max: 12, step: 1, label: 'Dynamic Lights', info: 'Flickering lights that really light the room. Every light costs GPU time.' },
  { tab: 'perf', key: 'spatialAudio', type: 'select', label: '3D Audio', options: [['simple', 'Simple (fast)'], ['hrtf', 'HRTF (headphones)']], info: 'HRTF sounds more real with headphones but uses more CPU.' },
  { tab: 'perf', key: 'showFps', type: 'toggle', label: 'Show FPS / Ping' },
  // ------------ CONTROLS ------------
  { tab: 'controls', key: 'sensitivity', type: 'range', min: 0.2, max: 3, step: 0.05, fmt: (v) => v.toFixed(2) + 'x', label: 'Look Sensitivity', info: 'Mouse, touch screen and controller.' },
  { tab: 'controls', key: 'invertY', type: 'toggle', label: 'Invert Look Up/Down' },
  { tab: 'controls', key: 'fov', type: 'range', min: 55, max: 110, step: 1, fmt: (v) => v + '°', label: 'Field of View' },
  { tab: 'controls', key: 'headBob', type: 'toggle', label: 'Head Bob' },
  { tab: 'controls', key: 'camSway', type: 'toggle', label: 'Handheld Camera Sway', info: 'A tiny bit of shake like someone is holding the camera.' },
  { tab: 'controls', key: 'screenShake', type: 'toggle', label: 'Screen Shake' },
  { tab: 'controls', key: 'touchSize', type: 'range', min: 0.7, max: 1.4, step: 0.05, fmt: fmtScale, label: 'Touch Button Size', info: 'Phones + tablets: size of the on-screen stick and buttons.' },
  { tab: 'controls', key: 'jumpscares', type: 'toggle', label: 'Jumpscares', info: 'The entity lunges at your face when it gets you. Turn off if it\'s too scary!' },
  { tab: 'controls', key: 'reduceFlicker', type: 'toggle', label: 'Reduce Flashing Lights', info: 'Photosensitivity safety: makes flickering way slower and softer.' },
  // ------------ VR ------------
  { tab: 'vr', key: 'vrTurn', type: 'select', label: 'Turning', options: [['snap', 'Snap (comfy)'], ['smooth', 'Smooth']], info: 'Snap turning jumps in steps and makes way fewer people feel sick.' },
  { tab: 'vr', key: 'vrSnap', type: 'select', label: 'Snap Turn Angle', options: [[30, '30°'], [45, '45°'], [90, '90°']] },
  { tab: 'vr', key: 'vrTurnSpeed', type: 'range', min: 45, max: 240, step: 15, fmt: (v) => v + '°/s', label: 'Smooth Turn Speed' },
  { tab: 'vr', key: 'vrComfort', type: 'toggle', label: 'Comfort Tunnel', info: 'Darkens the edges of your view while you move with the stick. Helps with motion sickness.' },
  { tab: 'vr', key: 'vrMoveDir', type: 'select', label: 'Stick Walks Toward', options: [['head', 'Where I look'], ['hand', 'Where my hand points']] },
  { tab: 'vr', key: 'vrHand', type: 'select', label: 'Flashlight Hand', options: [['right', 'Right hand'], ['left', 'Left hand']], info: 'The other hand gets the wrist screen + the walking stick.' },
  { tab: 'vr', key: 'vrSeated', type: 'toggle', label: 'Seated Mode', info: 'Playing sitting down? This lifts you to standing height.' },
  { tab: 'vr', key: 'vrPerf', type: 'toggle', label: 'VR Speed Boost', info: 'For standalone headsets (Quest, Pico): fast lighting, shorter view distance, no shadows while in VR. Your normal settings come back when you leave VR. Turn OFF on a strong gaming PC.' },
  // ------------ AUDIO ------------
  { tab: 'audio', key: 'volMaster', type: 'range', min: 0, max: 1, step: 0.05, fmt: fmtScale, label: 'Master Volume' },
  { tab: 'audio', key: 'volAmbience', type: 'range', min: 0, max: 1, step: 0.05, fmt: fmtScale, label: 'Buzzing / Ambience' },
  { tab: 'audio', key: 'volSfx', type: 'range', min: 0, max: 1, step: 0.05, fmt: fmtScale, label: 'Effects' },
];

const PRESET_KEYS = Object.keys(PRESETS.medium);

export class Settings {
  constructor() {
    this.data = { ...DEFAULTS };
    this.listeners = [];
    this.firstRun = true;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { Object.assign(this.data, JSON.parse(raw)); this.firstRun = false; }
    } catch { /* storage blocked */ }
    // older saves had VHS as on/off
    if (typeof this.data.vhs === 'boolean') this.data.vhs = this.data.vhs ? 2 : 0;
    this.data.vhs = Math.max(0, Math.min(3, Number(this.data.vhs) || 0));
  }
  get(k) { return this.data[k]; }
  // `keep` = settings that are only changed for a while (VR speed boost): the saved file keeps the old values
  save() { try { localStorage.setItem(KEY, JSON.stringify({ ...this.data, ...(this.keep || {}) })); } catch { /* ignore */ } }
  // change some settings for a while without saving them; returns the keys that changed
  pushTemp(vals) {
    this.keep = this.keep || {};
    const changed = [];
    for (const [k, v] of Object.entries(vals)) {
      if (this.data[k] === v) continue;
      if (!(k in this.keep)) this.keep[k] = this.data[k];
      this.data[k] = v; changed.push(k);
    }
    if (changed.length) this.emit(changed);
    return changed;
  }
  popTemp() {
    if (!this.keep) return;
    const changed = [];
    for (const [k, v] of Object.entries(this.keep)) if (this.data[k] !== v) { this.data[k] = v; changed.push(k); }
    this.keep = null;
    if (changed.length) this.emit(changed);
  }
  onChange(fn) { this.listeners.push(fn); }
  emit(keys) { for (const fn of this.listeners) fn(keys); }

  set(key, value) {
    if (this.data[key] === value) return;
    this.data[key] = value;
    if (this.keep) delete this.keep[key];
    if (PRESET_KEYS.includes(key)) this.data.preset = 'custom';
    this.save();
    this.emit([key]);
  }
  applyPreset(name) {
    const p = PRESETS[name];
    if (!p) return;
    const changed = [];
    for (const k of PRESET_KEYS) if (this.data[k] !== p[k]) { this.data[k] = p[k]; changed.push(k); if (this.keep) delete this.keep[k]; }
    this.data.preset = name;
    this.save();
    this.emit(changed.concat('preset'));
  }

  // guess a good preset from the device + GPU name
  autoDetect() {
    let gpu = '';
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      gpu = (ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : '')) || '';
    } catch { /* ignore */ }
    const g = gpu.toLowerCase();
    const cores = navigator.hardwareConcurrency || 4;
    let preset = 'medium';
    const mobile = /android|iphone|ipad|ipod|mobile|silk|kindle/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /mac/i.test(navigator.platform));
    if (mobile) preset = /apple gpu|adreno \(tm\) [78]|mali-g7|mali-g6[1-9]0|immortalis|xclipse/.test(g) ? 'low' : 'potato';
    else if (/swiftshader|llvmpipe|software|basic render/.test(g)) preset = 'potato';
    else if (/rtx|radeon rx [67]|rx 7|rx 6|arc a7|apple m[234] (pro|max|ultra)/.test(g)) preset = 'high';
    else if (/intel|uhd|iris|hd graphics|vega [0-9] |radeon\(tm\) graphics/.test(g)) preset = cores >= 8 ? 'medium' : 'low';
    else if (/gtx|apple m/.test(g)) preset = 'medium';
    this.applyPreset(preset);
    return { preset, gpu };
  }
}

// ---------------- builds the settings panel DOM ----------------
export function buildSettingsUI(root, settings, extra = {}) {
  const tabs = [['quality', '✨ Quality'], ['perf', '⚡ Optimization'], ['controls', '🎮 Controls'], ['vr', '🥽 VR'], ['audio', '🔊 Audio']];
  root.innerHTML = '';
  const presetRow = document.createElement('div');
  presetRow.className = 'preset-row';
  const presetBtns = {};
  for (const name of ['potato', 'low', 'medium', 'high', 'ultra']) {
    const b = document.createElement('button');
    b.className = 'preset-btn';
    b.textContent = name.toUpperCase();
    b.onclick = () => { settings.applyPreset(name); refresh(); };
    presetRow.appendChild(b);
    presetBtns[name] = b;
  }
  const auto = document.createElement('button');
  auto.className = 'preset-btn auto';
  auto.textContent = '🔍 AUTO DETECT';
  auto.onclick = () => {
    const r = settings.autoDetect();
    refresh();
    note.textContent = `Detected: ${r.gpu || 'unknown GPU'} → ${r.preset.toUpperCase()}`;
  };
  presetRow.appendChild(auto);
  root.appendChild(presetRow);
  const note = document.createElement('div');
  note.className = 'preset-note';
  root.appendChild(note);

  const tabBar = document.createElement('div');
  tabBar.className = 'tab-bar';
  root.appendChild(tabBar);
  const body = document.createElement('div');
  body.className = 'tab-body';
  root.appendChild(body);
  let current = 'quality';
  const controls = {};

  function renderTab() {
    body.innerHTML = '';
    for (const b of tabBar.children) b.classList.toggle('active', b.dataset.tab === current);
    for (const item of SCHEMA) {
      if (item.tab !== current) continue;
      const row = document.createElement('div');
      row.className = 'set-row';
      const lab = document.createElement('label');
      lab.textContent = item.label;
      const right = document.createElement('div');
      right.className = 'set-ctrl';
      let input;
      const val = settings.get(item.key);
      if (item.type === 'range') {
        input = document.createElement('input');
        input.type = 'range'; input.min = item.min; input.max = item.max; input.step = item.step; input.value = val;
        const out = document.createElement('span');
        out.className = 'set-val';
        const show = (v) => { out.textContent = item.fmt ? item.fmt(v) : String(v); };
        show(val);
        input.oninput = () => { const v = parseFloat(input.value); show(v); settings.set(item.key, v); markPreset(); };
        right.append(input, out);
      } else if (item.type === 'toggle') {
        input = document.createElement('button');
        input.className = 'toggle' + (val ? ' on' : '');
        input.textContent = val ? 'ON' : 'OFF';
        input.onclick = () => {
          const v = !settings.get(item.key);
          settings.set(item.key, v);
          input.className = 'toggle' + (v ? ' on' : '');
          input.textContent = v ? 'ON' : 'OFF';
          markPreset();
        };
        right.append(input);
      } else {
        input = document.createElement('select');
        for (const [v, t] of item.options) {
          const o = document.createElement('option');
          o.value = String(v); o.textContent = t;
          if (String(v) === String(val)) o.selected = true;
          input.appendChild(o);
        }
        input.onchange = () => {
          const raw = input.value;
          const v = typeof item.options[0][0] === 'number' ? Number(raw) : raw;
          settings.set(item.key, v);
          markPreset();
        };
        right.append(input);
      }
      controls[item.key] = input;
      row.append(lab, right);
      if (item.info) {
        const inf = document.createElement('div');
        inf.className = 'set-info';
        inf.textContent = item.info;
        row.appendChild(inf);
      }
      body.appendChild(row);
    }
    if (current === 'perf' && extra.perfFooter) body.appendChild(extra.perfFooter());
  }
  for (const [id, label] of tabs) {
    const b = document.createElement('button');
    b.className = 'tab-btn';
    b.dataset.tab = id;
    b.textContent = label;
    b.onclick = () => { current = id; renderTab(); };
    tabBar.appendChild(b);
  }
  function markPreset() {
    for (const [n, b] of Object.entries(presetBtns)) b.classList.toggle('active', settings.get('preset') === n);
  }
  function refresh() { renderTab(); markPreset(); }
  refresh();
  return { refresh };
}
