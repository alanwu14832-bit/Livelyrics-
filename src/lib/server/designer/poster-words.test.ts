// 音樂祭看板 (round 43) without Claude: what words and a show's arc make of a poster, what they leave alone, and
// that a thing turned down is not read as a thing asked for.

import { describe, expect, it } from "vitest";
import { INK_SET_IDS, INK_SETS, type InkSetId } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import type { DesignPlan } from "@/lib/types";
import { hexToHsl, hueDistance } from "./color";
import { offlineDesign } from "./offline";
import { choosePoster, givenInks, posterInput, rankStyles, SOBER, type PosterInput } from "./poster-choice";
import { leavesPoster, namesPoster, posterByWords, posterDifference, posterForArc, suitsArc, thingAsked, withoutNames } from "./poster-words";
import { AUDIT_SONGS, auditInput, type AuditSong } from "./testing/audit-songs";
import { demoInput } from "./testing/fixtures";

const songOf = (req = demoInput()): PosterInput => posterInput(req, offlineDesign(req));
const demo = songOf();
const poster = (over: Partial<Poster> = {}): Poster => ({ on: true, style: "print", inks: "ember", subject: "tram", glyph: "歌", vary: 3, ...over });
const read = (words: string, over: Partial<Poster> = {}, song = demo) => posterByWords(poster(over), words, song);
const heat = (id: string) => INK_SETS[id as InkSetId].heat;
const loud = (id: string) => hexToHsl(INK_SETS[id as InkSetId].loud.ground);
/** A song about a death, whatever it is played like. */
const grief = (tags: string[]) => {
  const s: AuditSong = { key: "grief", title: "告別式之後", artist: "測試樂團", tags, lines: [[6, "你去世的那個冬天"], [12, "我把遺照擦了一遍"], [18, "沒有人再叫我的名字"]] };
  return songOf(auditInput(s));
};

