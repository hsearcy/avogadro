import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tagPart, sphereGeo } from '../characters/builder';
import {
  MAX_BLOBS,
  createBlobUniforms,
  createBodyMaterial,
  createOutlineMaterial,
} from '../art/BlobMaterial';
import { rng } from '../characters/genome';

/**
 * Meadow furniture in the same seamless-blob toon style as the creatures:
 * blobby trees, boulders, bushes and flowers. Static — bones are identity and
 * the metaball field is committed once. Props batch into spatial clusters so
 * each cluster is ONE body draw + ONE outline draw with its own ≤24-blob field.
 */

const TRUNK = new THREE.Color(0xb08968);
const TRUNK_DARK = new THREE.Color(0x9c6644);
const CANOPIES = [0x74c69d, 0x52b788, 0x83d483, 0x67b99a].map((c) => new THREE.Color(c));
const ROCK = new THREE.Color(0xb8c0c8);
const ROCK_DARK = new THREE.Color(0xa3adb8);
const BUSH = new THREE.Color(0x8fd694);
const FLOWER_COLORS = [0xff8fab, 0xffd43b, 0x74c0fc, 0xffa94d, 0xe599f7].map(
  (c) => new THREE.Color(c),
);
const STEM = new THREE.Color(0x74c69d);

const FLAG_BLOB = 0;
const FLAG_GEO = 2;

class PropCluster {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly blobs: { a: THREE.Vector3; b: THREE.Vector3; r: number }[] = [];

  sphere(pos: THREE.Vector3, r: number, color: THREE.Color, blob = true, squashY = 1): void {
    const geo = sphereGeo(r);
    if (squashY !== 1) geo.scale(1, squashY, 1);
    geo.translate(pos.x, pos.y, pos.z);
    this.parts.push(tagPart(geo, 0, color, blob ? FLAG_BLOB : FLAG_GEO));
    if (blob && this.blobs.length < MAX_BLOBS) {
      this.blobs.push({ a: pos.clone(), b: pos.clone(), r: r * squashY });
    }
  }

  capsule(a: THREE.Vector3, b: THREE.Vector3, r: number, color: THREE.Color, blob = true): void {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = new THREE.CapsuleGeometry(r, len, 4, 10);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    geo.applyQuaternion(quat);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    geo.translate(mid.x, mid.y, mid.z);
    this.parts.push(tagPart(geo, 0, color, blob ? FLAG_BLOB : FLAG_GEO));
    if (blob && this.blobs.length < MAX_BLOBS) this.blobs.push({ a: a.clone(), b: b.clone(), r });
  }

  get blobCount(): number {
    return this.blobs.length;
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  build(): { group: THREE.Group; dispose(): void } {
    const uniforms = createBlobUniforms(1.6); // softer field for big props
    uniforms.bones.value[0].identity();
    uniforms.blobCount.value = this.blobs.length;
    this.blobs.forEach((b, i) => {
      uniforms.blobsA.value[i].set(b.a.x, b.a.y, b.a.z, b.r);
      uniforms.blobsB.value[i].set(b.b.x, b.b.y, b.b.z, b.r);
    });
    const geometry = mergeGeometries(this.parts, false)!;
    this.parts.forEach((p) => p.dispose());
    const body = createBodyMaterial(uniforms);
    const outline = createOutlineMaterial(uniforms);
    const group = new THREE.Group();
    const bodyMesh = new THREE.Mesh(geometry, body);
    const outlineMesh = new THREE.Mesh(geometry, outline);
    bodyMesh.frustumCulled = false;
    outlineMesh.frustumCulled = false;
    group.add(bodyMesh, outlineMesh);
    return {
      group,
      dispose() {
        geometry.dispose();
        body.dispose();
        outline.dispose();
      },
    };
  }
}

const _p = new THREE.Vector3();

function addTree(c: PropCluster, x: number, z: number, r: () => number): void {
  const h = 1.6 + r() * 1.3;
  const trunkR = 0.14 + r() * 0.08;
  c.capsule(_p.set(x, 0, z).clone(), new THREE.Vector3(x + (r() - 0.5) * 0.5, h, z), trunkR, r() < 0.5 ? TRUNK : TRUNK_DARK);
  const canopy = CANOPIES[Math.floor(r() * CANOPIES.length)];
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const cr = 0.55 + r() * 0.5;
    c.sphere(
      new THREE.Vector3(x + (r() - 0.5) * 1.1, h + (r() - 0.2) * 0.7, z + (r() - 0.5) * 1.1),
      cr,
      canopy,
    );
  }
  // A couple of fruit dots for candy contrast.
  if (r() < 0.6) {
    const fruit = FLOWER_COLORS[Math.floor(r() * FLOWER_COLORS.length)];
    c.sphere(new THREE.Vector3(x + (r() - 0.5) * 1.2, h + r() * 0.4, z + (r() - 0.5) * 1.2), 0.09, fruit, false);
  }
}

