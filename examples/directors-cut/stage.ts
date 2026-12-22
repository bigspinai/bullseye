// The set, the cast and the props, built in three.js from plain shapes, and one renderer
// that films them through whichever camera the editor asks for. Nothing is pre-rendered:
// every set-up runs for the whole film, so a cut is simply the next frame drawn from
// somewhere else, and two angles can never drift out of step.
//
// Everything here is original: two made-up characters, Pell and Ombo, a room, and a cameo
// by our own Shy Thing.
import * as THREE from 'three';
import { ASPECT, cameraAt } from './cameras';
import type { ShotId } from './cuts';
import { CAST, CHEAT, HIP_Y, T, TABLE_R, TEAPOT, worldAt, type Biscuit, type Mouth, type Pose, type V3, type Who, type World } from './story';

export interface Stage {
  readonly canvas: HTMLCanvasElement;
  /** Size of the picture in CSS px, and the pixel density to draw it at. */
  resize(width: number, height: number, dpr: number): void;
  /** Draw film time `t` through one camera. */
  render(t: number, shot: ShotId): void;
  /** Paint one frame into a 2D canvas, for the film strip on the end screen. */
  still(ctx: CanvasRenderingContext2D, t: number, shot: ShotId, x: number, y: number, width: number, height: number): void;
  /**
   * Fill a small canvas with one frame from another camera, cheaply enough to do while the film
   * plays: it is drawn in a corner of the film's own canvas and copied out. Call `render` straight
   * after, before the browser shows the page, to put the film back.
   */
  peek(target: HTMLCanvasElement, t: number, shot: ShotId): void;
  dispose(): void;
}

const INK = 0x4a3b33;
const CREAM = 0xfbf6ea;
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DEG = Math.PI / 180;

const lit = (color: number, more: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...more });
const drawn = (color: number, more: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ color, ...more });
const vec = (p: V3) => new THREE.Vector3(p.x, p.y, p.z);
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function part(geometry: THREE.BufferGeometry, material: THREE.Material, shadow: 'cast' | 'receive' | 'both' | 'none' = 'cast'): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = shadow === 'cast' || shadow === 'both';
  mesh.receiveShadow = shadow === 'receive' || shadow === 'both';
  return mesh;
}
const at = <O extends THREE.Object3D>(object: O, x: number, y: number, z: number): O => { object.position.set(x, y, z); return object; };
const lathe = (profile: readonly (readonly [number, number])[], segments = 40) =>
  new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);

// ---------------------------------------------------------------- faces

/** A point on a head: `yaw` round from the nose, `pitch` up from the eye line. */
function onHead(R: number, shape: THREE.Vector3, yaw: number, pitch: number, lift = 1): THREE.Vector3 {
  return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch) * shape.x, Math.sin(pitch) * shape.y, Math.cos(yaw) * Math.cos(pitch) * shape.z).multiplyScalar(R * lift);
}
/** Sit something on a head at a point, facing outward. */
function seat(object: THREE.Object3D, where: THREE.Vector3): void {
  object.position.copy(where);
  object.quaternion.setFromUnitVectors(Z, where.clone().normalize());
}

interface Eye { group: THREE.Group; r: number; pupil: THREE.Mesh; glint: THREE.Mesh; upper: THREE.Group; lower: THREE.Group }

/** An eyeball with a pupil that points at things and two lids that close over it. The dark rim of each lid is the lash line. */
function makeEye(r: number, skin: THREE.Material): Eye {
  const group = new THREE.Group();
  group.add(part(new THREE.SphereGeometry(r, 28, 20), lit(0xfffdf7, { roughness: 0.5, emissive: 0x2a2826 }), 'none'));
  const pupil = part(new THREE.SphereGeometry(r * 0.52, 20, 14), drawn(0x2c2430), 'none');
  pupil.scale.z = 0.2;
  const glint = part(new THREE.SphereGeometry(r * 0.14, 10, 8), drawn(0xffffff), 'none');
  const lid = (lowerLid: boolean) => {
    const holder = new THREE.Group();
    holder.add(part(new THREE.SphereGeometry(r * 1.08, 28, 14, 0, Math.PI * 2, lowerLid ? Math.PI / 2 : 0, Math.PI / 2), skin, 'none'));
    const rim = part(new THREE.TorusGeometry(r * 1.08, r * 0.07, 6, 28, Math.PI), drawn(INK), 'none');
    rim.rotation.x = Math.PI / 2;
    holder.add(rim);
    return holder;
  };
  const upper = lid(false);
  const lower = lid(true);
  group.add(pupil, glint, upper, lower);
  return { group, r, pupil, glint, upper, lower };
}

const eyeDir = new THREE.Vector3();
const eyeSide = new THREE.Vector3();
/** Aim an eye at a point in the room and set its lids. The owner's world matrix must be current. */
function setEye(eye: Eye, target: THREE.Vector3, open: number, squint: number, happy: number): void {
  eye.group.worldToLocal(eyeDir.copy(target)).normalize();
  // An eye only turns so far in its socket.
  const limit = 38 * DEG;
  if (eyeDir.z < Math.cos(limit)) {
    const flat = Math.hypot(eyeDir.x, eyeDir.y) || 1;
    eyeDir.set((eyeDir.x / flat) * Math.sin(limit), (eyeDir.y / flat) * Math.sin(limit), Math.cos(limit));
  }
  eye.pupil.position.copy(eyeDir).multiplyScalar(eye.r * 0.95);
  eye.pupil.quaternion.setFromUnitVectors(Z, eyeDir);
  eye.pupil.scale.set(open > 1.15 ? 0.84 : 1, open > 1.15 ? 0.84 : 1, 0.2);
  eyeSide.set(-0.24, 0.3, 0).applyQuaternion(eye.pupil.quaternion);
  eye.glint.position.copy(eyeDir).multiplyScalar(eye.r * 1.03).addScaledVector(eyeSide, eye.r);
  // The lids: how far above the pupil's line the upper one stops, and how far below it the lower one does.
  const o = clamp01(open);
  let above = lerp(-40, 55, o) + (open > 1 ? ((open - 1) / 0.35) * 32 : 0);
  let below = lerp(40, 62, o);
  above = lerp(above, 13, squint * 0.85);
  below = lerp(below, 19, squint);
  // Happy: the lower lid rides up and the two meet above the middle, in an arch.
  above = lerp(above, 27, happy);
  below = lerp(below, -27, happy);
  eye.upper.rotation.x = -above * DEG;
  eye.lower.rotation.x = below * DEG;
  const shut = above <= -below + 6;
  eye.pupil.visible = !shut;
  eye.glint.visible = !shut;
}

