import { describe, expect, it } from "vitest";
import { wordsMaskAt } from "./scenes/words-mask";
import { COME_BACK, handOver, MAKE_WAY, NO_PLACE, NO_WORDS, stepAmount, stepPlace, stepWords, uvBox, type UvBox, type WordsPlace } from "./words-place";

const A: UvBox = [0.1, 0.1, 0.4, 0.25];
const B: UvBox = [0.55, 0.4, 0.85, 0.62];
const C: UvBox = [0.1, 0.7, 0.5, 0.9];

/** `lines`: [from second, box]; the words are up throughout. Every frame's place. */
function run(lines: [number, UvBox | null][], seconds: number, fps = 60, amount: (t: number) => number = () => 1) {
  const out: { t: number; place: WordsPlace }[] = [];
  let place = NO_PLACE;
  for (let i = 0; i <= Math.round(seconds * fps); i++) {
    const t = i / fps;
    const box = [...lines].reverse().find(([from]) => t >= from - 1e-9)?.[1] ?? null;
    place = stepPlace(place, box, amount(t), i ? 1 / fps : 0);
    out.push({ t, place });
  }
  return out;
}
/** how much of the light is off at uv in that frame */
const off = (p: WordsPlace, uv: [number, number]) => (p.box ? wordsMaskAt(uv, 0.05, p.box, 1, 16 / 9, handOver(p)) : 0);
const midOf = (b: UvBox): [number, number] => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