function addRock(c: PropCluster, x: number, z: number, r: () => number): void {
  const base = 0.35 + r() * 0.45;
  c.sphere(new THREE.Vector3(x, base * 0.35, z), base, r() < 0.5 ? ROCK : ROCK_DARK, true, 0.62);
  if (r() < 0.7) {
    c.sphere(
      new THREE.Vector3(x + (r() - 0.5) * base * 1.6, base * 0.28, z + (r() - 0.5) * base * 1.6),
      base * 0.55,
      ROCK_DARK,
      true,
      0.62,
    );
  }
}

function addBush(c: PropCluster, x: number, z: number, r: () => number): void {
  const n = 2 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    c.sphere(
      new THREE.Vector3(x + (r() - 0.5) * 0.8, 0.18 + r() * 0.15, z + (r() - 0.5) * 0.8),
      0.3 + r() * 0.2,
      BUSH,
    );
  }
}

function addFlower(c: PropCluster, x: number, z: number, r: () => number): void {
  const h = 0.22 + r() * 0.18;
  c.capsule(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, h, z), 0.025, STEM, false);
  c.sphere(
    new THREE.Vector3(x, h + 0.07, z),
    0.09 + r() * 0.05,
    FLOWER_COLORS[Math.floor(r() * FLOWER_COLORS.length)],
    false,
  );
}

const CHUNK = 14; // world units per terrain chunk
const VIEW_CHUNKS = 2; // Chebyshev radius of live chunks around the buddy

interface Chunk {
  group: THREE.Group;
  obstacles: { x: number; z: number; r: number }[];
  dispose(): void;
}

/** Deterministic per-chunk content: same coordinates always grow the same trees. */
function buildChunk(cx: number, cz: number, worldSeed: number): Chunk | null {
  const r = rng(((cx * 73856093) ^ (cz * 19349663) ^ worldSeed) >>> 0);
  const cluster = new PropCluster();
  const obstacles: Chunk['obstacles'] = [];
  const place = () => [
    (cx + 0.08 + r() * 0.84) * CHUNK,
    (cz + 0.08 + r() * 0.84) * CHUNK,
  ] as const;

  const trees = Math.floor(r() * 3); // 0-2
  for (let i = 0; i < trees; i++) {
    const [x, z] = place();
    // Keep the spawn area airy so first battles have room.
    if (Math.hypot(x, z) < 6) continue;
    addTree(cluster, x, z, r);
    obstacles.push({ x, z, r: 0.7 });
  }
  if (r() < 0.55) {
    const [x, z] = place();
    if (Math.hypot(x, z) >= 5) {
      addRock(cluster, x, z, r);
      obstacles.push({ x, z, r: 0.9 });
    }
  }
  if (r() < 0.7) {
    const [x, z] = place();
    addBush(cluster, x, z, r);
  }
  const flowers = 2 + Math.floor(r() * 4);
  for (let i = 0; i < flowers; i++) {
    const [x, z] = place();
    addFlower(cluster, x, z, r);
  }
  if (cluster.empty) return null;
  const built = cluster.build();
  return { group: built.group, obstacles, dispose: built.dispose };
}

/**
 * Infinite meadow furniture: deterministic chunks stream in around the buddy
 * as it roams and are disposed when left far behind. `obstacles` is a stable
 * array reference, rebuilt in place, so creatures can hold onto it.
 */
export class ChunkedProps {
  readonly group = new THREE.Group();
  readonly obstacles: { x: number; z: number; r: number }[] = [];
  private readonly chunks = new Map<string, Chunk | null>();
  private lastCx = Infinity;
  private lastCz = Infinity;

  constructor(private readonly worldSeed = 20260706) {}

  update(center: THREE.Vector3): void {
    const cx = Math.floor(center.x / CHUNK);
    const cz = Math.floor(center.z / CHUNK);
    if (cx === this.lastCx && cz === this.lastCz) return;
    this.lastCx = cx;
    this.lastCz = cz;

    const needed = new Set<string>();
    for (let dx = -VIEW_CHUNKS; dx <= VIEW_CHUNKS; dx++) {
      for (let dz = -VIEW_CHUNKS; dz <= VIEW_CHUNKS; dz++) {
        needed.add(`${cx + dx},${cz + dz}`);
      }
    }
    for (const [key, chunk] of this.chunks) {
      if (!needed.has(key)) {
        if (chunk) {
          this.group.remove(chunk.group);
          chunk.dispose();
        }
        this.chunks.delete(key);
      }
    }
    for (const key of needed) {
      if (!this.chunks.has(key)) {
        const [kx, kz] = key.split(',').map(Number);
        const chunk = buildChunk(kx, kz, this.worldSeed);
        this.chunks.set(key, chunk);
        if (chunk) this.group.add(chunk.group);
      }
    }
    this.obstacles.length = 0;
    for (const chunk of this.chunks.values()) {
      if (chunk) this.obstacles.push(...chunk.obstacles);
    }
  }

  dispose(): void {
    for (const chunk of this.chunks.values()) chunk?.dispose();
    this.chunks.clear();
  }
}
