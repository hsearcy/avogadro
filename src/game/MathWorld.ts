import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createRenderer, resizeRenderer } from '../core/Renderer';
import { Loop } from '../core/Loop';
import { Character } from '../anim/locomotion';
import { randomGenome, applyEvolution, type Genome, type BodyPlan } from '../characters/genome';
import { evolutionStage, SKILLS } from '../shared/problems';
import { PALETTES } from '../art/palette';
import { DustPool } from '../fx/particles';
import { ImpactFx } from '../fx/impact';
import { ShadowPool, createGround, createSky } from './env';
import { ChunkedProps } from './props';
import { SpellFx } from '../fx/spells';
import { GameStore, type CreatureRecord } from './api';
import { Hud } from './hud';
import { Battle } from './battle';
import { speak, sfx } from './audio';

const WILD_COUNT = 6;
const MAX_FRIENDS = 5;

const NAME_POOLS: Record<BodyPlan, string[]> = {
  biped: ['Pip', 'Momo', 'Ziggy', 'Toto', 'Nubbin'],
  quad: ['Trotter', 'Waggle', 'Rumble', 'Snoot', 'Clover'],
  bug: ['Skitter', 'Dot', 'Bizzy', 'Twig', 'Pillbug'],
  hopper: ['Boing', 'Pogo', 'Bumper', 'Hopscotch', 'Springle'],
  flyer: ['Flap', 'Breeze', 'Zuzu', 'Wisp', 'Flutter'],
};

