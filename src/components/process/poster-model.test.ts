import { describe, expect, it } from "vitest";
import { defaultOutput } from "@/lib/output";
import { INK_SET_IDS, INK_SETS } from "@/lib/poster/inks";
import { POSTER_STYLE_INFO, type Poster } from "@/lib/poster/spec";
import { posterProject, posterViewOf } from "@/lib/poster/view";
import { MODELS } from "@/lib/stage/sculpture/library";
import type { DesignPlan, Project } from "@/lib/types";
import { testLyrics, testPlan } from "@/lib/console/test-fixtures";
import { titleGlyph } from "@/lib/poster/glyph";
import { POSTER_STYLES } from "@/lib/poster/spec";
import { posterFrame } from "@/lib/poster/frame";
import { posterFragment } from "@/lib/stage/poster/shader";
import { cardNote, cinemaNote, cinemaProject, glyphShows, lookOf, pictureNote, nextVary, oneGlyph, ownSubject, posterFacts, posterPalette, posterSuggestions, savePicks, shownSubject, stillOnStage, storedPoster, wallReview, wallUnchanged, withPoster } from "./poster-model";

const poster: Poster = { on: true, style: "print", inks: "ember", subject: "padlock", glyph: "", vary: 0 };
const plan = (over: Partial<DesignPlan> = {}): DesignPlan => ({ ...testPlan(), ...over });
const song = (p: DesignPlan): Project => ({ id: "p1", meta: { title: "The 夜雨", duration: 40 }, lyrics: testLyrics(), analysis: null, plan: p }) as unknown as Project;
const withModel = (library: string) => plan({ poster, sceneProgram: { version: 1, engine: "offline", title: "", concept: "", source: "x", sections: [], enabled: true, sculpture: { library } } as unknown as DesignPlan["sceneProgram"] });

