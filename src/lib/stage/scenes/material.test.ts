import { describe, expect, it } from "vitest";
import { afterSafety, contrastRatio, LEGIBLE_MIN, LEGIBLE_TARGET, legibleBackground, legibleInk, MATERIAL_FLOOR, materialFloor, materialInk, materialIsLight, relativeLuminance, type PostSafety, type Rgb } from "./legibility";
import { TYPE_FRAGMENT, TYPE_UNIFORMS } from "./type";

// deterministic pseudo-random colours
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rgb = (r: () => number): Rgb => [r(), r(), r()];
const POSTS: PostSafety[] = [
  { soften: 0, gain: 1 },
  { soften: 0.25, gain: 0.7 },
  { soften: 0.6, gain: 0.45 },
  { soften: 1, gain: 0.85 },
];
/** the ink the type pass really uses: the guarantee's own lift first */
const inks = (r: () => number, n: number) => Array.from({ length: n }, () => rgb(r));

describe("字卡質感: the material is only the colour of the ink plate", () => {
  it("the type pass samples it by frame uv and uses it for the ink colour alone", () => {
    expect(TYPE_UNIFORMS).toContain("uMaterial");
    expect(TYPE_UNIFORMS).toContain("uMaterialK");
    expect(TYPE_FRAGMENT).toContain("TEX(uMaterial, uv).rgb");
    // the glyph shapes come from the plates: the material never enters a coverage value
    const main = TYPE_FRAGMENT.slice(TYPE_FRAGMENT.indexOf("void main()"));
    for (const line of main.split("\n").filter((l) => /matC/.test(l))) expect(line).toMatch(/materialInk\(|vec3 matC = /);
    expect(main).toContain("col = col * (1.0 - inkM) + inkF * inkM;");
    // both places the picture is attenuated for the words protect the floor, not the plain ink
    expect(main.match(/legibleBgT\(col, inkRef,/g)).toHaveLength(2);
    expect(main).not.toMatch(/legibleBgT\(col, inkC,/);
    expect(TYPE_FRAGMENT).toContain(MATERIAL_FLOOR.toFixed(3));
  });
});

describe("字卡質感: the floor", () => {
  it("is never brighter than the ink on the wall, stays a light ink, and reads over black as well as the ink can", () => {
    const r = rng(11);
    for (const post of POSTS) {
      for (const raw of inks(r, 200)) {
        const ink = legibleInk(raw, post);
        if (!materialIsLight(ink, post)) continue;
        const floor = materialFloor(ink, post);
        const out = (c: Rgb) => relativeLuminance(afterSafety(c, post));
        expect(out(floor)).toBeLessThanOrEqual(out(ink) + 1e-6);
        expect(materialIsLight(floor, post)).toBe(true);
        // over a black picture: the target, or whatever the plain ink reaches when the cap makes the target unreachable
        const overBlack = (c: Rgb) => contrastRatio(afterSafety(c, post), [0, 0, 0]);
        expect(overBlack(floor)).toBeGreaterThanOrEqual(Math.min(LEGIBLE_TARGET, overBlack(ink)) - 1e-6);
      }
    }
  });

  it("gives a bright ink room for the material's shading", () => {
    const white: Rgb = [0.96, 0.95, 0.94];
    const ratio = relativeLuminance(materialFloor(white)) / relativeLuminance(white);
    expect(ratio).toBeGreaterThan(MATERIAL_FLOOR - 0.02);
    expect(ratio).toBeLessThan(MATERIAL_FLOOR + 0.02);
  });
});

describe("字卡質感: the fill", () => {
  it("is the plain ink where the model's picture is black, or when there is no material", () => {
    const ink: Rgb = [0.95, 0.9, 0.8];
    const floor = materialFloor(ink);
    const plain = materialInk(ink, floor, [0, 0, 0]);
    const off = materialInk(ink, floor, [0.2, 0.7, 0.9], 0);
    for (let i = 0; i < 3; i++) {
      expect(plain[i]).toBeCloseTo(ink[i], 4);
      expect(off[i]).toBeCloseTo(ink[i], 4);
    }
  });

  it("keeps the material's hue", () => {
    const ink: Rgb = [0.95, 0.95, 0.95];
    const gold = materialInk(ink, materialFloor(ink), [0.85, 0.65, 0.2]);
    expect(gold[0]).toBeGreaterThan(gold[1]);
    expect(gold[1]).toBeGreaterThan(gold[2] + 0.2);
  });

  it("never falls below the floor for a light ink, whatever the material", () => {
    const r = rng(23);
    for (const post of POSTS) {
      for (const raw of inks(r, 120)) {
        const ink = legibleInk(raw, post);
        if (!materialIsLight(ink, post)) continue;
        const floor = materialFloor(ink, post);
        for (let j = 0; j < 25; j++) {
          const fill = materialInk(ink, floor, rgb(r), 1, true, post);
          expect(relativeLuminance(afterSafety(fill, post))).toBeGreaterThanOrEqual(relativeLuminance(afterSafety(floor, post)) - 1e-6);
        }
      }
    }
  });

  it("only ever shades a dark ink (never lighter on the wall, the ink's own hue)", () => {
    const r = rng(37);
    for (const post of POSTS) {
      for (const raw of inks(r, 200)) {
        const ink = legibleInk(raw, post);
        if (materialIsLight(ink, post)) continue;
        for (let j = 0; j < 20; j++) expect(relativeLuminance(afterSafety(materialInk(ink, ink, rgb(r), 1, false, post), post))).toBeLessThanOrEqual(relativeLuminance(afterSafety(ink, post)) + 1e-6);
      }
    }
  });
});

describe("字卡質感: the guarantee holds for the darkest stroke", () => {
  it("over any picture, any material and any safety setting the letters read as well as the plain lyric colour is guaranteed to", () => {
    const r = rng(41);
    let checked = 0;
    for (const post of POSTS) {
      for (const raw of inks(r, 120)) {
        const ink = legibleInk(raw, post);
        const light = materialIsLight(ink, post);
        const ref = light ? materialFloor(ink, post) : ink;
        for (let j = 0; j < 30; j++) {
          const bg = rgb(r);
          const picture = legibleBackground(bg, ref, LEGIBLE_TARGET, post);
          const fill = materialInk(ink, ref, rgb(r), 1, light, post);
          const got = contrastRatio(afterSafety(fill, post), afterSafety(picture, post));
          // what the plain ink gets over the same picture: the target, or less only where the cap makes the target unreachable
          const plain = contrastRatio(afterSafety(ink, post), afterSafety(legibleBackground(bg, ink, LEGIBLE_TARGET, post), post));
          // (the guarantee aims at LEGIBLE_TARGET so that its own approximations stay above LEGIBLE_MIN)
          expect(got).toBeGreaterThanOrEqual(Math.min(LEGIBLE_TARGET, plain) - 0.1);
          if (plain >= LEGIBLE_MIN) expect(got).toBeGreaterThanOrEqual(LEGIBLE_MIN);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
  });
});
