import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@/lib/types";
import { wallName, wallPicks } from "@/lib/poster/worn";
import { countLooks, givenSongs, GIVE_UP_AFTER, jobAfter, lookOfSong, newJob, readUndo, refusalLines, reportText, songsToSwitch, StillMemory, switchSongs, undoAfter, undoMeanwhile, undoNow, writeUndo, type SwitchJob, type SwitchReport, type Undo } from "./look-switch";

const DATE = "2026-12-01T00:00:00Z";
const song = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({ id, title: `歌${id}`, artist: "", status: "ready", hasPlan: true, duration: 73, updatedAt: DATE, ...over });
const POSTER = { look: { form: "rain", poster: "print", inks: "ember" } };
const STILL = "data:image/jpeg;base64,AAAA";
const ids = (songs: ProjectSummary[]) => songs.map((p) => p.id);
/** A list as a person has it: both looks, one without a design, one in the middle of a run, one whose last run failed. */
const library = [song("a"), song("b", POSTER), song("c", { hasPlan: false, status: "new" }), song("d", { status: "processing" }), song("e", { status: "error" }), song("f", { ...POSTER, status: "processing" }), song("g")];

describe("整批換風格: which songs", () => {
  it("counts designed songs by what their wall shows, and those in the middle of a run apart", () => {
    expect(countLooks(library)).toEqual({ poster: 1, cinema: 3, busy: 2 });
    expect(library.map(lookOfSong)).toEqual(["cinema", "poster", "cinema", "cinema", "cinema", "poster", "cinema"]);
    expect(countLooks([])).toEqual({ poster: 0, cinema: 0, busy: 0 });
  });

  it("changes the designed ones that show the other look, in the list's order", () => {
    expect(ids(songsToSwitch(library, "poster"))).toEqual(["a", "e", "g"]);
    expect(ids(songsToSwitch(library, "cinema"))).toEqual(["b"]);
  });
});

