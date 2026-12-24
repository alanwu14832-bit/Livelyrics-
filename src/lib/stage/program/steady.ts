// 專屬畫面，兩種畫面自己的動作 (round 46): what the drums and a chorus may do to a picture made of bright lines.
//
// Every hit pushes the scene clock on by up to three quarters of a second (camera.ts). Most pictures take that as a
// step; two turned it into light and dark changing places over half the wall, on every beat, which is what a flash is,
// and the stage's limiter then dimmed them in the middle of the chorus:
// - the rays (放射的光芒): the fan turned by up to two thirds of the space between two rays at once, so where there
//   had been a ray there was none. It turns by about a tenth of it now, and a hit throws the rays outward instead. (Its
//   rays are numbered round the whole circle, so the two ends of the count meet and none of them changes at the seam.
//   They are the same few then for the whole song: those of a verse are spread round the circle, for bunched together
//   they all turned below the frame at once, and a last section stood empty behind its words. Where the point they
//   leave lies below the frame, a verse's rays reach further, about as far into the picture as from a point inside it.)
// - the archways (光之門): the first gate belonged to the row that comes up to the viewer. As a chorus opened, it had to
//   be in its place in that row at once: within a tenth of a second it grew threefold and swept its line over the whole
//   wall. The first gate stands where it is now, as the text always said it does; the ones behind it light up where they
//   stand, come up to it and are gone when they reach it.
//
// The composer writes them like this; the songs saved before carry the old text in their plan and get the same words as
// they are read (`steadied`, called by between.ts's composedCode). Pure.

/** The lines as they were, and as they are. One line of code each: a stored text has no comments left when it is read. */
export const STEADY: ReadonlyArray<readonly [was: string, is: string]> = [
  // the rays
  ["float s = ang / TAU * K_N + T() * K_SPIN * K_N;", "float s = ang / TAU * K_N + T() * K_SPIN * 4.0;"],
  ["float id = floor(s);\n  float fr = fract(s);\n  float duty = (0.22", "float id = floor(mod(floor(s) + 0.5, K_N));\n  float fr = fract(s);\n  float duty = (0.22"],
  ["0.07 * ESC() * OPEN()), hash11(id * 7.1 + 3.0));", "0.07 * ESC() * OPEN()), fract(id * 0.618 + 0.87));"],
  ["* SC() * (0.55 + 0.85 * openT) * (1.0 + 0.2 * ESC() * OPEN());", "* SC() * (0.55 + 0.85 * openT) * (1.0 + 0.2 * ESC() * OPEN()) * (1.0 + 0.14 * kick()) + (K_LAY > 2.5 ? 0.1 - 0.1 * openT : 0.0);"],
  // the archways
  ["float slide = fract(gateRun() / K_GAP) * openT;", "float slide = fract(gateRun() / K_GAP);"],
  ["float fi = float(i);\n    float z = z0 + (fi - slide) * K_GAP;", "float fi = i == 0 ? 0.0 : float(i) - slide;\n    float z = z0 + fi * K_GAP;"],
  [
    "float on = i == 0 ? mix(1.0, smoothstep(0.35, 0.9, z), openT) : openT * (0.9 - 0.085 * fi) * (0.6 + 0.4 * uParams.z);",
    "float on = i == 0 ? 1.0 : openT * (0.9 - 0.085 * fi) * (0.6 + 0.4 * uParams.z) * smoothstep(0.0, 0.5, fi) * (1.0 - smoothstep(6.0, 7.0, fi));",
  ],
  ["\n    if (i == 0) on *= 1.0 - openT * smoothstep(0.75, 1.0, slide) * 0.6;", ""],
];

/** A composed picture's code with the steadier lines in place of the old ones (as it is, if it has none of them). */
export function steadied(code: string): string {
  let out = code;
  for (const [was, is] of STEADY) out = out.split(was).join(is);
  return out;
}
