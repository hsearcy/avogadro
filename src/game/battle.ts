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
import { SPELLS, type SpellTheme } from '../fx/spells';
import type { GameStore } from './api';
import { speak, sfx } from './audio';

export interface BattleHooks {
  hud: Hud;
  store: GameStore;
  spawnClone(genome: Genome, pos: THREE.Vector3): Character;
  despawn(c: Character): void;
  dust(pos: THREE.Vector3, strength: number): void;
  sparks(pos: THREE.Vector3, strength: number, color: THREE.Color): void;
  castSpell(from: THREE.Vector3, to: THREE.Vector3, theme: SpellTheme, onImpact: () => void): void;
  boom(pos: THREE.Vector3, color: THREE.Color): void;
  ring(pos: THREE.Vector3, color: THREE.Color, big: boolean): void;
  flash(cssColor: string, strength: number): void;
  shieldPop(pos: THREE.Vector3, radius: number): void;
  hitStop(seconds: number): void;
  shake(strength: number): void;
  onEnd(result: 'befriend' | 'rest'): void;
}

type Phase =
  | 'approach'
  | 'choose'
  | 'solve'
  | 'attack'
  | 'spellCharge'
  | 'spellFly'
  | 'telegraph'
  | 'defend'
  | 'wildAttack'
  | 'sleepy'
  | 'ended';

