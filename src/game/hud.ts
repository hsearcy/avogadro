import type { GameState, CreatureRecord } from './api';
import { SKILLS, evolutionStage, type Mastery } from '../shared/problems';
import { sfx } from './audio';

export interface HudHandlers {
  onDigit(d: number): void;
  onBackspace(): void;
  onGo(): void;
  onMove(difficulty: 1 | 2): void;
  onReplay(): void;
  onPickBuddy(id: number): void;
}

const PLAN_EMOJI: Record<string, string> = {
  biped: '🧍',
  quad: '🐾',
  bug: '🐛',
  hopper: '🐰',
  flyer: '🦋',
};

/**
 * DOM overlay HUD (crisp text + fat touch targets — the Institute pattern).
 * Dumb by design: all game state lives in the battle/world controllers.
 */
export class Hud {
  private readonly root = document.createElement('div');
  private readonly els: Record<string, HTMLElement> = {};
  private entered = '';

  constructor(private readonly handlers: HudHandlers) {
    this.root.id = 'mhud';
    this.root.innerHTML = `
      <div class="m-top">
        <div class="m-title"><h1>mathlings</h1><p>walk up to a wild one!</p></div>
        <button class="pill m-pack" type="button">🎒 <span data-el="packCount">0</span></button>
      </div>
      <div class="m-card m-wild" data-el="wildCard" hidden>
        <span data-el="wildName"></span><span class="m-hearts" data-el="wildHearts"></span>
      </div>
      <div class="m-card m-buddy" data-el="buddyCard" hidden>
        <span data-el="buddyName"></span><span class="m-hearts" data-el="buddyHearts"></span>
      </div>
      <div class="m-banners" data-el="banners"></div>
      <div class="m-moves" data-el="moves" hidden>
        <button class="pill m-move" type="button" data-move="1"><b data-el="move1"></b><i>♥</i></button>
        <button class="pill m-move m-move-big" type="button" data-move="2"><b data-el="move2"></b><i>♥♥</i></button>
      </div>
      <div class="m-problem" data-el="problem" hidden>
        <div class="m-prompt-row">
          <div class="m-prompt" data-el="prompt"></div>
          <button class="pill m-replay" type="button">🔊</button>
        </div>
        <div class="m-hint" data-el="hintLine" hidden></div>
        <div class="m-answer" data-el="answer">&nbsp;</div>
        <div class="m-pad" data-el="pad"></div>
      </div>
      <div class="m-collection" data-el="collection" hidden>
        <div class="m-collection-inner">
          <div class="m-collection-head"><h2>your mathlings</h2>
            <button class="pill m-close" type="button">✕</button></div>
          <div class="m-grid" data-el="grid"></div>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-el]')) {
      this.els[el.dataset.el!] = el;
    }

    // Gem pad: 1-9, back, 0, GO.
    const pad = this.els.pad;
    const layout: (number | 'back' | 'go')[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 'back', 0, 'go'];
    for (const key of layout) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `m-key ${key === 'back' ? 'm-key-back' : key === 'go' ? 'm-key-go' : 'm-key-num'}`;
      b.textContent = key === 'back' ? '⌫' : key === 'go' ? 'GO!' : String(key);
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        sfx.tap();
        if (key === 'back') handlers.onBackspace();
        else if (key === 'go') handlers.onGo();
        else handlers.onDigit(key);
      });
      pad.appendChild(b);
    }

    this.root.querySelector('.m-replay')!.addEventListener('click', () => handlers.onReplay());
    this.root.querySelector('.m-pack')!.addEventListener('click', () => this.toggleCollection());
    this.root.querySelector('.m-close')!.addEventListener('click', () => this.toggleCollection(false));
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-move]')) {
      b.addEventListener('click', () => {
        sfx.tap();
        handlers.onMove(Number(b.dataset.move) as 1 | 2);
      });
    }
    // Keyboard support for desktop play.
    window.addEventListener('keydown', (e) => {
      if (this.els.problem.hidden) return;
      if (e.key >= '0' && e.key <= '9') handlers.onDigit(Number(e.key));
      else if (e.key === 'Backspace') handlers.onBackspace();
      else if (e.key === 'Enter') handlers.onGo();
    });
  }

  // ------------------------------------------------------------ answer pad
  get answer(): string {
    return this.entered;
  }

  digit(d: number): void {
    if (this.entered.length >= 2) return;
    this.entered += String(d);
    this.els.answer.textContent = this.entered;
  }

  backspace(): void {
    this.entered = this.entered.slice(0, -1);
    this.els.answer.innerHTML = this.entered || '&nbsp;';
  }

  clearAnswer(): void {
    this.entered = '';
    this.els.answer.innerHTML = '&nbsp;';
  }

  showProblem(prompt: string): void {
    this.clearAnswer();
    this.setHint(null);
    this.els.prompt.textContent = prompt;
    this.els.problem.hidden = false;
    this.els.moves.hidden = true;
  }

  /** Strategy guidance shown inside the problem card after a miss. */
  setHint(text: string | null): void {
    this.els.hintLine.hidden = text === null;
    if (text !== null) this.els.hintLine.textContent = text;
  }

  hideProblem(): void {
    this.els.problem.hidden = true;
  }

  wobbleProblem(): void {
    this.els.problem.classList.remove('m-wobble');
    void this.els.problem.offsetWidth;
    this.els.problem.classList.add('m-wobble');
  }

  showMoves(easy: string, big: string): void {
    this.els.move1.textContent = easy;
    this.els.move2.textContent = big;
    this.els.moves.hidden = false;
    this.hideProblem();
  }

  hideMoves(): void {
    this.els.moves.hidden = true;
  }

  // -------------------------------------------------------------- fighters
  setWild(name: string | null, hp = 0, max = 0): void {
    this.els.wildCard.hidden = name === null;
    if (name !== null) {
      this.els.wildName.textContent = name;
      this.els.wildHearts.textContent = '♥'.repeat(hp) + '♡'.repeat(Math.max(0, max - hp));
    }
  }

  setBuddy(name: string | null, hp = 0, max = 0): void {
    this.els.buddyCard.hidden = name === null;
    if (name !== null) {
      this.els.buddyName.textContent = name;
      this.els.buddyHearts.textContent = '♥'.repeat(hp) + '♡'.repeat(Math.max(0, max - hp));
    }
  }

  banner(text: string, kind: 'win' | 'info' | 'ouch' = 'info', holdMs = 2600): void {
    const b = document.createElement('div');
    b.className = `m-banner m-banner-${kind}`;
    b.textContent = text;
    this.els.banners.appendChild(b);
    setTimeout(() => b.classList.add('m-banner-out'), holdMs);
    setTimeout(() => b.remove(), holdMs + 500);
  }

  hint(text: string): void {
    this.banner(text, 'info', 1800);
  }

  // ------------------------------------------------------------ collection
  setPack(count: number): void {
    this.els.packCount.textContent = String(count);
  }

  toggleCollection(open?: boolean): void {
    const el = this.els.collection;
    el.hidden = open === undefined ? !el.hidden : !open;
  }

  get collectionOpen(): boolean {
    return !this.els.collection.hidden;
  }

  renderCollection(state: GameState, colorOf: (c: CreatureRecord) => string): void {
    this.setPack(state.creatures.length);
    const grid = this.els.grid;
    grid.innerHTML = '';
    if (state.creatures.length === 0) {
      grid.innerHTML = '<p class="m-empty">no mathlings yet — go make a friend!</p>';
      return;
    }
    for (const c of state.creatures) {
      const skill = SKILLS.find((s) => s.id === c.skill);
      const mastered = state.mastery[c.skill] ?? 0;
      const stage = evolutionStage(mastered);
      const card = document.createElement('div');
      card.className = 'm-creature' + (c.id === state.buddyId ? ' m-creature-buddy' : '');
      card.innerHTML = `
        <div class="m-dot" style="background:${colorOf(c)}">${PLAN_EMOJI[c.plan] ?? '✨'}</div>
        <b>${c.name}</b>
        <span>${skill?.label ?? c.skill} · ${'⭐'.repeat(stage + 1)}</span>
        <button class="pill m-pick" type="button">${c.id === state.buddyId ? 'buddy!' : 'choose'}</button>
      `;
      card.querySelector('.m-pick')!.addEventListener('click', () => {
        sfx.tap();
        this.handlers.onPickBuddy(c.id);
      });
      grid.appendChild(card);
    }
  }
}

export type { Mastery };
