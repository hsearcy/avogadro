/**
 * The math core, shared verbatim by web and server (same repo, one import).
 * Problems are generated deterministically by code — an LLM never authors an
 * answer (the Institute v1 lesson). Difficulty 1 = the safe move, 2 = the
 * risky big move a kid can choose for more damage.
 */

export type SkillId =
  | 'counting'
  | 'add10'
  | 'sub10'
  | 'doubles'
  | 'maketen'
  | 'add20'
  | 'skip'
  | 'groups';

export interface Problem {
  skill: SkillId;
  difficulty: 1 | 2;
  /** display text, big and short: "3 + 4" */
  prompt: string;
  /** what the tutor voice says: "What is 3 plus 4?" */
  spoken: string;
  answer: number;
  /** battle staging: spawn this many clones of the wild creature */
  stageClones?: number;
  /** staging counts legs (clones × legs), not heads */
  countLegs?: boolean;
}

export interface SkillDef {
  id: SkillId;
  label: string;
  /** correct answers on the previous skill needed to unlock this one */
  unlockAt: number;
}

/** Ladder order ≈ a year-1 progression. unlockAt gates on the PREVIOUS skill. */
export const SKILLS: SkillDef[] = [
  { id: 'counting', label: 'Counting', unlockAt: 0 },
  { id: 'add10', label: 'Adding to 10', unlockAt: 3 },
  { id: 'sub10', label: 'Taking away', unlockAt: 4 },
  { id: 'doubles', label: 'Doubles', unlockAt: 4 },
  { id: 'maketen', label: 'Make ten', unlockAt: 4 },
  { id: 'add20', label: 'Adding to 20', unlockAt: 5 },
  { id: 'skip', label: 'Skip counting', unlockAt: 5 },
  { id: 'groups', label: 'Groups of legs', unlockAt: 5 },
];

export type Mastery = Partial<Record<SkillId, number>>;

const int = (rand: () => number, lo: number, hi: number) =>
  lo + Math.floor(rand() * (hi - lo + 1));

export function generateProblem(
  skill: SkillId,
  difficulty: 1 | 2,
  rand: () => number = Math.random,
): Problem {
  switch (skill) {
    case 'counting': {
      if (difficulty === 1) {
        const n = int(rand, 2, 5);
        return {
          skill,
          difficulty,
          prompt: `count the friends!`,
          spoken: `Count the creatures! How many are there?`,
          answer: n,
          stageClones: n,
        };
      }
      const n = int(rand, 6, 9);
      return {
        skill,
        difficulty,
        prompt: `count the friends!`,
        spoken: `Whoa, a whole crowd! Count them all — how many creatures?`,
        answer: n,
        stageClones: n,
      };
    }
    case 'add10': {
      const a = difficulty === 1 ? int(rand, 1, 4) : int(rand, 3, 6);
      const b = difficulty === 1 ? int(rand, 1, 5 - Math.min(a, 4)) + 0 : int(rand, 2, 10 - a);
      const x = Math.max(1, a);
      const y = Math.max(1, Math.min(b, 10 - x));
      return {
        skill,
        difficulty,
        prompt: `${x} + ${y}`,
        spoken: `What is ${x} plus ${y}?`,
        answer: x + y,
      };
    }
    case 'sub10': {
      const a = difficulty === 1 ? int(rand, 3, 6) : int(rand, 6, 10);
      const b = int(rand, 1, difficulty === 1 ? Math.min(3, a - 1) : a - 1);
      return {
        skill,
        difficulty,
        prompt: `${a} − ${b}`,
        spoken: `What is ${a} take away ${b}?`,
        answer: a - b,
      };
    }
    case 'doubles': {
      const n = difficulty === 1 ? int(rand, 1, 5) : int(rand, 5, 9);
      return {
        skill,
        difficulty,
        prompt: `${n} + ${n}`,
        spoken: `Double ${n}! What is ${n} plus ${n}?`,
        answer: n + n,
      };
    }
    case 'maketen': {
      const part = difficulty === 1 ? int(rand, 5, 9) : int(rand, 1, 4);
      return {
        skill,
        difficulty,
        prompt: `${part} + ? = 10`,
        spoken: `${part} plus what makes ten?`,
        answer: 10 - part,
      };
    }
    case 'add20': {
      if (difficulty === 1) {
        const b = int(rand, 1, 9);
        return {
          skill,
          difficulty,
          prompt: `10 + ${b}`,
          spoken: `What is ten plus ${b}?`,
          answer: 10 + b,
        };
      }
      const a = int(rand, 6, 9);
      const b = int(rand, 11 - a, 9); // force crossing ten
      return {
        skill,
        difficulty,
        prompt: `${a} + ${b}`,
        spoken: `Big one! What is ${a} plus ${b}?`,
        answer: a + b,
      };
    }
    case 'skip': {
      const step = difficulty === 1 ? (rand() < 0.5 ? 2 : 5) : rand() < 0.5 ? 3 : 10;
      const start = step * int(rand, 1, step === 10 ? 1 : 3);
      const seq = [start, start + step, start + step * 2];
      return {
        skill,
        difficulty,
        prompt: `${seq.join(', ')}, ?`,
        spoken: `What comes next? ${seq.join(', ')}...`,
        answer: start + step * 3,
      };
    }
    case 'groups': {
      const legs = difficulty === 1 ? 2 : rand() < 0.5 ? 4 : 6;
      const n = difficulty === 1 ? int(rand, 2, 3) : int(rand, 2, 4);
      return {
        skill,
        difficulty,
        prompt: `${n} friends × ${legs} legs`,
        spoken: `${n} creatures, and each one has ${legs} legs. How many legs all together?`,
        answer: n * legs,
        stageClones: n,
        countLegs: true,
      };
    }
  }
}

/** Defend turn: complete the number bond of the incoming hit. */
export function generateDefend(power: number, rand: () => number = Math.random): Problem {
  const total = Math.max(3, Math.min(10, power));
  const part = int(rand, 1, total - 1);
  return {
    skill: 'maketen',
    difficulty: 1,
    prompt: `${part} + ? = ${total}`,
    spoken: `It attacks with ${total}! Block it: ${part} plus what makes ${total}?`,
    answer: total - part,
  };
}

/** Which skills are unlocked given the mastery record (correct-counts). */
export function unlockedSkills(mastery: Mastery): SkillDef[] {
  const out: SkillDef[] = [];
  for (let i = 0; i < SKILLS.length; i++) {
    const prev = i === 0 ? null : SKILLS[i - 1];
    if (!prev || (mastery[prev.id] ?? 0) >= SKILLS[i].unlockAt) out.push(SKILLS[i]);
    else break;
  }
  return out;
}

/**
 * Adaptive pick: mostly the frontier (least-mastered unlocked skill),
 * sometimes a random review of an earlier one.
 */
export function pickSkill(mastery: Mastery, rand: () => number = Math.random): SkillId {
  const open = unlockedSkills(mastery);
  if (rand() < 0.25 && open.length > 1) return open[int(rand, 0, open.length - 2)].id;
  let best = open[0];
  for (const s of open) if ((mastery[s.id] ?? 0) < (mastery[best.id] ?? 0)) best = s;
  return best.id;
}

/** Evolution stage from bonded-skill mastery: 0, 1 (5+), 2 (12+). */
export function evolutionStage(masteryCount: number): 0 | 1 | 2 {
  return masteryCount >= 12 ? 2 : masteryCount >= 5 ? 1 : 0;
}
