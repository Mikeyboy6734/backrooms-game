// =============================================================
//  viewmodel.js — what YOU see in first person: your own arm and
//  hand holding the flashlight (the light really comes out of it,
//  so the beam sways as you walk), and your other hand bringing a
//  bottle of almond water up when you drink.
//  Everything stays within 0.3 m of your eyes so it never pokes
//  into walls. Hidden in VR (VR has its own hands).
// =============================================================
import * as THREE from 'three';
import { fpArmGeometry, personMaterialFor, appearance } from './people.js';
import { makeFlashlight, itemGeometry, gearAtlas } from './gear.js';
import { litMaterial } from './world.js';
import { clamp01, sstep } from './kit.js';

// rotation that turns hand-space axes (t = what it holds points along, y = toward the elbow)
// into camera-space directions (T, F). F is bent to keep the hand's own angle between them.
export function orient(tH, yH, T, F) {
  const t = tH.clone().normalize(), yh = yH.clone().addScaledVector(t, -yH.dot(t)).normalize();
  const nh = new THREE.Vector3().crossVectors(t, yh);
  const ang = tH.angleTo(yH);
  const Tc = T.clone().normalize();
  const perp = F.clone().addScaledVector(Tc, -F.dot(Tc)).normalize();
  const Fc = Tc.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang));
  const yc = Fc.clone().addScaledVector(Tc, -Fc.dot(Tc)).normalize();
  const nc = new THREE.Vector3().crossVectors(Tc, yc);
  const A = new THREE.Matrix4().makeBasis(t, yh, nh), B = new THREE.Matrix4().makeBasis(Tc, yc, nc);
  return new THREE.Quaternion().setFromRotationMatrix(B.multiply(A.transpose()));
}

const GAMMA = -0.32;              // flashlight tilted a bit inside the fist
export const ROD_R = new THREE.Vector3(-0.027, -0.083, 0), ROD_L = new THREE.Vector3(0.027, -0.083, 0);

export class ViewModel {
  constructor(camera) {
    this.camera = camera;
    this.root = new THREE.Group();
    this.root.scale.setScalar(0.55);
    camera.add(this.root);
    this.far = { value: new THREE.Color(0.1, 0.1, 0.1) };
    this.litK = { value: 0.62 }; // your own hand sits right under the lights: keep it from glowing
    // ---- right hand + flashlight
    this.hand = new THREE.Group();
    this.root.add(this.hand);
    this.torch = makeFlashlight(this.far, this.litK);
    this.torch.group.position.copy(ROD_R);
    this.torch.group.rotation.x = GAMMA;
    this.hand.add(this.torch.group);
    this.lens = this.torch.lens;
    const tH = new THREE.Vector3(0, Math.sin(GAMMA), -Math.cos(GAMMA));
    this.qHold = orient(tH, new THREE.Vector3(0, 1, 0), new THREE.Vector3(-0.06, 0.03, -1), new THREE.Vector3(0.5, -0.82, 0.32));
    this.qRun = orient(tH, new THREE.Vector3(0, 1, 0), new THREE.Vector3(-0.55, -0.45, -0.7), new THREE.Vector3(0.3, -0.9, 0.2));
    this.fist = new THREE.Vector3(0.25, -0.2, -0.38);
    this.runFist = new THREE.Vector3(0.3, -0.31, -0.33);
    // ---- left hand + bottle (only while drinking)
    this.lhand = new THREE.Group();
    this.root.add(this.lhand);
    this.lhand.visible = false;
    this.bottleMat = litMaterial({ map: gearAtlas().map, vertexColors: true, roughness: 1, metalness: 0 }, 'bottle', this.far, undefined, this.litK);
    const bottle = new THREE.Mesh(itemGeometry('water'), this.bottleMat);
    bottle.rotation.x = -Math.PI / 2;      // bottle's up → along the fist (-z)
    bottle.position.copy(ROD_L).add(new THREE.Vector3(0, 0, 0.095));
    this.lhand.add(bottle);
    this.bottle = bottle;
    this.armMesh = null; this.larmMesh = null; this.mat = null;
    this.drinkT = -1; this.clickT = 0;
    this.sx = 0; this.sy = 0; this.lastYaw = null; this.lastPitch = null;
    this.runK = 0; this.lowK = 0;
    this.visible = true;
    this.pos = new THREE.Vector3(); this.q = new THREE.Quaternion();
  }

