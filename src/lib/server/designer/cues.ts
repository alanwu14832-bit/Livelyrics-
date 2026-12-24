// Operator cue notes derived from a plan's sections (used by the offline designer and
// to top up a Claude plan that came back with too few cues). Every cue is gated on evidence:
// a 爆點 needs a real energy rise, a 合唱 needs more than one chorus and lyrics to sing, a
// 中段檢查 needs a song long enough to drift, and nothing mentions a singer when the song has no
// lyrics. The wording says how the wall goes into the section (stage/change.ts; 「閃白」 only with LED
// 安全模式 off) and never asks a calm song to flash.

import { linesOfSection } from "@/lib/timeline";
import type { CueNote, LyricLine, SectionDesign } from "@/lib/types";
import type { MotionEnergy } from "./lexicon/genres";
import { hasDarkWord } from "@/lib/type/sensitive";
import { LYRIC_STYLES, SCENES } from "./catalog";

export const MAX_CUES = 12;
export const MIN_CUES = 3;

/** A 爆點 cue needs at least this much energy rise into the section. */
export const DROP_RISE = 0.25;
/** A 合唱 cue needs at least this many choruses (one chorus is not a sing-along habit yet). */
export const SINGALONG_CHORUSES = 2;
/** 開場 / 中段檢查 / 結束 cues only make sense on a song at least this long (seconds). */
export const CHECK_MIN_DURATION = 60;
export const END_MIN_DURATION = 20;

export interface CueContext {
  /** the song has sung lines (default: `lines` has any) */
  hasLyrics?: boolean;
  /** the genre's transition energy; soft never flashes */
  motion?: MotionEnergy;
  /** a calm song (a ballad's 平靜內斂, folk's 「不要閃爍」): no flash, no 「推到 1.2」 */
  calm?: boolean;
  /** LED 安全模式 converts flash / bloom into a fade on the wall (on by default) */
  ledSafe?: boolean;
  /**
   * Round 24 (N4): what the wall shows in a section when a scene program draws it (its form and the
   * section's note); without it the cues name the section's built-in scene
   */
  wall?: (s: SectionDesign, i: number) => { name: string; note: string };
}

const PRIORITY: Record<CueNote["kind"], number> = {
  warning: 0,
  drop: 1,
  singalong: 2,
  quiet: 3,
  transition: 4,
  highlight: 5,
};

const round2 = (t: number) => Math.round(t * 100) / 100;

/** How the wall goes into a section that rises (stage/change.ts), as a cue says it before 「進副歌」: it lands on the first beat, hard or softly. */
export function transitionWording(t: SectionDesign["transitionIn"], ledSafe = true): string {
  if (t === "flash" && !ledSafe) return "閃白";
  return t === "fade" || t === "bloom" ? "從第一拍展開，" : "第一拍切";
}

