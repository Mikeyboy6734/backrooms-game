// =============================================================
//  levels.js — the different levels of the Backrooms.
//  Shared by the server (layout + rules) and the browser (looks).
//  Escape a level and the whole team goes one level deeper.
// =============================================================

export const LEVELS = [
  {
    num: 0, title: 'THE LOBBY',
    sub: 'Mono-yellow wallpaper. Moist carpet. The buzzing never stops.',
    gen: {
      H: 2.9,            // ceiling height (m)
      removeP: 0.4,      // how many extra maze walls get knocked out (open-ness)
      rooms: 1.0,        // big rooms multiplier
      pillarRoomP: 0.7,  // chance a big room gets pillars
      pillarField: 0,    // extra grid of pillars everywhere (parking garage)
      lightGrid: 1,      // 1 = a light in every cell, 2 = every other cell...
      lightChance: 1,    // chance a light-slot has a fixture at all
      offP: 0.07, flickP: 0.06, zones: 1.0,
      lightY: 0.05,      // how far the light sits below the ceiling
      bakeR: 8,          // light reach (m)
      water: 0, batteries: 1, waterBottles: 1,
    },
    play: { entDelay: 30, entSpeed: 1.0, sizeAdd: 0 },
    look: {
      fixture: 'panel', fog: 0x221d0f, fogNear: 0.28, ambient: 0.3, ambientCol: 0xfff0d0,
      lightCol: [1.0, 0.95, 0.78], lightPow: 1.0, panelCol: [2.3, 2.2, 1.8], dynCol: 0xfff0c8,
      exposure: 1.0, wallUV: 'height', floorScale: 3, ceilScale: 1.2,
      rough: { wall: 0.85, floor: 0.95, ceil: 0.95 }, env: { wall: 0.08, floor: 0.25, ceil: 0.05 },
      surface: 'carpet', hum: 1.0, reverb: [0.9, 0.22], grade: [1.0, 0.97, 0.86],
    },
  },
  {
    num: 1, title: 'THE PARKING LEVELS',
    sub: 'Concrete, puddles and fluorescent tubes. Something drips in the dark.',
    gen: {
      H: 3.5, removeP: 0.62, rooms: 1.3, pillarRoomP: 0.95, pillarField: 0.85,
      lightGrid: 1, lightChance: 0.55, offP: 0.16, flickP: 0.1, zones: 1.5,
      lightY: 0.42, bakeR: 9.5, water: 0, batteries: 1.3, waterBottles: 1,
    },
    play: { entDelay: 25, entSpeed: 1.05, sizeAdd: 2 },
    look: {
      fixture: 'tube', fog: 0x0d0f0f, fogNear: 0.2, ambient: 0.16, ambientCol: 0xd8e6ff,
      lightCol: [0.86, 1.0, 0.93], lightPow: 1.25, panelCol: [2.0, 2.4, 2.15], dynCol: 0xdcfff0,
      exposure: 1.05, wallUV: 'height', floorScale: 4, ceilScale: 3,
      rough: { wall: 0.9, floor: 0.6, ceil: 0.95 }, env: { wall: 0.06, floor: 1.0, ceil: 0.05 },
      surface: 'concrete', hum: 0.55, reverb: [2.6, 0.38], grade: [0.92, 1.0, 0.97],
    },
  },
  {
    num: 2, title: 'THE MAINTENANCE TUNNELS',
    sub: 'Hot, narrow and loud. Follow the pipes. Don\'t stop moving.',
    gen: {
      H: 2.45, removeP: 0.1, rooms: 0.45, pillarRoomP: 0, pillarField: 0,
      lightGrid: 1, lightChance: 0.62, offP: 0.18, flickP: 0.14, zones: 2.0,
      lightY: 0.2, bakeR: 7, water: 0, batteries: 1.8, waterBottles: 1.2,
    },
    play: { entDelay: 22, entSpeed: 0.95, sizeAdd: -4 },
    look: {
      fixture: 'bulb', fog: 0x0d0805, fogNear: 0.2, ambient: 0.17, ambientCol: 0xffb070,
      lightCol: [1.0, 0.7, 0.4], lightPow: 1.4, panelCol: [3.0, 1.9, 0.9], dynCol: 0xffa050,
      exposure: 1.1, wallUV: 'world', floorScale: 2, ceilScale: 2,
      rough: { wall: 0.8, floor: 0.7, ceil: 0.9 }, env: { wall: 0.1, floor: 0.5, ceil: 0.05 },
      surface: 'metal', hum: 0.25, reverb: [1.3, 0.3], grade: [1.05, 0.95, 0.85], pipes: true,
    },
  },
  {
    num: 3, title: 'THE POOLROOMS',
    sub: 'Warm water, white tiles, endless echoes. It feels calm. It isn\'t.',
    gen: {
      H: 3.3, removeP: 0.58, rooms: 1.7, pillarRoomP: 0.5, pillarField: 0,
      lightGrid: 1, lightChance: 1, offP: 0.02, flickP: 0.02, zones: 0.35,
      lightY: 0.03, bakeR: 9, water: 1, batteries: 0.8, waterBottles: 1.4,
    },
    play: { entDelay: 40, entSpeed: 1.1, sizeAdd: 0 },
    look: {
      fixture: 'square', fog: 0x5d8589, fogNear: 0.4, ambient: 0.2, ambientCol: 0xe0fbff,
      lightCol: [0.95, 1.0, 1.02], lightPow: 0.78, panelCol: [2.0, 2.1, 2.15], dynCol: 0xf0ffff,
      exposure: 0.8, wallUV: 'world', floorScale: 1.2, ceilScale: 1.2,
      rough: { wall: 0.22, floor: 0.2, ceil: 0.35 }, env: { wall: 0.6, floor: 0.7, ceil: 0.35 },
      surface: 'water', hum: 0.15, reverb: [3.8, 0.45], grade: [0.95, 1.0, 1.02],
    },
  },
];

export const NUM_LEVELS = LEVELS.length;
export function levelOf(i) { return LEVELS[((i | 0) % NUM_LEVELS + NUM_LEVELS) % NUM_LEVELS]; }
export function levelName(i) { const L = levelOf(i); return `LEVEL ${L.num}`; }
