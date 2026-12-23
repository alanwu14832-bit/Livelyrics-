// Round 29 — a bigger picture library. N5: thirteen composer forms (beams, crowd, skyline, dust, burst join the
// eight), four verse compositions per form, a genre-fit weight for each, the scene prompt offers them (compact),
// every one passes the critique on the audit songs; the leftovers (a climax-only 「高潮」 in the pop live cue, a dark
// song's words never pass behind a slab). The set-level test is in set-variety.test.ts.

import { describe, expect, it } from "vitest";
import { parseLyricsText } from "@/lib/lyrics/lrc";
import { composeSceneProgram, FORM_IDS, FORM_LABELS, INSTRUMENTAL_TITLES, LAYOUTS, type FormId } from "@/lib/stage/program/composer";
import { critiqueProgram } from "@/lib/stage/program/critique";
import { probePlanProgram } from "@/lib/stage/program/probe";
import { isSpatialForm } from "@/lib/stage/program/spatial-forms";
import { selfCheck } from "@/lib/stage/program/self-check";
import { sectionWall } from "@/lib/stage/program/wall";
import { wallThing } from "./concept";
import { offlineDesign } from "./offline";
import { genreFitForms, SCENE_SYSTEM, isDarkSong, sceneForms } from "./scene-program";
import { analyzeFindings } from "./findings";
import { AUDIT_SONGS, auditInput, EMO_LRC } from "./testing/audit-songs";
import { demoAnalysis, demoInput } from "./testing/fixtures";
import { SET_SONGS, simulateSet } from "./testing/set-variety";

const NEW_FORMS: FormId[] = ["beams", "crowd", "skyline", "dust", "burst"];
const songInput = (key: string) => (key === "emo" ? { ...demoInput(), lyrics: parseLyricsText(EMO_LRC, "user") } : auditInput(AUDIT_SONGS.find((s) => s.key === key)!));
const sectionsOf = (plan: ReturnType<typeof offlineDesign>) => plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy }));
const failed = (c: NonNullable<ReturnType<typeof critiqueProgram>>) => c.check.checks.filter((x) => !x.ok).map((x) => x.id);

