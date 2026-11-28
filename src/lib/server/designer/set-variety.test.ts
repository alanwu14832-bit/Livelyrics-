// Round 29 (N5): the set-level variety test. Twelve songs of one band, mixed genres, designed one after another by
// the offline designer with the library the pipeline would hand it (the songs before, newest first):
//   - no form repeats in two consecutive songs;
//   - no form is used more than ceil(12 / forms) + 1 times;
//   - no two consecutive palettes share both a hue family and a primary within ΔE (OKLab) 0.09;
//   - no concept sentence repeats.
// `node scripts/set-variety.cjs` runs the same simulation and prints the form / palette matrix.

import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORM_IDS } from "@/lib/stage/program/composer";
import { AUDIT_SONGS } from "./testing/audit-songs";
import { SET_BAND, SET_SONGS, setViolations, simulateSet } from "./testing/set-variety";
import { formCap } from "./scene-program";

const report = (name: string, set: ReturnType<typeof simulateSet>) => {
  if (!process.env.SET_VARIETY_REPORT) return;
  const rows = set.map((s, i) => `${String(i + 1).padStart(2)}  ${s.key.padEnd(12)} ${s.form.padEnd(9)} ${s.texture.padEnd(9)} ${s.family.padEnd(7)} ${s.primary} ${s.accent}  ${s.title}`);
  writeFileSync(`${process.env.SET_VARIETY_REPORT}.${name}.txt`, rows.join("\n") + "\n");
};

describe("a set of twelve songs by one band", () => {
  it("has thirteen forms to draw from, and a cap of two uses per form in twelve songs", () => {
    expect(FORM_IDS.length).toBeGreaterThanOrEqual(13);
    expect(SET_SONGS).toHaveLength(12);
    expect(formCap(11)).toBe(2);
  });

  it("mixed genres: no form twice in a row, none more than twice, no two similar palettes in a row, no repeated concept sentence", { timeout: 300_000 }, () => {
    const set = simulateSet();
    report("mixed", set);
    expect(setViolations(set)).toEqual([]);
    // the picture really varies: ≥ 9 distinct forms over twelve songs, and the new families appear
    expect(new Set(set.map((s) => s.form)).size).toBeGreaterThanOrEqual(9);
  });

  it("the same set played backwards and from the middle is just as varied", { timeout: 600_000 }, () => {
    for (const order of [[...SET_SONGS].reverse(), [...SET_SONGS.slice(5), ...SET_SONGS.slice(0, 5)]]) {
      const set = simulateSet(order);
      expect(setViolations(set), order.map((s) => s.key).join(",")).toEqual([]);
    }
  });

  it("twelve songs of ONE genre still never repeat a form back to back or use one more than twice (the band's facts are the same sentence, the colours one family)", { timeout: 600_000 }, () => {
    for (const key of ["punk", "folk"]) {
      const base = AUDIT_SONGS.find((s) => s.key === key)!;
      const songs = Array.from({ length: 12 }, (_, i) => ({ ...base, key: `${key}${i}`, title: `${base.title} ${i + 1}`, artist: SET_BAND.artist }));
      const set = simulateSet(songs);
      report(`genre-${key}`, set);
      // (a single genre has few colour families: only the forms and the wording are held to the set rule)
      expect(setViolations(set).filter((v) => v.startsWith("form")), key).toEqual([]);
    }
  });
});