describe("整批換風格: a run", () => {
  const songs = ["a", "b", "c", "d", "e", "f"].map((id) => song(id));
  const did = { changed: true, wall: "cinema" };
  const no = "這首歌正在處理中，完成後再換畫面風格。";

  it("goes through them one at a time: the next is asked for when the last one has answered", async () => {
    const said: string[] = [];
    const report = await switchSongs(
      songs.slice(0, 3),
      async (p) => {
        said.push(`ask ${p.id}`);
        await new Promise((r) => setTimeout(r, 2));
        said.push(`has ${p.id}`);
        // (another window was first with b: it did not change here)
        return { changed: p.id !== "b", wall: `print/${p.id}` };
      },
      { onSong: (p, i, soFar) => said.push(`${i} ${p.id} after ${Object.keys(soFar.changed).join() || "none"}`) },
    );
    expect(said).toEqual(["0 a after none", "ask a", "has a", "1 b after a", "ask b", "has b", "2 c after a", "ask c", "has c"]);
    expect(report).toEqual({ changed: { a: "print/a", c: "print/c" }, failed: [], theirs: [], gaveUp: false });
  });

  it("notes a refusal in the server's words and goes on", async () => {
    const report = await switchSongs(
      songs.slice(0, 4),
      async (p) => {
        if (p.id === "b") throw new Error(no);
        if (p.id === "c") throw new Error("502 Bad Gateway");
        return did;
      },
      { againMs: 0 },
    );
    expect(report).toEqual({
      changed: { a: "cinema", d: "cinema" },
      failed: [
        { id: "b", title: "歌b", updatedAt: DATE, why: no, lost: false },
        { id: "c", title: "歌c", updatedAt: DATE, why: "伺服器沒有正常回應。", lost: true },
      ],
      theirs: [],
      gaveUp: false,
    });
  });

  it("asks once more where the answer got lost: the song had changed, or changes now; never after a no", async () => {
    const asked: string[] = [];
    const wears = new Set<string>();
    const report = await switchSongs(
      songs.slice(0, 4),
      async (p) => {
        asked.push(p.id);
        const first = asked.filter((id) => id === p.id).length === 1;
        if (p.id === "a") throw new Error(no);
        // b: the request never arrived; c: the server had changed the song when the connection went
        if (p.id === "b" && first) throw new TypeError("Failed to fetch");
        const changed = !wears.has(p.id);
        wears.add(p.id);
        if (p.id === "c" && first) throw new Error("504 Gateway Timeout");
        return { changed, wall: `wave/${p.id}` };
      },
      { againMs: 0 },
    );
    expect(asked).toEqual(["a", "b", "b", "c", "c", "d"]);
    expect(report).toMatchObject({ changed: { b: "wave/b", c: "wave/c", d: "wave/d" }, failed: [{ id: "a", lost: false }] });
  });

  it("stops after the song it is at", async () => {
    let stop = false;
    const send = vi.fn(async (p: ProjectSummary) => {
      stop = p.id === "b";
      return did;
    });
    expect(await switchSongs(songs, send, { stopped: () => stop })).toEqual({ changed: { a: "cinema", b: "cinema" }, failed: [], theirs: [], gaveUp: false });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("復原 leaves a song alone that somebody has picked another poster for, also where the first answer got lost", async () => {
    const asked: string[] = [];
    const report = await switchSongs(
      songs.slice(0, 3),
      async (p) => {
        asked.push(p.id);
        if (p.id === "c" && asked.filter((id) => id === "c").length === 1) throw new TypeError("Failed to fetch");
        return p.id === "a" ? did : { changed: false, wall: "wave/acid", theirs: true };
      },
      { againMs: 0 },
    );
    expect(asked).toEqual(["a", "b", "c", "c"]);
    expect(report).toMatchObject({ changed: { a: "cinema" }, failed: [], theirs: [{ id: "b", title: "歌b" }, { id: "c", title: "歌c" }] });
  });

  it("gives up when song after song is refused, not when some are here and there", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const report = await switchSongs(songs, offline, { againMs: 0 });
    expect(offline).toHaveBeenCalledTimes(2 * GIVE_UP_AFTER);
    expect(report).toMatchObject({ changed: {}, gaveUp: true });
    expect(report.failed.map((f) => f.why)).toEqual(Array(GIVE_UP_AFTER).fill("無法連線到伺服器，請確認網路後再試。"));
    const some = await switchSongs(songs, async (p) => {
      if ("abde".includes(p.id)) throw new Error(no);
      return did;
    });
    expect(some).toMatchObject({ changed: { c: "cinema", f: "cinema" }, gaveUp: false });
    // the last song was the third: nothing is left to give up on
    expect(await switchSongs(songs.slice(0, 3), offline, { againMs: 0 })).toMatchObject({ gaveUp: false });
  });
});

describe("整批換風格: 復原", () => {
  const job = (over: Partial<SwitchJob> = {}): SwitchJob => ({ ...newJob([], "poster"), ...over });
  const went = (changed: Record<string, string>, lost: string[] = [], refused: string[] = [], why = ""): SwitchReport => ({
    changed,
    failed: [...lost.map((id) => ({ id, title: id, updatedAt: DATE, why, lost: true })), ...refused.map((id) => ({ id, title: id, updatedAt: DATE, why, lost: false }))],
    theirs: [],
    gaveUp: false,
  });
  const wears = (id: string, poster: string, inks: string, picks?: string) => song(id, { look: { poster, inks, picks } });
  const LOST = `@${DATE}`;
  const three = (): Undo => ({ look: "poster", given: { a: "print/ember", b: "wave/teal", c: "labels/sky" } });

  it("takes back the last press alone, over all its goes", () => {
    const one = jobAfter(job(), went({ a: "print/ember", b: "wave/teal" }));
    const first = undoAfter(null, one);
    expect(first).toEqual({ look: "poster", given: { a: "print/ember", b: "wave/teal" } });
    // 繼續: the job goes on
    expect(undoAfter(first, jobAfter(one, went({ c: "labels/sky" })))).toEqual(three());
    // another press: its own songs only
    for (const look of ["poster", "cinema"] as const) expect(undoAfter(first, jobAfter(job({ look }), went({ x: "cinema" })))).toEqual({ look, given: { x: "cinema" } });
  });

  it("復原 uses it up, but for the songs that did not answer or said no", () => {
    const back = job({ look: "cinema", back: three() });
    expect(undoAfter(three(), jobAfter(back, went({ a: "cinema" }, ["b"], ["c"])))).toEqual({ look: "poster", given: { b: "wave/teal", c: "labels/sky" } });
    expect(undoAfter(three(), jobAfter(back, went({ a: "cinema", b: "cinema", c: "cinema" })))).toBeNull();
    // a press in another window came in between, the other way round: that one's stays
    const other: Undo = { look: "cinema", given: { a: "cinema", b: "cinema" } };
    expect(undoAfter(other, jobAfter(back, went({ c: "cinema" })))).toBe(other);
  });

  it("a press that changed nothing leaves the one before it; where nobody knows, the list says which counts", () => {
    // every song said no
    expect(undoAfter(three(), jobAfter(job({ look: "cinema" }), went({}, [], ["a", "b", "c"])))).toEqual(three());
    // no answers at all
    const next = undoAfter(three(), jobAfter(job({ look: "cinema" }), went({}, ["a", "b", "c"])));
    expect(next).toEqual({ look: "cinema", given: { a: LOST, b: LOST, c: LOST }, before: three() });
    const still = [wears("a", "print", "ember"), wears("b", "wave", "teal"), wears("c", "labels", "sky")];
    expect(undoNow(still, next)).toEqual(three());
    // …but the first one had changed when the connection went
    const now = undoNow([song("a"), ...still.slice(1)], next);
    expect(now).toEqual({ look: "cinema", given: { a: LOST, b: LOST, c: LOST } });
    expect(ids(givenSongs([song("a"), ...still.slice(1)], now))).toEqual(["a"]);
    // 繼續, and one says that it changed: this press's from here on
    expect(undoAfter(three(), jobAfter(jobAfter(job({ look: "cinema" }), went({}, ["a", "b", "c"])), went({ b: "cinema" })))).toEqual({ look: "cinema", given: { a: LOST, b: "cinema", c: LOST } });
    expect([undoNow(still, null), undoNow(still, three())]).toEqual([null, three()]);
  });

  it("is there in the middle of a run as well, for the song that is being asked too: the page may be reloaded", () => {
    const before: Undo = { look: "poster", given: { x: "print/ember" } };
    expect(undoMeanwhile(before, job(), went({}), song("a"))).toEqual({ look: "poster", given: { a: LOST }, before });
    // b said no; c is on its way
    expect(undoMeanwhile(before, job(), went({ a: "wave/teal" }, [], ["b"]), song("c"))).toEqual({ look: "poster", given: { a: "wave/teal", c: LOST } });
    // 繼續 keeps what the first go gave
    expect(undoMeanwhile(before, job({ given: { a: "wave/teal" } }), went({}), song("b"))).toEqual({ look: "poster", given: { a: "wave/teal", b: LOST } });
    // 復原 on its way: the songs that are left, the one that is asked among them
    const back = job({ look: "cinema", back: three() });
    expect(undoMeanwhile(three(), back, went({ a: "cinema" }), song("b"))).toEqual({ look: "poster", given: { b: "wave/teal", c: "labels/sky" } });
    expect(undoMeanwhile(three(), back, went({}), song("a"))).toEqual(three());
  });

  it("the job remembers over its goes why a song was refused, by what was said last, and whom it left alone", () => {
    const one = jobAfter(job(), went({ a: "cinema" }, ["c"], ["b"], "第一次"));
    const two = jobAfter(one, { ...went({ d: "cinema" }, [], ["c"], "第二次"), theirs: [song("e")] });
    expect(two.failed.map((f) => `${f.id} ${f.why}`).sort()).toEqual(["b 第一次", "c 第二次"]);
    expect(two.theirs.map((p) => p.id)).toEqual(["e"]);
    expect(two.given).toEqual({ a: "cinema", c: LOST, d: "cinema" });
  });

  it("tells a poster from another one in the same style and inks: every pick counts", () => {
    const given = wears("a", "print", "ember", "own//3");
    const undo = { look: "poster" as const, given: { a: wallPicks(given) } };
    expect(ids(givenSongs([given], undo))).toEqual(["a"]);
    for (const picks of ["own//4", "own/雨/3", "umbrella//3"]) expect(givenSongs([wears("a", "print", "ember", picks)], undo), picks).toEqual([]);
    expect([wallPicks(given), wallPicks(song("b"))]).toEqual(["print/ember/own//3", "cinema"]);
  });

  it("is offered for the songs that still wear what they were given, and for one whose answer got lost", () => {
    const go = went({ a: "print/ember", b: "wave/teal", c: "labels/sky" }, ["d", "e"], ["f"]);
    const undo = undoAfter(null, jobAfter(job(), go));
    // b was given other inks by hand since, c is back in 電影感; of the two lost ones d did change; f was refused and
    // got its poster from its own run later
    const now = [wears("a", "print", "ember"), wears("b", "wave", "acid"), song("c"), wears("d", "matrix", "night"), song("e"), wears("f", "print", "ember")];
    expect(ids(givenSongs(now, undo))).toEqual(["a", "d"]);
    // …but not once somebody has worked on it: e never changed in the run, its poster is their own
    const worked = { ...wears("e", "wave", "acid"), updatedAt: "2026-12-02T00:00:00Z" };
    expect(ids(givenSongs([now[3], worked], undo))).toEqual(["d"]);
    expect(now.map(wallName)).toEqual(["print/ember", "wave/acid", "cinema", "matrix/night", "cinema", "print/ember"]);
    expect(givenSongs(now, null)).toEqual([]);
    // the other way round there is nothing to pick: 電影感 is the design itself
    expect(ids(givenSongs(now, { look: "cinema", given: { c: "cinema", a: "cinema" } }))).toEqual(["c"]);
  });

  describe("is kept in this browser", () => {
    afterEach(() => vi.unstubAllGlobals());
    const undo: Undo = { look: "poster", given: { a: "print/ember", b: LOST }, before: { look: "cinema", given: { c: "cinema" } } };

    it("over a reload; what cannot be read is none", () => {
      const store = new Map<string, string>();
      vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } });
      expect(readUndo()).toBeNull();
      writeUndo(undo);
      expect([...store.values()]).toEqual([JSON.stringify(undo)]);
      expect(readUndo()).toEqual(undo);
      for (const text of ["{", "7", '{"look":"film","given":{}}', '{"look":"poster","given":{"a":1}}', '{"look":"poster"}']) {
        store.set([...store.keys()][0], text);
        expect(readUndo(), text).toBeNull();
      }
      store.set([...store.keys()][0], '{"look":"poster","given":{"a":"print/ember"},"before":{"look":"film"}}');
      expect(readUndo()).toEqual({ look: "poster", given: { a: "print/ember" } });
      writeUndo(null);
      expect(store.size).toBe(0);
    });

    it("where the browser keeps nothing, until the page is loaded again", () => {
      const closed = () => {
        throw new Error("SecurityError");
      };
      vi.stubGlobal("window", { localStorage: { getItem: closed, setItem: closed, removeItem: closed } });
      writeUndo(undo);
      expect(readUndo()).toEqual(undo);
      writeUndo(null);
      expect(readUndo()).toBeNull();
    });
  });
});

