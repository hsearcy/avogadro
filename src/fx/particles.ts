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

/**
 * Pooled dust puffs: little flat-shaded spheres that pop outward, ease up,
 * and shrink to nothing. No transparency, no sorting — mobile-cheap juice.
 */
export class DustPool {
  readonly mesh: THREE.InstancedMesh;
  private readonly puffs: Puff[];

  constructor(count = 64) {
    const geo = new THREE.SphereGeometry(1, 8, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfff6e8 });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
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

  burst(center: THREE.Vector3, strength: number): void {
    const n = Math.round(4 + strength * 5);
    for (let k = 0; k < n; k++) {
      const p = this.puffs.find((x) => !x.alive);
      if (!p) return;
      const a = Math.random() * Math.PI * 2;
      p.alive = true;
      p.pos.set(center.x + Math.cos(a) * 0.05, Math.max(0.03, center.y) + 0.02, center.z + Math.sin(a) * 0.05);
      p.vel.set(Math.cos(a) * (0.5 + Math.random() * 0.7), 0.3 + Math.random() * 0.5, Math.sin(a) * (0.5 + Math.random() * 0.7));
      p.vel.multiplyScalar(0.4 + strength * 0.6);
      p.maxLife = p.life = 0.35 + Math.random() * 0.25;
      p.size = (0.045 + Math.random() * 0.05) * (0.6 + strength);
    }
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
