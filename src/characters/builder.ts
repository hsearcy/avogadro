import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Genome } from './genome';
import { PALETTES, INK, EYE_WHITE, type Palette } from '../art/palette';
import {
  MAX_BONES,
  MAX_BLOBS,
  createBlobUniforms,
  createBodyMaterial,
  createOutlineMaterial,
  type BlobUniforms,
} from '../art/BlobMaterial';

/** A metaball segment, defined in its bone's local space. */
interface BlobDef {
  bone: number;
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
}

/** Static measurements the locomotion controller animates against. */
export interface RigDims {
  scale: number;
  hipHeight: number;
  torsoLen: number;
  torsoR: number;
  headR: number;
  neckLen: number;
  legSockets: THREE.Vector3[]; // offsets from hip center, character facing +Z
  legParity: number[]; // gait phase group per leg (diagonal trot / tripod)
  legUpper: number;
  legLower: number;
  footR: number;
  shoulderSockets: THREE.Vector3[];
  armLen: number;
  handR: number;
  earLen: number;
  tailLen: number;
  wingSpan: number;
}

export class CharacterRig {
  readonly group = new THREE.Group();
  readonly uniforms: BlobUniforms;
  readonly bones: THREE.Matrix4[];
  readonly boneIds = new Map<string, number>();
  readonly dims: RigDims;
  readonly palette: Palette;
  readonly eyeLocal: THREE.Matrix4[] = [];
  private readonly blobDefs: BlobDef[] = [];
  private readonly bodyGeometry: THREE.BufferGeometry;
  private readonly bodyMaterial: THREE.ShaderMaterial;
  private readonly outlineMaterial: THREE.ShaderMaterial;
  private boneCount = 0;

  constructor(readonly genome: Genome) {
    this.palette = PALETTES[genome.paletteIndex % PALETTES.length];
    this.uniforms = createBlobUniforms(genome.scale);
    this.bones = this.uniforms.bones.value;
    this.dims = computeDims(genome);

    const parts: THREE.BufferGeometry[] = [];
    buildBody(this, parts);

    this.bodyGeometry = mergeGeometries(parts, false)!;
    parts.forEach((p) => p.dispose());
    this.bodyMaterial = createBodyMaterial(this.uniforms);
    this.outlineMaterial = createOutlineMaterial(this.uniforms);

    const body = new THREE.Mesh(this.bodyGeometry, this.bodyMaterial);
    const outline = new THREE.Mesh(this.bodyGeometry, this.outlineMaterial);
    // Bones live in world space, so the meshes stay at identity and we skip
    // frustum culling (a dozen characters, all on screen anyway).
    body.frustumCulled = false;
    outline.frustumCulled = false;
    this.group.add(body, outline);
  }

  bone(name: string): number {
    let id = this.boneIds.get(name);
    if (id === undefined) {
      id = this.boneCount++;
      if (id >= MAX_BONES) throw new Error(`bone budget exceeded at "${name}"`);
      this.boneIds.set(name, id);
    }
    return id;
  }

  addBlob(bone: number, a: THREE.Vector3, b: THREE.Vector3, r: number): void {
    if (this.blobDefs.length >= MAX_BLOBS) return; // degrade gracefully
    this.blobDefs.push({ bone, a: a.clone(), b: b.clone(), r });
  }

  setBone(name: string, mat: THREE.Matrix4): void {
    this.bones[this.bone(name)].copy(mat);
  }

  /** Push bone-local blob definitions through current bone matrices. */
  commitBlobs(): void {
    const { blobsA, blobsB, blobCount } = this.uniforms;
    blobCount.value = this.blobDefs.length;
    for (let i = 0; i < this.blobDefs.length; i++) {
      const def = this.blobDefs[i];
      const m = this.bones[def.bone];
      _v.copy(def.a).applyMatrix4(m);
      blobsA.value[i].set(_v.x, _v.y, _v.z, def.r);
      _v.copy(def.b).applyMatrix4(m);
      blobsB.value[i].set(_v.x, _v.y, _v.z, def.r);
    }
  }

  dispose(): void {
    this.bodyGeometry.dispose();
    this.bodyMaterial.dispose();
    this.outlineMaterial.dispose();
  }
}

const _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// Geometry assembly
// ---------------------------------------------------------------------------