describe("words about a poster", () => {
  it("a style or an ink set by its name is that one, the last one said when there are two", () => {
    for (const style of POSTER_STYLES) expect(read(`換成${POSTER_STYLE_INFO[style].label}`, { style: style === "print" ? "wave" : "print" }), style).toEqual(poster({ style }));
    for (const inks of INK_SET_IDS) expect(read(`墨色用${INK_SETS[inks].label}`, { inks: inks === "ember" ? "teal" : "ember" }), inks).toEqual(poster({ inks }));
    const short: Array<[string, Partial<Poster>]> = [
      ["換成點陣", { style: "matrix" }],
      ["主歌用直排歌詞", { style: "concrete" }],
      ["做成貼紙", { style: "labels" }],
      ["螢光一點", { inks: "acid" }],
      ["整體粉紅色", { inks: "blush" }],
      ["滿版大字配計程車黃", { style: "billboard", inks: "taxi" }],
      ["從網點換成拼貼", { style: "collage" }],
      // the longer name wins: a style, not the ink set 「水泥」; inks, not the style 「點陣燈牌」
      ["水泥直排", { style: "concrete" }],
      ["夜行燈牌", { inks: "night" }],
    ];
    for (const [words, to] of short) expect(read(words), words).toEqual(poster(to));
  });

  it("a colour is the ink set whose chorus is nearest to it; 黑白 is the black and white one", () => {
    const hues: Array<[string, number]> = [["紅", 356], ["橘", 26], ["金", 46], ["綠", 140], ["青", 180], ["藍", 218], ["紫", 276], ["粉", 330]];
    for (const [word, hue] of hues) {
      const { inks, ...rest } = read(`整體${word}一點`, { inks: "mono" });
      expect(rest, word).toEqual({ ...poster(), inks: undefined });
      const off = (id: InkSetId) => hueDistance(loud(id).h, hue);
      expect(off(inks), word).toBe(Math.min(...INK_SET_IDS.filter((id) => loud(id).s >= 0.15 && id !== "show" && id !== "night").map(off)));
    }
    expect(read("黑白")).toEqual(poster({ inks: "mono" }));
    // the chorus is what a song's inks are known by, whatever is said last
    expect(read("副歌紅一點，主歌藍一點").inks).toBe(read("紅一點").inks);
    expect(read("主歌藍一點").inks).toBe("cobalt");
  });

  it("更熱血 is hotter inks, and a louder style when the present one is quiet; 更安靜 and 留白 are calmer inks and a quiet style", () => {
    const quiet: PosterStyle[] = ["concrete", "wave"];
    for (const inks of INK_SET_IDS)
      for (const style of POSTER_STYLES) {
        for (const words of ["副歌更熱血一點", "最後一次副歌要最炸", "更大聲", "特別熱血"]) {
          const up = read(words, { inks, style });
          // (nothing is hotter than 螢光綠 and 市場招牌: there the sheets get louder instead)
          const hottest = inks === "acid" || inks === "show";
          if (!hottest) expect(heat(up.inks), `${words} ${inks} ${style}`).toBeGreaterThan(heat(inks));
          if (!hottest || quiet.includes(style)) expect(up.style === style, `${words} ${style}`).toBe(!quiet.includes(style));
          expect(quiet, `${words} ${style}`).not.toContain(up.style);
        }
        for (const words of ["整體更安靜、留白多一點", "溫柔一點", "留白"]) {
          const down = read(words, { inks, style });
          if (inks !== "concrete") expect(heat(down.inks), `${words} ${inks} ${style}`).toBeLessThan(heat(inks));
          expect(quiet, `${words} ${style}`).toContain(down.style);
          expect(down).toMatchObject({ subject: "tram", glyph: "歌", vary: 3, on: true });
        }
        // of one part alone: the inks move, the style of the whole song does not
        expect(read("主歌安靜一點", { inks, style }).style).toBe(style);
      }
    expect(read("留白多一點").style).toBe("concrete");
    // English has no upright columns
    const english = songOf(auditInput({ key: "en", title: "Harbour", artist: "Test", tags: ["indie rock"], lines: [[6, "we wait for the morning"], [12, "down by the water"]] }));
    expect(read("留白多一點", {}, english).style).toBe("wave");
    // a colour or a name said with it is what counts for the inks
    expect(read("更安靜，用鈷藍")).toMatchObject({ inks: "cobalt" });
    expect(read("副歌更炸，黑白")).toEqual(poster({ inks: "mono" }));
  });

  it("what is turned down is not asked for: 「不要黑白」 is not black and white, 「別太炸」 is calmer", () => {
    for (const words of ["不要黑白", "先別換成拼貼", "不要撕紙拼貼", "把拼貼拿掉", "取消螢光綠", "不要更熱血", "不要太多留白", "把看板關掉", "不要看板", "像螢光棒的海", "加一台計程車"]) expect(read(words), words).toEqual(poster());
    expect(read("不要黑白，改成藍色")).toEqual(poster({ inks: "cobalt" }));
    // a question asks for it, and 特別 and 永別 turn nothing down
    expect(read("要不要換成拼貼")).toEqual(poster({ style: "collage" }));
    for (const words of ["副歌是不是可以更炸", "特別熱血"]) expect(heat(read(words).inks), words).toBeGreaterThan(heat("ember"));
    expect(heat(read("永別之後更安靜").inks)).toBeLessThan(heat("ember"));
    expect(read("不要黑白改成藍色")).toEqual(poster({ inks: "cobalt" }));
    expect(read("不要網點，換成拼貼")).toEqual(poster({ style: "collage" }));
    for (const words of ["別太炸", "不要太吵", "不要那麼熱血", "不要太花"]) expect(heat(read(words).inks), words).toBeLessThan(heat("ember"));
    expect(heat(read("不要這麼安靜", { inks: "teal" }).inks)).toBeGreaterThan(heat("teal"));
  });

  it("主角 changes for a thing that is asked for or turned down, and for nothing else", () => {
    for (const words of ["不要立體主角", "不要主角", "主角拿掉", "不要電車", "把電車拿掉", "電車不要了"]) expect(read(words), words).toEqual(poster({ subject: "none" }));
    for (const words of ["主角換成雨傘", "雨傘", "放一把雨傘", "把電車換成雨傘", "不要電車，改用雨傘"]) expect(read(words), words).toEqual(poster({ subject: "umbrella" }));
    // (a thing the library does not have: Claude builds it, offline there is none)
    for (const words of ["做一座燈塔", "吉他獨奏", "像鋼琴一樣", "別讓主角擋到字", "不要雨傘", "讓雨傘大一點", "換成街頭招牌"]) expect(read(words).subject, words).toBe("tram");
    // the song's own model goes by its own name
    const tower = { data: { name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.9 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, h: 2.2 }] } };
    const own = { ...demo, plan: { ...demo.plan, sceneProgram: { ...demo.plan.sceneProgram!, sculpture: tower } } } as PosterInput;
    expect(read("不要燈塔", { subject: "own" }, own).subject).toBe("none");
    expect(read("不要雨傘", { subject: "own" }, own).subject).toBe("own");
  });

  it("words that are about the design's own look leave every pick alone", () => {
    for (const words of ["字大一點", "歌詞放上面", "字體用明體", "減少歌詞", "主歌不要歌詞", "嗯哼", ""]) {
      expect(read(words), words).toEqual(poster());
      expect(posterDifference(poster(), read(words)), words).toEqual([]);
    }
    expect(posterDifference(poster(), read("換成撕紙拼貼，用螢光綠，不要主角"))).toEqual(["看板換成「撕紙拼貼」", "看板的墨色換成「螢光綠」", "看板不印主角"]);
  });

  it("a song about a death keeps to the sober inks, until the operator names another set", () => {
    for (const song of [grief(["punk"]), grief(["mandopop", "ballad"])]) {
      const start = choosePoster(song);
      for (const words of ["更熱血", "更安靜", "紅一點", "金色調", "粉一點"]) expect(SOBER, words).toContain(posterByWords(start, words, song).inks);
      for (const energy of [0, 0.5, 1]) expect(SOBER, String(energy)).toContain(posterForArc(start, energy, song).inks);
      expect(posterByWords(start, "用計程車黃", song).inks).toBe("taxi");
    }
  });
});

