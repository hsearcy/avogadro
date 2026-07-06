import * as THREE from 'three';

interface Puff {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const DUST_COLOR = new THREE.Color(0xfff6e8);

/**
 * Pooled dust puffs: little flat-shaded spheres that pop outward, ease up,
 * and shrink to nothing. No transparency, no sorting — mobile-cheap juice.
 */
export class DustPool {
  readonly mesh: THREE.InstancedMesh;
  private readonly puffs: Puff[];

  constructor(count = 96) {
    const geo = new THREE.SphereGeometry(1, 8, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) this.mesh.setColorAt(i, DUST_COLOR);
    this.mesh.frustumCulled = false;
    this.puffs = Array.from({ length: count }, () => ({
      alive: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 1,
      size: 1,
    }));
  }

  burst(center: THREE.Vector3, strength: number, color?: THREE.Color): void {
    const n = Math.round(4 + strength * 5);
    for (let k = 0; k < n; k++) {
      const p = this.puffs.find((x) => !x.alive);
      if (!p) return;
      const i = this.puffs.indexOf(p);
      const a = Math.random() * Math.PI * 2;
      p.alive = true;
      p.pos.set(center.x + Math.cos(a) * 0.05, Math.max(0.03, center.y) + 0.02, center.z + Math.sin(a) * 0.05);
      p.vel.set(Math.cos(a) * (0.5 + Math.random() * 0.7), 0.3 + Math.random() * 0.5, Math.sin(a) * (0.5 + Math.random() * 0.7));
      p.vel.multiplyScalar(0.4 + strength * 0.6);
      p.maxLife = p.life = 0.35 + Math.random() * 0.25;
      p.size = (0.045 + Math.random() * 0.05) * (0.6 + strength);
      this.mesh.setColorAt(i, color ?? DUST_COLOR);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** One or two soft motes — projectile trails. */
  wisp(center: THREE.Vector3, color: THREE.Color): void {
    const n = 1 + (Math.random() < 0.4 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const p = this.puffs.find((x) => !x.alive);
      if (!p) return;
      const i = this.puffs.indexOf(p);
      p.alive = true;
      p.pos.set(
        center.x + (Math.random() - 0.5) * 0.12,
        center.y + (Math.random() - 0.5) * 0.12,
        center.z + (Math.random() - 0.5) * 0.12,
      );
      p.vel.set((Math.random() - 0.5) * 0.4, 0.1 + Math.random() * 0.3, (Math.random() - 0.5) * 0.4);
      p.maxLife = p.life = 0.3 + Math.random() * 0.2;
      p.size = 0.04 + Math.random() * 0.04;
      this.mesh.setColorAt(i, color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Confetti-style spray: faster, brighter, flies up and out. */
  sparks(center: THREE.Vector3, strength: number, color: THREE.Color): void {
    const n = Math.round(8 + strength * 10);
    for (let k = 0; k < n; k++) {
      const p = this.puffs.find((x) => !x.alive);
      if (!p) return;
      const i = this.puffs.indexOf(p);
      const a = Math.random() * Math.PI * 2;
      const up = 1 + Math.random() * 1.6;
      p.alive = true;
      p.pos.set(center.x, Math.max(0.15, center.y + 0.2), center.z);
      p.vel.set(Math.cos(a) * (1 + Math.random() * 1.6), up, Math.sin(a) * (1 + Math.random() * 1.6));
      p.vel.multiplyScalar(0.7 + strength * 0.7);
      p.maxLife = p.life = 0.45 + Math.random() * 0.35;
      p.size = 0.035 + Math.random() * 0.045;
      this.mesh.setColorAt(i, color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      if (p.alive) {
        p.life -= dt;
        if (p.life <= 0) p.alive = false;
        p.pos.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.max(0, 1 - dt * 3));
        p.vel.y += dt * 0.25; // dust drifts up
      }
      const t = p.alive ? p.life / p.maxLife : 0;
      const s = p.alive ? p.size * Math.sin(Math.min(1, (1 - t) * 4) * Math.PI * 0.5) * (0.3 + t) * 2.4 : 0;
      _m.compose(p.pos, _q, _s.set(s, s * 0.8, s));
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
