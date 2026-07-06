import * as THREE from 'three';
import type { Character } from '../anim/locomotion';
import { randomGenome, type Genome } from '../characters/genome';
import {
  generateProblem,
  generateDefend,
  pickSkill,
  type Problem,
  type SkillId,
} from '../shared/problems';
import type { Hud } from './hud';
import type { GameStore } from './api';
import { speak, sfx } from './audio';

export interface BattleHooks {
  hud: Hud;
  store: GameStore;
  spawnClone(genome: Genome, pos: THREE.Vector3): Character;
  despawn(c: Character): void;
  dust(pos: THREE.Vector3, strength: number): void;
  shake(strength: number): void;
  onEnd(result: 'befriend' | 'rest'): void;
}

type Phase =
  | 'approach'
  | 'choose'
  | 'solve'
  | 'attack'
  | 'telegraph'
  | 'defend'
  | 'wildAttack'
  | 'sleepy'
  | 'ended';

const EASY_MOVES = ['Bop', 'Boop', 'Sparkle Tap', 'Tickle'];
const BIG_MOVES = ['Mega Bop', 'Thunder Stomp', 'Super Spin', 'Rainbow Slam'];
const PRAISE = ['Yes!', 'Got it!', 'Wow!', 'Super!', 'Amazing!'];

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();

/**
 * One turn-based encounter. Kind by design: wrong answers get a nudge and a
 * retry, a second miss reveals the answer and play continues; nobody faints —
 * a beaten wild gets sleepy and joins you, a beaten buddy just needs a rest.
 */
export class Battle {
  readonly center = new THREE.Vector3();
  /** buddy→wild direction; the camera frames the fight side-on to this. */
  readonly axis = new THREE.Vector3();
  private phase: Phase = 'approach';
  private t = 0;
  private buddyHp = 3;
  private wildHp = 4;
  private problem: Problem | null = null;
  private bigProblem: Problem | null = null;
  private moveDamage = 1;
  private misses = 0;
  private defendOk = false;
  private skill: SkillId;
  private clones: Character[] = [];
  private readonly buddyPost = new THREE.Vector3();
  private readonly wildPost = new THREE.Vector3();
  private readonly lungeFrom = new THREE.Vector3();

  constructor(
    private readonly buddy: Character,
    private readonly wild: Character,
    private readonly buddyName: string,
    private readonly wildName: string,
    private readonly hooks: BattleHooks,
  ) {
    this.center.addVectors(buddy.position, wild.position).multiplyScalar(0.5).setY(0);
    _dir.subVectors(wild.position, buddy.position).setY(0).normalize();
    if (_dir.lengthSq() < 0.5) _dir.set(0, 0, 1);
    this.axis.copy(_dir);
    this.buddyPost.copy(this.center).addScaledVector(_dir, -1.15);
    this.wildPost.copy(this.center).addScaledVector(_dir, 1.15);

    for (const c of [buddy, wild]) {
      c.controlled = true;
      c.attend(999);
    }
    buddy.commandTo(this.buddyPost);
    wild.commandTo(this.wildPost);
    buddy.faceHeading = Math.atan2(_dir.x, _dir.z);
    wild.faceHeading = Math.atan2(-_dir.x, -_dir.z);

    this.skill = pickSkill(hooks.store.state.mastery);
    hooks.hud.setBuddy(buddyName, this.buddyHp, 3);
    hooks.hud.setWild(wildName, this.wildHp, 4);
    void speak(`A wild ${wildName} wants to play! Pick your move!`);
  }

  /** HUD event entry points (routed by the world). */
  onMove(difficulty: 1 | 2): void {
    if (this.phase !== 'choose') return;
    this.moveDamage = difficulty;
    this.problem = difficulty === 1 ? this.problem : this.bigProblem;
    this.startSolve();
  }

  onGo(): void {
    const answer = this.hooks.hud.answer;
    if (answer.length === 0 || !this.problem) return;
    if (this.phase === 'solve') this.resolveAttackAnswer(parseInt(answer, 10));
    else if (this.phase === 'defend') this.resolveDefendAnswer(parseInt(answer, 10));
  }

  onReplay(): void {
    if (this.problem) void speak(this.problem.spoken);
  }