/** A shape drawn on a head, hugging its curve: two rows of points and the skin between them. */
class Patch {
  readonly mesh: THREE.Mesh;
  private readonly positions: THREE.BufferAttribute;
  private static readonly COLUMNS = 18;

  constructor(material: THREE.Material, private readonly map: (x: number, y: number, lift: number) => THREE.Vector3, private readonly lift: number) {
    const n = Patch.COLUMNS;
    const geometry = new THREE.BufferGeometry();
    this.positions = new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3);
    this.positions.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.positions);
    const index: number[] = [];
    for (let i = 0; i < n - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** `half` is half the width; `top` and `bottom` give the two edges for n from -1 (one end) to 1 (the other). */
  set(half: number, top: (n: number) => number, bottom: (n: number) => number, dx = 0): void {
    const n = Patch.COLUMNS;
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1;
      const a = this.map(dx + u * half, top(u), this.lift);
      const b = this.map(dx + u * half, bottom(u), this.lift);
      this.positions.setXYZ(i * 2, a.x, a.y, a.z);
      this.positions.setXYZ(i * 2 + 1, b.x, b.y, b.z);
    }
    this.positions.needsUpdate = true;
  }
}

interface Face {
  eyes: [Eye, Eye];
  brows: [THREE.Mesh, THREE.Mesh];
  browAt: (side: number, lift: number) => THREE.Vector3;
  mouth: Patch;
  mouthInk: THREE.MeshBasicMaterial;
  tongue: Patch;
  teeth: Patch;
  sweat: THREE.Mesh;
}

interface FaceSpec {
  R: number;
  shape: THREE.Vector3;
  skin: THREE.Material;
  eyeR: number;
  eyeYaw: number;
  eyePitch: number;
  mouthPitch: number;
  /** Metres per unit the mouths are drawn in. */
  unit: number;
  blush: number;
}

function makeFace(head: THREE.Group, spec: FaceSpec): Face {
  const { R, shape } = spec;
  const eyes = [-1, 1].map(side => {
    const eye = makeEye(spec.eyeR, spec.skin);
    const where = onHead(R, shape, side * spec.eyeYaw, spec.eyePitch);
    seat(eye.group, where);
    // Set into the head, so it looks out of it and not stuck on it.
    eye.group.position.addScaledVector(where.clone().normalize(), -spec.eyeR * 0.5);
    head.add(eye.group);
    return eye;
  }) as [Eye, Eye];
  const browAt = (side: number, lift: number) => onHead(R, shape, side * spec.eyeYaw * 1.04, spec.eyePitch + (spec.eyeR / R) * 1.75 + lift * 0.09, 1.02);
  const brows = [-1, 1].map(side => {
    const brow = part(new THREE.CapsuleGeometry(spec.eyeR * 0.15, spec.eyeR * 1.05, 4, 10), drawn(INK), 'none');
    brow.geometry.rotateZ(Math.PI / 2);
    seat(brow, browAt(side, 0));
    head.add(brow);
    return brow;
  }) as [THREE.Mesh, THREE.Mesh];
  for (const side of [-1, 1]) {
    const cheek = part(new THREE.CircleGeometry(spec.eyeR * 0.62, 20), drawn(spec.blush, { transparent: true, opacity: 0.5, depthWrite: false }), 'none');
    seat(cheek, onHead(R, shape, side * spec.eyeYaw * 2.05, spec.eyePitch - 0.42, 1.012));
    cheek.scale.y = 0.68;
    head.add(cheek);
  }
  const map = (x: number, y: number, lift: number) => onHead(R, shape, (x * spec.unit) / R, spec.mouthPitch + (y * spec.unit) / R, lift);
  const mouthInk = drawn(INK, { side: THREE.DoubleSide });
  const mouth = new Patch(mouthInk, map, 1.012);
  const tongue = new Patch(drawn(0xe98a8a, { side: THREE.DoubleSide }), map, 1.02);
  const teeth = new Patch(drawn(0xfffdf7, { side: THREE.DoubleSide }), map, 1.02);
  head.add(mouth.mesh, tongue.mesh, teeth.mesh);
  const sweat = part(new THREE.SphereGeometry(0.013, 12, 10), drawn(0x9fd0ea, { transparent: true, opacity: 0.9 }), 'none');
  sweat.scale.set(0.8, 1.25, 0.8);
  head.add(sweat);
  return { eyes, brows, browAt, mouth, mouthInk, tongue, teeth, sweat };
}

/** The mouths, in the units the 2D film drew them in: x across, y up, about 30 units wide at most. */
function setMouth(face: Face, mouth: Mouth, open: number, t: number): void {
  const { mouth: lips, tongue, teeth } = face;
  const stroke = (half: number, centre: (n: number) => number, thick = 4.2) => lips.set(half, n => centre(n) + thick / 2, n => centre(n) - thick / 2);
  const bow = (n: number) => 1 - n * n;
  const round = (n: number) => Math.sqrt(Math.max(0, 1 - n * n));
  tongue.mesh.visible = false;
  teeth.mesh.visible = false;
  face.mouthInk.color.setHex(mouth === 'o' || mouth === 'grin' || mouth === 'laugh' ? 0x6b3f3a : INK);
  switch (mouth) {
    case 'flat': stroke(11, () => 0); break;
    case 'pressed': stroke(9, n => -2 + 2.5 * bow(n)); break;
    case 'smile': stroke(13, n => 3 - 6.5 * bow(n)); break;
    case 'wobble': stroke(15, n => Math.sin(n * Math.PI * 2) * 3.4, 4); break;
    case 'chew': stroke(9.5, n => Math.sin(n * 3.6 + t * 15) * 2.1 - 1, 4); break;
    case 'o': {
      const rx = 6 + 3 * open;
      const ry = 6 + 8 * open;
      lips.set(rx, n => -2 + ry * round(n), n => -2 - ry * round(n));
      break;
    }
    case 'tongue':
      stroke(12, n => 2 - 4.6 * bow(n));
      tongue.mesh.visible = true;
      tongue.set(5.5, n => -3 + 6 * round(n), n => -3 - 6.5 * round(n), 7.5);
      break;
    case 'grin':
    case 'laugh': {
      const deep = mouth === 'grin' ? 14 : 10 + 16 * open;
      const half = mouth === 'grin' ? 17 : 19;
      lips.set(half, n => 4 - 0.8 * bow(n), n => 4 - deep * Math.pow(bow(n), 0.62));
      if (mouth === 'grin') {
        teeth.mesh.visible = true;
        teeth.set(half - 2.4, n => 3 - 0.8 * bow(n), n => 3 - 5 * Math.pow(bow(n), 0.5));
      } else {
        tongue.mesh.visible = true;
        tongue.set(half * 0.55, n => 4 - deep * 0.55 + deep * 0.14 * round(n), n => 4 - deep * 0.93 * Math.pow(bow(n * 0.55), 0.62));
      }
      break;
    }
  }
}

