import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer, resizeRenderer } from '../core/Renderer';
import { Loop } from '../core/Loop';
import { Character } from '../anim/locomotion';
import { randomGenome, type BodyPlan, type Genome } from '../characters/genome';
import { DustPool } from '../fx/particles';
import { ShadowPool, createGround, createSky } from '../game/env';

const ARENA = 4.5;
const MAX_CHARACTERS = 14;
const _ray = new THREE.Ray();
const _center = new THREE.Vector3();
const _v = new THREE.Vector3();

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly characters: Character[] = [];
  onRosterChange?: (chars: Character[]) => void;

  private readonly loop: Loop;
  private readonly controls: OrbitControls;
  private readonly dust: DustPool;
  private readonly shadows: ShadowPool;
  private readonly lookPoint = new THREE.Vector3();
  private readonly focusTarget = new THREE.Vector3(0, 0.6, 0);
  private focus: Character | null = null;
  private shake = 0;
  private frameCount = 0;
  private downAt = 0;
  private readonly downPos = new THREE.Vector2();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
    this.camera.position.set(6.4, 3.8, 9.4);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 15;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enablePan = false;
    this.controls.target.copy(this.focusTarget);

    this.scene.add(createSky(), createGround());
    this.dust = new DustPool();
    this.shadows = new ShadowPool(MAX_CHARACTERS);
    this.scene.add(this.dust.mesh, this.shadows.mesh);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);

    this.loop = new Loop(this.update, () => this.renderer.render(this.scene, this.camera));

    (window as unknown as Record<string, unknown>).__THREE_GAME_DIAGNOSTICS__ = {
      get frame() {
        return diagnosticsRef?.frameCount ?? 0;
      },
      get characterCount() {
        return diagnosticsRef?.characters.length ?? 0;
      },
      get characters() {
        return diagnosticsRef?.characters.map((c) => ({ plan: c.genome.plan, seed: c.genome.seed }));
      },
      get renderer() {
        return diagnosticsRef?.renderer.info.render;
      },
    };
    diagnosticsRef = this;
  }

  start(): void {
    this.loop.start();
  }

  spawn(plan?: BodyPlan, seed?: number): Character | null {
    if (this.characters.length >= MAX_CHARACTERS) this.remove(this.characters[0]);
    const genome: Genome = randomGenome(seed, plan);
    const char = new Character(genome, {
      dust: (pos, s) => this.dust.burst(pos, s),
      shake: (s) => (this.shake = Math.min(0.5, this.shake + s * 0.12)),
    }, ARENA);
    const angle = Math.random() * Math.PI * 2;
    const r = Math.random() * ARENA * 0.7;
    char.placeAt(_v.set(Math.cos(angle) * r, genome.plan === 'flyer' ? 1.4 : 0, Math.sin(angle) * r));
    this.dust.burst(char.position, 1);
    this.characters.push(char);
    this.scene.add(char.rig.group);
    this.onRosterChange?.(this.characters);
    return char;
  }

  remove(char: Character): void {
    const i = this.characters.indexOf(char);
    if (i === -1) return;
    this.characters.splice(i, 1);
    this.scene.remove(char.rig.group);
    char.rig.dispose();
    if (this.focus === char) this.focus = null;
    this.onRosterChange?.(this.characters);
  }

  clear(): void {
    while (this.characters.length) this.remove(this.characters[0]);
  }

  private readonly update = (dt: number): void => {
    this.frameCount++;
    if (resizeRenderer(this.renderer, this.camera)) {
      // Portrait phones need a wider view to keep the herd framed.
      this.camera.fov = this.camera.aspect < 0.9 ? 58 : 40;
      this.camera.updateProjectionMatrix();
    }

    this.lookPoint.copy(this.camera.position);
    for (let i = 0; i < this.characters.length; i++) {
      const c = this.characters[i];
      c.update(dt, this.lookPoint);
      this.shadows.set(i, c.position, c.genome.scale * 0.9);
    }
    this.shadows.commit(this.characters.length);
    this.dust.update(dt);

    // Camera: follow focus softly, keep the herd framed otherwise.
    if (this.focus) {
      _v.copy(this.focus.position);
      _v.y += this.focus.genome.scale * 0.55;
    } else {
      _v.set(0, 0.6, 0);
    }
    this.focusTarget.lerp(_v, Math.min(1, dt * 3));
    this.controls.target.copy(this.focusTarget);
    this.controls.update();

    if (this.shake > 0.001) {
      this.shake *= Math.max(0, 1 - dt * 7);
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.08;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.08;
    }
  };

  // Tap (not drag) picks the nearest creature; tapping air releases focus.
  private readonly onPointerDown = (e: PointerEvent): void => {
    this.downAt = performance.now();
    this.downPos.set(e.clientX, e.clientY);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (performance.now() - this.downAt > 350 || moved > 8) return;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    _ray.origin.setFromMatrixPosition(this.camera.matrixWorld);
    _ray.direction.set(ndc.x, ndc.y, 0.5).unproject(this.camera).sub(_ray.origin).normalize();

    let best: Character | null = null;
    let bestDist = Infinity;
    for (const c of this.characters) {
      _center.copy(c.position);
      _center.y += c.genome.scale * 0.55;
      const d = _ray.distanceToPoint(_center);
      if (d < c.genome.scale * 0.75 && d < bestDist) {
        best = c;
        bestDist = d;
      }
    }
    this.focus = best;
  };

  dispose(): void {
    this.loop.stop();
    this.clear();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.dust.dispose();
    this.shadows.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

let diagnosticsRef: World | null = null;
