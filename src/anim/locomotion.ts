import * as THREE from 'three';
import type { Genome } from '../characters/genome';
import { CharacterRig, segmentBone } from '../characters/builder';
import { rng } from '../characters/genome';
import { Spring1, Spring3 } from './spring';
import { solveTwoBone } from './ik';
import { Gait } from './gait';

export interface FxHooks {
  dust(pos: THREE.Vector3, strength: number): void;
  shake(strength: number): void;
}

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const _sc = new THREE.Vector3();
const Z_POS = new THREE.Vector3(0, 0, 1);

/**
 * One creature: steering/wander brain + the procedural animator that turns
 * intent into bone matrices. Bodies are never keyframed — every part is a
 * target chased by a spring, so all motion inherits ragdoll-ish overshoot.
 */
export class Character {
  readonly rig: CharacterRig;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  heading = 0;
  /** When true the wander brain never picks its own targets. */
  controlled = false;
  /** Idle-facing direction (radians) for staged scenes like battles. */
  faceHeading: number | null = null;
  /** Keep-out zone (battle bubble) honored when picking wander targets. */
  avoid: { point: THREE.Vector3; radius: number } | null = null;
  /** Static keep-outs (tree trunks, boulders) shared by the whole world. */
  obstacles: readonly { x: number; z: number; r: number }[] = [];
  /** Movement speed multiplier (the player's buddy moves faster). */
  speedScale = 1;

  private readonly gait: Gait;
  private readonly hips = new Spring3(90, 13);
  private readonly headSpring = new Spring3(140, 15);
  private readonly hands = [new Spring3(60, 8), new Spring3(60, 8)];
  private readonly feetSprings = [new Spring3(50, 9), new Spring3(50, 9)]; // flyer dangle
  private readonly ears = [new Spring3(40, 7), new Spring3(40, 7)];
  private readonly tailS = [new Spring3(55, 9), new Spring3(38, 7)];
  private readonly squash = new Spring1(160, 12);
  private readonly yawQ = new THREE.Quaternion();
  private readonly torsoCenter = new THREE.Vector3(); // stable copy for limb placement

  // wander brain
  private readonly target = new THREE.Vector3();
  private idleTime = 0;
  private readonly rand: () => number;

  // hopper state
  private hopPhase: 'rest' | 'crouch' | 'air' = 'rest';
  private hopTimer = 0;
  private vy = 0;

  // face
  private blinkTimer = 2;
  private blink = 0; // 0 open .. 1 closed
  private lookAtCamera = 0;

  private elapsed = 0;

  constructor(
    genome: Genome,
    private readonly fx: FxHooks,
    private readonly arenaRadius = 4.5,
  ) {
    this.rig = new CharacterRig(genome);
    this.rand = rng(genome.seed ^ 0x9e3779b9);
    this.gait = new Gait(this.rig.dims.legParity);
    this.gait.stepThreshold = 0.22 * genome.scale + 0.08;
    this.gait.stepHeight = 0.12 * genome.scale;
    this.gait.onPlant = (pos, strength) => {
      this.fx.dust(pos, strength * 0.5);
      this.squash.vel -= strength * 1.2;
    };
    this.squash.reset(1);
    this.pickTarget();
  }

  get genome(): Genome {
    return this.rig.genome;
  }

  placeAt(pos: THREE.Vector3): void {
    this.position.copy(pos);
    if (this.genome.plan !== 'flyer') this.position.y = 0;
    this.heading = this.rand() * Math.PI * 2;
    const d = this.rig.dims;
    this.hips.reset(_v.copy(this.position).setY(this.position.y + d.hipHeight));
    this.headSpring.reset(_v2.copy(this.position).setY(this.position.y + d.hipHeight + d.torsoLen + d.headR));
    this.resetFeet();
    // Spawn pop: overshoot up through the squash spring.
    this.squash.reset(0.3);
    this.squash.vel = 6;
  }