const EASY_MOVES = ['Bop', 'Boop', 'Sparkle Tap', 'Tickle'];
const PRAISE = ['Yes!', 'Got it!', 'Wow!', 'Super!', 'Amazing!'];

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const SHIELD_BLUE = new THREE.Color(0x7ec8ff);
const _v2spell = new THREE.Vector3();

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
  private mustType = false; // reveal mode: the answer was shown, type it to continue
  private defendOk = false;
  private skill: SkillId;
  private spell: SpellTheme = SPELLS[0];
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
    buddy.pushOutOfObstacles(this.buddyPost);
    buddy.pushOutOfObstacles(this.wildPost);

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
    void speak(`A wild ${wildName} appears! Pick your move!`);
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
      case 'spellCharge':
        // Wind-up: crouch, crackle with the spell's color, then loose the bolt.
        if (this.t > 0.15 && this.t < 0.45 && Math.random() < 0.5) {
          _v.copy(this.buddy.position).setY(this.buddy.position.y + this.buddy.genome.scale * 0.7);
          this.hooks.sparks(_v, 0.3, this.spell.trail);
        }
        if (this.t >= 0.5) {
          this.phase = 'spellFly';
          this.t = 0;
          this.buddy.impulseSquash(6); // release stretch
          _v.copy(this.buddy.position).setY(this.buddy.position.y + this.buddy.genome.scale * 0.85);
          _v2spell.copy(this.wild.position).setY(this.wild.position.y + this.wild.genome.scale * 0.5);
          this.hooks.castSpell(_v, _v2spell, this.spell, () => this.onSpellImpact());
        }
        break;
      case 'spellFly':
        break; // the bolt is in the air; SpellFx calls us back on impact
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
    this.spell = SPELLS[Math.floor(Math.random() * SPELLS.length)];
    this.hooks.hud.showMoves(pick(EASY_MOVES), this.spell.name);
  }

  private startSolve(): void {
    this.phase = 'solve';
    this.t = 0;
    this.misses = 0;
    this.mustType = false;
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
    if (this.misses === 0 && !this.mustType) this.hooks.store.recordAttempt(p.skill, correct);

    if (correct) {
      sfx.ding();
      if (this.mustType) {
        this.mustType = false;
        this.moveDamage = 1; // practice swing — still lands, gently
        void speak(`That's it, ${p.answer}! Now you know the trick.`);
      } else {
        void speak(PRAISE[Math.floor(Math.random() * PRAISE.length)]);
      }
      this.beginAttack();
    } else if (this.mustType) {
      // Reveal mode: no penalty, just guide them to the shown answer.
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
    } else if (this.misses === 0) {
      // First miss: teach the STRATEGY, then retry.
      this.misses = 1;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
      this.hooks.hud.setHint(`💡 ${p.hint}`);
      void speak(`Not quite. Here's a trick: ${p.hint}`);
    } else {
      // Second miss: show the answer and have them produce it anyway.
      this.mustType = true;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.setHint(`The answer is ${p.answer} — type ${p.answer}!`);
      void speak(`The answer is ${p.answer}. Type ${p.answer} to power up your move!`);
    }
  }

  private beginAttack(): void {
    this.clearClones();
    this.hooks.hud.hideProblem();
    this.t = 0;
    if (this.moveDamage > 1) {
      this.phase = 'spellCharge';
      this.buddy.impulseSquash(-7); // deep crouch to charge
    } else {
      this.phase = 'attack';
      this.lungeFrom.copy(this.buddy.position);
      this.buddy.impulseSquash(-5);
    }
  }

  /** The bolt lands: full pyrotechnics, then normal damage resolution. */
  private onSpellImpact(): void {
    if (this.phase !== 'spellFly') return;
    const pos = this.wild.position;
    _v.copy(pos).setY(pos.y + this.wild.genome.scale * 0.5);
    this.hooks.boom(_v, this.spell.core);
    this.hooks.ring(pos, this.spell.trail, true);
    this.hooks.sparks(_v, 1.4, this.spell.trail);
    this.hooks.sparks(_v, 0.8, this.spell.core);
    this.hooks.dust(pos, 1.2);
    this.hooks.flash(`#${this.spell.core.getHexString()}`, 0.45);
    this.hooks.hitStop(0.12);
    this.hooks.shake(0.6);
    sfx.hit(true);
    this.wild.impulseSquash(-10);
    _dir.subVectors(this.wild.position, this.buddy.position).setY(0).normalize();
    this.wild.hipKick(_v.copy(_dir).multiplyScalar(3).setY(1.8));
    this.onAttackLands();
  }

  private onAttackLands(): void {
    this.wildHp = Math.max(0, this.wildHp - this.moveDamage);
    this.hooks.hud.setWild(this.wildName, this.wildHp, 4);
    if (this.wildHp <= 0) {
      this.phase = 'sleepy';
      this.t = 0;
      sfx.fanfare();
      this.hooks.hud.banner(`💤 ${this.wildName} is worn out...`, 'info', 1600);
      setTimeout(() => {
        this.hooks.hud.banner(`⭐ You captured ${this.wildName}!`, 'win', 3200);
        void speak(`You captured ${this.wildName}! Awesome battle!`);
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
          this.mustType = false;
          this.hooks.hud.showProblem(this.problem!.prompt);
        }
      }, 900);
    }
  }

  // ------------------------------------------------------- defend resolve
  private resolveDefendAnswer(value: number): void {
    const p = this.problem!;
    const correct = value === p.answer;
    if (this.misses === 0 && !this.mustType) this.hooks.store.recordAttempt('maketen', correct);

    if (correct) {
      sfx.ding();
      this.defendOk = true;
      if (this.mustType) {
        this.mustType = false;
        void speak('Just in time!');
      }
      this.beginWildAttack();
    } else if (this.mustType) {
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
    } else if (this.misses === 0) {
      this.misses = 1;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.wobbleProblem();
      this.hooks.hud.setHint(`💡 ${p.hint}`);
      void speak(`Try again! ${p.hint}`);
    } else {
      this.mustType = true;
      sfx.soft();
      this.hooks.hud.clearAnswer();
      this.hooks.hud.setHint(`The answer is ${p.answer} — type ${p.answer}!`);
      void speak(`It's ${p.answer}! Type ${p.answer} to raise the shield!`);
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
      this.hooks.hud.banner('🛡 BLOCKED!', 'win', 1500);
      this.buddy.impulseSquash(-2);
      _v.copy(this.buddy.position).setY(this.buddy.position.y + this.buddy.genome.scale * 0.55);
      this.hooks.shieldPop(_v, this.buddy.genome.scale * 0.95);
      this.hooks.sparks(this.buddy.position, 1, SHIELD_BLUE);
      this.hooks.ring(this.buddy.position, SHIELD_BLUE, false);
      this.hooks.flash('#9fd4ff', 0.3);
      // The attacker bounces off, comically.
      this.wild.impulseSquash(-6);
      _dir.subVectors(this.wild.position, this.buddy.position).setY(0).normalize();
      this.wild.hipKick(_v.copy(_dir).multiplyScalar(3).setY(1.6));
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
      const big = actor === this.buddy && this.moveDamage > 1;
      const color = actor.rig.palette.accent;
      sfx.hit(big);
      target.impulseSquash(big ? -9 : -6);
      _dir.subVectors(target.position, actor.position).setY(0).normalize();
      target.hipKick(_v.copy(_dir).multiplyScalar(big ? 2.6 : 1.8).setY(big ? 1.4 : 0.9));
      this.hooks.dust(target.position, big ? 1.2 : 0.6);
      this.hooks.sparks(target.position, big ? 1.2 : 0.7, color);
      this.hooks.ring(target.position, color, big);
      this.hooks.shake(big ? 0.55 : 0.25);
      if (big) {
        this.hooks.flash('#fff6d8', 0.4);
        this.hooks.hitStop(0.1);
      }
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
