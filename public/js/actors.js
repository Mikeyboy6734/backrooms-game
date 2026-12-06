// =============================================================
//  actors.js — other players (realistic people with name tags and
//  flashlight beams) and the ENTITY. The 3D models + animation
//  live in people.js; this file feeds them the network state.
// =============================================================
import * as THREE from 'three';
import { makeLabelTexture } from './textures.js';
import { Person, Monster, appearance } from './people.js';

let beamTex = null;
function getBeamTex() {
  if (beamTex) return beamTex;
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, '#555555'); g.addColorStop(1, '#000000');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 128);
  beamTex = new THREE.CanvasTexture(c);
  return beamTex;
}
let beamGeo = null;
function getBeamGeo() {
  if (beamGeo) return beamGeo;
  const beam = new THREE.ConeGeometry(1.0, 6.5, 18, 1, true);
  beam.translate(0, -3.25, 0);
  beam.rotateX(Math.PI / 2);
  beamGeo = beam;
  return beam;
}

export class RemotePlayer {
  constructor(info, scene) {
    this.id = info.id;
    this.name = info.name;
    this.color = new THREE.Color(info.color);
    this.scene = scene;
    this.app = appearance(info.name, info.id, info.color);
    this.person = new Person(this.app);
    this.group = new THREE.Group();
    this.group.add(this.person.group);

    // flashlight beam (fake volumetric cone) coming out of their flashlight
    this.beam = new THREE.Mesh(getBeamGeo(), new THREE.MeshBasicMaterial({
      color: 0xfff1c8, alphaMap: getBeamTex(), transparent: true, opacity: 0.13, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true,
    }));
    this.person.torch.lens.add(this.beam);

    // name tag
    this.tagTex = makeLabelTexture(this.name, { color: info.color, stroke: '#000', font: 34, w: 256, h: 56 });
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tagTex, depthTest: true, fog: false, transparent: true }));
    this.tag.scale.set(1.1, 0.24, 1);
    this.tag.position.y = 2.12;
    this.group.add(this.tag);

    scene.add(this.group);
    this.x = 0; this.y = 0; this.z = 0; this.yaw = 0; this.pitch = 0; this.flags = 0;
    this.phase = 0; this.speed = 0; this.lastX = null; this.lastZ = null;
    this.stepAcc = 0; this.crouchK = 0; this.runK = 0;
    this.alive = info.alive !== false; this.escaped = !!info.escaped;
    this.deadT = this.alive ? -1 : 99; // only play the fall if we saw them alive
  }

  setState(x, y, z, yaw, pitch, flags) {
    this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.pitch = pitch; this.flags = flags;
    this.alive = !(flags & 8); this.escaped = !!(flags & 16);
  }

  get flashOn() { return (this.flags & 1) && this.alive && !this.escaped; }

  // returns distance walked this frame (for footstep sounds)
  update(dt, world, camPos) {
    const g = this.group;
    if (this.alive || this.escaped) this.deadT = -1;
    else this.deadT = this.deadT < 0 ? 0 : this.deadT + dt;
    const dying = !this.alive && !this.escaped && this.deadT < 2.6;
    const visible = (this.alive && !this.escaped) || dying;
    g.visible = visible;
    if (!visible) { this.lastX = null; return 0; }
    g.position.set(this.x, this.y, this.z);
    g.rotation.y = this.yaw;
    let moved = 0;
    if (this.lastX !== null && dt > 0 && this.alive) {
      moved = Math.hypot(this.x - this.lastX, this.z - this.lastZ);
      this.speed += (Math.min(8, moved / dt) - this.speed) * Math.min(1, dt * 8);
    }
    if (!this.alive) this.speed *= Math.exp(-dt * 6);
    this.lastX = this.x; this.lastZ = this.z;
    this.crouchK += (((this.flags & 2) ? 1 : 0) - this.crouchK) * Math.min(1, dt * 8);
    const runT = (this.flags & 4) || this.speed > 4.4 ? 1 : 0;
    this.runK += (runT - this.runK) * Math.min(1, dt * 5);
    const stride = 0.78 + 0.3 * this.runK - 0.2 * this.crouchK;
    this.phase += (moved / stride) * Math.PI;
    const p = this.person;
    p.pose({
      t: world.time, speed: this.speed, phase: this.phase, crouch: this.crouchK, run: this.runK,
      flash: !!this.flashOn, pitch: this.pitch, dead: this.deadT >= 0 ? this.deadT : -1, vr: !!(this.flags & 32),
    });
    // sink away after falling (the entity takes them)
    if (this.deadT > 1.6) { const k = Math.min(1, (this.deadT - 1.6) / 1.0); p.body.position.y -= k * k * 0.5; }
    world.farAt(this.x, this.z, p.far.value);
    p.torch.setOn(!!this.flashOn);
    this.beam.visible = !!this.flashOn;
    const d = Math.hypot(camPos.x - this.x, camPos.z - this.z);
    this.tag.visible = d < 18 && this.alive;
    this.tag.position.y = (2.05 - 0.4 * this.crouchK) * this.app.height;
    return moved;
  }

  torchRay(pos, dir) { this.person.torchRay(pos, dir); }

  dispose() {
    this.scene.remove(this.group);
    this.tagTex.dispose();
    this.person.dispose();
    this.beam.material.dispose();
    this.tag.material.dispose();
  }
}

// ---------------------------------------------------------------
//   THE ENTITY  — see people.js (Monster) for the model itself.
// ---------------------------------------------------------------
export class EntityVisual {
  constructor(scene) {
    this.scene = scene;
    this.m = new Monster();
    this.group = this.m.group;
    scene.add(this.group);
    this.x = null; this.z = 0; this.yaw = 0; this.mode = 0; this.phase = 0; this.speed = 0;
    this.stepAcc = 0;
  }

  update(dt, x, z, yaw, mode, time, jitterOK) {
    const g = this.group;
    this.mode = mode;
    if (mode === 3) { g.visible = false; this.x = null; return 0; }
    g.visible = true;
    let moved = 0;
    if (this.x !== null) moved = Math.hypot(x - this.x, z - this.z);
    if (dt > 0) this.speed += (Math.min(8, moved / dt) - this.speed) * Math.min(1, dt * 6);
    this.x = x; this.z = z; this.yaw = yaw;
    g.position.set(x, 0, z);
    g.rotation.y = yaw + Math.PI;
    // it hunches down to fit under low ceilings (tunnels)
    g.scale.setScalar(Math.min(1, (EntityVisual.ceil - 0.08) / 2.64));
    this.phase += (moved / (mode === 1 ? 1.35 : 1.1)) * Math.PI;
    this.m.pose({ t: time, dt, speed: this.speed, phase: this.phase, mode, jitter: jitterOK });
    if (EntityVisual.world) EntityVisual.world.farAt(x, z, this.m.far.value);
    return moved;
  }

  dispose() {
    this.scene.remove(this.group);
    this.m.dispose();
  }
}
EntityVisual.ceil = 2.9; // ceiling height of the current level
EntityVisual.world = null;
