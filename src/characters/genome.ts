import { PALETTES } from '../art/palette';

export type BodyPlan = 'biped' | 'quad' | 'bug' | 'hopper' | 'flyer';

export const BODY_PLANS: BodyPlan[] = ['biped', 'quad', 'bug', 'hopper', 'flyer'];

/**
 * The genome is the whole AI-generatable surface of a character: a small,
 * plain-JSON bag of numbers. Everything else (mesh, rig, animation) derives
 * from it deterministically.
 */
export interface Genome {
  seed: number;
  plan: BodyPlan;
  /** overall height in world units (~0.7..1.6) */
  scale: number;
  legCount: number; // 0 for hopper, 2 biped/flyer, 4 quad, 4|6 bug
  hasArms: boolean;
  torso: {
    length: number; // 0.4..1.0 relative
    radius: number; // 0.28..0.5
    taper: number; // 0.6..1.3 top-vs-bottom radius ratio
    bellyBias: number; // 0..1 how round/low the belly sits
  };
  head: {
    radius: number; // relative to torso radius
    neck: number; // 0 = head sits in torso, 1 = long neck
  };
  limbs: {
    thickness: number; // 0.10..0.22
    legLength: number; // relative
    armLength: number;
  };
  ears: 'none' | 'bunny' | 'nub' | 'antenna';
  tail: boolean;
  wingSize: number; // flyer only
  eyes: {
    size: number; // 0.10..0.22
    spacing: number; // 0.3..0.8
    height: number; // 0..1 up the head
  };
  mouth: boolean;
  cheeks: boolean;
  paletteIndex: number;
}

/** mulberry32 — tiny seeded PRNG so a seed always grows the same creature. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Mastery-driven growth: the same seed, visibly bigger and fancier. Stage 1
 * adds presence (size, cheeks, a tail); stage 2 upgrades the silhouette
 * (grander ears, bigger head and wings). Deterministic, so a saved creature
 * always evolves the same way.
 */
export function applyEvolution(g: Genome, stage: 0 | 1 | 2): Genome {
  if (stage === 0) return g;
  const evolved: Genome = structuredClone(g);
  evolved.scale = g.scale * (stage === 1 ? 1.14 : 1.3);
  evolved.cheeks = true;
  if (g.plan !== 'flyer') evolved.tail = true;
  if (stage === 2) {
    evolved.ears = g.ears === 'none' ? 'nub' : g.ears === 'nub' ? 'bunny' : g.ears;
    evolved.head = { ...g.head, radius: g.head.radius * 1.08 };
    evolved.wingSize = g.wingSize * 1.25;
    evolved.eyes = { ...g.eyes, size: Math.min(0.22, g.eyes.size * 1.15) };
  }
  return evolved;
}

export function randomGenome(seed = (Math.random() * 0xffffffff) >>> 0, plan?: BodyPlan): Genome {
  const r = rng(seed);
  const pick = <T>(arr: T[]): T => arr[Math.floor(r() * arr.length)];
  const range = (a: number, b: number) => lerp(a, b, r());

  const chosenPlan = plan ?? pick(BODY_PLANS);
  const legCount =
    chosenPlan === 'hopper' ? 0
    : chosenPlan === 'quad' ? 4
    : chosenPlan === 'bug' ? (r() < 0.5 ? 4 : 6)
    : 2;

  return {
    seed,
    plan: chosenPlan,
    scale: range(0.8, 1.4),
    legCount,
    hasArms: chosenPlan === 'biped' || chosenPlan === 'flyer' || (chosenPlan === 'hopper' && r() < 0.5),
    torso: {
      length: chosenPlan === 'bug' || chosenPlan === 'quad' ? range(0.65, 1.0) : range(0.45, 0.75),
      radius: range(0.3, 0.48),
      taper: range(0.65, 1.25),
      bellyBias: range(0.2, 0.9),
    },
    head: {
      radius: range(0.55, 0.95),
      neck: chosenPlan === 'quad' ? range(0.2, 0.7) : range(0, 0.35),
    },
    limbs: {
      thickness: range(0.11, 0.2),
      legLength: chosenPlan === 'bug' ? range(0.5, 0.8) : range(0.6, 1.0),
      armLength: range(0.55, 0.85),
    },
    ears: pick(
      chosenPlan === 'bug'
        ? (['antenna', 'antenna', 'nub', 'none'] as const)
        : (['none', 'bunny', 'nub', 'nub', 'antenna'] as const),
    ),
    tail: r() < 0.45,
    wingSize: range(0.7, 1.15),
    eyes: {
      size: range(0.11, 0.2),
      spacing: range(0.35, 0.7),
      height: range(0.15, 0.5),
    },
    mouth: r() < 0.75,
    cheeks: r() < 0.55,
    paletteIndex: Math.floor(r() * PALETTES.length),
  };
}