describe("where the light makes way for the words", () => {
  it("the first line has its place at once, a still too, and a line that stays keeps it", () => {
    const first = stepPlace(NO_PLACE, A, 0, 0);
    expect(first).toMatchObject({ box: A, here: 1, was: null, left: 0 });
    expect(handOver(first).move).toEqual([1, 0]);
    for (const { place } of run([[0, A]], 2)) expect(place).toMatchObject({ box: A, here: 1, was: null });
    // …and so has a line that comes when the words before it are gone from the wall
    expect(stepPlace(first, B, 0.02, 1 / 60)).toMatchObject({ box: B, here: 1, was: null });
    expect(uvBox([0.1, 0.2, 0.4, 0.3])).toEqual([0.1, 0.7, 0.4, 0.8]);
    expect(uvBox(null)).toBeNull();
  });

  it("another line's place is clear by the time its words are up, and the light goes back to the old one after that", () => {
    const frames = run([[0, A], [1, B]], 2);
    const at = (t: number) => frames[Math.round(t * 60)].place;
    expect(off(at(1), midOf(A))).toBeCloseTo(1, 2);
    expect(off(at(1), midOf(B))).toBeLessThan(0.01);
    expect(off(at(1 + MAKE_WAY + 0.02), midOf(B))).toBe(1);
    expect(off(at(1 + MAKE_WAY), midOf(A))).toBeGreaterThan(0.6);
    expect(at(1 + COME_BACK + 0.02)).toMatchObject({ box: B, here: 1, was: null, left: 0 });
    expect(off(at(1 + COME_BACK + 0.02), midOf(A))).toBeLessThan(0.001);
  });

  it("no place on the wall blinks: the light leaves in five frames and comes back in thirty, and it goes one way in each place", () => {
    const frames = run([[0, A], [1, B]], 2);
    let worst = 0;
    for (let x = 0.02; x < 1; x += 0.06)
      for (let y = 0.02; y < 1; y += 0.06) {
        const v = frames.map((f) => off(f.place, [x, y]));
        const steps = v.slice(1).map((n, i) => n - v[i]);
        expect(Math.max(...steps), `${x}, ${y}`).toBeLessThan(0.33);
        expect(-Math.min(...steps), `${x}, ${y}`).toBeLessThan(0.07);
        // (where the two falls meet it dips and comes back, once and by no more than this)
        const rises = steps.filter((d) => d > 1e-9).reduce((a, d) => a + d, 0);
        const falls = steps.filter((d) => d < -1e-9).reduce((a, d) => a - d, 0);
        worst = Math.max(worst, Math.min(rises, falls));
      }
    expect(worst).toBeLessThan(0.21);
  });

  it("lines in one place change without the light coming back between them", () => {
    const near: UvBox = [0.52, 0.42, 0.88, 0.6];
    // (where the new place is half clear and the old one begins to fill, a twenty-fifth of the light is back for a moment)
    for (const { place } of run([[0, B], [1, near], [2, B]], 3)) expect(off(place, midOf(B))).toBeGreaterThan(0.95);
  });

  it("after a gap the next line has its place at once, however many frames a second there are: the old one is long empty", () => {
    // (the engines ease the words' amount before they ask for the place: on its first frame a new line is up a little)
    for (const fps of [25, 30, 60, 144]) {
      let amount = 0;
      let place = NO_PLACE;
      let worst = 0;
      for (let i = 0; i <= 5 * fps; i++) {
        const t = i / fps;
        const line = t < 2 ? A : t < 4 ? null : B;
        amount += ((line ? 1 : 0) - amount) * (1 - Math.exp(-1 / fps / 0.25));
        place = stepPlace(place, line, amount, 1 / fps);
        if (t >= 4) worst = Math.max(worst, amount * off(place, midOf(A)));
      }
      expect(worst, `${fps}`).toBeLessThan(0.01);
      expect(place).toMatchObject({ box: B, here: 1, was: null });
    }
  });

  it("lines with a breath between them: the light that has come back to the old place is not taken away once more", () => {
    // (the last line has gone and is still fading when the next one comes: what is up on the wall falls, and grows again)
    for (const gap of [0.15, 0.3, 0.45, 0.6]) {
      let amount = 0;
      let place = NO_PLACE;
      let was = 0;
      let again = 0;
      for (let i = 0; i <= 4 * 60; i++) {
        const t = i / 60;
        const line = t < 2 ? A : t < 2 + gap ? null : B;
        amount += ((line ? 1 : 0) - amount) * (1 - Math.exp(-1 / 60 / 0.25));
        place = stepPlace(place, line, amount, 1 / 60);
        const dark = amount * off(place, midOf(A));
        if (t > 2) again += Math.max(0, dark - was);
        was = dark;
      }
      expect(again, `${gap}`).toBeLessThan(0.02);
      expect(place).toMatchObject({ box: B, here: 1, was: null });
    }
  });

  it("where a section arrives nothing is handed over: the last words' dark is gone with them, in that frame", () => {
    const up = run([[0, A]], 1).at(-1)!.place;
    expect(off(up, midOf(A))).toBe(1);
    // (no line of the new section yet; one that begins on the beat; and what the same change does without a section)
    const none = stepPlace(up, null, 0, 1 / 60, true);
    expect(none).toMatchObject({ was: null, left: 0, amount: 0 });
    const next = stepPlace(none, B, 0.07, 1 / 60, true);
    expect(next).toMatchObject({ box: B, here: 1, was: null, left: 0 });
    expect(off(next, midOf(A))).toBeLessThan(0.001);
    const beat = stepPlace(up, B, 0.07, 1 / 60, true);
    expect(beat).toMatchObject({ box: B, here: 1, was: null, left: 0 });
    expect(off(beat, midOf(A))).toBeLessThan(0.001);
    expect(off(stepPlace(up, B, 1, 1 / 60), midOf(A))).toBeCloseTo(1, 2);
    // …and a line that is sung over the bar has its place still
    expect(off(stepPlace(up, A, 1, 1 / 60, true), midOf(A))).toBe(1);
  });

  it("…also in the middle of a hand-over: of a place before the last one nothing is left", () => {
    const half = run([[0, A], [1, B]], 1.1).at(-1)!.place;
    expect(half.was).toEqual(A);
    expect(off(half, midOf(A))).toBeGreaterThan(0.3);
    const first = stepPlace(half, C, 0.07, 1 / 60, true);
    expect(first).toMatchObject({ box: C, here: 1, was: null });
    for (const b of [A, B]) expect(off(first, midOf(b))).toBeLessThan(0.02);
  });

  it("is kept while the words fade, though nothing is up any more", () => {
    const frames = run([[0, A], [1, null]], 2, 60, (t) => (t < 1 ? 1 : Math.exp(-(t - 1) / 0.25)));
    for (const { place } of frames) expect(place).toMatchObject({ box: A, here: 1 });
  });

  it("lines that come faster than the light: the clearer of the two places is let go slowly, nothing steps", () => {
    const soon = 1 + 2 / 60;
    const frames = run([[0, A], [1, B], [soon, C]], 2);
    const after = frames[Math.round(soon * 60)].place;
    // (two frames in, the first line's place is the clearer one still)
    expect(after).toMatchObject({ box: C, here: 0, was: A });
    const late = run([[0, A], [1, B], [1.4, C]], 2)[Math.round(1.4 * 60)].place;
    expect(late).toMatchObject({ box: C, was: B });
    for (let i = 1; i < frames.length; i++) expect(Math.abs(off(frames[i].place, midOf(A)) - off(frames[i - 1].place, midOf(A)))).toBeLessThan(0.12);
  });

  it("is the same at 30 frames a second as at 60", () => {
    const [slow, fast] = [30, 60].map((fps) => run([[0, A], [1, B]], 2, fps));
    slow.forEach(({ place }, i) => {
      expect(place.here).toBeCloseTo(fast[i * 2].place.here, 6);
      expect(place.left).toBeCloseTo(fast[i * 2].place.left, 6);
    });
  });

  it("a photograph that is cut to another has none of the last words' dark; one that dissolves keeps it as it goes", () => {
    let up = NO_WORDS;
    for (let i = 0; i < 90; i++) up = stepWords(up, A, true, i ? 1 / 60 : 0);
    expect(up.amount).toBeGreaterThan(0.99);
    const dark = (w: typeof up) => w.amount * off(w.place, midOf(A));
    expect(dark(up)).toBeGreaterThan(0.99);
    // cut: the new picture stands there whole, with no line of its own yet and with one
    const none = stepWords(up, null, false, 1 / 60, true);
    expect(none.amount).toBe(0);
    expect(dark(none)).toBe(0);
    const sung = stepWords(up, B, true, 1 / 60, true);
    expect(sung.place).toMatchObject({ box: B, here: 1, was: null });
    expect(dark(sung)).toBeLessThan(0.001);
    expect(sung.amount).toBeGreaterThan(0.99);
    // dissolve: the dark goes with the words, no faster than they do
    let gone = up;
    for (let i = 1; i <= 30; i++) {
      const next = stepWords(gone, null, false, 1 / 60);
      expect(dark(gone) - dark(next)).toBeGreaterThan(0);
      expect(dark(gone) - dark(next)).toBeLessThan(0.08);
      gone = next;
    }
    expect(gone.amount).toBeCloseTo(up.amount * Math.exp(-0.5 / 0.25), 6);
  });

  it("how much of the words is up is the same however the time is cut into frames, and a still has it at once", () => {
    const after = (fps: number) => Array.from({ length: fps / 2 }).reduce<number>((a) => stepAmount(a, true, 1 / fps), 0);
    expect(after(30)).toBeCloseTo(after(144), 9);
    expect(stepAmount(0.2, true, 0)).toBe(1);
    expect(stepAmount(0.7, false, 0)).toBe(0);
    expect(stepAmount(1, true, 1 / 60)).toBe(1);
    expect(stepAmount(0, false, 1 / 60)).toBe(0);
  });

  it("takes no harm from a box that is none, or a clock that stands", () => {
    const a = stepPlace(NO_PLACE, A, 1, 0);
    for (const bad of [[0, 0, 0, 0], [0.5, 0.5, 0.4, 0.6], [Number.NaN, 0, 1, 1]] as UvBox[]) expect(stepPlace(a, bad, 1, 1 / 60).box).toEqual(A);
    const b = stepPlace(a, B, 1, 1 / 60);
    expect(stepPlace(b, B, 1, 0)).toEqual({ ...b, here: 0, left: 1 });
    expect(stepPlace(b, B, 1, Number.NaN).since).toBe(0);
  });
});
