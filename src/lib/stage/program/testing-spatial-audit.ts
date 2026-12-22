// Round 40: the per-form audits of rounds 13, 23, 27, 28 and 12 (chorus floor, stage grammar, the box behind
// the words, the critique after the self-check, the white-out cap) for one of the four places. One test
// file per form calls this, so they run in parallel: a place costs the CPU probe about what strata does,
// and forty of them in a row would hold the whole suite up.

import { describe, expect, it } from "vitest";
import { offlineDesign } from "@/lib/server/designer/offline";
import { isDarkSong } from "@/lib/server/designer/scene-program";
import { AUDIT_SONGS, auditInput, EMO_LRC } from "@/lib/server/designer/testing/audit-songs";
import { demoInput } from "@/lib/server/designer/testing/fixtures";
import { parseLyricsText } from "@/lib/lyrics/lrc";
import { composeSceneProgram, LAYOUTS } from "./composer";
import { CRITIQUE_TARGETS, critiqueStates } from "./critique";
import { PROBE_LIT_MAX, probePlanProgram } from "./probe";
import { selfCheck } from "./self-check";
import type { SpatialFormId } from "./spatial-forms";

const songs = AUDIT_SONGS.map((s) => ({ key: s.key as string, input: s.key === "emo" ? { ...demoInput(), lyrics: parseLyricsText(EMO_LRC, "user") } : auditInput(s) })).map((s) => ({ ...s, plan: offlineDesign(s.input) }));

export function auditSpatialForm(form: SpatialFormId) {
  describe(`立體形式 ${form}`, () => {
    it("as composed, on every audit song: passes the probe (chorus floor, white-out cap) and keeps the box behind the words dark and calm", { timeout: 240_000 }, () => {
      const failures: string[] = [];
      for (const { key, plan } of songs) {
        const sections = plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy }));
        const lyrics = key !== "instrumental";
        const r = probePlanProgram(composeSceneProgram({ seed: 7, forms: [form], sections, lyrics }), plan);
        if (!r.ok || r.unsupported) failures.push(`${key}: ${r.unsupported ?? r.errors.join("; ")}`);
        for (const s of r.samples) if (s.lit > PROBE_LIT_MAX) failures.push(`${key} ${s.sectionId}: lit ${s.lit}`);
        if (!lyrics) continue;
        for (const { state, index } of critiqueStates(plan.sections)) {
          const s = r.samples[index];
          if ((s.boxLit ?? 1) > CRITIQUE_TARGETS.boxLitMax) failures.push(`${key} ${state}: lit behind the words ${s.boxLit}`);
          if ((s.boxEdge ?? 1) > CRITIQUE_TARGETS.boxEdgeMax) failures.push(`${key} ${state}: edges behind the words ${s.boxEdge}`);
        }
      }
      expect(failures).toEqual([]);
    });

    it("after the self-check, on every audit song: at most one miss, a chorus at least twice its verse, the last no smaller, the subject moves", { timeout: 600_000 }, () => {
      const failures: string[] = [];
      songs.forEach(({ key, input, plan }, n) => {
        const sections = plan.sections.map((s) => ({ id: s.id, kind: s.kind, energy: s.energy }));
        const lyrics = key !== "instrumental";
        const { program, critique: c } = selfCheck((t) => composeSceneProgram({ seed: 7, forms: [form], sections, lyrics, dark: isDarkSong(input), layout: n % LAYOUTS, tune: t, reroll: t.reroll }), plan);
        const missed = c ? c.check.checks.filter((x) => !x.ok).map((x) => x.id) : ["unsupported"];
        if (missed.length > 1 || missed.includes("no-white") || missed.includes("words-dark") || missed.includes("words-calm")) failures.push(`${key}: ${missed.join(",")}`);
        if (!lyrics) return;
        const r = probePlanProgram(program, plan);
        const verse = Math.max(...r.samples.filter((s) => s.kind === "verse" && s.mode === 0).map((s) => s.cover));
        const choruses = r.samples.filter((s) => s.kind === "chorus");
        if (verse >= 0.12) failures.push(`${key}: verse covers ${verse}`);
        for (const x of choruses) if (x.cover < Math.max(2 * verse, 0.15)) failures.push(`${key}: chorus covers ${x.cover} (verse ${verse})`);
        // (a hundredth of the wall is one or two of the probe's samples)
        if (choruses.length > 1 && choruses[choruses.length - 1].cover < choruses[0].cover - 0.01) failures.push(`${key}: the last chorus shrinks (${choruses[0].cover} → ${choruses[choruses.length - 1].cover})`);
        const xs = r.samples.map((s) => s.cx).filter((x): x is number => x !== null);
        if (Math.max(...xs) - Math.min(...xs) < 0.15) failures.push(`${key}: the subject stands still`);
      });
      expect(failures).toEqual([]);
    });
  });
}