describe("整批換風格: what it says", () => {
  const to = (look: "poster" | "cinema") => ({ look, back: null });
  const back = { look: "cinema" as const, back: { look: "poster" as const, given: {} } };

  it("all of them, some of them, none", () => {
    expect(reportText(to("poster"), 2, 0)).toBe("2 首歌都換成看板了。");
    expect(reportText(to("cinema"), 1, 0)).toBe("1 首歌換成電影感了。");
    expect(reportText(to("poster"), 2, 3)).toBe("換了 2 首，還有 3 首沒有換。");
    expect(reportText(to("poster"), 0, 1)).toBe("一首歌都沒有換。");
    expect(reportText(to("poster"), 1, 4, true)).toBe("換了 1 首，還有 4 首沒有換。連續 3 首歌都沒有成功，先停下來。");
  });

  it("復原", () => {
    expect(reportText(back, 2, 0)).toBe("2 首歌都換回原本的畫面了。");
    expect(reportText(back, 1, 0)).toBe("1 首歌換回原本的畫面了。");
    expect(reportText(back, 1, 1)).toBe("換回 1 首，還有 1 首沒有換回來。");
    expect(reportText(back, 0, 4, true)).toBe("沒有換回來。連續 3 首歌都沒有成功，先停下來。");
  });

  it("songs refused for the same reason stand on one line, a few of them by name", () => {
    const busy = "這首歌正在處理中，完成後再換畫面風格。";
    const failed = [..."甲乙丙丁戊"].map((title) => ({ title, why: "伺服器沒有正常回應。" }));
    expect(refusalLines([failed[0], { title: "夜雨", why: busy }, failed[1]])).toEqual(["〈甲〉、〈乙〉：伺服器沒有正常回應。", `〈夜雨〉：${busy}`]);
    expect(refusalLines(failed)).toEqual(["〈甲〉、〈乙〉、〈丙〉、〈丁〉等 5 首：伺服器沒有正常回應。"]);
    expect(refusalLines([])).toEqual([]);
  });

  it("nothing that reads as a capital city (首都)", () => {
    const all = [to("poster"), to("cinema"), back].flatMap((job) => [0, 1, 6].flatMap((n) => [0, 1, 6].flatMap((missing) => [false, true].map((gaveUp) => reportText(job, n, missing, gaveUp)))));
    expect(all.filter((text) => text.includes("首都"))).toEqual([]);
  });
});

