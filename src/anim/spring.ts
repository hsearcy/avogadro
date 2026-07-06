import * as THREE from 'three';

/**
 * Damped 3D spring — the core of the ragdoll feel. Every floppy part
 * (arms, ears, tails, the whole hip mass) is one of these chasing a target.
 * Semi-implicit Euler with substep clamping keeps it stable at any framerate.
 */
export class Spring3 {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();

  constructor(
    public stiffness = 120,
    public damping = 14,
  ) {}

  reset(p: THREE.Vector3): this {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    return this;
  }

  update(target: THREE.Vector3, dt: number): THREE.Vector3 {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.vel.x += (this.stiffness * (target.x - this.pos.x) - this.damping * this.vel.x) * h;
      this.vel.y += (this.stiffness * (target.y - this.pos.y) - this.damping * this.vel.y) * h;
      this.vel.z += (this.stiffness * (target.z - this.pos.z) - this.damping * this.vel.z) * h;
      this.pos.addScaledVector(this.vel, h);
    }
    return this.pos;
  }

  /** Add an instantaneous kick — landings, hits, spawn pops. */
  impulse(v: THREE.Vector3): void {
    this.vel.add(v);
  }
}

/** Scalar spring for squash factors, blink amounts, camera shake decay. */
export class Spring1 {
  pos = 0;
  vel = 0;

  constructor(
    public stiffness = 120,
    public damping = 14,
  ) {}

  reset(p: number): this {
    this.pos = p;
    this.vel = 0;
    return this;
  }

  update(target: number, dt: number): number {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.vel += (this.stiffness * (target - this.pos) - this.damping * this.vel) * h;
      this.pos += this.vel * h;
    }
    return this.pos;
  }
}