  // your own skin tone + hoodie color (same look your friends see)
  setLook(name, id, color) {
    const key = name + '|' + id + '|' + color;
    if (this.lookKey === key) return;
    this.lookKey = key;
    const app = appearance(name, id, color);
    if (this.mat) { this.mat.userData.tex.map.dispose(); this.mat.dispose(); }
    if (this.armMesh) { this.hand.remove(this.armMesh); this.armMesh.geometry.dispose(); }
    if (this.larmMesh) { this.lhand.remove(this.larmMesh); this.larmMesh.geometry.dispose(); }
    this.mat = personMaterialFor(app, this.far, this.litK);
    this.armMesh = new THREE.Mesh(fpArmGeometry(app, 'grip', true), this.mat);
    this.larmMesh = new THREE.Mesh(fpArmGeometry(app, 'grip', false), this.mat);
    this.hand.add(this.armMesh); this.lhand.add(this.larmMesh);
  }

  drink() { this.drinkT = 0; }
  click() { this.clickT = 0.14; }

  // st: { dt, t, yaw, pitch, bob, bobAmt, sprint, crouch, flash, show, far (Color) }
  update(st) {
    const dt = st.dt;
    this.root.visible = !!st.show;
    if (!st.show) { this.lastYaw = null; return; }
    if (st.far) this.far.value.copy(st.far);
    // look sway: the hand lags behind when you turn
    if (this.lastYaw !== null) {
      let dy = st.yaw - this.lastYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const dp = st.pitch - this.lastPitch;
      const k = Math.min(1, dt * 10);
      this.sx += (Math.max(-0.06, Math.min(0.06, dy * 0.8)) - this.sx) * k;
      this.sy += (Math.max(-0.05, Math.min(0.05, dp * 0.8)) - this.sy) * k;
    }
    this.lastYaw = st.yaw; this.lastPitch = st.pitch;
    this.runK += ((st.sprint ? 1 : 0) - this.runK) * Math.min(1, dt * 6);
    const drinking = this.drinkT >= 0;
    this.lowK += ((drinking ? 1 : 0) - this.lowK) * Math.min(1, dt * 7);
    // bob
    const ph = st.bob || 0, ba = (st.bobAmt || 0) * (1 + this.runK * 0.8);
    const bx = Math.sin(ph) * 0.011 * ba, by = -Math.abs(Math.cos(ph)) * 0.01 * ba;
    const breathe = Math.sin(st.t * 1.6) * 0.0025;
    // right hand
    this.pos.copy(this.fist).lerp(this.runFist, this.runK);
    this.pos.x += bx + this.sx * 0.5; this.pos.y += by + breathe - this.sy * 0.4 - this.lowK * 0.09 - (st.crouch ? 0.01 : 0);
    this.q.copy(this.qHold).slerp(this.qRun, this.runK);
    const kick = this.clickT > 0 ? Math.sin((this.clickT / 0.14) * Math.PI) * 0.06 : 0;
    this.clickT = Math.max(0, this.clickT - dt);
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-this.sy * 1.5 + kick, -this.sx * 2, this.sx * 1.2));
    this.hand.quaternion.copy(tilt).multiply(this.q);
    // put the fist (not the wrist) where we want it
    const off = ROD_R.clone().applyQuaternion(this.hand.quaternion);
    this.hand.position.copy(this.pos).sub(off);
    // left hand: almond water up to your mouth
    if (drinking) {
      this.drinkT += dt;
      const t = this.drinkT, up = sstep(0, 0.35, t) * (1 - sstep(1.15, 1.6, t)), tip = sstep(0.3, 0.6, t) * (1 - sstep(1.0, 1.3, t));
      this.lhand.visible = true;
      const T = new THREE.Vector3(0.08, 0.95 - 0.45 * tip, 0.12 + 0.8 * tip); // bottle top tips toward your mouth
      const q = orient(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), T, new THREE.Vector3(-0.4, -0.85, 0.3));
      this.lhand.quaternion.copy(q);
      const fist = new THREE.Vector3(-0.19 + 0.13 * up, -0.48 + 0.34 * up + 0.05 * tip, -0.34 + 0.04 * tip);
      this.lhand.position.copy(fist).sub(ROD_L.clone().applyQuaternion(q));
      if (t > 1.65) { this.drinkT = -1; this.lhand.visible = false; }
    }
    this.torch.setOn(!!st.flash, st.flashK ?? 1);
  }

  // where the lens is (and which way it points) in CAMERA space — the flashlight's light goes there
  lensPose(pos, dir) {
    this.root.updateMatrix(); this.hand.updateMatrix(); this.torch.group.updateMatrix(); this.lens.updateMatrix();
    const m = this._m || (this._m = new THREE.Matrix4());
    m.copy(this.root.matrix).multiply(this.hand.matrix).multiply(this.torch.group.matrix).multiply(this.lens.matrix);
    pos.setFromMatrixPosition(m);
    dir.set(0, 0, -1).transformDirection(m);
  }
}