// ---------------------------------------------------------------- the cast

interface Actor {
  who: Who;
  torso: THREE.Group;
  head: THREE.Group;
  face: Face;
  shoulders: { near: THREE.Object3D; far: THREE.Object3D };
  arms: { near: Arm; far: Arm };
  /** The leaf, or the bobble: whatever shows how tense they are. */
  quiver: THREE.Object3D;
}

interface Arm { upper: THREE.Mesh; fore: THREE.Mesh; elbow: THREE.Mesh; hand: THREE.Mesh; top: THREE.Mesh }

function makeArm(scene: THREE.Scene, sleeve: number, mitt: number): Arm {
  const tube = () => {
    const geometry = new THREE.CylinderGeometry(0.044, 0.04, 1, 14, 1, true);
    geometry.translate(0, 0.5, 0);
    return part(geometry, lit(sleeve));
  };
  const arm = { upper: tube(), fore: tube(), elbow: part(new THREE.SphereGeometry(0.042, 14, 10), lit(sleeve)), hand: part(new THREE.SphereGeometry(0.056, 18, 14), lit(mitt)),
    top: part(new THREE.SphereGeometry(0.046, 14, 10), lit(sleeve)) };
  arm.hand.scale.set(1, 0.86, 1);
  scene.add(arm.upper, arm.fore, arm.elbow, arm.hand, arm.top);
  return arm;
}

const shoulderAt = new THREE.Vector3();
const reach = new THREE.Vector3();
const elbowAt = new THREE.Vector3();
const pole = new THREE.Vector3();
function between(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
  reach.subVectors(to, from);
  const length = reach.length() || 1e-4;
  mesh.position.copy(from);
  mesh.quaternion.setFromUnitVectors(Y, reach.divideScalar(length));
  mesh.scale.set(1, length, 1);
}
/** A soft two-part arm from a shoulder to wherever the hand has to be. It stretches when it must. */
function setArm(arm: Arm, shoulder: THREE.Object3D, hand: V3, outward: number): void {
  shoulder.getWorldPosition(shoulderAt);
  const handAt = vec(hand);
  const span = shoulderAt.distanceTo(handAt);
  const bone = Math.max(0.3, (span / 2) * 1.015);
  const rise = Math.sqrt(Math.max(0, bone * bone - (span / 2) * (span / 2)));
  reach.subVectors(handAt, shoulderAt).normalize();
  // The elbow goes out and down.
  pole.set(0, -0.75, outward * 0.66);
  pole.addScaledVector(reach, -pole.dot(reach)).normalize();
  elbowAt.addVectors(shoulderAt, handAt).multiplyScalar(0.5).addScaledVector(pole, rise);
  between(arm.upper, shoulderAt, elbowAt);
  between(arm.fore, elbowAt, handAt);
  arm.elbow.position.copy(elbowAt);
  arm.top.position.copy(shoulderAt);
  arm.hand.position.copy(handAt);
}

