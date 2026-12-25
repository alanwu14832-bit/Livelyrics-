// Test helpers: hits as fast and as hard as they come, and the wall as the LED flash limiter looks at it (safety.ts):
// a grid of cells, each with the light it holds on the whole. What the music moves is painted into that grid and shown
// to the limiter's own detector, so a test says the same as a wall would.

import { REST, type Accent } from "../groove";
import { FlashDetector, gridSize } from "../safety";

/** Hits at an even pace (`per` to the beat), every one of this weight: low and high in turn. */
export function drum({ bpm, per = 2, seconds = 6, weight = 1, from = 0 }: { bpm: number; per?: number; seconds?: number; weight?: number; from?: number }): Accent[] {
  const step = 60 / bpm / per;
  return Array.from({ length: Math.floor(seconds / step) }, (_, k): Accent => {
    const low = Math.floor(k / per) % 2 === 0;
    const t = from + k * step;
    return { t, weight, low: low ? weight : 0, high: low ? 0 : weight, side: k % 2 ? -1 : 1, loud: 1, attack: 0.02, next: t + step, n: k, beat: Math.floor(k / per) % 4, over: k % per ? 0 : low ? -1 : 1, pose: 0, swing: 0, drive: (k + 1) * weight, rest: k * weight * Math.min(REST, step), posed: null };
  });
}

/** A flat shape on the wall: its middle and half its size (heights of the wall from its middle, y up), turned about its middle. */
export interface Flat {
  x: number;
  y: number;
  w: number;
  h: number;
  turn?: number;
}

/** How much of every cell the shapes cover, 0–1 (the top row first); they do not lie on each other. */
export function covered(shapes: readonly Flat[], aspect: number): Float32Array {
  const { cols, rows } = gridSize(aspect);
  const out = new Float32Array(cols * rows);
  const [cw, ch] = [aspect / cols, 1 / rows];
  for (const s of shapes) {
    const turn = s.turn ?? 0;
    const [c, n] = [Math.cos(turn), Math.sin(turn)];
    // the box it lies in
    const [bw, bh] = [Math.abs(s.w * c) + Math.abs(s.h * n), Math.abs(s.w * n) + Math.abs(s.h * c)];
    const [i0, i1] = [Math.max(0, Math.floor((s.x - bw + aspect / 2) / cw)), Math.min(cols - 1, Math.floor((s.x + bw + aspect / 2) / cw))];
    const [j0, j1] = [Math.max(0, Math.floor((0.5 - s.y - bh) / ch)), Math.min(rows - 1, Math.floor((0.5 - s.y + bh) / ch))];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x0 = i * cw - aspect / 2;
        const y1 = 0.5 - j * ch;
        let share = 0;
        if (turn === 0) share = (Math.max(0, Math.min(x0 + cw, s.x + s.w) - Math.max(x0, s.x - s.w)) / cw) * (Math.max(0, Math.min(y1, s.y + s.h) - Math.max(y1 - ch, s.y - s.h)) / ch);
        else {
          for (let k = 0; k < 64; k++) {
            const [x, y] = [x0 + (((k % 8) + 0.5) / 8) * cw - s.x, y1 - ((Math.floor(k / 8) + 0.5) / 8) * ch - s.y];
            if (Math.abs(x * c + y * n) <= s.w && Math.abs(y * c - x * n) <= s.h) share += 1 / 64;
          }
        }
        out[j * cols + i] = Math.min(1, out[j * cols + i] + share);
      }
  }
  return out;
}

/**
 * How many times the wall changes within one second, at the most, while `light` is what its cells hold at a moment: the
 * limiter steps in at four of them. Thirty pictures a second.
 */
export function mostChanges(aspect: number, from: number, to: number, light: (t: number) => ArrayLike<number>): number {
  const { cols, rows } = gridSize(aspect);
  const eye = new FlashDetector(cols, rows);
  let most = 0;
  for (let i = 0, t = from; t < to; i++, t = from + i / 30) {
    eye.push(t, light(t));
    most = Math.max(most, eye.transitions(t));
  }
  return most;
}