const FLAG_BLOB = 0;
const FLAG_FLAT = 1;
const FLAG_GEO = 2;

export function tagPart(
  geo: THREE.BufferGeometry,
  boneId: number,
  color: THREE.Color,
  flag: number,
): THREE.BufferGeometry {
  const count = geo.attributes.position.count;
  const bones = new Float32Array(count).fill(boneId);
  const flags = new Float32Array(count).fill(flag);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  geo.setAttribute('boneIndex', new THREE.BufferAttribute(bones, 1));
  geo.setAttribute('flag', new THREE.BufferAttribute(flags, 1));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export function sphereGeo(r: number): THREE.BufferGeometry {
  return new THREE.SphereGeometry(r, 14, 10);
}

/** Capsule hanging from its origin: segment (0,0,0) → (0,-len,0). */
function hangingCapsule(r: number, len: number): THREE.BufferGeometry {
  const geo = new THREE.CapsuleGeometry(r, len, 4, 12);
  geo.translate(0, -len / 2, 0);
  return geo;
}

/** Linearly scale a geometry's XZ along its Y extent (torso taper). */
function taperY(geo: THREE.BufferGeometry, topScale: number): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - min.y) / Math.max(1e-5, max.y - min.y);
    const s = 1 + (topScale - 1) * t;
    pos.setX(i, pos.getX(i) * s);
    pos.setZ(i, pos.getZ(i) * s);
  }
  geo.computeVertexNormals();
  return geo;
}

function computeDims(g: Genome): RigDims {
  const s = g.scale;
  const torsoR = g.torso.radius * s;
  const torsoLen = g.torso.length * s;
  const thick = g.limbs.thickness * s;
  const legTotal = g.limbs.legLength * s * (g.plan === 'bug' ? 0.75 : 1.0);
  const horizontal = g.plan === 'quad' || g.plan === 'bug';

  const legSockets: THREE.Vector3[] = [];
  const legParity: number[] = [];
  const sideX = torsoR * (g.plan === 'bug' ? 0.85 : 0.6);
  if (g.legCount === 2) {
    legSockets.push(new THREE.Vector3(-sideX, 0, 0), new THREE.Vector3(sideX, 0, 0));
    legParity.push(0, 1);
  } else if (g.legCount > 0) {
    const rows = g.legCount / 2;
    const span = horizontal ? torsoLen * 0.55 : torsoR;
    for (let row = 0; row < rows; row++) {
      const z = rows === 1 ? 0 : span - (2 * span * row) / (rows - 1);
      legSockets.push(new THREE.Vector3(-sideX, 0, z), new THREE.Vector3(sideX, 0, z));
      // Diagonal trot for quads, tripod-ish alternation for bugs.
      legParity.push(row % 2, (row + 1) % 2);
    }
  }

  return {
    scale: s,
    hipHeight: g.legCount > 0 ? legTotal * 0.82 + thick : torsoR * 0.85,
    torsoLen,
    torsoR,
    headR: torsoR * g.head.radius * 1.35,
    neckLen: g.head.neck * torsoR,
    legSockets,
    legParity,
    legUpper: legTotal * 0.52,
    legLower: legTotal * 0.52,
    footR: thick * 1.5,
    shoulderSockets: [
      new THREE.Vector3(-torsoR * 0.92, torsoLen * 0.28, 0),
      new THREE.Vector3(torsoR * 0.92, torsoLen * 0.28, 0),
    ],
    armLen: g.limbs.armLength * s * 0.55,
    handR: thick * 1.45,
    earLen: torsoR * (g.ears === 'bunny' ? 1.5 : g.ears === 'antenna' ? 1.1 : 0.45),
    tailLen: torsoR * 1.1,
    wingSpan: g.wingSize * s * 0.85,
  };
}