describe("N5: the library has thirteen forms", () => {
  it("five new families join the eight, each with a Traditional Chinese wall name, an instrumental title and a concept noun", () => {
    expect(FORM_IDS.filter((f) => !isSpatialForm(f)).length).toBe(13);
    for (const f of NEW_FORMS) expect(FORM_IDS).toContain(f);
    for (const f of FORM_IDS) {
      expect(FORM_LABELS[f], f).toMatch(/^[一-鿿]+$/);
      expect(INSTRUMENTAL_TITLES[f], f).toMatch(/^[一-鿿]+$/);
      expect(wallThing({ title: "x", recipe: `${f}/film/drift#0` }), f).not.toBe("「x」");
    }
    // the console / timeline name: the form's own label and what it does here, no raw English
    // (of the design itself: with its 音樂祭看板 on, the wall is named after the poster)
    const plan = { ...offlineDesign(songInput("demo")), poster: undefined };
    for (const f of NEW_FORMS) {
      const program = composeSceneProgram({ seed: 5, forms: [f], sections: sectionsOf(plan) });
      const wall = sectionWall({ ...plan, sceneProgram: program }, 2);
      expect(wall.name).toBe(`${FORM_LABELS[f]}・打開`);
      expect(wall.name).not.toMatch(/[a-z]/i);
    }
  });

  it("every genre can wear a new form: each of the 8 audit songs' fit set or ranking includes one", () => {
    for (const s of AUDIT_SONGS) {
      const f = analyzeFindings(auditInput(s));
      const fit = genreFitForms(f, { lyrics: (s.lines?.length ?? 1) > 0 });
      const ranked = sceneForms(f, { lyrics: (s.lines?.length ?? 1) > 0 });
      expect(fit.some((x) => NEW_FORMS.includes(x)) || ranked.slice(0, 6).some((x) => NEW_FORMS.includes(x)), s.key).toBe(true);
    }
  });

  it("the scene prompt offers them in one compact item (≲ 250 tokens)", () => {
    const item = SCENE_SYSTEM.slice(SCENE_SYSTEM.indexOf("12. "), SCENE_SYSTEM.indexOf("13. "));
    for (const w of ["探照燈", "人群", "天際線", "塵", "放射"]) expect(item).toContain(w);
    // the same estimate the earlier rounds used: CJK ≈ 1.25 tokens a character, other text ≈ 1 per 3.6
    let cjk = 0;
    for (const ch of item) if (/[　-鿿＀-￯]/.test(ch)) cjk++;
    const tokens = cjk * 1.25 + ([...item].length - cjk) / 3.6;
    expect(tokens).toBeLessThan(250);
  });

  it("four verse compositions: the same form stands in different places from layout to layout, and the chorus opens them all", { timeout: 600_000 }, () => {
    expect(LAYOUTS).toBe(4);
    const plan = offlineDesign(songInput("demo"));
    for (const form of FORM_IDS) {
      const centres = new Set<string>();
      const sources = new Set<string>();
      for (let layout = 0; layout < LAYOUTS; layout++) {
        const program = composeSceneProgram({ seed: 9, forms: [form], sections: sectionsOf(plan), layout });
        sources.add(program.source);
        const verse = probePlanProgram(program, plan).samples[1];
        // where the lit part stands; a verse with almost nothing lit (thin rain) is told apart by its mean luminance
        if (verse.cover > 0.004 && verse.cx != null && verse.cy != null) centres.add(`${Math.round(verse.cx * 8)},${Math.round((verse.cy ?? 0) * 6)}`);
        else centres.add(`mean ${Math.round(verse.mean * 400)}`);
      }
      expect(sources.size, form).toBe(LAYOUTS);
      expect(centres.size, `${form}: ${[...centres].join(" ")}`).toBeGreaterThanOrEqual(2);
    }
  });

  it("each new form × the four layouts × four audit songs passes the critique after its self-check (≤ 1 miss, never near-white, nothing behind the words)", { timeout: 1_200_000 }, () => {
    const failures: string[] = [];
    for (const key of ["demo", "punk", "folk", "emo"]) {
      const input = songInput(key);
      const plan = offlineDesign(input);
      const dark = isDarkSong(input);
      for (const form of NEW_FORMS) {
        for (let layout = 0; layout < LAYOUTS; layout++) {
          const { critique: c } = selfCheck((t) => composeSceneProgram({ seed: 7, forms: [form], sections: sectionsOf(plan), dark, layout, tune: t, reroll: t.reroll }), plan);
          const f = c ? failed(c) : ["unsupported"];
          if (f.length > 1 || f.includes("no-white") || f.includes("words-dark") || f.includes("words-calm")) failures.push(`${key}/${form}/${layout}: ${f.join(",")}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("the new forms respect the palette", () => {
  it("their sources never mix toward white and keep the subject hue (uPri / uAcc, inkOf)", () => {
    // (of the design itself: with its 音樂祭看板 on, the wall is named after the poster)
    const plan = { ...offlineDesign(songInput("demo")), poster: undefined };
    for (const f of NEW_FORMS) {
      const src = composeSceneProgram({ seed: 3, forms: [f], sections: sectionsOf(plan) }).source.replace(/\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/mix\([^;]*vec3\(1\.0\)/);
      expect(src, f).toContain("inkOf(");
      expect(src, f).toContain("wordsMask(");
    }
  });
});

describe("leftovers", () => {
  it("a dark song's chorus words never pass behind a slab (relation plain), a sung one's may", () => {
    const plan = offlineDesign(songInput("emo"));
    const dark = composeSceneProgram({ seed: 7, forms: ["pillars"], sections: sectionsOf(plan), dark: true });
    const open = composeSceneProgram({ seed: 7, forms: ["pillars"], sections: sectionsOf(plan), dark: false });
    const chorus = plan.sections.findIndex((s) => s.kind === "chorus");
    expect(dark.sections[chorus].relation).toBe("plain");
    expect(open.sections[chorus].relation).toBe("behind");
  });

  it("the pop live cue says 高潮 where the section is a climax-only 「高潮」, not 「副歌整行提前出現」", () => {
    // (as the app seeds it: a file with no audio analysis, so nothing in the sound marks a chorus; nothing repeats)
    const ballad = songInput("ballad");
    const plan = offlineDesign({ ...ballad, analysis: null });
    expect(plan.sections.filter((s) => s.kind === "chorus")[0]?.label).toBe("高潮");
    const text = JSON.stringify([plan.cues, plan.designerNotes]);
    expect(text).not.toContain("副歌整行提前出現");
    // a song with real choruses keeps its words
    const demo = offlineDesign({ ...songInput("demo"), analysis: demoAnalysis() });
    expect(demo.sections.some((s) => s.kind === "chorus" && s.label.startsWith("副歌"))).toBe(true);
  });
});

describe("the set uses the new families", () => {
  it("a mixed twelve-song set wears at least three of the five new forms", { timeout: 300_000 }, () => {
    const set = simulateSet(SET_SONGS);
    expect(set.filter((s) => NEW_FORMS.includes(s.form as FormId)).length).toBeGreaterThanOrEqual(3);
  });
});