function makeActor(scene: THREE.Scene, who: Who): Actor {
  const me = CAST[who];
  const pell = who === 'a';
  const skinColour = pell ? 0x86b6b8 : 0xeda98f;
  const skin = lit(skinColour);
  const torso = at(new THREE.Group(), me.seat, HIP_Y, 0);
  scene.add(torso);

  const body = pell
    ? lathe([[0.001, -0.06], [0.2, -0.06], [0.262, 0.01], [0.272, 0.14], [0.248, 0.36], [0.205, 0.56], [0.172, 0.7], [0.155, 0.82]])
    : lathe([[0.001, -0.06], [0.26, -0.06], [0.335, 0.02], [0.348, 0.16], [0.325, 0.29], [0.275, 0.39], [0.2, 0.455], [0.12, 0.48]]);
  torso.add(part(body, skin, 'both'));
  // A paler belly.
  const belly = part(new THREE.SphereGeometry(1, 28, 20), lit(pell ? 0x9fc8c7 : 0xf4c1ab));
  belly.scale.set(pell ? 0.1 : 0.14, pell ? 0.2 : 0.16, pell ? 0.16 : 0.22);
  torso.add(at(belly, me.dir * (pell ? 0.17 : 0.23), pell ? 0.26 : 0.2, 0));

  const R = me.headR;
  const shape = pell ? new THREE.Vector3(1, 1.07, 1) : new THREE.Vector3(1, 0.93, 1);
  const head = at(new THREE.Group(), 0, me.headY - HIP_Y, 0);
  head.rotation.order = 'YXZ';
  torso.add(head);
  const skull = part(new THREE.SphereGeometry(R, 48, 32), skin, 'both');
  skull.scale.copy(shape);
  head.add(skull);
  const face = makeFace(head, pell
    ? { R, shape, skin, eyeR: 0.041, eyeYaw: 0.4, eyePitch: 0.1, mouthPitch: -0.42, unit: 0.0019, blush: 0xf0968c }
    : { R, shape, skin, eyeR: 0.04, eyeYaw: 0.34, eyePitch: 0.13, mouthPitch: -0.3, unit: 0.0022, blush: 0xe26e6e });

  let quiver: THREE.Object3D;
  if (pell) {
    // A scarf, with one end hanging down the front.
    const scarf = lit(0xe3b44f);
    const wrap = part(new THREE.TorusGeometry(0.168, 0.044, 14, 40), scarf);
    wrap.rotation.x = Math.PI / 2;
    wrap.scale.z = 0.8;
    torso.add(at(wrap, 0, 0.775, 0));
    const tail = part(new THREE.CapsuleGeometry(0.036, 0.15, 6, 12), scarf);
    tail.rotation.z = -0.12;
    torso.add(at(tail, 0.15, 0.66, 0.1));
    // A leaf on a stalk.
    quiver = at(new THREE.Group(), 0.01, R * shape.y - 0.006, 0);
    const stalk = part(new THREE.CylinderGeometry(0.005, 0.007, 0.07, 8), lit(0x6f9d63));
    quiver.add(at(stalk, 0, 0.035, 0));
    const leaf = part(new THREE.SphereGeometry(1, 20, 14), lit(0x8cc07a));
    leaf.scale.set(0.02, 0.006, 0.047);
    leaf.rotation.x = -0.5;
    quiver.add(at(leaf, 0, 0.088, 0.036));
    head.add(quiver);
  } else {
    // A knitted hat with a band and a bobble.
    const hat = new THREE.Group();
    const cap = part(new THREE.SphereGeometry(R * 1.035, 40, 18, 0, Math.PI * 2, 0, Math.PI * 0.37), lit(0x7d98c4, { roughness: 1 }));
    const band = part(new THREE.TorusGeometry(R * 1.035 * Math.sin(Math.PI * 0.37), 0.024, 12, 44), lit(0x6582b0, { roughness: 1 }));
    band.rotation.x = Math.PI / 2;
    band.position.y = R * 1.035 * Math.cos(Math.PI * 0.37);
    quiver = at(part(new THREE.SphereGeometry(0.056, 20, 16), lit(0xfbf4e6, { roughness: 1 })), 0, R * 1.035 + 0.03, 0);
    hat.add(cap, band, quiver);
    hat.scale.copy(shape);
    hat.rotation.x = -0.3;
    head.add(hat);
    // Round glasses.
    const frame = lit(0x5d4838, { roughness: 0.6 });
    const centres = face.eyes.map(eye => {
      const out = eye.group.position.clone().normalize();
      const centre = eye.group.position.clone().addScaledVector(out, 0.045);
      const rim = part(new THREE.TorusGeometry(0.06, 0.0065, 10, 36), frame);
      seat(rim, centre);
      rim.position.copy(centre);
      const lens = part(new THREE.CircleGeometry(0.058, 30), drawn(0xffffff, { transparent: true, opacity: 0.13, depthWrite: false }), 'none');
      lens.position.copy(centre);
      lens.quaternion.copy(rim.quaternion);
      head.add(rim, lens);
      return centre;
    });
    const bridge = part(new THREE.CylinderGeometry(0.0055, 0.0055, 1, 8), frame);
    bridge.geometry.translate(0, 0.5, 0);
    const inner = [centres[0]!.clone().add(new THREE.Vector3(0.055, 0.012, 0.012)), centres[1]!.clone().add(new THREE.Vector3(-0.055, 0.012, 0.012))] as const;
    between(bridge, inner[0], inner[1]);
    head.add(bridge);
    for (const side of [-1, 1]) {
      const arm = part(new THREE.CylinderGeometry(0.005, 0.005, 1, 8), frame);
      arm.geometry.translate(0, 0.5, 0);
      const front = centres[side < 0 ? 0 : 1]!.clone().add(new THREE.Vector3(side * 0.058, 0.004, -0.012));
      between(arm, front, onHead(R, shape, side * 1.22, 0.1, 1.07));
      head.add(arm);
    }
  }

  const shoulder = (side: number) => at(new THREE.Object3D(), me.dir * me.shoulder.x, me.shoulder.y - HIP_Y, side * me.shoulder.z);
  const shoulders = { near: shoulder(1), far: shoulder(-1) };
  torso.add(shoulders.near, shoulders.far);
  const sleeve = pell ? 0x6c9fa3 : 0xdc8f76;
  const mitt = pell ? 0x79abae : 0xe59b82;
  return { who, torso, head, face, shoulders, arms: { near: makeArm(scene, sleeve, mitt), far: makeArm(scene, sleeve, mitt) }, quiver };
}

const lookAt = new THREE.Vector3();
function setActor(actor: Actor, pose: Pose, t: number): void {
  const me = CAST[actor.who];
  actor.torso.position.y = HIP_Y + pose.bob;
  actor.torso.rotation.z = -me.dir * pose.lean;
  actor.torso.scale.y = pose.squash;
  actor.head.rotation.set(pose.headPitch, me.dir * (Math.PI / 2 - CHEAT - pose.headYaw), -me.dir * pose.headTilt);
  actor.torso.updateMatrixWorld(true);
  lookAt.set(pose.look.x, pose.look.y, pose.look.z);
  for (const eye of actor.face.eyes) setEye(eye, lookAt, pose.eye, pose.squint, pose.happy > 0.5 ? 1 : 0);
  // Brows: up when surprised, down and in when cross.
  const up = Math.max(0, pose.brow);
  const down = -Math.min(0, pose.brow);
  actor.face.brows.forEach((brow, i) => {
    const side = i === 0 ? -1 : 1;
    seat(brow, actor.face.browAt(side, up - down * 0.45));
    brow.rotateZ(side * down * 0.42 - side * up * 0.1);
    brow.visible = pose.happy <= 0.5;
  });
  setMouth(actor.face, pose.mouth, pose.open, t);
  const sweat = actor.face.sweat;
  sweat.visible = pose.sweat > 0.05;
  if (sweat.visible) {
    const fall = (t * 0.8 + (actor.who === 'a' ? 0 : 0.4)) % 1;
    sweat.position.copy(onHead(me.headR, Y.clone().setScalar(1), 1.15, 0.5 - fall * 0.55, 1.03));
    (sweat.material as THREE.MeshBasicMaterial).opacity = pose.sweat * (1 - fall * 0.6);
  }
  // Leaf and bobble: a slow sway, and a quiver when their owner is holding very still.
  if (actor.who === 'a') actor.quiver.rotation.set(Math.sin(t * 2.3) * 0.06 + Math.sin(t * 31) * 0.07 * pose.tense, 0, 0.3 + Math.sin(t * 1.7) * 0.05 + pose.bob * 3);
  else actor.quiver.position.x = Math.sin(t * 3.1) * 0.004 + Math.sin(t * 29) * 0.004 * pose.tense;
  setArm(actor.arms.near, actor.shoulders.near, pose.hands.near, 1);
  setArm(actor.arms.far, actor.shoulders.far, pose.hands.far, -1);
}

// ---------------------------------------------------------------- props

interface BiscuitProp { group: THREE.Group; whole: THREE.Group; half: THREE.Group }

