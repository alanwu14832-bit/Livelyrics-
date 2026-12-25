// 音樂祭看板 (round 43): which poster a song gets — a style that suits its genre, variety over a set, the
// same answer every time, sober inks for grief, a character that carries the song's image.

import { afterEach, describe, expect, it, vi } from "vitest";
import { INK_SET_IDS, INK_SETS, type InkSetId } from "@/lib/poster/inks";
import { normalizePoster, POSTER_STYLES, type Poster, type PosterStyle } from "@/lib/poster/spec";
import { LIBRARY_IDS } from "@/lib/stage/sculpture/library";
import type { DesignPlan } from "@/lib/types";
import { hexToHsl, hueDistance } from "./color";
import { analyzeFindings } from "./findings";
import { offlineDesign } from "./offline";
import { chooseGlyph, choosePoster, givenInks, isGrave, isTaigi, posterFromDraft, posterInput, postersOn, rankInks, rankStyles, withPoster } from "./poster-choice";
import { lookOfPlan, looksBeside, type RecentLook } from "./recent";
import { auditInput, type AuditSong } from "./testing/audit-songs";
import { demoAnalysis, demoInput } from "./testing/fixtures";
import type { DesignerInput } from "./types";

afterEach(() => vi.unstubAllEnvs());

const PLAIN = ["沒有說的那些話", "慢慢走到這裡", "還是想起那天", "你說過的每一句", "我都記得"];
const song = (title: string, tags: string[], lines: string[] = PLAIN, level = 1): DesignerInput => {
  const a = demoAnalysis();
  const s: AuditSong = { key: title, title, artist: "測試樂團", tags, lines: lines.map((t, i) => [6 + i * 6, t]) };
  return { ...auditInput(s), analysis: { ...a, energy: a.energy.map((x) => x * level), sections: a.sections.map((x) => ({ ...x, energy: x.energy * level })) }, songId: `p-${title}` };
};
const planOf = (hex = "#2d6cdf", over: Partial<DesignPlan> = {}) => ({ keyVisual: { palette: [{ hex: "#0b1020", role: "背景", name: "" }, { hex, role: "主色", name: "" }] }, sceneProgram: null, ...over }) as unknown as DesignPlan;
const pick = (req: DesignerInput, over: Parameters<typeof posterInput>[2] = {}, plan = planOf()) => choosePoster(posterInput(req, plan, over));

const QUIET: PosterStyle[] = ["concrete", "print", "monolith", "wave"];
const TABLE: Array<[string, string[], PosterStyle[], number?]> = [
  ["抒情", ["mandopop", "ballad", "pop"], QUIET, 0.5],
  ["後搖", ["post-rock"], QUIET],
  ["氛圍", ["ambient"], QUIET, 0.4],
  ["龐克", ["punk"], ["billboard", "labels", "collage", "monolith"]],
  ["嘻哈", ["hip hop"], ["billboard", "labels", "collage", "monolith"]],
  ["城市流行", ["city pop"], ["matrix", "wave", "print"]],
  ["電子", ["electronic"], ["matrix", "wave", "print"]],
  ["台語", ["pop", "hokkien pop"], ["showtime", "wave", "labels"]],
  ["放克", ["funk"], ["showtime", "wave", "labels"]],
  ["獨立", ["indie rock"], ["print", "collage", "wave", "labels"]],
  ["民謠", ["folk"], ["print", "collage", "wave", "labels"]],
  ["流行", ["pop"], ["print", "collage", "wave", "labels"]],
  ["金屬", ["metal"], ["monolith", "billboard", "collage"]],
];