  private resetFeet(): void {
    const d = this.rig.dims;
    this.yawQ.setFromAxisAngle(UP, this.heading);
    const anchors = d.legSockets.map((s) =>
      s.clone().applyQuaternion(this.yawQ).add(this.position).setY(0),
    );
    if (anchors.length) this.gait.reset(anchors);
  }

  update(dt: number, lookTarget: THREE.Vector3): void {
    this.elapsed += dt;
    this.updateBlink(dt);
    switch (this.genome.plan) {
      case 'hopper':
        this.updateHopper(dt);
        break;
      case 'flyer':
        this.updateFlyer(dt, lookTarget);
        break;
      default:
        this.updateWalker(dt, lookTarget);
    }
    this.rig.commitBlobs();
  }

  // -------------------------------------------------------------- steering
  private pickTarget(): void {
    if (this.controlled) return;
    // Local wander: graze around the current spot instead of trekking the map.
    const a = this.rand() * Math.PI * 2;
    const r = 1.5 + this.rand() * 4;
    this.target
      .set(this.position.x + Math.cos(a) * r, 0, this.position.z + Math.sin(a) * r);
    const fromCenter = Math.hypot(this.target.x, this.target.z);
    if (fromCenter > this.arenaRadius) this.target.multiplyScalar(this.arenaRadius / fromCenter);
    if (this.avoid) {
      _v.subVectors(this.target, this.avoid.point).setY(0);
      const d = _v.length();
      if (d < this.avoid.radius) {
        if (d < 1e-3) _v.set(1, 0, 0);
        this.target.copy(this.avoid.point).addScaledVector(_v.normalize(), this.avoid.radius + 0.5);
      }
    }
    if (this.genome.plan !== 'flyer') this.pushOutOfObstacles(this.target);
    if (this.genome.plan === 'flyer') this.target.y = 0.9 + this.rand() * 1.4;
    this.idleTime = 0;
    this.lookAtCamera = this.rand() < 0.4 ? 2 + this.rand() * 2 : 0;
  }

  /** Nudge a ground point out of any static obstacle circle. */
  pushOutOfObstacles(p: THREE.Vector3): void {
    for (const o of this.obstacles) {
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + 0.35;
      if (d < min) {
        const s = d < 1e-3 ? 0 : min / d;
        p.x = d < 1e-3 ? o.x + min : o.x + dx * s;
        p.z = d < 1e-3 ? o.z : o.z + dz * s;
      }
    }
  }