describe("which words are about a poster", () => {
  it("a song gets one when the words ask for it by name, not when they turn it down or only sound like it", () => {
    for (const words of ["換成看板", "做成音樂祭看板", "換成撕紙拼貼", "改成點陣燈牌，藍一點"]) expect(namesPoster(words), words).toBe(true);
    for (const words of ["不要看板", "把看板關掉", "看板不要動", "先不要換成撕紙拼貼", "像廣告看板的光", "直排一點，像招牌和波浪", "黑白", "用螢光綠", ""]) expect(namesPoster(words), words).toBe(false);
  });

  it("a poster that is to be left alone is", () => {
    for (const words of ["看板不要動，副歌改黑白", "看板維持原樣，整體藍一點", "不要換看板，更熱血"]) {
      expect(leavesPoster(words), words).toBe(true);
      expect(read(words), words).toEqual(poster());
    }
    for (const words of ["看板不要換成拼貼，換成直排", "換一張看板", "看板再熱血一點"]) expect(leavesPoster(words), words).toBe(false);
  });

  it("the names on the panel are no words about the design under it", () => {
    expect(withoutNames("換成網點海報，字大一點").replace(/　/g, "")).toBe("換成，字大一點");
    expect(withoutNames("波浪字").trim()).toBe("");
    // (what they are called besides may well be about the design)
    expect(withoutNames("主歌用直排歌詞")).toBe("主歌用直排歌詞");
  });

  it("a model is paid for only when a thing is asked for: by name, counted, or as 立體主角", () => {
    const asked: Array<[string, { id?: string }]> = [
      ["替這首歌做一個立體主角", {}],
      ["做一座燈塔", {}],
      ["做一座很有質感的燈塔", {}],
      ["畫一隻鯨魚", {}],
      ["主角改成鯨魚", {}],
      ["加一台計程車", {}],
      ["主角換成雨傘", { id: "umbrella" }],
      ["把雨傘換成火車", { id: "tram" }],
      ["來一把有質感的雨傘", { id: "umbrella" }],
      ["換成一扇門", { id: "door" }],
      ["雨傘", { id: "umbrella" }],
      ["change it to a lantern", { id: "lantern" }],
      // (the page's own suggestion for the scene program)
      ["替這首歌做一個立體主角，副歌更亮", {}],
    ];
    for (const [words, thing] of asked) expect(thingAsked(words), words).toEqual(thing);
    const none = [
      ...["副歌更熱血一點", "整體更安靜、留白多一點", "主歌用直排歌詞", "更貼近專輯封面的色調", "減少歌詞，讓畫面當主角", "最後一次副歌要最炸", "換一個新方向", "顏色再暖一點", "主角形狀再小一點", "橋段換一個完全不同的規則"],
      ...["吉他獨奏再炸一點", "鋼琴前奏安靜一點", "吉他的部分要更炸", "像麥克風一樣", "霓虹感強一點", "要有霓虹的感覺", "讓月亮更亮", "月亮要更亮", "唱到月亮那句要放大", "火車出現的時候放大", "用燈籠的紅色"],
      ...["換成街頭招牌", "換成一張網點海報", "做一張看板", "換成一張撕紙拼貼", "來一個安靜的版本", "換成一個比較暗的畫面", "不要雨傘", "不要做一座燈塔", "別讓主角擋到字", "不要立體主角", "", null],
    ];
    for (const words of none) expect(thingAsked(words), String(words)).toBeNull();
  });
});