function makeBiscuit(): BiscuitProp {
  const dough = lit(0xd9a45f);
  const jam = lit(0xc8454a, { roughness: 0.35 });
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const build = (arc: number) => {
    const g = new THREE.Group();
    g.add(part(new THREE.CylinderGeometry(0.056, 0.058, 0.016, 40, 1, false, 0, arc), dough));
    g.add(at(part(new THREE.TorusGeometry(0.046, 0.008, 8, 40, arc), lit(0xe6b877)), 0, 0.008, 0));
    g.children[1]!.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    g.add(at(part(new THREE.CylinderGeometry(0.023, 0.023, 0.007, 24, 1, false, 0, arc), jam), 0, 0.01, 0));
    return g;
  };
  const whole = build(Math.PI * 2);
  const half = build(Math.PI * 1.3);
  group.add(whole, half);
  return { group, whole, half };
}
function setBiscuit(prop: BiscuitProp, state: Biscuit): void {
  prop.group.visible = state.visible;
  prop.group.position.set(state.p.x, state.p.y, state.p.z);
  prop.group.rotation.set(state.spin, state.turn, 0);
  prop.whole.visible = !state.bitten;
  prop.half.visible = state.bitten;
}

function makeCup(band: number, handleSide: number): { cup: THREE.Group; saucer: THREE.Mesh } {
  const china = lit(0xf7efdf, { roughness: 0.45, side: THREE.DoubleSide });
  const cup = new THREE.Group();
  cup.add(part(lathe([[0.001, 0.004], [0.028, 0.004], [0.04, 0.03], [0.045, 0.062]], 28), china));
  cup.add(at(part(new THREE.CylinderGeometry(0.0435, 0.041, 0.012, 28, 1, true), lit(band, { side: THREE.DoubleSide })), 0, 0.045, 0));
  const tea = part(new THREE.CircleGeometry(0.041, 24), lit(0xa9682f, { roughness: 0.3 }), 'none');
  tea.rotation.x = -Math.PI / 2;
  cup.add(at(tea, 0, 0.052, 0));
  cup.add(at(part(new THREE.TorusGeometry(0.019, 0.005, 8, 18), china), handleSide * 0.056, 0.034, 0));
  const saucer = part(lathe([[0.001, 0.001], [0.045, 0.001], [0.072, 0.008]], 28), china, 'receive');
  return { cup, saucer };
}

interface Visitor { group: THREE.Group; body: THREE.Group; eyes: [Eye, Eye]; mouth: THREE.Mesh }

/** The Shy Thing, in the round: a cream puff with lilac feet, freckles and a tuft. */
function makeVisitor(): Visitor {
  const cream = lit(0xfbf2de);
  const lilac = lit(0xb7a2d6);
  const group = new THREE.Group();
  const body = new THREE.Group();
  const R = 0.05;
  const shape = new THREE.Vector3(1.06, 1, 0.98);
  const puff = part(new THREE.SphereGeometry(R, 32, 24), cream, 'both');
  puff.scale.copy(shape);
  body.add(puff);
  body.position.y = 0.056;
  const eyes = [-1, 1].map(side => {
    const eye = makeEye(0.0165, cream);
    const where = onHead(R, shape, side * 0.52, -0.1);
    seat(eye.group, where);
    eye.group.position.addScaledVector(where.clone().normalize(), -0.0165 * 0.42);
    body.add(eye.group);
    return eye;
  }) as [Eye, Eye];
  for (const side of [-1, 1]) {
    const cheek = part(new THREE.CircleGeometry(0.008, 14), drawn(0xf3b9a6, { transparent: true, opacity: 0.75, depthWrite: false }), 'none');
    seat(cheek, onHead(R, shape, side * 1.0, -0.42, 1.015));
    cheek.scale.y = 0.62;
    body.add(cheek);
  }
  for (const [yaw, pitch, size] of [[-0.2, 0.62, 0.0036], [0.02, 0.76, 0.0028], [0.22, 0.6, 0.0034], [-0.02, 0.52, 0.0024]] as const) {
    const freckle = part(new THREE.CircleGeometry(size, 10), drawn(0xcdbbe6), 'none');
    seat(freckle, onHead(R, shape, yaw, pitch, 1.012));
    body.add(freckle);
  }
  for (const [x, lean] of [[-0.008, 0.35], [0.004, -0.1], [0.014, -0.5]] as const) {
    const strand = part(new THREE.CylinderGeometry(0.0016, 0.0024, 0.022, 6), lit(0xe8d8b6));
    strand.geometry.translate(0, 0.011, 0);
    strand.rotation.z = lean;
    body.add(at(strand, x, R * 0.97, 0));
  }
  const mouth = part(new THREE.SphereGeometry(0.006, 12, 10), drawn(0x7a4a55), 'none');
  seat(mouth, onHead(R, shape, 0, -0.62, 1.0));
  mouth.scale.set(0.85, 1.1, 0.4);
  body.add(mouth);
  for (const side of [-1, 1]) {
    const foot = part(new THREE.SphereGeometry(1, 16, 12), lilac);
    foot.scale.set(0.02, 0.0105, 0.028);
    group.add(at(foot, side * 0.022, 0.009, 0.014));
  }
  group.add(body);
  return { group, body, eyes, mouth };
}

// ---------------------------------------------------------------- the room

