/**
 * Mathlings server — Bun + Hono on :8791 (institute lives on :8787; never collide).
 * Deliberately thin: math problems are generated client-side from the shared
 * module (one generator, correctness guaranteed by code, no LLM in the answer
 * path). The server owns what must persist or stay secret:
 *   - mastery + collection + buddy (bun:sqlite)
 *   - ElevenLabs TTS proxy with an sqlite audio cache (institute re-fetches
 *     every utterance; we cache — battle lines repeat constantly)
 */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { SKILLS, type SkillId } from '../src/shared/problems';

const PORT = Number(process.env.MATHLINGS_PORT ?? 8791);
const VOICE = process.env.ELEVENLABS_VOICE_ID ?? '21m00Tcm4TlvDq8ikWAM';

mkdirSync(new URL('./data', import.meta.url).pathname, { recursive: true });
const db = new Database(new URL('./data/mathlings.sqlite', import.meta.url).pathname);
db.exec(`
  CREATE TABLE IF NOT EXISTS mastery (
    profile TEXT NOT NULL, skill TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, correct INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (profile, skill)
  );
  CREATE TABLE IF NOT EXISTS creatures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile TEXT NOT NULL, seed INTEGER NOT NULL, plan TEXT NOT NULL,
    skill TEXT NOT NULL, name TEXT NOT NULL, caught_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS profile_state (
    profile TEXT PRIMARY KEY, buddy_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS tts_cache (
    hash TEXT PRIMARY KEY, audio BLOB NOT NULL
  );
`);

interface CreatureRow {
  id: number;
  seed: number;
  plan: string;
  skill: string;
  name: string;
  caught_at: number;
}

function stateFor(profile: string) {
  const mastery: Partial<Record<SkillId, number>> = {};
  for (const row of db
    .query<{ skill: string; correct: number }, [string]>(
      'SELECT skill, correct FROM mastery WHERE profile = ?',
    )
    .all(profile)) {
    mastery[row.skill as SkillId] = row.correct;
  }
  const creatures = db
    .query<CreatureRow, [string]>(
      'SELECT id, seed, plan, skill, name, caught_at FROM creatures WHERE profile = ? ORDER BY id',
    )
    .all(profile);
  const buddy = db
    .query<{ buddy_id: number | null }, [string]>(
      'SELECT buddy_id FROM profile_state WHERE profile = ?',
    )
    .get(profile);
  return { mastery, creatures, buddyId: buddy?.buddy_id ?? creatures[0]?.id ?? null };
}

const app = new Hono();
app.use('*', cors());

app.get('/api/health', (c) => c.json({ ok: true, skills: SKILLS.length }));

app.get('/api/state', (c) => {
  const profile = c.req.query('profile') ?? 'sam';
  return c.json(stateFor(profile));
});

app.post('/api/attempt', async (c) => {
  const { profile = 'sam', skill, correct } = await c.req.json();
  if (typeof skill !== 'string' || typeof correct !== 'boolean') {
    return c.json({ error: 'bad attempt' }, 400);
  }
  db.run(
    `INSERT INTO mastery (profile, skill, attempts, correct) VALUES (?, ?, 1, ?)
     ON CONFLICT(profile, skill) DO UPDATE SET attempts = attempts + 1, correct = correct + ?`,
    [profile, skill, correct ? 1 : 0, correct ? 1 : 0],
  );
  return c.json(stateFor(profile));
});

app.post('/api/befriend', async (c) => {
  const { profile = 'sam', seed, plan, skill, name } = await c.req.json();
  if (typeof seed !== 'number' || typeof plan !== 'string' || typeof name !== 'string') {
    return c.json({ error: 'bad creature' }, 400);
  }
  db.run(
    'INSERT INTO creatures (profile, seed, plan, skill, name, caught_at) VALUES (?, ?, ?, ?, ?, ?)',
    [profile, seed, plan, String(skill), name, Date.now()],
  );
  return c.json(stateFor(profile));
});

app.post('/api/buddy', async (c) => {
  const { profile = 'sam', buddyId } = await c.req.json();
  db.run(
    `INSERT INTO profile_state (profile, buddy_id) VALUES (?, ?)
     ON CONFLICT(profile) DO UPDATE SET buddy_id = ?`,
    [profile, buddyId, buddyId],
  );
  return c.json(stateFor(profile));
});

// ElevenLabs proxy with cache. Institute-tuned voice: slow + warm for a 6yo.
app.post('/api/tts', async (c) => {
  const { text } = await c.req.json();
  if (typeof text !== 'string' || !text.trim()) return c.json({ error: 'no text' }, 400);
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return c.json({ error: 'no tts key' }, 503);

  const hash = new Bun.CryptoHasher('sha256').update(`${VOICE}:${text}`).digest('hex');
  const cached = db
    .query<{ audio: Uint8Array }, [string]>('SELECT audio FROM tts_cache WHERE hash = ?')
    .get(hash);
  if (cached) {
    return new Response(new Uint8Array(cached.audio), { headers: { 'Content-Type': 'audio/mpeg' } });
  }

  const r = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${VOICE}/stream?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_turbo_v2_5',
        voice_settings: {
          stability: 0.4,
          similarity_boost: 0.8,
          style: 0.35,
          use_speaker_boost: true,
          speed: 0.78,
        },
      }),
    },
  );
  if (!r.ok) return c.json({ error: `tts ${r.status}` }, 502);
  const audio = new Uint8Array(await r.arrayBuffer());
  db.run('INSERT OR REPLACE INTO tts_cache (hash, audio) VALUES (?, ?)', [hash, audio]);
  return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg' } });
});

export default { port: PORT, fetch: app.fetch };
console.log(`mathlings server on :${PORT}`);
