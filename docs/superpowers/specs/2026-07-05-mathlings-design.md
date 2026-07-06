# Mathlings — Design (Avogadro × Institute)

Date: 2026-07-05. Approved direction: turn-based encounters (he's 6 — no
real-time pressure). Institute repo stays untouched; patterns are copied in.

## One-liner

A kind Pokémon: roam a meadow of blob creatures, win turn-based math
encounters by *producing* answers (never multiple choice), befriend the
loser (no fainting — they nap), and watch skill mastery literally evolve
your collection's genomes.

## Pedagogy (inherited Institute principles)

- Produce the answer on a gem pad; no multiple choice.
- Server trusts math over everything: problems are generated
  deterministically server-side per skill/difficulty — an LLM never
  authors an answer.
- Everything voiced (ElevenLabs via server proxy w/ cache); a 6yo can't
  read fluently.
- Gentle failure: wrong answer → nudge + retry once → weak hit. Losing a
  battle → buddy naps, wild bounces off, "let's rest", zero penalty.
- Mastery per skill persisted; drives adaptive difficulty and evolution.

## Skill ladder (v1)

counting (count the legs/friends!), add-within-10, subtract-within-10,
doubles, make-ten (number bonds — the defend mechanic), add-within-20,
skip-counting (bug legs by 2s/3s), groups-as-multiplication (N creatures ×
legs each — staged visually with real clones).

## Core loop

1. **Meadow (roam):** player steers their buddy (tap-to-walk, raycast to
   ground); wilds wander via existing AI. Wild within range → it notices
   you (look-at) → encounter transition.
2. **Battle (turn-based):**
   - *Your turn:* two moves offered — easy problem (1 dmg) vs harder
     (2 dmg). Kid picks risk. Problem voiced + shown → gem pad → correct:
     charge-up + attack anim (hop-slam), shockwave, heart pip drops.
     Wrong: tutor nudge, one retry, then weak hit (still progress).
   - *Wild's turn:* telegraphs "hits with 8!" → defend by completing the
     number bond `5 + ? = 8` → correct = shield pop (block), wrong = bonk
     (buddy wobbles, lose 1 of 3 hearts).
   - Counting problems can stage real clones of the wild ("two Grumbles
     charge — how many legs?").
   - Wild at 0 hearts → gets sleepy → naps → befriend celebration →
     joins collection with its seed + a bonded skill.
3. **Collection:** grid of owned Mathlings (live 3D portraits), each shows
   bonded skill + evolution stage. Mastery thresholds evolve the genome
   (scale +, new parts, accent colors). Pick any owned Mathling as buddy.

## Architecture

- Repo: avogadro (this repo). The blob playground stays reachable at
  `/playground.html`; the game becomes the main entry.
- `src/shared/` — skills, deterministic problem generator, types. Imported
  by BOTH web and server (same repo — the correctness guarantee is "one
  generator, used everywhere").
- `server/` — Bun + Hono on **:8791** (institute uses 8787 — never
  collide): `/api/problem` (adaptive pick per skill+mastery),
  `/api/tts` (ElevenLabs proxy, sqlite audio cache), `/api/profile`
  (collection + mastery persistence, bun:sqlite under `server/data/`,
  gitignored), `/api/name` (optional LLM creature naming w/ fallback list).
- `web` (existing Vite root) — scene manager: Meadow / Battle / Collection.
  Reuses Character/rig/gait wholesale; battle staging = camera + two
  characters + turn state machine. HUD is DOM overlay (gem-pad pattern),
  avogadro pill styling.
- Client degrades gracefully with server down: local problem generation
  (same shared module), localStorage persistence, no voice.

## Non-goals (v1)

Routes/gyms/badges, breeding, real-time anything, LLM-authored problems,
reading-heavy UI, sound-effects beyond a few WebAudio blips + TTS.

## Verification

Typecheck + build; Playwright: meadow renders, encounter triggers, full
battle winnable via real gem-pad input, collection persists across reload;
screenshots desktop + mobile viewport; zero console errors.
