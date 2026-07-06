/**
 * The math core, shared verbatim by web and server (same repo, one import).
 * Problems are generated deterministically by code — an LLM never authors an
 * answer (the Institute v1 lesson). Difficulty 1 = the safe move, 2 = the
 * risky big move a kid can choose for more damage.
 *
 * Every problem carries a `hint`: the STRATEGY for solving it, spoken after
 * a first miss. Hints teach the method (count up, make ten, point and count),
 * never the answer.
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
  /** strategy guidance spoken (and shown) after a first miss */
  hint: string;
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

const pick = <T>(rand: () => number, arr: T[]): T => arr[Math.floor(rand() * arr.length)];

export function generateProblem(
  skill: SkillId,
  difficulty: 1 | 2,
  rand: () => number = Math.random,
): Problem {
  switch (skill) {
    case 'counting': {
      const n = difficulty === 1 ? int(rand, 2, 5) : int(rand, 6, 9);
      return {
        skill,
        difficulty,
        prompt: `count the crowd!`,
        spoken: pick(rand, [
          'How many creatures are over there?',
          'Look at that crowd! How many can you count?',
          'Count them up — how many do you see?',
          'A whole bunch showed up! How many is that?',
        ]),
        answer: n,
        hint: 'Point at each one and count out loud: one, two, three...',
        stageClones: n,
      };
    }
    case 'add10': {
      const a = difficulty === 1 ? int(rand, 1, 4) : int(rand, 3, 6);
      const bMax = difficulty === 1 ? Math.min(5 - a, 4) : 10 - a;
      const b = Math.max(1, int(rand, 1, Math.max(1, bMax)));
      return {
        skill,
        difficulty,
        prompt: `${a} + ${b}`,
        spoken: pick(rand, [
          `What is ${a} plus ${b}?`,
          `${a} plus ${b} — what does that make?`,
          `Add them up: ${a} and ${b}!`,
        ]),
        answer: a + b,
        hint: `Start at ${a}, then count up ${b} more on your fingers.`,
      };
    }
    case 'sub10': {
      const a = difficulty === 1 ? int(rand, 3, 6) : int(rand, 6, 10);
      const b = int(rand, 1, difficulty === 1 ? Math.min(3, a - 1) : a - 1);
      return {
        skill,
        difficulty,
        prompt: `${a} − ${b}`,
        spoken: pick(rand, [
          `What is ${a} take away ${b}?`,
          `You have ${a}, and ${b} hop away. How many are left?`,
          `${a} minus ${b} — what's left?`,
        ]),
        answer: a - b,
        hint: `Start at ${a} and count backwards ${b} times: ${a - 1}...`,
      };
    }
    case 'doubles': {
      const n = difficulty === 1 ? int(rand, 1, 5) : int(rand, 5, 9);
      return {
        skill,
        difficulty,
        prompt: `${n} + ${n}`,
        spoken: pick(rand, [
          `Double ${n}! What is ${n} plus ${n}?`,
          `Two groups of ${n} — what do they make together?`,
          `What's ${n} plus another ${n}?`,
        ]),
        answer: n + n,
        hint: `Hold up ${n} fingers on each hand, then count them all.`,
      };
    }
    case 'maketen': {
      const part = difficulty === 1 ? int(rand, 5, 9) : int(rand, 1, 4);
      return {
        skill,
        difficulty,
        prompt: `${part} + ? = 10`,
        spoken: pick(rand, [
          `${part} plus what makes ten?`,
          `How many more does ${part} need to reach ten?`,
          `Fill it up to ten: ${part} and how many more?`,
        ]),
        answer: 10 - part,
        hint: `Hold up ${part} fingers — the fingers still down are the answer!`,
      };
    }
    case 'add20': {
      if (difficulty === 1) {
        const b = int(rand, 1, 9);
        return {
          skill,
          difficulty,
          prompt: `10 + ${b}`,
          spoken: pick(rand, [
            `What is ten plus ${b}?`,
            `A ten and ${b} ones — what number is that?`,
          ]),
          answer: 10 + b,
          hint: `Adding to ten is easy: ten plus ${b} is just "${b}teen" — one ten and ${b} ones.`,
        };
      }
      const a = int(rand, 6, 9);
      const b = int(rand, 11 - a, 9); // force crossing ten
      return {
        skill,
        difficulty,
        prompt: `${a} + ${b}`,
        spoken: pick(rand, [
          `Big one! What is ${a} plus ${b}?`,
          `Here's a tough one: ${a} plus ${b}!`,
        ]),
        answer: a + b,
        hint: `Make a ten first! ${a} needs ${10 - a} more to make ten. Take ${10 - a} from the ${b}, then add what's left.`,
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
        spoken: pick(rand, [
          `What comes next? ${seq.join(', ')}...`,
          `Keep the pattern going: ${seq.join(', ')}...`,
        ]),
        answer: start + step * 3,
        hint: `It's counting by ${step}s! Say ${seq[2]}, then count ${step} more.`,
      };
    }
    case 'groups': {
      const legs = difficulty === 1 ? 2 : rand() < 0.5 ? 4 : 6;
      const n = difficulty === 1 ? int(rand, 2, 3) : int(rand, 2, 4);
      return {
        skill,
        difficulty,
        prompt: `${n} friends × ${legs} legs`,
        spoken: pick(rand, [
          `${n} creatures, and each one has ${legs} legs. How many legs all together?`,
          `Count the legs! ${n} creatures with ${legs} legs each.`,
          `Each of those ${n} creatures has ${legs} legs. What's the total?`,
        ]),
        answer: n * legs,
        hint: `Count by ${legs}s, once for each creature: ${legs}, ${legs * 2}...`,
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
    spoken: pick(rand, [
      `It attacks with ${total}! Block it: ${part} plus what makes ${total}?`,
      `Incoming ${total}! Quick — ${part} and how many more make ${total}?`,
      `A power ${total} attack! Finish the shield: ${part} plus what is ${total}?`,
    ]),
    answer: total - part,
    hint: `Start at ${part} and count up until you reach ${total} — count how many hops it takes.`,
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
