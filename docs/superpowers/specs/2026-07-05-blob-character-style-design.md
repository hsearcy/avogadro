# Avogadro — Procedural Blob-Character Style (Design)

Date: 2026-07-05

## Goal

A unique, AI-generatable 3D character style for Three.js: ragdoll-like characters
built from primitive shapes (spheres/capsules) that read as one seamless toon body,
with a procedural animation system covering bipeds, N-legged walkers, legless
hoppers, and flyers with arms. Mobile-performant. "Holy sh** this was done with AI"
polish target.

## Non-goals

- No full game loop (this is a tech-art playground/showcase).
- No physics engine (Rapier/cannon) — all motion is custom springs + kinematics.
- No skinned GLB assets — everything procedural.

## Approach chosen: "SDF-lit primitive union"

Considered:
1. **Raymarched metaballs** — true seamless, but too expensive per-pixel on mobile
   and hard to scale to many characters.
2. **CPU marching cubes per frame** — seamless mesh, but re-meshing animated
   characters every frame kills mobile CPU.
3. **Primitive-union geometry + SDF-blended lighting normals (CHOSEN)** — render
   cheap low-poly sphere/capsule meshes (correct silhouette ≈ union of primitives),
   but light them with normals derived from a smooth-min SDF of the character's
   bone-spheres, evaluated in the vertex shader. Toon banding + inverted-hull
   outlines hide the residual intersection creases entirely. Cost: ~N sphere
   distance evals per vertex (N ≤ 16), zero raymarching, one draw call per
   character body via merged geometry.

Why it wins: geometry stays trivial (instanced-friendly, low poly), lighting is
where seams live and that is exactly what the SDF blend fixes, and the whole trick
is a single ShaderMaterial — trivially mobile-performant.

## Architecture

- `src/core/` — keep scaffold: Renderer, Loop, InputController.
- `src/characters/genome.ts` — `Genome` JSON type + seeded random generator.
  The genome is the AI-generatable surface: body plan (`biped | quad | multi |
  hopper | flyer`), leg count, arm flag, proportions, palette, eye style.
- `src/characters/builder.ts` — genome → `CharacterRig`: bone graph, primitive
  meshes (merged into one body geometry), blend-sphere list, outline hull.
- `src/art/BlobMaterial.ts` — custom ShaderMaterial: smin-SDF blended normals,
  3-band toon ramp, hue-shifted shadow tint, fresnel rim, simple hemisphere fill.
- `src/art/outline.ts` — inverted-hull outline (back-face, pushed along normal).
- `src/art/palette.ts` — curated toon palettes.
- `src/anim/spring.ts` — critically-damped 3D spring (the ragdoll juice core).
- `src/anim/ik.ts` — analytic two-bone IK.
- `src/anim/gait.ts` — phase-based foot-step engine for N legs.
- `src/anim/locomotion.ts` — per-body-plan controllers (walker, hopper, flyer)
  sharing the spring/gait/IK primitives; squash & stretch; head look-at; blinks.
- `src/fx/particles.ts` — dust puffs (landing/footsteps), spawn pop.
- `src/game/World.ts` — arena scene, wander AI, spawn/focus, update order:
  input → locomotion → springs/IK → shader uniforms → camera → render.
- `src/ui/` — minimal overlay: Randomize, body-plan buttons, seed readout.

## Animation model

Bones are plain objects (position + radius), not THREE.Bone. Each frame the
locomotion controller writes *target* positions; springs pull actual positions
toward targets (stiffness varies by part → floppy ears/arms, firm torso). Feet
use gait phases: legs split into alternating groups by index parity around the
body; a foot lifts when its phase window opens and its target drifts past a
step threshold, arcs to the new plant point, triggers a dust puff on plant.
Hoppers run a squash→launch→stretch→land state machine. Flyers flap (sine +
noise), bank into turns, dangle limbs from springs. Body-level squash & stretch
is a volume-preserving scale on the root.

## Rendering budget (mobile)

≤16 blend spheres/character, body merged to 1 draw call + 1 outline draw call,
low-poly primitives (spheres 12×8), DPR capped at 2, no postprocessing pass —
outlines are geometry, toon is the material. Target: 12+ characters at 60fps.

## Verification

`npm run build`, Playwright visual test (nonblank canvas), browser screenshots
desktop + mobile viewport, console-error check, spawn/randomize input path.