describe("words for a band with colours of its own", () => {
  it("更熱血 and 更安靜 always do something, and stay in the band's colours as long as another style can do it", () => {
    for (const given of [["#1b2a6b"], ["#2036f5"], ["#e8452c"], ["#2e7d32"], ["#14b987"], ["#800080"], ["#ffd21a"], ["#ff4d95"], []]) {
      const song: PosterInput = { ...demo, given };
      const own = givenInks(song)!;
      for (const inks of own)
        for (const style of ["concrete", "wave", "print", "collage"] as const)
          for (const words of ["副歌更熱血一點", "整體更安靜"]) {
            const to = read(words, { inks, style }, song);
            const at = `${given} ${style} ${inks} ${words} → ${to.style} ${to.inks}`;
            if (style === "concrete" && words === "整體更安靜" && to.style === style) continue;
            expect(to, at).not.toEqual(poster({ inks, style }));
            if (to.style !== style || own.has(to.inks as InkSetId)) expect(own.has(to.inks as InkSetId), at).toBe(true);
            else expect(rankStyles(song).some((x) => (words.includes("熱血") ? ["labels", "showtime", "billboard", "matrix"] : ["concrete", "wave"]).includes(x) && x !== style), at).toBe(false);
          }
    }
    // navy: 鈷藍 stays, the sheets get louder
    const louder = read("副歌更熱血一點", { inks: "cobalt" }, { ...demo, given: ["#1b2a6b"] });
    expect(own(["#1b2a6b"]).has(louder.inks as InkSetId)).toBe(true);
    expect(louder.style === "print" && louder.inks === "cobalt").toBe(false);
  });
  const own = (given: string[]) => givenInks({ given })!;
});

describe("a song's place in a show's arc", () => {
  it("the hotter the place the hotter the inks; the style, the subject and the arrangement stay", () => {
    for (const s of AUDIT_SONGS) {
      const song = songOf(auditInput(s));
      for (const start of [choosePoster(song), ...INK_SET_IDS.map((inks) => poster({ inks }))]) {
        const at = [0, 0.2, 0.4, 0.6, 0.8, 1].map((energy) => posterForArc(start, energy, song));
        for (const [i, p] of at.entries()) {
          expect({ ...p, inks: start.inks }, `${s.key} ${start.inks}`).toEqual(start);
          // applied a second time it changes nothing more
          expect(posterForArc(p, [0, 0.2, 0.4, 0.6, 0.8, 1][i], song), `${s.key} ${start.inks}`).toEqual(p);
          if (i) expect(heat(p.inks), `${s.key} ${start.inks} ${i}`).toBeGreaterThanOrEqual(heat(at[i - 1].inks) - 0.13);
        }
        // a breather and a finale never look the same
        expect(heat(at[5].inks) - heat(at[1].inks), `${s.key} ${start.inks}`).toBeGreaterThan(0.2);
      }
    }
  });

  it("stays in the colours the band gave, and never moves a song away from the heat that is asked for", () => {
    for (const given of [["#1b2a6b"], ["#e8452c"], ["#2e7d32"], ["#800080"], ["#ffd21a"], []]) {
      const song: PosterInput = { ...demo, given };
      const own = givenInks(song)!;
      for (const inks of INK_SET_IDS)
        for (const energy of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
          const aim = 0.2 + 0.75 * energy;
          const to = posterForArc(poster({ inks }), energy, song).inks as InkSetId;
          expect(Math.abs(heat(to) - aim), `${given} ${inks} ${energy} → ${to}`).toBeLessThanOrEqual(Math.abs(heat(inks) - aim) + 1e-9);
          if (to !== inks) expect(own.has(to), `${given} ${inks} ${energy} → ${to}`).toBe(true);
        }
    }
    // a finale in 桃紅 that the operator picked for a navy band stays: 鈷藍 is colder
    expect(posterForArc(poster({ inks: "magenta" }), 1, { ...demo, given: ["#1b2a6b"] }).inks).toBe("magenta");
    expect(suitsArc(poster({ inks: "cobalt" }), 1)).toBe(false);
    expect(suitsArc(poster({ inks: "cobalt" }), 0.35)).toBe(true);
  });

  it("reads any number", () => {
    for (const energy of [-1, 2, Infinity]) expect(INK_SET_IDS).toContain(posterForArc(poster(), energy, demo).inks);
  });

  it("the plan is not written to", () => {
    const plan: DesignPlan = offlineDesign(demoInput());
    const before = JSON.stringify(plan);
    posterByWords(plan.poster as Poster, "黑白，更熱血", posterInput(demoInput(), plan));
    posterForArc(plan.poster as Poster, 1, posterInput(demoInput(), plan));
    expect(JSON.stringify(plan)).toBe(before);
  });
});