describe("a song that gets its look back gets its picture back", () => {
  it("the still its card showed in that look, until somebody works on the song", () => {
    const memory = new StillMemory();
    const cinema = song("a", { thumb: STILL });
    memory.see([cinema, song("b", { thumb: "data:image/png;base64,AAAA" }), song("c")]);
    // the library went over to 看板: the date stays, the card has the server's rough frame
    const poster = { ...cinema, ...POSTER, thumb: "data:image/png;base64,BBBB" };
    expect(memory.of(poster, "cinema")).toStrictEqual({ url: STILL, updatedAt: cinema.updatedAt });
    expect(memory.of(poster, "poster")).toBeUndefined();
    expect(memory.of(song("b", POSTER), "cinema")).toBeUndefined();
    // …and on the way there again, the poster's own
    // …with the version of the 立體主角 it shows: the library does not take it for an old picture
    memory.see([{ ...poster, thumb: "data:image/jpeg;base64,CCCC", thumbModel: "5ed62c4a47" }]);
    expect(memory.of(cinema, "poster")).toEqual({ url: "data:image/jpeg;base64,CCCC", updatedAt: cinema.updatedAt, model: "5ed62c4a47" });
    // designed again in between: the old picture is another design's
    expect(memory.of({ ...poster, updatedAt: "2026-12-09T00:00:00Z" }, "cinema")).toBeUndefined();
  });
});