function buildBody(rig: CharacterRig, parts: THREE.BufferGeometry[]): void {
  const g = rig.genome;
  const d = rig.dims;
  const pal = rig.palette;
  const thick = g.limbs.thickness * g.scale;
  const horizontal = g.plan === 'quad' || g.plan === 'bug';
  const zero = new THREE.Vector3();

  const add = (geo: THREE.BufferGeometry, boneName: string, color: THREE.Color, flag = FLAG_BLOB) =>
    parts.push(tagPart(geo, rig.bone(boneName), color, flag));

  // --- Torso (bone origin at torso center) ------------------------------
  const torso = rig.bone('torso');
  if (g.plan === 'hopper') {
    // Pear: fat base blob + smaller crown, reads as one mass through the field.
    const rBase = d.torsoR * 1.15;
    const rTop = d.torsoR * 0.8;
    add(sphereGeo(rBase), 'torso', pal.body);
    const topOff = new THREE.Vector3(0, rBase * 0.85, 0);
    add(sphereGeo(rTop).translate(topOff.x, topOff.y, topOff.z), 'torso', pal.body);
    rig.addBlob(torso, zero, topOff, (rBase + rTop) / 2);
    rig.addBlob(torso, zero, zero, rBase);
  } else if (horizontal) {
    const len = d.torsoLen * 1.15;
    const cap = new THREE.CapsuleGeometry(d.torsoR, len, 4, 12);
    cap.rotateX(Math.PI / 2); // lie along Z, head end at +Z
    add(taperY(cap, 1), 'torso', pal.body);
    rig.addBlob(torso, new THREE.Vector3(0, 0, -len / 2), new THREE.Vector3(0, 0, len / 2), d.torsoR);
  } else {
    const cap = new THREE.CapsuleGeometry(d.torsoR, d.torsoLen, 4, 12);
    add(taperY(cap, g.torso.taper), 'torso', pal.body);
    rig.addBlob(
      torso,
      new THREE.Vector3(0, -d.torsoLen / 2, 0),
      new THREE.Vector3(0, d.torsoLen / 2, 0),
      d.torsoR * (1 + g.torso.taper) * 0.5,
    );
  }

  // Belly patch: a softer, lighter blob pushing through the front.
  const bellyR = d.torsoR * 0.8;
  const bellyPos = horizontal
    ? new THREE.Vector3(0, -d.torsoR * 0.35, d.torsoLen * 0.1)
    : new THREE.Vector3(0, -d.torsoLen * (0.5 - g.torso.bellyBias * 0.35), d.torsoR * 0.42);
  add(sphereGeo(bellyR).translate(bellyPos.x, bellyPos.y, bellyPos.z), 'torso', pal.belly);
  rig.addBlob(torso, bellyPos, bellyPos, bellyR);

  // --- Head + face -------------------------------------------------------
  const head = rig.bone('head');
  add(sphereGeo(d.headR), 'head', pal.body);
  rig.addBlob(head, zero, zero, d.headR);

  const eyeR = g.eyes.size * g.scale;
  const eyeDir = new THREE.Vector3(0, 0, 0);
  for (const side of [-1, 1]) {
    eyeDir.set(side * g.eyes.spacing * 0.7, g.eyes.height * 0.55, 1).normalize();
    const eyePos = eyeDir.clone().multiplyScalar(d.headR * 0.92);
    const look = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), eyeDir);
    const local = new THREE.Matrix4().compose(eyePos, look, new THREE.Vector3(1, 1, 1));
    rig.eyeLocal.push(local);
    const eyeBone = side < 0 ? 'eyeL' : 'eyeR';
    add(sphereGeo(eyeR), eyeBone, EYE_WHITE, FLAG_FLAT);
    add(sphereGeo(eyeR * 0.55).translate(0, 0, eyeR * 0.62), eyeBone, INK, FLAG_FLAT);
  }

  if (g.mouth) {
    const mDir = new THREE.Vector3(0, g.eyes.height * 0.55 - 0.55, 1).normalize();
    const mPos = mDir.multiplyScalar(d.headR * 0.95);
    const mouth = sphereGeo(d.headR * 0.16);
    mouth.scale(1.6, 0.55, 0.5);
    add(mouth.translate(mPos.x, mPos.y, mPos.z), 'head', INK, FLAG_FLAT);
  }
  if (g.cheeks) {
    for (const side of [-1, 1]) {
      const cDir = new THREE.Vector3(side * 0.75, g.eyes.height * 0.55 - 0.35, 0.72).normalize();
      const cPos = cDir.multiplyScalar(d.headR * 0.95);
      const cheek = sphereGeo(d.headR * 0.17);
      cheek.scale(1, 0.75, 0.45);
      add(cheek.translate(cPos.x, cPos.y, cPos.z), 'head', pal.cheek, FLAG_FLAT);
    }
  }

  // --- Ears / antennae / nubs -------------------------------------------
  if (g.ears !== 'none') {
    for (const side of ['earL', 'earR'] as const) {
      const bone = rig.bone(side);
      if (g.ears === 'bunny') {
        const ear = new THREE.CapsuleGeometry(d.headR * 0.28, d.earLen, 4, 10);
        ear.translate(0, d.earLen / 2, 0);
        add(ear, side, pal.body);
        rig.addBlob(bone, zero, new THREE.Vector3(0, d.earLen, 0), d.headR * 0.28);
      } else if (g.ears === 'antenna') {
        const stem = new THREE.CapsuleGeometry(thick * 0.4, d.earLen, 3, 8);
        stem.translate(0, d.earLen / 2, 0);
        add(stem, side, pal.body);
        add(sphereGeo(thick * 1.1).translate(0, d.earLen, 0), side, pal.accent);
        rig.addBlob(bone, new THREE.Vector3(0, d.earLen, 0), new THREE.Vector3(0, d.earLen, 0), thick * 1.1);
      } else {
        add(sphereGeo(d.headR * 0.38), side, pal.body);
        rig.addBlob(bone, zero, zero, d.headR * 0.38);
      }
    }
  }

  // --- Legs ---------------------------------------------------------------
  const singleSegLegs = g.legCount >= 6;
  for (let i = 0; i < g.legCount; i++) {
    if (singleSegLegs) {
      add(hangingCapsule(thick * 0.8, d.legUpper + d.legLower), `legU${i}`, pal.body);
      rig.addBlob(rig.bone(`legU${i}`), zero, new THREE.Vector3(0, -(d.legUpper + d.legLower), 0), thick * 0.8);
    } else {
      add(hangingCapsule(thick, d.legUpper), `legU${i}`, pal.body);
      rig.addBlob(rig.bone(`legU${i}`), zero, new THREE.Vector3(0, -d.legUpper, 0), thick);
      add(hangingCapsule(thick * 0.9, d.legLower), `legL${i}`, pal.body);
      const foot = sphereGeo(d.footR);
      foot.scale(1.1, 0.75, 1.25);
      add(foot.translate(0, -d.legLower, thick * 0.4), `legL${i}`, pal.body);
      rig.addBlob(rig.bone(`legL${i}`), zero, new THREE.Vector3(0, -d.legLower, 0), thick * 0.9);
    }
  }

  // --- Arms (single dangly segment + mitt) --------------------------------
  if (g.hasArms) {
    for (const side of ['armL', 'armR'] as const) {
      const bone = rig.bone(side);
      add(hangingCapsule(thick * 0.85, d.armLen), side, pal.body);
      add(sphereGeo(d.handR).translate(0, -d.armLen, 0), side, pal.body);
      rig.addBlob(bone, zero, new THREE.Vector3(0, -d.armLen, 0), thick * 0.85);
    }
  }

  // --- Tail (two chained puffs) -------------------------------------------
  if (g.tail && g.plan !== 'flyer') {
    add(sphereGeo(d.torsoR * 0.42), 'tail0', pal.body);
    rig.addBlob(rig.bone('tail0'), zero, zero, d.torsoR * 0.42);
    add(sphereGeo(d.torsoR * 0.3), 'tail1', pal.accent);
    rig.addBlob(rig.bone('tail1'), zero, zero, d.torsoR * 0.3);
  }

  // --- Wings (thin — geometric normals, no blob) ---------------------------
  if (g.plan === 'flyer') {
    for (const side of [-1, 1]) {
      const wing = sphereGeo(d.wingSpan);
      wing.scale(1.35, 0.14, 0.5);
      wing.translate(side * d.wingSpan * 1.15, 0, 0);
      add(wing, side < 0 ? 'wingL' : 'wingR', pal.belly, FLAG_GEO);
    }
  }
}

const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _dir = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Compose a bone matrix that hangs a -Y capsule from `a` toward `b`. */
export function segmentBone(out: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3): void {
  _dir.subVectors(b, a);
  const len = _dir.length();
  if (len < 1e-6) _dir.copy(DOWN);
  else _dir.divideScalar(len);
  _quat.setFromUnitVectors(DOWN, _dir);
  out.compose(a, _quat, _scale.set(1, 1, 1));
}

export { UP };