function buildRoom(scene: THREE.Scene): { lamp: THREE.Group } {
  const wallPaint = lit(0xefe3cf, { roughness: 1 });
  const panel = lit(0xe2d2b6, { roughness: 1 });
  const wood = lit(0xb08d68);
  const white = lit(CREAM, { roughness: 0.8 });

  const floor = part(new THREE.PlaneGeometry(14, 12), wood, 'receive');
  floor.rotation.x = -Math.PI / 2;
  scene.add(at(floor, 0, 0, 0.5));
  const rugOuter = part(new THREE.CircleGeometry(1.75, 64), lit(0xd9b0a0, { roughness: 1 }), 'receive');
  rugOuter.rotation.x = -Math.PI / 2;
  const rugInner = part(new THREE.CircleGeometry(1.5, 64), lit(0xe6c3b2, { roughness: 1 }), 'receive');
  rugInner.rotation.x = -Math.PI / 2;
  scene.add(at(rugOuter, 0, 0.004, 0), at(rugInner, 0, 0.008, 0));

  // The back wall, with an arched window in it.
  const WALL_Z = -2.4;
  const HEIGHT = 4.4;
  const wall = new THREE.Shape();
  wall.moveTo(-5, 0);
  wall.lineTo(5, 0);
  wall.lineTo(5, HEIGHT);
  wall.lineTo(-5, HEIGHT);
  wall.closePath();
  const opening = new THREE.Path();
  opening.moveTo(-0.75, 1.0);
  opening.lineTo(0.75, 1.0);
  opening.lineTo(0.75, 1.95);
  opening.absarc(0, 1.95, 0.75, 0, Math.PI, false);
  opening.lineTo(-0.75, 1.0);
  wall.holes.push(opening);
  scene.add(at(part(new THREE.ShapeGeometry(wall, 32), wallPaint, 'receive'), 0, 0, WALL_Z));
  // Panelling below a rail, on all three walls.
  for (const [x, z, turn, width] of [[0, WALL_Z + 0.02, 0, 10], [-3.58, 0, Math.PI / 2, 8], [3.58, 0, -Math.PI / 2, 8]] as const) {
    const board = part(new THREE.PlaneGeometry(width, 0.98), panel, 'receive');
    board.rotation.y = turn;
    scene.add(at(board, x, 0.49, z));
    const rail = part(new THREE.BoxGeometry(width, 0.05, 0.035), lit(0xd6c4a2), 'none');
    rail.rotation.y = turn;
    scene.add(at(rail, x, 0.98, z));
  }
  for (const side of [-1, 1]) {
    const sideWall = part(new THREE.PlaneGeometry(8, HEIGHT), wallPaint, 'receive');
    sideWall.rotation.y = -side * Math.PI / 2;
    scene.add(at(sideWall, side * 3.6, HEIGHT / 2, 0));
  }
  const ceiling = part(new THREE.PlaneGeometry(10, 8), lit(0xf3ead9, { roughness: 1 }), 'none');
  ceiling.rotation.x = Math.PI / 2;
  scene.add(at(ceiling, 0, HEIGHT, 0));

  // Window frame, and early evening outside it.
  const arch = part(new THREE.TorusGeometry(0.75, 0.04, 10, 40, Math.PI), white, 'none');
  scene.add(at(arch, 0, 1.95, WALL_Z + 0.02));
  for (const x of [-0.75, 0, 0.75]) scene.add(at(part(new THREE.BoxGeometry(x === 0 ? 0.04 : 0.08, x === 0 ? 1.7 : 0.95, 0.06), white, 'none'), x, x === 0 ? 1.85 : 1.475, WALL_Z + 0.02));
  scene.add(at(part(new THREE.BoxGeometry(1.5, 0.035, 0.05), white, 'none'), 0, 1.95, WALL_Z + 0.02));
  scene.add(at(part(new THREE.BoxGeometry(1.74, 0.06, 0.2), white, 'none'), 0, 0.99, WALL_Z + 0.06));
  const sky = new THREE.PlaneGeometry(7, 5, 1, 12);
  const colours: number[] = [];
  const top = new THREE.Color(0x8f9fd2);
  const middle = new THREE.Color(0xf1c8b8);
  const horizon = new THREE.Color(0xf8dfb4);
  const tint = new THREE.Color();
  for (let i = 0; i < sky.attributes.position!.count; i++) {
    const h = clamp01((sky.attributes.position!.getY(i) + 1.6) / 3);
    if (h > 0.45) tint.lerpColors(middle, top, (h - 0.45) / 0.55);
    else tint.lerpColors(horizon, middle, h / 0.45);
    colours.push(tint.r, tint.g, tint.b);
  }
  sky.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  scene.add(at(part(sky, drawn(0xffffff, { vertexColors: true }), 'none'), 0, 2.0, WALL_Z - 1.4));
  scene.add(at(part(new THREE.CircleGeometry(0.16, 32), drawn(0xfdf0cf), 'none'), 0.36, 1.7, WALL_Z - 1.35));
  for (const [x, y, rx, ry, colour] of [[-0.9, 0.75, 1.6, 0.62, 0xa9b89a], [0.9, 0.7, 1.5, 0.5, 0xb7c3a4], [0.1, 0.5, 1.3, 0.55, 0x9aad8e]] as const) {
    const hill = part(new THREE.CircleGeometry(1, 40), drawn(colour), 'none');
    hill.scale.set(rx, ry, 1);
    scene.add(at(hill, x, y, WALL_Z - 1.2 + x * 0.02));
  }

  // On the walls: a picture behind Pell, a shelf of books and a plant behind Ombo.
  const picture = (x: number, y: number, z: number, turn: number) => {
    const g = new THREE.Group();
    g.add(part(new THREE.BoxGeometry(0.62, 0.48, 0.03), white, 'none'));
    g.add(at(part(new THREE.PlaneGeometry(0.52, 0.38), drawn(0xcfdcc7), 'none'), 0, 0, 0.017));
    g.add(at(part(new THREE.CircleGeometry(0.06, 20), drawn(0xf3c9a0), 'none'), 0.12, 0.06, 0.018));
    const hills = new THREE.Shape();
    hills.moveTo(-0.26, -0.19);
    hills.lineTo(-0.08, 0.03);
    hills.lineTo(0.06, -0.1);
    hills.lineTo(0.15, -0.03);
    hills.lineTo(0.26, -0.19);
    g.add(at(part(new THREE.ShapeGeometry(hills), drawn(0x9db79a), 'none'), 0, 0, 0.019));
    g.rotation.y = turn;
    scene.add(at(g, x, y, z));
  };
  picture(-2.35, 1.72, WALL_Z + 0.03, 0);
  picture(-3.56, 1.62, -0.55, Math.PI / 2);
  const shelf = (x: number, y: number, z: number, turn: number) => {
    const g = new THREE.Group();
    g.add(part(new THREE.BoxGeometry(0.9, 0.04, 0.22), lit(0xc79f77), 'none'));
    for (const [bx, bh, colour] of [[-0.34, 0.24, 0xd98b76], [-0.26, 0.2, 0x7fa8b8], [-0.17, 0.27, 0xe6bf6a], [-0.08, 0.22, 0x9db79a]] as const) {
      g.add(at(part(new THREE.BoxGeometry(0.07, bh, 0.16), lit(colour), 'none'), bx, 0.02 + bh / 2, 0));
    }
    g.add(at(part(new THREE.CylinderGeometry(0.1, 0.08, 0.16, 20), lit(0xd9907a), 'none'), 0.24, 0.1, 0));
    for (const [angle, length] of [[-0.9, 0.24], [-0.35, 0.3], [0.2, 0.31], [0.75, 0.25], [-1.3, 0.17]] as const) {
      const leaf = part(new THREE.SphereGeometry(1, 14, 10), lit(angle > 0 ? 0x86b58a : 0x74a67d), 'none');
      leaf.scale.set(0.045, length / 2, 0.02);
      leaf.geometry.translate(0, 1, 0);
      leaf.rotation.z = -angle;
      g.add(at(leaf, 0.24, 0.17, 0));
    }
    g.rotation.y = turn;
    scene.add(at(g, x, y, z));
  };
  shelf(2.35, 1.56, WALL_Z + 0.12, 0);
  shelf(3.48, 1.5, -0.5, -Math.PI / 2);

  // The table, on one leg, and two stools.
  const top_ = lit(0xdbb386, { roughness: 0.7 });
  const under = lit(0xa97d55);
  scene.add(at(part(new THREE.CylinderGeometry(TABLE_R, TABLE_R, 0.035, 72), top_, 'both'), 0, T - 0.0175, 0));
  scene.add(at(part(new THREE.CylinderGeometry(TABLE_R - 0.04, TABLE_R - 0.07, 0.05, 48), under), 0, T - 0.06, 0));
  scene.add(at(part(new THREE.CylinderGeometry(0.05, 0.065, T - 0.08, 20), under), 0, (T - 0.08) / 2, 0));
  scene.add(at(part(new THREE.CylinderGeometry(0.2, 0.3, 0.05, 32), under, 'both'), 0, 0.025, 0));
  for (const who of ['a', 'b'] as const) {
    const wide = who === 'a' ? 0.22 : 0.28;
    scene.add(at(part(new THREE.CylinderGeometry(wide, wide - 0.02, 0.05, 32), lit(0xa67c56), 'both'), CAST[who].seat, HIP_Y - 0.085, 0));
    scene.add(at(part(new THREE.CylinderGeometry(0.035, 0.045, HIP_Y - 0.11, 14), lit(0x8f6a48)), CAST[who].seat, (HIP_Y - 0.11) / 2, 0));
    scene.add(at(part(new THREE.CylinderGeometry(0.14, 0.19, 0.035, 24), lit(0x8f6a48), 'both'), CAST[who].seat, 0.018, 0));
  }

  // The lamp over the table. Most of the light in the room comes from it.
  const lamp = new THREE.Group();
  lamp.add(at(part(new THREE.CylinderGeometry(0.006, 0.006, HEIGHT - 2.16, 6), lit(0x5d4838), 'none'), 0, (HEIGHT + 2.16) / 2, 0));
  lamp.add(at(part(new THREE.CylinderGeometry(0.09, 0.33, 0.26, 44, 1, true), lit(0xe3b44f, { side: THREE.DoubleSide, emissive: 0x8a5a16, roughness: 0.8 }), 'none'), 0, 2.03, 0));
  lamp.add(at(part(new THREE.SphereGeometry(0.05, 16, 12), drawn(0xfff3d1), 'none'), 0, 1.99, 0));
  scene.add(lamp);
  return { lamp };
}

