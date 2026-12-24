// Round 46: a section stands on its bar line, and a singer comes in before it. Whatever is planned for a section asks
// for the lines the wall shows as its own (timeline.ts linesOfSection), not for those that start inside it.

import { describe, expect, it } from "vitest";
import { offeredLyricStyles } from "@/lib/console/plan-edit";
import { styleFrameMoments } from "@/lib/directions";
import { hasDarkWord } from "@/lib/type/sensitive";
import type { Lyrics, LyricLine } from "@/lib/types";
import { suggestCues } from "./cues";
import { buildDirections, offlineDirectionSpecs } from "./directions";
import { normalizePlanWithReport } from "./normalize";
import { offlineDesign } from "./offline";
import { lyricsBySection } from "./scene-program";
import { demoInput } from "./testing/fixtures";

const NOW = "2026-12-24T08:00:00.000Z";

/** The demo song (choruses at 24 and 48 s), each chorus with one line, sung half a second before its first beat. */
function early(chorus: string): Lyrics {
  const line = (i: number, text: string, start: number, end: number): LyricLine => ({ id: `l${i}`, text, start, end });
  return { source: "user", synced: true, lines: [line(0, "末班車還沒有來", 9, 12), line(1, "月台只剩一盞燈", 15, 18), line(2, chorus, 23.5, 27), line(3, chorus, 47.5, 51)] };
}

const song = (chorus = "陪我再走一段路") => {
  const input = demoInput({ lyrics: early(chorus) });
  const plan = offlineDesign(input);
  const choruses = plan.sections.flatMap((s, i) => (s.kind === "chorus" ? [i] : []));
  return { input, req: { ...input, research: null }, plan, choruses };
};

describe("a section whose only line begins before its bar line", () => {
  it("(the song: two choruses, each with its line before it)", () => {
    const { input, plan, choruses } = song();
    expect(choruses.map((i) => plan.sections[i].start)).toEqual([24, 48]);
    for (const i of choruses) expect(input.lyrics.lines.some((l) => l.start! >= plan.sections[i].start && l.start! < plan.sections[i].end)).toBe(false);
  });

  it("has its words, in every proposal and in the design made without a key", () => {
    const { req, plan, choruses } = song();
    for (const i of choruses) expect(plan.sections[i].lyricStyle).not.toBe("hidden");
    const directions = buildDirections(offlineDirectionSpecs(req), req, { engine: "offline", now: NOW });
    expect(directions.length).toBeGreaterThanOrEqual(2);
    for (const d of directions) for (const i of choruses) expect(d.plan.sections[i].lyricStyle).not.toBe("hidden");
  });

  it("is told to the designer with them, and the section before without", () => {
    const { req, plan, choruses } = song();
    const rows = lyricsBySection(req, plan).split("\n");
    for (const i of choruses) {
      expect(rows.find((r) => r.startsWith(`- ${plan.sections[i].id}：`))).toContain("陪我再走一段路");
      expect(rows.find((r) => r.startsWith(`- ${plan.sections[i - 1].id}：`)) ?? "").not.toContain("陪我再走一段路");
    }
  });

  it("is offered what its line can do, and its picture on the overview shows it", () => {
    const { input, plan, choruses } = song();
    const [first] = choruses;
    expect(offeredLyricStyles({ lyrics: input.lyrics, plan }, { sectionIndex: first })).toContain("karaoke");
    const guessed = { ...input.lyrics, lines: input.lyrics.lines.map((l, i) => (i === 2 ? { ...l, estimated: true as const } : l)) };
    expect(offeredLyricStyles({ lyrics: guessed, plan }, { sectionIndex: first })).not.toContain("karaoke");
    // (nobody sings in the intro)
    expect(offeredLyricStyles({ lyrics: input.lyrics, plan }, { sectionIndex: 0 })).not.toContain("karaoke");
    const m = styleFrameMoments(plan, input.lyrics).find((x) => x.label === "第一次副歌")!;
    expect(m.sectionIndex).toBe(first);
    expect(m.t).toBeGreaterThanOrEqual(24);
    expect(m.t).toBeLessThan(27);
  });

  it("does not stand its Latin words on end", () => {
    const { input, plan, choruses } = song("STAY WITH ME TONIGHT");
    const upright = { ...plan, sections: plan.sections.map((s, i) => (choruses.includes(i) ? { ...s, lyricStyle: "vertical" as const, lyricPlacement: "vertical-right" as const } : s)) };
    const { plan: done } = normalizePlanWithReport(upright, input);
    for (const i of choruses) {
      expect(done.sections[i].lyricStyle).not.toBe("vertical");
      expect(done.sections[i].lyricPlacement).not.toBe("vertical-right");
    }
    // (Chinese may)
    const own = song();
    const kept = normalizePlanWithReport({ ...own.plan, sections: own.plan.sections.map((s, i) => (own.choruses.includes(i) ? { ...s, lyricStyle: "vertical" as const, lyricPlacement: "vertical-right" as const } : s)) }, own.input).plan;
    for (const i of own.choruses) expect(kept.sections[i].lyricStyle).toBe("vertical");
  });

  it("is not shouted from the wall when that line is a dark one", () => {
    const dark = "血還沒有乾";
    expect(hasDarkWord(dark)).toBe(true);
    const { input, plan } = song(dark);
    const cues = suggestCues(plan.sections, 73, input.lyrics.lines);
    expect(cues.some((c) => c.kind === "singalong")).toBe(false);
    expect(cues.some((c) => c.kind === "quiet" && /安靜呈現/.test(c.title))).toBe(true);
    const plain = song();
    expect(suggestCues(plain.plan.sections, 73, plain.input.lyrics.lines).some((c) => /安靜呈現/.test(c.title))).toBe(false);
  });
});
