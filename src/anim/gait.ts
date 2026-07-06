import * as THREE from 'three';

export interface LegState {
  plant: THREE.Vector3; // current foot position (world)
  from: THREE.Vector3;
  to: THREE.Vector3;
  stepping: boolean;
  t: number; // step progress 0..1
  parity: number;
}

const _desired = new THREE.Vector3();
const _delta = new THREE.Vector3();

/**
 * Phase-group stepping for any number of legs. Each leg keeps its foot
 * planted until its anchor has drifted past a threshold, then arcs to a new
 * plant point — but only while every leg of the opposite phase group is
 * grounded. Parity assignment (from the builder) makes this a walk for
 * bipeds, a trot for quads and a tripod gait for bugs.
 */
export class Gait {
  readonly legs: LegState[];
  stepDuration = 0.22;
  stepHeight = 0.14;
  stepThreshold = 0.28;
  velocityLead = 0.18;
  onPlant?: (pos: THREE.Vector3, strength: number) => void;

  constructor(parity: number[]) {
    this.legs = parity.map((p) => ({
      plant: new THREE.Vector3(),
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      stepping: false,
      t: 0,
      parity: p,
    }));
  }

  /** Snap all feet directly under their anchors (spawn/teleport). */
  reset(anchors: THREE.Vector3[], groundY = 0): void {
    this.legs.forEach((leg, i) => {
      leg.plant.copy(anchors[i]).setY(groundY);
      leg.stepping = false;
    });
  }

  update(dt: number, anchors: THREE.Vector3[], velocity: THREE.Vector3, groundY = 0): void {
    const speed = velocity.length();
    for (let i = 0; i < this.legs.length; i++) {
      const leg = this.legs[i];
      if (leg.stepping) {
        leg.t = Math.min(1, leg.t + dt / this.stepDuration);
        const ease = leg.t * leg.t * (3 - 2 * leg.t);
        leg.plant.lerpVectors(leg.from, leg.to, ease);
        leg.plant.y = groundY + Math.sin(leg.t * Math.PI) * this.stepHeight * (0.4 + Math.min(speed, 2) * 0.4);
        if (leg.t >= 1) {
          leg.stepping = false;
          leg.plant.y = groundY;
          this.onPlant?.(leg.plant, Math.min(1, 0.3 + speed * 0.35));
        }
        continue;
      }

      _desired.copy(anchors[i]).setY(groundY).addScaledVector(velocity, this.velocityLead);
      _delta.subVectors(_desired, leg.plant);
      const drift = _delta.length();
      const mustStep = drift > this.stepThreshold * 2.2;
      if (drift > this.stepThreshold && (mustStep || this.groupClear(leg.parity))) {
        leg.stepping = true;
        leg.t = 0;
        leg.from.copy(leg.plant);
        leg.to.copy(_desired).addScaledVector(velocity, this.stepDuration * 0.5).setY(groundY);
      }
    }
  }

  /** True when no leg of the *opposite* parity is mid-step. */
  private groupClear(parity: number): boolean {
    return !this.legs.some((l) => l.stepping && l.parity !== parity);
  }

  /** 0..1 how much of the body's weight is mid-air (drives body bob). */
  get liftFactor(): number {
    let lift = 0;
    for (const leg of this.legs) if (leg.stepping) lift += Math.sin(leg.t * Math.PI);
    return this.legs.length ? lift / this.legs.length : 0;
  }
}