const _v = new THREE.Vector3();
const _v2cam = new THREE.Vector3();
const _ray = new THREE.Ray();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export class MathWorld {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly loop: Loop;
  private readonly controls: OrbitControls;
  private readonly dust: DustPool;
  private readonly impact: ImpactFx;
  private readonly shadows: ShadowPool;
  private readonly props = new ChunkedProps();
  private readonly spells: SpellFx;
  private ground!: THREE.Mesh;
  private sky!: THREE.Mesh;
  private readonly store = new GameStore();
  private readonly hud: Hud;

  private buddy: Character | null = null;
  private buddyRecord: CreatureRecord | null = null;
  private wilds: Character[] = [];
  private friends: Character[] = [];
  private clones: Character[] = [];
  private battle: Battle | null = null;

  private readonly camTarget = new THREE.Vector3(0, 0.6, 0);
  private shake = 0;
  private encounterCooldown = 0;
  private timeScale = 1; // hit-stop
  private battleCamT = 0; // auto-framing ease-in budget
  private userOrbited = false;
  private frameCount = 0;
  private downAt = 0;
  private readonly downPos = new THREE.Vector2();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
    this.camera.position.set(5.2, 3.4, 8);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 2.2;
    this.controls.maxDistance = 24;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enablePan = false;
    this.controls.target.copy(this.camTarget);

    this.sky = createSky();
    this.ground = createGround();
    this.scene.add(this.sky, this.ground);
    this.props.update(new THREE.Vector3());
    this.scene.add(this.props.group);
    this.dust = new DustPool();
    this.impact = new ImpactFx();
    this.spells = new SpellFx((pos, color) => this.dust.wisp(pos, color));
    this.shadows = new ShadowPool(24);
    this.scene.add(this.dust.mesh, this.impact.group, this.spells.group, this.shadows.mesh);
    // Once the player grabs the camera mid-battle, the auto-framing lets go.
    this.controls.addEventListener('start', () => (this.userOrbited = true));

    this.hud = new Hud({
      onDigit: (d) => this.hud.digit(d),
      onBackspace: () => this.hud.backspace(),
      onGo: () => this.battle?.onGo(),
      onMove: (d) => this.battle?.onMove(d),
      onReplay: () => this.battle?.onReplay(),
      onPickBuddy: (id) => this.pickBuddy(id),
    });

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);

    this.loop = new Loop(this.update, () => this.renderer.render(this.scene, this.camera));
    this.installDiagnostics();
  }

  async start(): Promise<void> {
    await this.store.load();
    if (this.store.state.creatures.length === 0) {
      // First launch: a starter friend appears in a puff of magic.
      const seed = (Math.random() * 0xffffffff) >>> 0;
      await this.store.befriend(seed, 'biped', 'counting', 'Pip');
      this.hud.banner('✨ Meet Pip, your first mathling!', 'win', 3600);
      void speak('This is Pip, your very first mathling! Tap the grass to walk around.');
    }
    this.spawnBuddy();
    for (let i = 0; i < WILD_COUNT; i++) this.spawnWild();
    this.refreshCollection();
    this.loop.start();
  }

  // ------------------------------------------------------------- creatures
  private makeCharacter(genome: Genome): Character {
    const c = new Character(
      genome,
      {
        dust: (pos, s) => this.dust.burst(pos, s),
        shake: (s) => (this.shake = Math.min(0.5, this.shake + s * 0.12)),
      },
    );
    c.obstacles = this.props.obstacles;
    this.scene.add(c.rig.group);
    return c;
  }

  private removeCharacter(c: Character): void {
    this.scene.remove(c.rig.group);
    c.rig.dispose();
  }

  private genomeFor(record: CreatureRecord): Genome {
    const base = randomGenome(record.seed, record.plan);
    return applyEvolution(base, evolutionStage(this.store.state.mastery[record.skill] ?? 0));
  }

  private spawnBuddy(): void {
    const record = this.store.buddy;
    if (!record) return;
    const prev = this.buddy?.position.clone();
    if (this.buddy) this.removeCharacter(this.buddy);
    this.buddyRecord = record;
    this.buddy = this.makeCharacter(this.genomeFor(record));
    this.buddy.controlled = true;
    this.buddy.speedScale = 1.6; // the hero hustles
    this.buddy.placeAt(prev ?? _v.set(0, 0, 1));
    this.buddy.commandTo(this.buddy.position);
    this.dust.burst(this.buddy.position, 1);
    this.hud.setBuddy(record.name, 3, 3);
  }

  private spawnWild(): void {
    const genome = randomGenome();
    const c = this.makeCharacter(genome);
    c.placeAt(this.openSpot(genome.plan === 'flyer' ? 1.3 : 0));
    this.wilds.push(c);
  }

  /** Wilds left far behind quietly respawn ahead — fresh content as you roam. */
  private relocateStragglers(dt: number): void {
    this.relocateTimer -= dt;
    if (this.relocateTimer > 0 || this.battle || !this.buddy) return;
    this.relocateTimer = 2;
    for (const w of this.wilds) {
      const d = Math.hypot(w.position.x - this.buddy.position.x, w.position.z - this.buddy.position.z);
      if (d > 26) {
        w.placeAt(this.openSpot(w.genome.plan === 'flyer' ? 1.3 : 0));
        this.dust.burst(w.position, 1);
      }
    }
  }

  private relocateTimer = 2;

  /** Rejection-sample a spawn point far from everyone and outside obstacles. */
  private openSpot(y: number): THREE.Vector3 {
    const around = this.buddy?.position ?? _v.set(0, 0, 0);
    let best = new THREE.Vector3();
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 14; attempt++) {
      const a = Math.random() * Math.PI * 2;
      const r = 5 + Math.random() * 11;
      const cx = around.x + Math.cos(a) * r;
      const cz = around.z + Math.sin(a) * r;
      let score = Infinity;
      for (const other of [this.buddy, ...this.wilds, ...this.friends]) {
        if (!other) continue;
        score = Math.min(score, Math.hypot(cx - other.position.x, cz - other.position.z));
      }
      for (const o of this.props.obstacles) {
        if (Math.hypot(cx - o.x, cz - o.z) < o.r + 1) score = -1;
      }
      if (score > bestScore) {
        bestScore = score;
        best.set(cx, y, cz);
      }
      if (score >= 4.5) break; // comfortably spread — good enough
    }
    return best;
  }

  private nameFor(c: Character): string {
    const pool = NAME_POOLS[c.genome.plan];
    return pool[c.genome.seed % pool.length];
  }

  private pickBuddy(id: number): void {
    this.store.setBuddy(id);
    this.hud.toggleCollection(false);
    this.spawnBuddy();
    this.refreshCollection();
  }

  private refreshCollection(): void {
    this.hud.renderCollection(this.store.state, (rec) => {
      const genome = randomGenome(rec.seed, rec.plan);
      return `#${PALETTES[genome.paletteIndex % PALETTES.length].body.getHexString()}`;
    });
  }

  // --------------------------------------------------------------- battle
  private startBattle(wild: Character): void {
    if (!this.buddy || !this.buddyRecord || this.battle) return;
    this.wilds = this.wilds.filter((w) => w !== wild);
    const wildName = this.nameFor(wild);
    this.battle = new Battle(this.buddy, wild, this.buddyRecord.name, wildName, {
      hud: this.hud,
      store: this.store,
      spawnClone: (genome, pos) => {
        const c = this.makeCharacter(genome);
        c.placeAt(pos);
        this.clones.push(c);
        return c;
      },
      despawn: (c) => {
        this.clones = this.clones.filter((x) => x !== c);
        this.removeCharacter(c);
      },
      dust: (pos, s) => this.dust.burst(pos, s),
      sparks: (pos, s, color) => this.dust.sparks(pos, s, color),
      ring: (pos, color, big) => this.impact.ring(pos, color, big),
      castSpell: (from, to, theme, onImpact) => this.spells.cast(from, to, theme, onImpact),
      boom: (pos, color) => this.impact.boom(pos, color),
      flash: (css, s) => this.impact.flash(css, s),
      shieldPop: (pos, r) => this.impact.shieldPop(pos, r),
      hitStop: () => (this.timeScale = 0.08),
      shake: (s) => (this.shake = Math.min(0.6, this.shake + s * 0.15)),
      onEnd: (result) => this.endBattle(wild, wildName, result),
    });
    this.battleCamT = 0;
    this.userOrbited = false;
    // Shoo bystanders out of the battle bubble and keep them out.
    for (const c of [...this.wilds, ...this.friends]) {
      c.avoid = { point: this.battle.center, radius: 4 };
      _v.subVectors(c.position, this.battle.center).setY(0);
      if (_v.length() < 4) {
        if (_v.lengthSq() < 1e-3) _v.set(1, 0, 0);
        _v.normalize().multiplyScalar(4.5).add(this.battle.center);
        c.commandTo(_v);
      }
    }
    sfx.hit();
  }

  private endBattle(wild: Character, wildName: string, result: 'befriend' | 'rest'): void {
    this.battle = null;
    this.encounterCooldown = 6;
    for (const c of [...this.wilds, ...this.friends]) c.avoid = null;
    if (result === 'befriend') {
      // Bonded skill is seeded from the creature itself — stable across saves.
      const bonded = SKILLS[wild.genome.seed % SKILLS.length].id;
      void this.store
        .befriend(wild.genome.seed, wild.genome.plan, bonded, wildName)
        .then(() => this.refreshCollection());
      wild.controlled = false;
      this.friends.push(wild);
      if (this.friends.length > MAX_FRIENDS) {
        const oldest = this.friends.shift()!;
        this.dust.burst(oldest.position, 0.8);
        this.removeCharacter(oldest);
      }
    } else {
      wild.controlled = false; // it bounces off to wander again
      this.wilds.push(wild);
    }
    if (this.buddy) {
      this.buddy.faceHeading = null;
      this.hud.setBuddy(this.buddyRecord?.name ?? '', 3, 3);
    }
    setTimeout(() => {
      if (this.wilds.length < WILD_COUNT) this.spawnWild();
    }, 2500);
  }

  // --------------------------------------------------------------- update
  private readonly update = (realDt: number): void => {
    this.frameCount++;
    if (resizeRenderer(this.renderer, this.camera)) {
      this.camera.fov = this.camera.aspect < 0.9 ? 58 : 40;
      this.camera.updateProjectionMatrix();
    }

    // Hit-stop: simulation crawls for a beat, camera stays responsive.
    this.timeScale += (1 - this.timeScale) * Math.min(1, realDt * 6);
    const dt = realDt * this.timeScale;

    this.battle?.update(dt);

    // Everyone animates; look targets differ in battle.
    const lookPoint = this.battle && this.buddy ? this.buddy.position : this.camera.position;
    let shadowIdx = 0;
    const all = [this.buddy, ...this.wilds, ...this.friends, ...this.clones];
    for (const c of all) {
      if (!c) continue;
      c.update(dt, lookPoint);
      if (shadowIdx < 24) this.shadows.set(shadowIdx++, c.position, c.genome.scale * 0.9);
    }
    this.shadows.commit(shadowIdx);
    this.dust.update(dt);
    this.impact.update(dt);
    this.spells.update(dt, this.frameCount / 60);

    // Endless meadow: terrain streams in around the buddy; the ground disc
    // and sky dome quietly follow (their patterns are world-anchored).
    if (this.buddy) {
      this.props.update(this.buddy.position);
      this.ground.position.set(this.buddy.position.x, 0, this.buddy.position.z);
      this.sky.position.set(this.buddy.position.x, 0, this.buddy.position.z);
      this.relocateStragglers(dt);
    }

    // Keep bystanders shooed out of an active battle bubble.
    if (this.battle) {
      for (const c of [...this.wilds, ...this.friends]) {
        _v.subVectors(c.position, this.battle.center).setY(0);
        if (_v.length() < 3.2 && _v.lengthSq() > 1e-6) {
          c.commandTo(_v2cam.copy(this.battle.center).addScaledVector(_v.normalize(), 4.5));
        }
      }
    }

    // Encounters: a wild close to the buddy starts a battle (with a breather
    // after each one so battles don't chain relentlessly).
    this.encounterCooldown = Math.max(0, this.encounterCooldown - dt);
    if (!this.battle && this.buddy && this.encounterCooldown === 0) {
      for (const w of this.wilds) {
        const d = Math.hypot(w.position.x - this.buddy.position.x, w.position.z - this.buddy.position.z);
        if (d < 1.3) {
          this.startBattle(w);
          break;
        }
      }
    }

    // Camera: the target always follows the action, but the ORBIT is the
    // player's — auto-framing only eases in at battle start, and lets go the
    // moment they drag.
    if (this.battle) {
      _v.copy(this.battle.center).setY(0.7);
      this.camTarget.lerp(_v, Math.min(1, realDt * 3));
      this.battleCamT += realDt;
      // Auto-frame side-on at battle start, and again whenever a countable
      // crowd is staged — but never fight the player once they grab the orbit.
      if (!this.userOrbited && (this.battleCamT < 2.2 || this.battle.cloneCount > 0)) {
        const axis = this.battle.axis;
        _v.set(axis.z, 0, -axis.x);
        _v2cam.subVectors(this.camera.position, this.camTarget);
        if (_v.dot(_v2cam) < 0) _v.negate();
        const dist = 7.2 + this.battle.cloneCount * 0.55;
        _v.multiplyScalar(dist).add(this.camTarget);
        _v.y = 3.1 + this.battle.cloneCount * 0.35;
        this.camera.position.lerp(_v, Math.min(1, realDt * 1.8));
      }
    } else if (this.buddy) {
      _v.copy(this.buddy.position).setY(this.buddy.position.y + 0.6);
      this.camTarget.lerp(_v, Math.min(1, realDt * 3));
    }
    this.controls.target.copy(this.camTarget);
    this.controls.update();

    if (this.shake > 0.001) {
      this.shake *= Math.max(0, 1 - realDt * 7);
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.1;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.1;
    }
  };

  // ---------------------------------------------------------------- input
  private readonly onPointerDown = (e: PointerEvent): void => {
    this.downAt = performance.now();
    this.downPos.set(e.clientX, e.clientY);
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    if (this.battle || !this.buddy) return; // battle input goes through the HUD
    const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
    if (performance.now() - this.downAt > 350 || moved > 8) return;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    _ray.origin.setFromMatrixPosition(this.camera.matrixWorld);
    _ray.direction.set(ndc.x, ndc.y, 0.5).unproject(this.camera).sub(_ray.origin).normalize();
    const hit = _ray.intersectPlane(_plane, _v);
    if (!hit) return;
    this.buddy.pushOutOfObstacles(hit);
    this.buddy.commandTo(hit);
    this.dust.burst(hit, 0.3);
  };

  // ----------------------------------------------------------- diagnostics
  private installDiagnostics(): void {
    const self = this;
    (window as unknown as Record<string, unknown>).__THREE_GAME_DIAGNOSTICS__ = {
      get frame() {
        return self.frameCount;
      },
      get characterCount() {
        return (self.buddy ? 1 : 0) + self.wilds.length + self.friends.length + self.clones.length;
      },
      get battleActive() {
        return self.battle !== null;
      },
      get battlePhase() {
        return self.battle?.debugPhase ?? null;
      },
      get battleAnswer() {
        return self.battle?.debugAnswer ?? null;
      },
      get collectionCount() {
        return self.store.state.creatures.length;
      },
      get renderer() {
        return self.renderer.info.render;
      },
      /** Test hook: send the buddy to a world position. */
      walkTo(x: number, z: number) {
        self.buddy?.commandTo(new THREE.Vector3(x, 0, z));
        return !!self.buddy;
      },
      get buddyPos() {
        return self.buddy ? { x: self.buddy.position.x, z: self.buddy.position.z } : null;
      },
      /** Test hook: march the buddy straight at the nearest wild. */
      walkToNearestWild() {
        if (!self.buddy || self.wilds.length === 0) return false;
        let best = self.wilds[0];
        let bd = Infinity;
        for (const w of self.wilds) {
          const d = w.position.distanceTo(self.buddy.position);
          if (d < bd) {
            bd = d;
            best = w;
          }
        }
        self.buddy.commandTo(best.position);
        return true;
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    for (const c of [this.buddy, ...this.wilds, ...this.friends, ...this.clones]) {
      if (c) this.removeCharacter(c);
    }
    this.dust.dispose();
    this.impact.dispose();
    this.spells.dispose();
    this.props.dispose();
    this.shadows.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