describe("音樂祭看板: the panel's picks", () => {
  it("a song without a poster, or with one switched off, shows 電影感", () => {
    expect(lookOf(plan())).toBe("cinema");
    expect(storedPoster(plan())).toBeNull();
    expect(storedPoster(plan({ poster: { ...poster, style: "nope" } as never }))).toBeNull();
    const off = plan({ poster: { ...poster, on: false } });
    expect(lookOf(off)).toBe("cinema");
    expect(storedPoster(off)).toMatchObject({ style: "print", on: false });
    expect(lookOf(plan({ poster }))).toBe("poster");
  });

  it("a pick changes the poster and nothing else of the plan; the design underneath is drawn without it", () => {
    const before = song(plan());
    const next = withPoster(before, poster);
    expect({ ...next.plan, poster: undefined }).toEqual({ ...before.plan, poster: undefined });
    expect(posterViewOf(posterProject(next).plan)?.poster.style).toBe("print");
    const under = cinemaProject(next);
    expect(posterProject(under)).toBe(under);
    expect(under.plan!.poster).toMatchObject({ style: "print", on: false });
    expect(cinemaProject(before)).toBe(before);
  });

  it("換一個排法 goes on and wraps where the stored number does", () => {
    expect(nextVary(poster)).toEqual({ vary: 1 });
    expect(nextVary({ ...poster, vary: 999 })).toEqual({ vary: 0 });
  });

  it("「一個字」 keeps the last character that can be set", () => {
    expect(oneGlyph("雨")).toBe("雨");
    expect(oneGlyph("雨夜")).toBe("夜");
    expect(oneGlyph("雨！")).toBe("雨");
    expect(oneGlyph("♥ ")).toBe("");
    expect(oneGlyph("")).toBe("");
    // the hint names what the stage really uses when it is empty
    expect(titleGlyph("The 夜雨")).toBe("夜");
    expect(posterViewOf(posterProject(song(plan({ poster }))).plan)?.glyph).toBe("夜");
  });

  it("「一個字」 is offered exactly where the sheets draw it", () => {
    // what stands on the wall while nobody sings, section by section, as the stage is told
    const alone = (style: (typeof POSTER_STYLES)[number], subject: string) => {
      const p = posterProject(song(plan({ poster: { ...poster, style, subject, glyph: "雨" } }))).plan!;
      const view = posterViewOf(p)!;
      return view.table.sections.flatMap((_, i) => {
        const f = posterFrame({ view, plan: p, sectionIndex: i, lineIndex: null, t: p.sections[i].start + 1, beat: 0, beatIndex: 0, master: 1, held: true });
        return f?.alone ? [f] : [];
      });
    };
    for (const style of POSTER_STYLES) {
      // (every program has it: the plain ones in what they share)
      expect(posterFragment(style)).toContain("bigGlyph(p");
      for (const subject of ["none", "umbrella"]) {
        const frames = alone(style, subject);
        expect(frames.length).toBeGreaterThan(1);
        const drawn = frames.some((f) => f.glyph === "雨" && (!f.subject || style === "showtime"));
        expect(glyphShows(style, subject), `${style}/${subject}`).toBe(drawn);
        expect(pictureNote(style, subject).includes("一個字"), `${style}/${subject}`).toBe(drawn);
        expect(pictureNote(style, subject)).toContain("主角");
      }
    }
  });

  it("names what is printed: the song's own model only when its design has one", () => {
    const own = withModel("tram");
    const name = MODELS.find((m) => m.id === "tram")!.name;
    expect(ownSubject(own)).toBe(name);
    expect(shownSubject(own, { ...poster, subject: "own" }, false)).toEqual({ id: "own", name });
    expect(ownSubject(plan())).toBe("");
    expect(shownSubject(plan(), { ...poster, subject: "own" }, false)).toEqual({ id: "none", name: "" });
    expect(shownSubject(plan(), { ...poster, subject: "none" }, true).id).toBe("none");
    expect(shownSubject(plan(), poster, false).name).toBe(MODELS.find((m) => m.id === "padlock")!.name);
  });

  it("names the AI 背景圖 only while one is on the stage to be printed", () => {
    const still = { id: "ai1", kind: "image", name: "", mimeType: "image/jpeg", file: "ai1.jpg", width: 1536, height: 864, bytes: 1, createdAt: "", origin: "ai-background" };
    const on = (asset: object, safety: object = {}) => stillOnStage({ assets: [{ ...still, ...asset }], output: { ...defaultOutput(), safety: { ...defaultOutput().safety!, ...safety } } } as unknown as Project);
    expect([on({}), on({ stageOff: true }), on({}, { flashLimit: false }), on({}, { enabled: false })]).toEqual([true, false, false, false]);
    const printed = plan({ poster: { ...poster, subject: "still" } });
    expect(posterFacts(printed, true)?.subject).toBe("AI 背景圖");
    expect(posterFacts(printed, false)?.subject).toBe("");
    // the character that sets the wall then can be typed
    expect(glyphShows("print", shownSubject(printed, storedPoster(printed)!, false).id)).toBe(true);
  });

  it("says the poster in words only while it is on the wall", () => {
    expect(posterFacts(plan())).toBeNull();
    expect(posterFacts(plan({ poster: { ...poster, on: false } }))).toBeNull();
    expect(posterFacts(plan({ poster }))).toMatchObject({ style: "網點海報", inks: INK_SETS.ember.label, fonts: { cjk: "noto-sans-tc" } });
    // ember prints its verse and the chorus' other side on the same ground
    expect(posterPalette(posterFacts(plan({ poster }))!).map((c) => c.role)).toEqual(["主歌", "鋪陳", "副歌", "點綴"]);
  });
});