  update(dt: number): void {
    this.t += dt;
    switch (this.phase) {
      case 'approach':
        if (this.t > 1.6) this.enterChoose();
        break;
      case 'attack':
        this.animateLunge(this.buddy, this.wild, () => this.onAttackLands());
        break;
      case 'wildAttack':
        this.animateLunge(this.wild, this.buddy, () => this.onWildAttackLands());
        break;
      case 'sleepy':
        if (this.t > 2.6) this.finish('befriend');
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------- choosing
  private enterChoose(): void {
    this.phase = 'choose';
    this.t = 0;
    this.misses = 0;
    this.skill = pickSkill(this.hooks.store.state.mastery);
    this.problem = generateProblem(this.skill, 1);
    this.bigProblem = generateProblem(this.skill, 2);
    const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
    this.hooks.hud.showMoves(pick(EASY_MOVES), pick(BIG_MOVES));
  }

  private startSolve(): void {
    this.phase = 'solve';
    this.t = 0;
    this.misses = 0;
    const p = this.problem!;
    this.hooks.hud.showProblem(p.prompt);
    void speak(p.spoken);
    if (p.stageClones) this.stageClones(p);
  }

  /** Counting/groups problems stage a real crowd — the creatures ARE the math. */
  private stageClones(p: Problem): void {
    const legsToPlan = { 2: 'biped', 4: 'quad', 6: 'bug' } as const;
    for (let i = 0; i < (p.stageClones ?? 0); i++) {
      let genome: Genome;
      if (p.countLegs) {
        const legs = (p.answer / p.stageClones!) as 2 | 4 | 6;
        genome = randomGenome((this.wild.genome.seed + i * 7919) >>> 0, legsToPlan[legs]);
        genome.legCount = legs;
      } else {
        genome = structuredClone(this.wild.genome);
        genome.seed = (genome.seed + i + 1) >>> 0;
        genome.scale *= 0.8;
      }
      genome.scale = Math.min(genome.scale, 0.9) * 0.75;
      // Line up behind the wild, spread sideways — a countable little crowd.
      const spread = (i - ((p.stageClones ?? 1) - 1) / 2) * 0.95;
      _v.set(
        this.wildPost.x + this.axis.x * 1.3 + this.axis.z * spread,
        0,
        this.wildPost.z + this.axis.z * 1.3 - this.axis.x * spread,
      );
      const clone = this.hooks.spawnClone(genome, _v);
      clone.controlled = true;
      clone.commandTo(_v);
      clone.attend(999);
      this.clones.push(clone);
    }
  }

  private clearClones(): void {
    for (const c of this.clones) {
      this.hooks.dust(c.position, 0.6);
      this.hooks.despawn(c);
    }
    this.clones = [];
  }

  // ------------------------------------------------------- attack resolve
  private resolveAttackAnswer(value: number): void {
    const p = this.problem!;
    const correct = value === p.answer;
    if (this.misses === 0) this.hooks.store.recordAttempt(p.skill, correct);

    if (correct) {
      sfx.ding();
      void speak(PRAISE[Math.floor(Math.random() * PRAISE.length)]);
      this.beginAttack();
    } else if (this.misses === 0) {
      this.misses = 1;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
      void speak('Almost! Try again!');
    } else {
      sfx.soft();
      void speak(`It was ${p.answer}. Good try!`);
      this.hooks.hud.hint(`It was ${p.answer}!`);
      this.moveDamage = 1; // practice swing still lands, gently
      this.beginAttack();
    }
  }

  private beginAttack(): void {
    this.clearClones();
    this.hooks.hud.hideProblem();
    this.phase = 'attack';
    this.t = 0;
    this.lungeFrom.copy(this.buddy.position);
    this.buddy.impulseSquash(-5);
  }

  private onAttackLands(): void {
    this.wildHp = Math.max(0, this.wildHp - this.moveDamage);
    this.hooks.hud.setWild(this.wildName, this.wildHp, 4);
    if (this.wildHp <= 0) {
      this.phase = 'sleepy';
      this.t = 0;
      sfx.fanfare();
      this.hooks.hud.banner(`💤 ${this.wildName} is sleepy...`, 'info', 1600);
      setTimeout(() => {
        this.hooks.hud.banner(`🎉 ${this.wildName} joins you!`, 'win', 3200);
        void speak(`${this.wildName} wants to be your friend! Amazing!`);
      }, 1400);
      for (let i = 0; i < 5; i++) {
        setTimeout(() => this.hooks.dust(this.wild.position, 1), i * 180);
      }
    } else {
      this.phase = 'telegraph';
      this.t = 0;
      this.wild.impulseSquash(-4);
      const power = 3 + Math.floor(Math.random() * 5); // 3..7
      this.problem = generateDefend(power);
      void speak(this.problem.spoken);
      setTimeout(() => {
        if (this.phase === 'telegraph') {
          this.phase = 'defend';
          this.misses = 0;
          this.hooks.hud.showProblem(this.problem!.prompt);
        }
      }, 900);
    }
  }

  // ------------------------------------------------------- defend resolve
  private resolveDefendAnswer(value: number): void {
    const p = this.problem!;
    const correct = value === p.answer;
    if (this.misses === 0) this.hooks.store.recordAttempt('maketen', correct);

    if (correct) {
      sfx.ding();
      this.defendOk = true;
      this.beginWildAttack();
    } else if (this.misses === 0) {
      this.misses = 1;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
      void speak('Quick, try again!');
    } else {
      sfx.soft();
      void speak(`It was ${p.answer}!`);
      this.defendOk = false;
      this.beginWildAttack();
    }
  }

  private beginWildAttack(): void {
    this.hooks.hud.hideProblem();
    this.phase = 'wildAttack';
    this.t = 0;
    this.lungeFrom.copy(this.wild.position);
    this.wild.impulseSquash(-5);
  }

  private onWildAttackLands(): void {
    if (this.defendOk) {
      sfx.block();
      this.hooks.hud.banner('🛡 Blocked!', 'win', 1500);
      this.buddy.impulseSquash(-2);
      this.hooks.dust(this.buddy.position, 0.5);
    } else {
      sfx.hit(true);
      this.hooks.shake(0.4);
      this.buddy.impulseSquash(-7);
      _dir.subVectors(this.buddy.position, this.wild.position).setY(0).normalize();
      this.buddy.hipKick(_v.copy(_dir).multiplyScalar(2.2).setY(1.2));
      this.hooks.dust(this.buddy.position, 0.9);
      this.buddyHp = Math.max(0, this.buddyHp - 1);
      this.hooks.hud.setBuddy(this.buddyName, this.buddyHp, 3);
    }
    if (this.buddyHp <= 0) {
      this.hooks.hud.banner('😴 Time for a rest!', 'info', 2600);
      void speak(`Great practicing! ${this.buddyName} needs a little rest.`);
      this.finish('rest');
    } else {
      this.enterChoose();
    }
  }

  // -------------------------------------------------------------- shared
  /** Squashy dash toward the target and back; fires `impact` at the apex. */
  private animateLunge(actor: Character, target: Character, impact: () => void): void {
    const DUR = 0.75;
    const t = Math.min(1, this.t / DUR);
    const out = t < 0.45 ? t / 0.45 : 1 - (t - 0.45) / 0.55;
    const ease = out * out * (3 - 2 * out);
    _v.lerpVectors(this.lungeFrom, target.position, ease * 0.62);
    actor.position.x = _v.x;
    actor.position.z = _v.z;
    if (!this.impactFired && t >= 0.45) {
      this.impactFired = true;
      sfx.hit(this.moveDamage > 1);
      target.impulseSquash(-6);
      _dir.subVectors(target.position, actor.position).setY(0).normalize();
      target.hipKick(_v.copy(_dir).multiplyScalar(1.8).setY(0.9));
      this.hooks.dust(target.position, this.moveDamage > 1 ? 1 : 0.6);
      this.hooks.shake(this.moveDamage > 1 ? 0.35 : 0.2);
    }
    if (t >= 1) {
      this.impactFired = false;
      actor.position.x = this.lungeFrom.x;
      actor.position.z = this.lungeFrom.z;
      actor.commandTo(this.lungeFrom);
      impact();
    }
  }

  private impactFired = false;

  private finish(result: 'befriend' | 'rest'): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.clearClones();
    this.hooks.hud.hideProblem();
    this.hooks.hud.hideMoves();
    this.hooks.hud.setWild(null);
    for (const c of [this.buddy, this.wild]) c.faceHeading = null;
    this.hooks.onEnd(result);
  }

  get wildSeed(): number {
    return this.wild.genome.seed;
  }

  /** Test/diagnostics hooks — never used by gameplay. */
  get cloneCount(): number {
    return this.clones.length;
  }

  get debugAnswer(): number | null {
    return this.phase === 'solve' || this.phase === 'defend' ? (this.problem?.answer ?? null) : null;
  }

  get debugPhase(): string {
    return this.phase;
  }
}
