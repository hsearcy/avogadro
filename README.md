# avogadro — mathlings

**Mathlings** is a kind Pokémon for a 6-year-old, grounded in real math:
roam a meadow of procedural blob creatures, win turn-based encounters by
*producing* answers on a gem pad (never multiple choice), befriend the loser
(nobody faints — they nap and join you), and watch skill mastery literally
evolve your collection's genomes.

```bash
npm install
npm run dev        # game at http://localhost:5188 (playground.html = the tech-art demo)
npm run server     # Bun+Hono persistence + TTS on :8791 (optional — game degrades gracefully)
npm run build      # production bundle
npx playwright test --project=desktop-chrome
```

## How the math works

- One deterministic problem generator (`src/shared/problems.ts`) shared by
  client and server — an LLM never authors an answer. Skill ladder: counting →
  add/sub within 10 → doubles → make-ten → add within 20 → skip counting →
  groups-as-multiplication.
- Attack turns: pick the easy move (1 dmg) or the harder one (2 dmg) — the kid
  chooses the risk. Defense is number bonds: "hits with 8! 5 + ? = 8".
- Counting/groups problems stage a **real crowd of creatures** in the scene —
  the bodies are the manipulatives.
- Wrong answer → nudge + retry; second miss → answer revealed, play continues.
- Mastery per skill persists (sqlite via the server, localStorage offline) and
  drives both adaptive skill selection and creature evolution stages.
- Tutor voice: ElevenLabs proxied + cached by the server; synth SFX otherwise.

## The character tech: SDF-lit primitive unions

(The original tech-art playground lives on at `/playground.html`.)

Each creature is a merged buffer of low-poly spheres and capsules — one draw
call for the body, one for the outline. The seams between primitives disappear
because lighting normals don't come from the geometry: the vertex shader
evaluates the gradient of an exponential smooth-min distance field built from
the creature's capsule "blobs" (uniform arrays — no raymarching, no marching
cubes). Near a joint the field blends, so the toon ramp flows across the
intersection as if the body were one sculpted mass. Quantized shading bands
and an inverted-hull ink outline erase the rest.

Cost: ~20 capsule-distance evaluations per vertex on ~3k-vertex bodies.
A six-creature scene renders in 16 draw calls / ~70k triangles — comfortably
mobile (`src/art/BlobMaterial.ts`).

## The genome

A creature is a small plain-JSON `Genome` (`src/characters/genome.ts`): body
plan, leg count, proportions, ears, tail, eyes, palette. Everything —
geometry, blob field, animation — derives from it deterministically via the
seed. That JSON is the AI-generatable surface: an LLM (or a slider UI) can
author creatures without touching geometry.

## Procedural animation

No animation clips anywhere. Every part is a target chased by a damped spring
(`src/anim/spring.ts`), so all motion inherits floppy ragdoll overshoot:

- **Walkers (2/4/6 legs)** — a phase-group gait engine (`src/anim/gait.ts`)
  plants and steps feet with analytic two-bone IK; parity assignment makes it
  a walk for bipeds, a trot for quads, a tripod gait for bugs.
- **Hoppers (no legs)** — anticipate-squash → launch-stretch → landing-splat
  state machine with dust burst and camera micro-shake.
- **Flyers** — wing flap, banking into turns, spring-dangled legs and arms.
- Everywhere: squash & stretch, head look-at (they notice the camera), eye
  blinks, breathing, floppy ears/tails, footstep dust, spawn pop.

## Controls

Drag to orbit, pinch/wheel to zoom, tap a creature to follow it. Toolbar
spawns creatures by body plan or fully random.
