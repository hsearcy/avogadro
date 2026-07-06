import { API } from './api';

/**
 * Tutor voice (server TTS proxy, cached there) + tiny synthesized SFX so
 * feedback is instant with zero assets. Everything is best-effort — audio
 * must never block or break gameplay.
 */

let current: HTMLAudioElement | null = null;

export async function speak(text: string): Promise<void> {
  try {
    current?.pause();
    const r = await fetch(`${API}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!r.ok) return;
    const url = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'audio/mpeg' }));
    const a = new Audio(url);
    current = a;
    a.onended = () => URL.revokeObjectURL(url);
    await a.play().catch(() => {});
  } catch {
    /* best-effort */
  }
}

let ctx: AudioContext | null = null;

function ac(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number): void {
  const a = ac();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(gain, a.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur);
}

export const sfx = {
  /** key tap */
  tap(): void {
    tone(660 + Math.random() * 120, 0, 0.07, 'triangle', 0.12);
  },
  /** correct answer */
  ding(): void {
    tone(880, 0, 0.14, 'sine', 0.2);
    tone(1318, 0.09, 0.22, 'sine', 0.18);
  },
  /** gentle wrong */
  soft(): void {
    tone(220, 0, 0.18, 'sine', 0.15);
    tone(180, 0.1, 0.2, 'sine', 0.1);
  },
  /** attack whoosh + impact */
  hit(big = false): void {
    tone(big ? 140 : 180, 0, 0.16, 'square', big ? 0.2 : 0.14);
    tone(big ? 90 : 120, 0.05, 0.2, 'sawtooth', 0.1);
  },
  /** shield block */
  block(): void {
    tone(523, 0, 0.1, 'triangle', 0.18);
    tone(392, 0.06, 0.16, 'triangle', 0.14);
  },
  /** befriend fanfare */
  fanfare(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, i) => tone(f, i * 0.11, 0.3, 'triangle', 0.16));
    tone(1568, 0.46, 0.5, 'sine', 0.12);
  },
};