/** Suggested cues for a plan, sorted by time, at most MAX_CUES. */
export function suggestCues(sections: readonly SectionDesign[], duration: number, lines: readonly LyricLine[] = [], ctx: CueContext = {}): CueNote[] {
  const cues: CueNote[] = [];
  const hasLyrics = ctx.hasLyrics ?? lines.some((l) => typeof l.text === "string" && l.text.trim());
  const calm = ctx.calm || ctx.motion === "soft";
  const ledSafe = ctx.ledSafe ?? true;
  const chorusCount = sections.filter((s) => s.kind === "chorus").length;
  const firstLine = hasLyrics ? lines.find((l) => l.start != null) : undefined;
  if (firstLine?.start != null && firstLine.start > 1.5) {
    cues.push({
      time: round2(Math.max(0, firstLine.start - 0.5)),
      title: "第一句歌詞",
      detail: "主唱開口前確認歌詞層已開啟（L）；若樂團拉長前奏，切到現場模式手動 cue 第一句。",
      // round 27 (m10): the first lyric is a moment to catch, not a scene change
      kind: "highlight",
    });
  }
  // round 24 (m9): the standing advice is said once — on the first chorus / quiet cue — not on every cue
  let firstSingalong: SectionDesign | null = null;
  let quietSaid = false;
  sections.forEach((s, i) => {
    const prev = sections[i - 1];
    const wall = ctx.wall?.(s, i) ?? null;
    const scene = wall ? wall.name : SCENES[s.scene].label;
    // 「進『粒子星空』」 → 「進副歌一：軌道放大到越出畫面」 when the program draws the wall
    const into = wall ? `進${s.label}：${wall.note ? wall.note.replace(/^沒有字：/, "").split(/[，；]/)[0] : `「${scene}」打開`}` : `進「${scene}」`;
    const rise = prev ? s.energy - prev.energy : 0;
    // round 17 / 22: a chorus that sings a dark line (blood, a weapon, ending one's life…) is never shouted
    // from the wall and never handed to the crowd: its cue says so, without inviting anyone to sing
    const darkChorus = hasLyrics && s.kind === "chorus" && linesOfSection({ sections }, lines, i, duration).some((l) => hasDarkWord(l.text ?? ""));
    if (prev && rise >= DROP_RISE) {
      const how = transitionWording(s.transitionIn, ledSafe);
      cues.push({
        time: round2(Math.max(0, s.start - 0.2)),
        title: calm || darkChorus ? `${s.label}亮起` : `${s.label}爆點`,
        detail: calm || darkChorus
          ? `${how}${into}，讓亮度慢慢爬上來就好，不推強度、不閃。`
          : `${how}${into}（能量 ${prev.energy.toFixed(2)} → ${s.energy.toFixed(2)}），衝上來時可把強度推到 1.2。`,
        kind: "drop",
      });
    }
    if (darkChorus && s.lyricStyle !== "hidden") {
      cues.push({
        time: round2(s.start),
        title: `${s.label}：安靜呈現`,
        detail: "這段副歌的字句沉重：歌詞以小字安靜呈現，不放大、不邀觀眾合唱，強度維持不推，讓畫面的象徵說話。",
        kind: "quiet",
      });
    } else if (hasLyrics && s.kind === "chorus" && s.lyricStyle !== "hidden" && chorusCount >= SINGALONG_CHORUSES) {
      const how =
        s.lyricStyle === "impact" && !calm
          ? "口號以巨字呈現，帶全場一起喊"
          : s.lyricStyle === "karaoke" || s.lyricStyle === "subtitle"
            ? `歌詞以「${LYRIC_STYLES[s.lyricStyle].label}」呈現`
            : "副歌的每一句都放大成畫面的主角";
      const again = firstSingalong;
      if (!again) firstSingalong = s;
      cues.push({
        time: round2(s.start),
        title: `${s.label}合唱`,
        detail: again ? `${how}；和${again.label}一樣，歌詞留在畫面上${wall ? "，畫面比上一次更大" : ""}。` : `${how}；主唱把麥克風交給觀眾時，保持歌詞在畫面上。`,
        kind: "singalong",
      });
    } else if (prev && i < sections.length - 1 && s.energy <= 0.32 && rise <= -0.2) {
      cues.push({
        time: round2(s.start),
        title: `${s.label}收`,
        detail: quietSaid ? "畫面降到低亮度，把焦點還給樂手。" : hasLyrics ? "畫面降到低亮度，把焦點還給樂手；若主唱即興延長，改用手動 cue。" : "畫面降到低亮度，把焦點還給樂手；若樂團即興延長，改用手動 cue。",
        kind: "quiet",
      });
      quietSaid = true;
    } else if (prev && (s.kind === "solo" || s.kind === "interlude") && s.lyricStyle === "hidden") {
      cues.push({
        time: round2(s.start),
        title: `${s.label}：畫面主導`,
        detail: wall
          ? `${hasLyrics ? "歌詞隱藏，" : ""}「${scene}」${wall.note ? wall.note.replace(/^沒有字：/, "").split(/[，；]/)[0] : "撐滿畫面"}；需要時按 1–9 換成內建場景，按 0 回到專屬畫面。`
          : `${hasLyrics ? "歌詞隱藏，" : ""}讓「${scene}」隨鼓點脈動；需要時可用數字鍵切換場景。`,
        kind: "highlight",
      });
    }
  });
  if (duration >= END_MIN_DURATION) {
    cues.push({
      time: round2(Math.max(0, duration - 1)),
      title: "結束",
      detail: "最後一拍後按 B 全黑，等待下一首。",
      kind: "warning",
    });
  }
  return capCues(cues);
}

/** The generic cues a short plan is topped up with: only on a song long enough for them to mean anything. */
export function genericCues(duration: number): CueNote[] {
  if (duration < CHECK_MIN_DURATION) return [];
  return [
    { time: 0, title: "開場", detail: "確認輸出視窗已全螢幕、歌詞層狀態正確；樂團未就位前可先全黑（B）。", kind: "transition" },
    { time: round2(duration / 2), title: "中段檢查", detail: "確認畫面與樂團同步；若樂團改變段落順序，切到現場模式手動 cue。", kind: "highlight" },
  ];
}

/** Dedupe (same moment + kind), keep the MAX_CUES most important, sort by time. */
export function capCues(cues: readonly CueNote[], max = MAX_CUES): CueNote[] {
  const unique: CueNote[] = [];
  for (const c of cues) {
    if (unique.some((u) => Math.abs(u.time - c.time) < 0.5 && (u.kind === c.kind || u.title === c.title))) continue;
    unique.push(c);
  }
  const kept =
    unique.length <= max
      ? unique
      : [...unique].sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || a.time - b.time).slice(0, max);
  return [...kept].sort((a, b) => a.time - b.time);
}
