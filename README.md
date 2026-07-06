# avogadro — procedural blob creatures

A Three.js tech-art playground exploring a unique, AI-generatable 3D character
style: ragdoll-ish creatures assembled from primitive shapes that read as one
seamless toon body, animated entirely by code — no keyframes, no rigs, no
imported assets.

```bash
npm install
npm run dev        # http://localhost:5188
npm run build      # production bundle
npx playwright test --project=desktop-chrome
```

## The trick: SDF-lit primitive unions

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
