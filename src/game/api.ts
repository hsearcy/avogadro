import type { Mastery, SkillId } from '../shared/problems';
import type { BodyPlan } from '../characters/genome';

/**
 * Local-first game state: the UI always reads/writes localStorage instantly,
 * and every change is mirrored to the server when it's reachable (the server
 * copy wins on load, so progress survives device swaps). Gameplay never
 * blocks on the network — the Institute rule.
 */

export const API =
  (import.meta.env.VITE_API_URL as string | undefined) ??
  `${location.protocol}//${location.hostname}:8791`;

// ?profile=x lets tests/probes play on a scratch profile; the kid gets 'sam'.
export const PROFILE = new URLSearchParams(location.search).get('profile') ?? 'sam';

export interface CreatureRecord {
  id: number;
  seed: number;
  plan: BodyPlan;
  skill: SkillId;
  name: string;
  caught_at: number;
}

export interface GameState {
  mastery: Mastery;
  creatures: CreatureRecord[];
  buddyId: number | null;
}

const LS_KEY = `mathlings:${PROFILE}`;

function readLocal(): GameState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as GameState;
  } catch {
    /* fresh */
  }
  return { mastery: {}, creatures: [], buddyId: null };
}

function writeLocal(state: GameState): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch {
    /* storage full/blocked — in-memory still works */
  }
}

async function post<T>(path: string, body: unknown): Promise<T | null> {
  try {
    const r = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

export class GameStore {
  state: GameState = readLocal();
  online = false;

  async load(): Promise<GameState> {
    try {
      const r = await fetch(`${API}/api/state?profile=${PROFILE}`);
      if (r.ok) {
        const server = (await r.json()) as GameState;
        this.online = true;
        // Server wins unless it's empty and local has progress (offline play).
        if (server.creatures.length > 0 || this.state.creatures.length === 0) {
          this.state = server;
          writeLocal(this.state);
        } else {
          await this.pushLocalToServer();
        }
      }
    } catch {
      this.online = false;
    }
    return this.state;
  }

  private async pushLocalToServer(): Promise<void> {
    for (const c of this.state.creatures) {
      const s = await post<GameState>('/api/befriend', { profile: PROFILE, ...c });
      if (s) this.state = { ...s, mastery: this.state.mastery };
    }
    writeLocal(this.state);
  }

  recordAttempt(skill: SkillId, correct: boolean): void {
    if (correct) this.state.mastery[skill] = (this.state.mastery[skill] ?? 0) + 1;
    writeLocal(this.state);
    void post<GameState>('/api/attempt', { profile: PROFILE, skill, correct });
  }

  async befriend(seed: number, plan: BodyPlan, skill: SkillId, name: string): Promise<CreatureRecord> {
    const server = await post<GameState>('/api/befriend', { profile: PROFILE, seed, plan, skill, name });
    if (server) {
      this.state = { ...server, mastery: this.state.mastery };
      writeLocal(this.state);
      return this.state.creatures[this.state.creatures.length - 1];
    }
    const local: CreatureRecord = {
      id: -(this.state.creatures.length + 1), // negative = not yet on server
      seed,
      plan,
      skill,
      name,
      caught_at: Date.now(),
    };
    this.state.creatures.push(local);
    this.state.buddyId ??= local.id;
    writeLocal(this.state);
    return local;
  }

  setBuddy(id: number): void {
    this.state.buddyId = id;
    writeLocal(this.state);
    void post('/api/buddy', { profile: PROFILE, buddyId: id });
  }

  get buddy(): CreatureRecord | null {
    return this.state.creatures.find((c) => c.id === this.state.buddyId) ?? this.state.creatures[0] ?? null;
  }
}