  /** Accelerate toward target on the ground plane; returns distance left. */
  private steer(dt: number, maxSpeed: number, accel: number): number {
    _v.subVectors(this.target, this.position);
    const flatDist = Math.hypot(_v.x, _v.z);
    if (flatDist < 0.25) {
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 6));
      this.idleTime += dt;
      if (this.idleTime > 1 + this.rand() * 2.5) this.pickTarget();
      this.turnToward(this.faceHeading, dt);
      return flatDist;
    }
    _v.y = 0;
    _v.normalize();
    this.velocity.x += _v.x * accel * dt;
    this.velocity.z += _v.z * accel * dt;
    const sp = Math.hypot(this.velocity.x, this.velocity.z);
    if (sp > maxSpeed) {
      this.velocity.x *= maxSpeed / sp;
      this.velocity.z *= maxSpeed / sp;
    }
    if (sp > 0.05) {
      const want = Math.atan2(this.velocity.x, this.velocity.z);
      let diff = want - this.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.heading += diff * Math.min(1, dt * 7);
    }
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    return flatDist;
  }

  // --------------------------------------------------------------- walkers
  private updateWalker(dt: number, lookTarget: THREE.Vector3): void {
    const d = this.rig.dims;
    const g = this.genome;
    const horizontal = g.plan === 'quad' || g.plan === 'bug';
    this.steer(dt, (0.9 + g.limbs.legLength * 0.7) * this.speedScale, 4 * this.speedScale);
    this.yawQ.setFromAxisAngle(UP, this.heading);

    // Hip mass chases stand height, dipping while feet are mid-air.
    const bob = Math.sin(this.elapsed * 7) * 0.012 - this.gait.liftFactor * 0.05 * d.scale;
    _v.set(this.position.x, d.hipHeight + bob * d.scale, this.position.z);
    this.hips.update(_v, dt);
    const hips = this.hips.pos;

    // Feet.
    const anchors = d.legSockets.map((s, i) =>
      _anchor[i].copy(s).applyQuaternion(this.yawQ).add(hips).setY(0),
    );
    this.gait.update(dt, anchors, this.velocity);
    const singleSeg = g.legCount >= 6;
    for (let i = 0; i < g.legCount; i++) {
      _v2.copy(d.legSockets[i]).applyQuaternion(this.yawQ).add(hips); // hip socket (world)
      const foot = this.gait.legs[i].plant;
      if (singleSeg) {
        segmentBone(_m, _v2, foot);
        this.rig.setBone(`legU${i}`, _m);
      } else {
        // Knees bend forward for walkers, outward for bugs.
        _pole.copy(Z_POS).applyQuaternion(this.yawQ);
        if (g.plan === 'bug') _pole.set(Math.sign(d.legSockets[i].x), 0.2, 0).applyQuaternion(this.yawQ);
        solveTwoBone(_v2, foot, d.legUpper, d.legLower, _pole, _v3);
        segmentBone(_m, _v2, _v3);
        this.rig.setBone(`legU${i}`, _m);
        segmentBone(_m, _v3, foot);
        this.rig.setBone(`legL${i}`, _m);
      }
    }

    // Torso: lean into motion, breathe, squash on plants.
    const speed = this.velocity.length();
    const squash = this.squash.update(1 + Math.sin(this.elapsed * 2.2) * 0.015, dt);
    const lean = Math.min(0.25, speed * 0.12);
    _q.setFromAxisAngle(_v2.set(1, 0, 0), horizontal ? lean * 0.3 : lean).premultiply(this.yawQ);
    const torsoY = horizontal ? d.torsoR * 0.35 : d.torsoLen * 0.48;
    _v.copy(hips).addScaledVector(UP, torsoY);
    _sc.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    _m.compose(_v, _q, _sc);
    this.rig.setBone('torso', _m);
    this.torsoCenter.copy(_v);

    // Head: sits above/ahead of torso, springs along, looks around.
    if (horizontal) {
      _v2.set(0, d.torsoR * 0.7 + d.neckLen, d.torsoLen * 0.62 + d.headR * 0.5).applyQuaternion(this.yawQ).add(this.torsoCenter);
    } else {
      _v2.set(0, d.neckLen + d.headR * 0.55 + d.torsoLen * 0.45, d.headR * 0.1).applyQuaternion(this.yawQ).add(this.torsoCenter);
    }
    this.placeHead(dt, _v2, lookTarget);

    // Arms swing with a lazy spring — pure ragdoll flavor.
    if (g.hasArms) this.placeArms(dt, this.torsoCenter, speed);
    this.placeTail(dt, hips, horizontal ? d.torsoLen * 0.62 : d.torsoR * 0.7);
  }

  // --------------------------------------------------------------- hopper
  private updateHopper(dt: number): void {
    const d = this.rig.dims;
    this.hopTimer -= dt;

    if (this.hopPhase === 'rest') {
      this.velocity.set(0, 0, 0);
      // face the target while resting
      _v.subVectors(this.target, this.position);
      const dist = Math.hypot(_v.x, _v.z);
      if (dist > 0.3) {
        const want = Math.atan2(_v.x, _v.z);
        let diff = want - this.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.heading += diff * Math.min(1, dt * 5);
        if (this.hopTimer <= 0) {
          this.hopPhase = 'crouch';
          this.hopTimer = 0.16;
          this.squash.vel -= 5; // wind up: sink down fast
        }
      } else {
        this.idleTime += dt;
        if (this.idleTime > 1 + this.rand() * 2) {
          this.pickTarget();
          this.hopTimer = 0.3;
        }
        this.turnToward(this.faceHeading, dt);
      }
    } else if (this.hopPhase === 'crouch') {
      if (this.hopTimer <= 0) {
        this.hopPhase = 'air';
        const dist = Math.hypot(this.target.x - this.position.x, this.target.z - this.position.z);
        const hop = Math.min(1.4, dist);
        this.vy = 2.6 + hop * 0.6;
        this.velocity.set(Math.sin(this.heading), 0, Math.cos(this.heading)).multiplyScalar(hop * 1.6);
        this.squash.vel += 9; // launch stretch
      }
    } else {
      this.vy -= 9.8 * dt;
      this.position.y += this.vy * dt;
      this.position.x += this.velocity.x * dt;
      this.position.z += this.velocity.z * dt;
      if (this.position.y <= 0 && this.vy < 0) {
        this.position.y = 0;
        this.hopPhase = 'rest';
        this.hopTimer = (0.25 + this.rand() * 0.5) / this.speedScale;
        this.squash.vel -= 7; // landing splat
        this.fx.dust(this.position, 0.9);
        this.fx.shake(0.25);
      }
    }

    // Body: pear stack with heavy squash & stretch.
    const squash = Math.max(
      0.55,
      this.squash.update(1 + Math.sin(this.elapsed * 2.5) * 0.02, dt),
    );
    this.yawQ.setFromAxisAngle(UP, this.heading);
    const airPitch = this.hopPhase === 'air' ? THREE.MathUtils.clamp(-this.vy * 0.06, -0.25, 0.3) : 0;
    _q.setFromAxisAngle(_v2.set(1, 0, 0), airPitch).premultiply(this.yawQ);
    const rBase = d.torsoR * 1.15;
    _v.set(this.position.x, this.position.y + rBase * squash * 0.92, this.position.z);
    _sc.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    _m.compose(_v, _q, _sc);
    this.rig.setBone('torso', _m);
    this.torsoCenter.copy(_v);

    // Head rides the crown of the pear.
    _v2.set(0, (rBase * 0.85 + d.headR * 0.75) * squash, d.headR * 0.15)
      .applyQuaternion(_q)
      .add(this.torsoCenter);
    this.placeHead(dt, _v2, this.target);
    if (this.genome.hasArms) this.placeArms(dt, this.torsoCenter, this.velocity.length());
    this.placeTail(dt, this.torsoCenter, rBase * 0.8);
  }

  // ---------------------------------------------------------------- flyer
  private updateFlyer(dt: number, lookTarget: THREE.Vector3): void {
    const d = this.rig.dims;
    // 3D steering with altitude.
    _v.subVectors(this.target, this.position);
    const dist = _v.length();
    if (dist < 0.4) {
      this.idleTime += dt;
      if (this.idleTime > 1.5 + this.rand()) this.pickTarget();
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 2));
      this.turnToward(this.faceHeading, dt);
    } else {
      _v.normalize();
      this.velocity.addScaledVector(_v, 2.2 * this.speedScale * dt);
      const vMax = 1.4 * this.speedScale;
      if (this.velocity.length() > vMax) this.velocity.setLength(vMax);
    }
    this.position.addScaledVector(this.velocity, dt);
    this.position.y = Math.max(0.6, this.position.y);
    const sp = Math.hypot(this.velocity.x, this.velocity.z);
    if (sp > 0.05) {
      const want = Math.atan2(this.velocity.x, this.velocity.z);
      let diff = want - this.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.heading += diff * Math.min(1, dt * 4);
      // Bank into the turn.
      this.bank += (THREE.MathUtils.clamp(-diff * 1.6, -0.5, 0.5) - this.bank) * Math.min(1, dt * 5);
    } else {
      this.bank *= Math.max(0, 1 - dt * 4);
    }

    this.yawQ.setFromAxisAngle(UP, this.heading);
    const bobY = Math.sin(this.elapsed * 3.1) * 0.06;
    const squash = this.squash.update(1, dt);

    _q.setFromAxisAngle(_v2.set(0, 0, 1), this.bank).premultiply(this.yawQ);
    _q2.setFromAxisAngle(_v2.set(1, 0, 0), 0.12 + sp * 0.1);
    _q.multiply(_q2);
    _v.set(this.position.x, this.position.y + bobY, this.position.z);
    _sc.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    _m.compose(_v, _q, _sc);
    this.rig.setBone('torso', _m);
    this.torsoCenter.copy(_v);

    // Wings: flap harder while climbing, mirrored left/right.
    const climbing = this.velocity.y > 0.1 ? 1.3 : 1;
    const flap = Math.sin(this.elapsed * 11) * 0.75 * climbing - 0.15;
    for (const [name, side] of [
      ['wingL', -1],
      ['wingR', 1],
    ] as const) {
      _v2.copy(d.shoulderSockets[side < 0 ? 0 : 1]).applyQuaternion(_q).add(this.torsoCenter);
      _q2.setFromAxisAngle(_v3.set(0, 0, 1), flap * -side).premultiply(_q);
      _m2.compose(_v2, _q2, _one);
      this.rig.setBone(name, _m2);
    }

    // Head out front.
    _v2.set(0, d.torsoLen * 0.42 + d.headR * 0.5, d.headR * 0.25).applyQuaternion(_q).add(this.torsoCenter);
    this.placeHead(dt, _v2, lookTarget);

    // Limbs just dangle — springs do all the acting.
    if (this.genome.hasArms) this.placeArms(dt, this.torsoCenter, sp);
    for (let i = 0; i < this.genome.legCount; i++) {
      _v2.copy(d.legSockets[i]).applyQuaternion(this.yawQ).add(this.torsoCenter).addScaledVector(UP, -d.torsoLen * 0.4);
      _v3.copy(_v2).addScaledVector(UP, -(d.legUpper + d.legLower) * 0.92);
      const foot = this.feetSprings[i].update(_v3, dt);
      clampTo(_v2, foot, (d.legUpper + d.legLower) * 0.98);
      _pole.copy(Z_POS).applyQuaternion(this.yawQ);
      solveTwoBone(_v2, foot, d.legUpper, d.legLower, _pole, _v3);
      segmentBone(_m, _v2, _v3);
      this.rig.setBone(`legU${i}`, _m);
      segmentBone(_m, _v3, foot);
      this.rig.setBone(`legL${i}`, _m);
    }
  }

  private bank = 0;

  // -------------------------------------------------------------- shared
  private placeHead(dt: number, targetPos: THREE.Vector3, lookTarget: THREE.Vector3): void {
    const d = this.rig.dims;
    const head = this.headSpring.update(targetPos, dt);

    // Blend travel direction with the point of interest (often the camera).
    _v3.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    if (this.lookAtCamera > 0) {
      this.lookAtCamera -= dt;
      _v2.subVectors(lookTarget, head).normalize();
      _v3.lerp(_v2, 0.75).normalize();
    }
    _q2.setFromUnitVectors(Z_POS, _v3);
    _m.compose(head, _q2, _one);
    this.rig.setBone('head', _m);

    // Eyes ride the head bone; blinking is a vertical squash of the eye bone.
    const blinkScale = 1 - this.blink * 0.92;
    for (let e = 0; e < this.rig.eyeLocal.length; e++) {
      _m2.copy(_m).multiply(this.rig.eyeLocal[e]);
      _m2.scale(_sc.set(1, blinkScale, 1));
      this.rig.setBone(e === 0 ? 'eyeL' : 'eyeR', _m2);
    }

    // Ears/antennae flop from spring-lagged tips.
    if (this.genome.ears !== 'none') {
      for (const [name, side, spring] of [
        ['earL', -1, this.ears[0]],
        ['earR', 1, this.ears[1]],
      ] as const) {
        _v2.set(side * d.headR * 0.45, d.headR * 0.8, 0).applyQuaternion(_q2).add(head);
        _v3.copy(_v2).addScaledVector(UP, d.earLen);
        const tip = spring.update(_v3, dt);
        _v3.subVectors(tip, _v2);
        if (_v3.lengthSq() < 1e-8) _v3.copy(UP);
        _v3.normalize();
        _q.setFromUnitVectors(UP, _v3);
        _m2.compose(_v2, _q, _one);
        this.rig.setBone(name, _m2);
      }
    }
  }

  private placeArms(dt: number, torsoPos: THREE.Vector3, speed: number): void {
    const d = this.rig.dims;
    for (const [name, i] of [
      ['armL', 0],
      ['armR', 1],
    ] as const) {
      _v2.copy(d.shoulderSockets[i]).applyQuaternion(this.yawQ).add(torsoPos);
      // Relaxed target: down, a little out, trailing the motion.
      _v3.set(d.shoulderSockets[i].x * 0.4, -d.armLen * 0.95, -speed * 0.12)
        .applyQuaternion(this.yawQ)
        .add(_v2);
      const hand = this.hands[i].update(_v3, dt);
      clampTo(_v2, hand, d.armLen);
      segmentBone(_m, _v2, hand);
      this.rig.setBone(name, _m);
    }
  }

  private placeTail(dt: number, base: THREE.Vector3, backOffset: number): void {
    if (!this.genome.tail || this.genome.plan === 'flyer') return;
    const d = this.rig.dims;
    _v2.set(0, d.torsoR * 0.1, -backOffset - d.torsoR * 0.25).applyQuaternion(this.yawQ).add(base);
    const t0 = this.tailS[0].update(_v2, dt);
    clampTo(_v2, t0, d.torsoR * 0.35); // stay attached to the rump
    this.rig.setBone('tail0', _m.makeTranslation(t0.x, t0.y, t0.z));
    _v3.copy(t0).addScaledVector(_v2.set(Math.sin(this.heading), -0.15, Math.cos(this.heading)), -d.torsoR * 0.4);
    const t1 = this.tailS[1].update(_v3, dt);
    clampTo(t0, t1, d.torsoR * 0.5);
    this.rig.setBone('tail1', _m.makeTranslation(t1.x, t1.y, t1.z));
  }

  /** Send the creature somewhere (tap-to-walk, battle staging). */
  commandTo(pos: THREE.Vector3): void {
    this.target.copy(pos);
    if (this.genome.plan === 'flyer') this.target.y = Math.max(0.9, pos.y || 1.2);
    this.idleTime = 0;
  }

  /** Squash-spring kick — attack anticipation, hits, celebrations. */
  impulseSquash(v: number): void {
    this.squash.vel += v;
  }

  /** Hip wobble for knockbacks (walkers/flyers; hoppers use squash). */
  hipKick(v: THREE.Vector3): void {
    this.hips.impulse(v);
  }

  /** Make it look at a specific point for a while (battles: the opponent). */
  attend(seconds = 3): void {
    this.lookAtCamera = seconds;
  }

  private turnToward(target: number | null, dt: number): void {
    if (target === null) return;
    let diff = target - this.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.heading += diff * Math.min(1, dt * 5);
  }

  private updateBlink(dt: number): void {
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkTimer = 1.8 + this.rand() * 3.5;
      this.blink = 1;
    }
    this.blink = Math.max(0, this.blink - dt * 9);
  }
}

const _anchor = Array.from({ length: 8 }, () => new THREE.Vector3());

/** Keep `p` within `maxLen` of `origin` (rigid limb lengths). */
function clampTo(origin: THREE.Vector3, p: THREE.Vector3, maxLen: number): void {
  _v.subVectors(p, origin);
  const len = _v.length();
  if (len > maxLen) p.copy(origin).addScaledVector(_v, maxLen / len);
}