// ---------------------------------------------------------------- the stage

/** Null when this browser cannot draw it. */
export function createStage(): Stage | null {
  const canvas = document.createElement('canvas');
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x141311);
  const camera = new THREE.PerspectiveCamera(24, ASPECT, 0.05, 40);

  // Light: the lamp, warm and from above; the evening through the window behind; and a soft fill from where the cameras are.
  renderer.toneMapping = THREE.NeutralToneMapping;
  scene.add(new THREE.HemisphereLight(0xfff0dc, 0x9a7b62, 1.75));
  const lampLight = new THREE.SpotLight(0xffd9a0, 7, 0, 1.2, 0.75, 1.1);
  lampLight.position.set(0, 1.97, 0);
  lampLight.target.position.set(0, 0, 0);
  lampLight.castShadow = true;
  lampLight.shadow.mapSize.set(2048, 2048);
  lampLight.shadow.camera.near = 0.2;
  lampLight.shadow.camera.far = 5;
  lampLight.shadow.bias = -0.0006;
  lampLight.shadow.normalBias = 0.012;
  lampLight.shadow.radius = 5;
  scene.add(lampLight, lampLight.target);
  const fill = new THREE.DirectionalLight(0xe6ebff, 1.0);
  fill.position.set(0.6, 2.2, 5);
  const rim = new THREE.DirectionalLight(0xffd2b0, 0.75);
  rim.position.set(-0.6, 2.3, -4);
  scene.add(fill, rim);

  const { lamp } = buildRoom(scene);
  const actors = { a: makeActor(scene, 'a'), b: makeActor(scene, 'b') };

  // Tea things.
  const plate = new THREE.Group();
  plate.add(part(lathe([[0.001, 0.003], [0.075, 0.003], [0.108, 0.013], [0.118, 0.015]], 44), lit(0xf7efdf, { roughness: 0.45, side: THREE.DoubleSide }), 'receive'));
  for (const [x, z] of [[0.07, 0.04], [-0.075, -0.02], [0.02, -0.08], [-0.03, 0.078], [0.085, -0.02]] as const) {
    plate.add(at(part(new THREE.SphereGeometry(0.0035, 6, 5), lit(0xd9a45f), 'none'), x, 0.007, z));
  }
  scene.add(plate);
  const biscuit = makeBiscuit();
  const bites = { a: makeBiscuit(), b: makeBiscuit(), thing: makeBiscuit() };
  scene.add(biscuit.group, bites.a.group, bites.b.group, bites.thing.group);
  const cupA = makeCup(0x86b6b8, -1);
  const cupB = makeCup(0xeda98f, 1);
  scene.add(cupA.cup, cupB.cup, cupA.saucer, cupB.saucer);
  const teapot = at(new THREE.Group(), TEAPOT.x, TEAPOT.y, TEAPOT.z);
  const glaze = lit(0x3d8f9c, { roughness: 0.35 });
  teapot.add(part(lathe([[0.001, 0], [0.052, 0], [0.086, 0.04], [0.09, 0.076], [0.07, 0.116], [0.04, 0.132]], 36), glaze, 'both'));
  const lid = new THREE.Group();
  lid.add(part(lathe([[0.001, 0.024], [0.02, 0.018], [0.045, 0.004], [0.05, 0]], 28), glaze));
  lid.add(at(part(new THREE.SphereGeometry(0.013, 14, 10), lit(0xe3b44f, { roughness: 0.4 })), 0, 0.034, 0));
  teapot.add(at(lid, 0, 0.13, 0));
  const spout = part(new THREE.CylinderGeometry(0.011, 0.02, 0.1, 12), glaze);
  spout.rotation.z = -0.9;
  teapot.add(at(spout, 0.11, 0.085, 0));
  const grip = part(new THREE.TorusGeometry(0.04, 0.009, 8, 20, Math.PI), glaze);
  grip.rotation.z = Math.PI / 2;
  teapot.add(at(grip, -0.085, 0.07, 0));
  scene.add(teapot);
  // Ombo's tin.
  const tinRed = lit(0xc8454a, { roughness: 0.4, side: THREE.DoubleSide });
  const tin = new THREE.Group();
  tin.add(at(part(new THREE.CylinderGeometry(0.086, 0.086, 0.075, 36, 1, true), tinRed, 'both'), 0, 0.0375, 0));
  tin.add(at(part(new THREE.CylinderGeometry(0.0875, 0.0875, 0.018, 36, 1, true), lit(0xf2ddb0, { side: THREE.DoubleSide })), 0, 0.04, 0));
  tin.add(at(part(new THREE.CylinderGeometry(0.086, 0.086, 0.004, 36), tinRed), 0, 0.002, 0));
  for (const [x, z, y, turn] of [[0, 0, 0.052, 0], [-0.036, 0.022, 0.064, 0.5], [0.034, -0.02, 0.066, -0.6], [0.012, 0.04, 0.074, 0.3], [-0.02, -0.04, 0.07, -0.2]] as const) {
    const spare = makeBiscuit();
    spare.half.visible = false;
    spare.group.rotation.set(turn * 0.5, 0, turn * 0.4);
    tin.add(at(spare.group, x, y, z));
  }
  const tinLid = new THREE.Group();
  tinLid.add(part(new THREE.CylinderGeometry(0.09, 0.09, 0.016, 36), tinRed, 'both'));
  tinLid.add(at(part(new THREE.SphereGeometry(0.012, 12, 10), lit(0xf2ddb0)), 0, 0.016, 0));
  scene.add(tin, tinLid);
  const visitor = makeVisitor();
  scene.add(visitor.group);

  const visitorLook = new THREE.Vector3();
  function apply(w: World, t: number): void {
    setActor(actors.a, w.a, t);
    setActor(actors.b, w.b, t);
    const jolt = w.rattle * 0.007 * Math.abs(Math.sin(t * 60));
    plate.position.set(w.plate.p.x, w.plate.p.y, w.plate.p.z);
    plate.rotation.set(w.plate.tiltX, 0, w.plate.tiltZ);
    setBiscuit(biscuit, w.biscuit);
    setBiscuit(bites.a, w.bites.a);
    setBiscuit(bites.b, w.bites.b);
    setBiscuit(bites.thing, w.bites.thing);
    cupA.saucer.position.set(w.cupA.p.x, T + jolt * 0.5, w.cupA.p.z);
    cupA.cup.position.set(w.cupA.p.x, w.cupA.p.y + jolt, w.cupA.p.z);
    cupB.saucer.position.set(0.3, T + jolt * 0.5, 0.17);
    cupB.cup.position.set(w.cupB.p.x, w.cupB.p.y + (w.cupB.p.y < T + 0.01 ? jolt : 0), w.cupB.p.z);
    cupB.cup.rotation.z = w.cupB.tilt;
    lid.position.y = 0.13 + jolt * 1.4;
    lid.rotation.z = w.rattle * 0.12 * Math.sin(t * 47);
    tin.visible = w.tin.here;
    tinLid.visible = w.tin.here;
    tin.position.set(w.tin.p.x, w.tin.p.y, w.tin.p.z);
    tinLid.position.set(w.tin.lid.x, w.tin.lid.y, w.tin.lid.z);
    tinLid.rotation.z = w.tin.lidTilt;

    const thing = w.thing;
    visitor.group.visible = thing.here;
    if (thing.here) {
      visitor.group.position.set(thing.p.x, thing.p.y, thing.p.z);
      visitor.group.rotation.y = thing.yaw;
      const chew = thing.chew * Math.sin(t * 15) * 0.035;
      visitor.group.scale.set(1 + (1 - thing.squash) * 0.6 - chew, thing.squash + chew, 1 + (1 - thing.squash) * 0.6);
      visitor.group.updateMatrixWorld(true);
      visitorLook.set(thing.look.x, thing.look.y, thing.look.z);
      // Wide-eyed by nature.
      for (const eye of visitor.eyes) setEye(eye, visitorLook, thing.eye * 1.22, 0, thing.happy > 0.5 ? 1 : 0);
      visitor.mouth.visible = thing.eep > 0.3;
    }
  }

  let cssWidth = 2;
  let cssHeight = 1;
  let density = 1;
  function draw(t: number, shot: ShotId): World {
    const w = worldAt(t);
    apply(w, t);
    const pose = cameraAt(shot, t);
    camera.fov = pose.fov;
    camera.position.set(pose.pos.x, pose.pos.y, pose.pos.z);
    camera.up.set(pose.up.x, pose.up.y, pose.up.z);
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    camera.updateProjectionMatrix();
    // The overhead camera hangs where the lamp is, so for that shot the lamp is lifted out, as it would be on a set.
    lamp.visible = shot !== 'top' && shot !== 'plateTop';
    renderer.render(scene, camera);
    return w;
  }

  return {
    canvas,
    resize(width, height, dpr) {
      cssWidth = Math.max(2, width);
      cssHeight = Math.max(1, height);
      density = dpr;
      renderer.setPixelRatio(density);
      renderer.setSize(cssWidth, cssHeight, false);
    },
    render(t, shot) {
      const w = draw(t, shot);
      canvas.style.opacity = (1 - w.fade).toFixed(3);
    },
    still(ctx, t, shot, x, y, width, height) {
      const scale = Math.min(2, window.devicePixelRatio || 1);
      renderer.setPixelRatio(1);
      renderer.setSize(Math.max(2, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), false);
      const w = draw(t, shot);
      ctx.drawImage(canvas, x, y, width, height);
      if (w.fade > 0.003) {
        ctx.fillStyle = `rgba(20,19,17,${w.fade.toFixed(3)})`;
        ctx.fillRect(x, y, width, height);
      }
      renderer.setPixelRatio(density);
      renderer.setSize(cssWidth, cssHeight, false);
    },
    peek(target, t, shot) {
      const width = Math.min(target.width, canvas.width);
      const height = Math.min(target.height, canvas.height);
      renderer.setViewport(0, 0, width / density, height / density);
      renderer.setScissor(0, 0, width / density, height / density);
      renderer.setScissorTest(true);
      const w = draw(t, shot);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, cssWidth, cssHeight);
      const ctx = target.getContext('2d')!;
      // WebGL counts from the bottom of the canvas, the copy from the top.
      ctx.drawImage(canvas, 0, canvas.height - height, width, height, 0, 0, target.width, target.height);
      if (w.fade > 0.003) {
        ctx.fillStyle = `rgba(20,19,17,${w.fade.toFixed(3)})`;
        ctx.fillRect(0, 0, target.width, target.height);
      }
    },
    dispose() {
      scene.traverse(object => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
      });
      renderer.dispose();
      canvas.remove();
    },
  };
}