describe("音樂祭看板: what the page says of a run and a look", () => {
  it("offers no style or inks the poster already has", () => {
    for (const style of POSTER_STYLES) {
      for (const inks of INK_SET_IDS) {
        const all = posterSuggestions({ ...poster, style, inks }).join();
        expect(all).not.toContain(`換成${POSTER_STYLE_INFO[style].label}`);
        expect(all).not.toContain(`換成${INK_SETS[inks].label}`);
      }
    }
  });

  it("finds the sentence about the wall in a run's log", () => {
    const said = "這個指示只改了電影感；牆上的看板沒有變，風格與墨色可以在「畫面風格」直接換。";
    expect(wallUnchanged([{ message: "設計完成" }])).toBeNull();
    expect(wallUnchanged([{ message: said }])).toBe(said);
    expect(wallUnchanged([{ message: `設計完成：「雨窗」。${said}` }])).toBe(said);
  });

  it("歌名字卡 is set in the poster's faces, else in the song's own", () => {
    const card = (p: Poster | null) => cardNote({ ...song(plan({ poster: p })), lyrics: { ...testLyrics(), lines: testLyrics().lines.map((l) => ({ ...l, start: (l.start ?? 0) + 20 })) }, output: { ...defaultOutput(), titleCard: true } });
    expect(card(poster)).toContain("用看板的字型");
    expect(card({ ...poster, on: false })).toContain("用這首歌自己的字型");
    expect(card(null)).toContain("用這首歌自己的字型");
  });

  it("names what in 「電影感的設定」 is on the wall after all", () => {
    expect(cinemaNote(poster, false)).not.toContain("例外");
    expect(cinemaNote(poster, true)).toContain("「歌名字卡」");
    expect(cinemaNote({ ...poster, subject: "own" }, false)).toMatch(/例外：看板的主角用的是這裡的「立體主角」/);
    expect(cinemaNote({ ...poster, subject: "still" }, true)).toMatch(/「歌名字卡」.*；看板的主角用的是這裡的「AI 背景圖」/);
  });

  it("a look at the frames speaks for the picks that were looked at, whichever way they are stored", () => {
    const seen = { style: "print", inks: "ember", subject: "padlock", glyph: "", vary: 0 };
    const said = (p: Poster | null, of?: unknown) => wallReview(plan({ poster: p, sceneProgram: { version: 1, engine: "claude", title: "", concept: "", source: "x", sections: [], enabled: true, review: { verdict: "keep", notes: "", frames: 3, at: "", ...(of === undefined ? {} : { of }) } } as unknown as DesignPlan["sceneProgram"] })) != null;
    expect(said(poster, seen)).toBe(true);
    for (const change of [{ style: "wave" }, { inks: "teal" }, { subject: "none" }, { glyph: "雨" }, { vary: 1 }] as Partial<Poster>[]) expect(said({ ...poster, ...change }, seen), JSON.stringify(change)).toBe(false);
    // 電影感: its own frames, or a look from before there were posters
    expect([said(null), said(null, null), said({ ...poster, on: false }, null)]).toEqual([true, true, true]);
    expect([said({ ...poster, on: false }, seen), said(poster, null), said(poster)]).toEqual([false, false, false]);
    expect(wallReview(plan())).toBeNull();
  });
});

describe("saving picks", () => {
  const saved = (p: Poster) => song(plan({ poster: p }));

  it("sends one at a time and skips what was tapped in between", async () => {
    let waiting: Poster | null = poster;
    const sent: number[] = [];
    let open = 0;
    const out = await savePicks(
      () => {
        const p = waiting;
        waiting = null;
        return p;
      },
      async (p) => {
        expect(++open).toBe(1);
        sent.push(p.vary);
        // two more taps while the first is being saved
        if (p.vary === 0) {
          waiting = { ...poster, vary: 1 };
          waiting = { ...poster, vary: 2 };
        }
        await Promise.resolve();
        open--;
        return saved(p);
      },
    );
    expect(sent).toEqual([0, 2]);
    expect(storedPoster(out.saved?.plan)?.vary).toBe(2);
    expect(out.error).toBeNull();
  });

  it("a refused pick is only told when no newer one was saved after it", async () => {
    const run = (fails: number[]) => {
      const queue = [0, 1].map((vary) => ({ ...poster, vary }));
      return savePicks(
        () => queue.shift() ?? null,
        async (p) => {
          if (fails.includes(p.vary)) throw new Error("伺服器忙線");
          return saved(p);
        },
      );
    };
    expect((await run([0])).error).toBeNull();
    const last = await run([1]);
    expect(last.error).toBe("伺服器忙線");
    expect(storedPoster(last.saved?.plan)?.vary).toBe(0);
    expect(await run([0, 1])).toEqual({ saved: null, error: "伺服器忙線" });
  });
});