describe("the style", () => {
  it.each(TABLE)("%s gets one of its styles, whatever the song's name", (_, tags, styles, level) => {
    for (let i = 0; i < 6; i++) expect(styles).toContain(pick(song(`測試之歌${i}`, tags, PLAIN, level)).style);
  });

  it("a hardcore song is heavy, a lyric written in Taiwanese is a show, a night drive may be a board of lamps", () => {
    expect(["monolith", "billboard", "collage", "labels"]).toContain(pick(song("衝", ["hardcore"])).style);
    const taigi = song("歹勢", ["rock"], ["阮攏毋知影", "你啥物時陣欲轉來", "阮佇遮等你", "袂記得彼暗", "攏是阮的歹勢"]);
    expect(isTaigi(analyzeFindings(taigi), taigi.lyrics)).toBe(true);
    expect(["showtime", "wave", "labels"]).toContain(pick(taigi).style);
    expect(isTaigi(analyzeFindings(song("a", ["pop"])), song("a", ["pop"]).lyrics)).toBe(false);
    const drive = song("公路", ["indie rock"], ["深夜的公路沒有盡頭", "霓虹在車窗上流動", "城市的夜色退到身後", "公路公路", "開往霓虹的夜晚"]);
    expect(rankStyles(posterInput(drive, planOf()))).toContain("matrix");
  });

  it("a thing in the lyric leans to the styles with a picture, and is what they print", () => {
    const umbrella = song("雨傘", ["indie pop"], ["雨一直下", "你留下的雨傘", "大雨裡的雨傘", "雨天的你", "下雨了"]);
    const ranked = rankStyles(posterInput(umbrella, planOf()));
    expect(["print", "collage", "labels"]).toContain(ranked[0]);
    expect(pick(umbrella).subject).toBe("umbrella");
  });

  it("ten songs of one library: no style twice in a row, at least five styles and six ink sets", () => {
    const tags = [["indie rock"], ["pop"], ["punk"], ["folk"], ["city pop"], ["indie pop"], ["mandopop", "ballad"], ["indie rock"], ["hip hop"], ["alternative rock"]];
    const looks: RecentLook[] = [];
    const out: Poster[] = tags.map((t, i) => {
      const p = pick(song(`第${i}首歌`, t), { looks: [...looks] });
      looks.unshift({ poster: p.style, inks: p.inks, printed: p.subject });
      return p;
    });
    for (let i = 1; i < out.length; i++) {
      expect(out[i].style, `song ${i}`).not.toBe(out[i - 1].style);
      expect(out[i].inks, `song ${i}`).not.toBe(out[i - 1].inks);
    }
    expect(new Set(out.map((p) => p.style)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(out.map((p) => p.inks)).size).toBeGreaterThanOrEqual(6);
  });

  it("is deterministic; every salt is another pair", () => {
    const s = song("海邊的信", ["indie rock"]);
    expect(pick(s)).toEqual(pick(s));
    expect(normalizePoster(pick(s))).toEqual(pick(s));
    const pairs = [0, 1, 2, 3, 4, 5, 6, 7].map((salt) => pick(s, { salt })).map((p) => `${p.style}/${p.inks}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(pick(s, { salt: 1 }).style).not.toBe(pick(s).style);
  });

  it("stays away from what the directions beside it took", () => {
    const s = song("海邊的信", ["pop"]);
    const first = pick(s);
    const second = pick(s, { taken: { styles: [first.style], inks: [first.inks] } });
    expect(second.style).not.toBe(first.style);
    expect(second.inks).not.toBe(first.inks);
    expect(pick(s, { taken: { styles: POSTER_STYLES.filter((x) => x !== "matrix"), inks: [] } }).style).toBe("matrix");
  });
});

const hslHex = (hue: number, s = 0.8, l = 0.5): string => {
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
const CANDY: InkSetId[] = ["magenta", "blush", "sky", "acid", "violet", "taxi", "show", "peach"];

describe("the inks", () => {
  it("follow the song's own colour when its heat allows", () => {
    const s = song("海邊的信", ["indie rock"]);
    for (const [hex, reach] of [["#16b8a0", 40], ["#2a41f5", 45], ["#ff6a9c", 45]] as const) {
      const id = rankInks(posterInput(s, planOf(hex)), "print")[0];
      expect(hueDistance(hexToHsl(INK_SETS[id].loud.ground).h, hexToHsl(hex).h), `${hex} → ${id}`).toBeLessThan(reach);
    }
  });

  it("stay in the colours the band gave (its visual bible, a mood board), every suggestion of them", { timeout: 30_000 }, () => {
    const withLight = (hex: string) => ({ ...planOf(hex), keyVisual: { palette: [...planOf(hex).keyVisual!.palette, { hex: "#fbf556", role: "高光", name: "" }] } }) as ReturnType<typeof planOf>;
    const IN: Array<[string, InkSetId[]]> = [
      ["#e8452c", ["ember", "concrete", "peach", "mono"]],
      ["#1fa3a8", ["teal", "moss", "sky", "night"]],
      ["#1b2a6b", ["cobalt", "night"]],
      ["#7a3cff", ["violet", "lavender"]],
      // a blue band does not sing its choruses on 紫與檸檬's lemon
      ["#2036f5", ["cobalt", "lavender"]],
      // …nor a yellow one in 紫與檸檬's purple
      ["#ffd21a", ["taxi", "acid", "show"]],
      // no set is a leaf green or a plain purple: the two nearest there are, not any
      ["#2e7d32", ["moss", "acid", "teal"]],
      ["#9b59b6", ["violet", "lavender"]],
      ["#800080", ["magenta", "blush", "lavender"]],
    ];
    const board = (hex: string) => [{ stats: { palette: [hex, "#ff6a9c", "#15151c"], weights: [0.7, 0.05, 0.25] } }] as unknown as DesignerInput["moodboard"];
    const bible = (hex: string) => ({ palette: [{ hex: "#0b1020", role: "背景" }, { hex, role: "主色" }, { hex: "#f0eadc", role: "歌詞" }] }) as unknown as DesignerInput["bible"];
    for (const [hex, sets] of IN)
      for (const [title, tags, level] of [["熱", ["punk"], 1], ["夜", ["ambient"], 0.4], ["信", ["indie rock"], 1]] as const)
        for (const given of [{ moodboard: board(hex) }, { bible: bible(hex) }])
          // (the design's own palette adds a highlight, #fbf556: nobody gave that one)
          for (let salt = 0; salt < 12; salt++) expect(sets, `${hex} ${title} ${salt}`).toContain(pick({ ...song(title, [...tags], PLAIN, level), ...given }, { salt }, withLight(hex)).inks);
    // a song that gave none has its free choice
    const free = Array.from({ length: 12 }, (_, i) => pick(song(`自由${i}`, ["pop"]), {}, planOf("#e8452c")).inks);
    expect(new Set(free).size).toBeGreaterThan(1);
    // directions side by side: an own colour before another, and nobody's twice
    const s = { ...song("信", ["indie rock"]), moodboard: board("#1b2a6b") };
    const second = pick(s, { taken: { styles: [], inks: ["cobalt"] } }, planOf("#1b2a6b"));
    expect(second.inks).toBe("night");
  });

  it("a black and white bible or board is black and white posters, also side by side; a board nobody could read gives nothing", () => {
    const grey = { palette: [{ hex: "#0a0a0a", role: "背景" }, { hex: "#8a8a8a", role: "主色" }, { hex: "#f5f5f5", role: "歌詞" }] } as unknown as DesignerInput["bible"];
    const photos = [{ stats: { palette: ["#101010", "#e8e6e0"], weights: [0.6, 0.4] } }] as unknown as DesignerInput["moodboard"];
    const still = (s: DesignerInput, salt = 0, taken: InkSetId[] = []) => pick(s, { salt, taken: { styles: [], inks: taken } }, planOf("#8a8a8f")).inks;
    for (const given of [{ bible: grey }, { moodboard: photos }])
      for (const title of ["熱", "夜", "信"]) {
        const s = { ...song(title, ["punk"]), ...given };
        for (let salt = 0; salt < 9; salt++) expect(["mono", "night"], `${title} ${salt}`).toContain(still(s, salt));
        // three directions side by side: 水泥, whose chorus is orange, only when the two are taken
        const a = still(s);
        const b = still(s, 0, [a]);
        expect(new Set([a, b])).toEqual(new Set(["mono", "night"]));
        expect(still(s, 0, [a, b])).toBe("concrete");
      }
    expect(posterInput({ ...song("信", ["pop"]), moodboard: [{}] as unknown as DesignerInput["moodboard"] }, planOf()).given).toBeUndefined();
    expect(posterInput(song("信", ["pop"]), planOf()).given).toBeUndefined();
  });

  it("give every band at least two sets of its own, whatever its colour", () => {
    for (let hue = 0; hue < 360; hue += 3) {
      const own = givenInks({ given: [hslHex(hue)] })!;
      expect(own.size, `${hue}`).toBeGreaterThan(1);
      expect(own.size, `${hue}`).toBeLessThan(7);
    }
  });

  it("a black and white design with one accent is a black and white poster, not one in the accent's neighbours", () => {
    const grey = (over: { hex: string; role: string }[]) => ({ ...planOf(), keyVisual: { palette: [{ hex: "#060607", role: "背景", name: "" }, { hex: "#8a8a8f", role: "主色", name: "" }, ...over.map((c) => ({ ...c, name: "" })), { hex: "#f4f4f2", role: "文字", name: "" }] } }) as never;
    const s = song("海邊的信", ["pop"]);
    for (const style of ["print", "billboard", "collage"] as const) expect(rankInks(posterInput(s, grey([{ hex: "#e8452c", role: "點綴" }])), style)[0], style).toBe("mono");
    // (two colours of its own are a coloured design whose main one happens to be grey)
    expect(rankInks(posterInput(s, grey([{ hex: "#2a8cff", role: "點綴" }, { hex: "#1f6fd0", role: "點綴" }])), "print")[0]).not.toBe("mono");
  });

  it("show belongs to showtime, night to the lamps, the calm sets to quiet songs", () => {
    const s = song("海邊的信", ["pop"]);
    const place = (style: PosterStyle, id: InkSetId, hex: string) => rankInks(posterInput(s, planOf(hex)), style).indexOf(id);
    expect(place("showtime", "show", "#b02468")).toBeLessThan(place("print", "show", "#b02468"));
    expect(place("matrix", "night", "#ffb31a")).toBeLessThan(place("print", "night", "#ffb31a"));
    const quiet = rankInks(posterInput(song("晚安", ["ambient"], PLAIN, 0.4), planOf("#808080")), "concrete");
    expect(["concrete", "mono", "cobalt", "teal", "lavender"]).toContain(quiet[0]);
  });

  it("a song about death or grief never gets a candy set, with any salt or colour", () => {
    const grief = song("告別式之後", ["pop"], ["你去世的那個冬天", "我把遺照擦了一遍", "沒有人再叫我的名字", "天亮了", "你不在了"]);
    expect(isGrave(grief)).toBe(true);
    expect(isGrave(song("晴天", ["pop"]))).toBe(false);
    for (const hex of ["#ff4d95", "#ffd21a", "#62c9ff"])
      for (let salt = 0; salt < 12; salt++) {
        const p = pick(grief, { salt }, planOf(hex));
        expect(CANDY, `${hex} ${salt}`).not.toContain(p.inks);
        expect(["showtime", "labels", "billboard"]).not.toContain(p.style);
      }
  });
});

describe("what is printed", () => {
  it("the plan's own model, else the lyric's thing, else nothing where the style prints none", () => {
    const s = song("海邊的信", ["metal"]);
    const own = planOf("#2d6cdf", { sceneProgram: { sculpture: { library: "tram" } } } as never);
    expect(pick(s, {}, own).subject).toBe("own");
    const quiet = song("嗯", ["ambient"], ["啊", "啊啊"], 0.4);
    const p = pick(quiet);
    if (["monolith", "wave", "concrete"].includes(p.style)) expect(p.subject).toBe("none");
    const print = pick(song("測試", ["indie rock"]), { taken: { styles: POSTER_STYLES.filter((x) => x !== "print"), inks: [] } });
    expect(print.style).toBe("print");
    expect(LIBRARY_IDS).toContain(print.subject);
  });

  it("the character carries the image; function words and dark words never stand on the wall", () => {
    const glyph = (title: string, lines: string[] = PLAIN) => {
      const s = song(title, ["pop"], lines);
      return chooseGlyph({ findings: analyzeFindings(s), meta: s.meta });
    };
    expect(glyph("夜雨未眠")).toMatch(/[雨夜]/);
    expect(glyph("最後的光")).toBe("光");
    expect(glyph("我和你的海")).toBe("海");
    expect(glyph("Midnight Avenida")).toBe("");
    expect(glyph("鮮血")).toBe("");
    expect(glyph("那就是我的", ["海浪 海浪", "海浪 海浪", "海浪 海浪"])).toMatch(/[海浪]/);
    for (const t of ["不要說", "是我的了", "這裡沒有你", "殺了我"]) expect("的了是在我你不要這那沒有殺").not.toContain(glyph(t) || "　");
  });
});

describe("on a plan", () => {
  const s = song("海邊的信", ["indie rock"]);
  const plan = planOf();

  it("a proposal's good fields are kept, the rest is the song's own choice", () => {
    const own = pick(s);
    const p = posterFromDraft({ style: "collage", inks: "nope", subject: "library:umbrella", glyph: "的" }, own, plan, "海邊的信");
    expect(p).toEqual({ ...own, style: "collage", subject: "umbrella" });
    // "own" without a model on the plan cannot be printed
    expect(posterFromDraft({ subject: "own" }, own, plan).subject).toBe(own.subject);
    expect(posterFromDraft({ subject: "own" }, own, { sceneProgram: { sculpture: { library: "tram" } } } as never).subject).toBe("own");
    expect(posterFromDraft({ glyph: "信" }, own, plan).glyph).toBe("信");
    expect(posterFromDraft({ glyph: "" }, own, plan).glyph).toBe("");
    expect(posterFromDraft(null, own, plan)).toEqual(own);
  });

  it("starts off when the operator switched the last one off, or the server says so", () => {
    expect(withPoster(s, plan).poster!.on).toBe(true);
    const off = { ...pick(s), on: false };
    expect(withPoster({ ...s, previous: { poster: off } as DesignPlan }, plan).poster!.on).toBe(false);
    vi.stubEnv("LIVELYRICS_POSTER", "off");
    expect(postersOn()).toBe(false);
    expect(withPoster(s, plan).poster).toMatchObject({ on: false, style: pick(s).style });
    // an edit keeps the poster the song shows, whatever new ones start as
    const worn: Poster = { ...pick(s), style: "wave", vary: 7 };
    expect(withPoster({ ...s, previous: { poster: worn } as DesignPlan }, plan, { keep: true }).poster).toMatchObject({ on: true, style: "wave", vary: 7 });
    expect(postersOn({ LIVELYRICS_POSTER: "on" })).toBe(true);
  });

  it("the library remembers a poster that is shown, not one that is off", () => {
    const made = offlineDesign(s);
    expect(lookOfPlan(made)).toMatchObject({ poster: made.poster!.style, inks: made.poster!.inks });
    expect(lookOfPlan({ ...made, poster: { ...made.poster!, on: false } }).poster).toBeUndefined();
    expect(INK_SET_IDS).toContain(made.poster!.inks);
  });

  it("整批換風格 keeps a song apart from the ones beside it in the library, however long ago they were made", () => {
    const wears = (poster?: string): RecentLook => ({ form: "rain", ...(poster ? { poster, inks: "ember" } : {}) });
    const library = ["wave", "print", undefined, "matrix", "here", undefined, "collage", "labels"].map((style, i) => ({ id: `s${i}`, look: style === "here" ? wears("billboard") : wears(style) }));
    // the nearest first (of two as near, the one above), without itself and without a song in 電影感
    expect(looksBeside(library, "s4").map((l) => l.poster)).toEqual(["matrix", "collage", "print", "labels", "wave"]);
    expect(looksBeside([{ id: "s1" }, { id: "s2", look: wears() }], "s1")).toEqual([]);
    expect(looksBeside(library, "s4").map((l) => l.next)).toEqual([true, undefined, undefined, undefined, undefined]);
    expect(looksBeside(library, "s2").map((l) => [l.poster, l.next])).toEqual([["print", true], ["matrix", true], ["wave", undefined], ["billboard", undefined], ["collage", undefined], ["labels", undefined]]);
    // the very same song right below another one is given another poster
    const above = pick(s);
    const beside = pick({ ...s, recentLooks: looksBeside([{ id: "up", look: { poster: above.style, inks: above.inks } }, { id: "me" }], "me") });
    expect(beside.style).not.toBe(above.style);
    expect(beside.inks).not.toBe(above.inks);
  });

  it("never wears what is right beside it, however well that would fit (round 46)", () => {
    // the demo's words name a thing, and so few styles suit it that much that one library in ten had one twice in a row
    const demo = demoInput();
    const plan = offlineDesign(demo);
    const findings = analyzeFindings(demo);
    const dress = (id: string, looks: RecentLook[]) => choosePoster(posterInput({ ...demo, songId: id }, plan, { looks, findings }));
    for (let lib = 0; lib < 40; lib++) {
      const looks: RecentLook[] = [];
      for (let i = 0; i < 9; i++) {
        const p = dress(`p-${lib}-${i}`, [...looks]);
        expect(p.style, `library ${lib}, song ${i}`).not.toBe(looks[0]?.poster);
        expect(p.inks, `library ${lib}, song ${i}`).not.toBe(looks[0]?.inks);
        looks.unshift({ poster: p.style, inks: p.inks });
      }
    }
    // …and with a song on either side of it, neither of the two
    for (let i = 0; i < 40; i++) {
      const library = [{ id: "a", look: { poster: "print", inks: "ember" } }, { id: `m${i}` }, { id: "c", look: { poster: "collage", inks: "taxi" } }];
      const p = dress(`m${i}`, looksBeside(library, `m${i}`));
      expect(["print", "collage"]).not.toContain(p.style);
      expect(["ember", "taxi"]).not.toContain(p.inks);
    }
  });

  it("a band that likes one of its colours wears it first, not on every song of a library (round 46)", () => {
    const picture = (hex: string, note?: string) => ({ note, stats: { palette: [hex, "#15151c"], weights: [0.7, 0.3] } });
    const green = "#2f9e44";
    for (const other of ["#e8590c", "#1c7ed6", "#c2255c"]) {
      const moodboard = [picture(green, "喜歡這個顏色"), picture(other)] as unknown as DesignerInput["moodboard"];
      const library: Array<{ id: string; look?: RecentLook }> = Array.from({ length: 8 }, (_, i) => ({ id: `liked-${i}` }));
      for (const one of library) {
        const p = pick({ ...s, songId: one.id, moodboard }, { looks: looksBeside(library, one.id) });
        one.look = { poster: p.style, inks: p.inks };
      }
      const worn = library.map((l) => l.look!.inks as InkSetId);
      expect(givenInks({ given: [green] })!.has(worn[0]), `${other}: ${worn.join(" ")}`).toBe(true);
      worn.forEach((x, i) => expect(x, `${other}: ${worn.join(" ")}`).not.toBe(worn[i + 1]));
    }
  });
});
