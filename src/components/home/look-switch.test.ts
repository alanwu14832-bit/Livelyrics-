import { describe, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@/lib/types";
import { countLooks, GIVE_UP_AFTER, goOn, lookOfSong, reportText, songsToSwitch, StillMemory, switchSongs, type SwitchReport } from "./look-switch";

const song = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({ id, title: `歌${id}`, artist: "", status: "ready", hasPlan: true, duration: 73, updatedAt: "2026-12-01T00:00:00Z", ...over });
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

  it("goes through them one at a time: the next is asked for when the last one has answered", async () => {
    const said: string[] = [];
    const report = await switchSongs(
      songs.slice(0, 3),
      "poster",
      async (p) => {
        said.push(`ask ${p.id}`);
        await new Promise((r) => setTimeout(r, 2));
        said.push(`has ${p.id}`);
      },
      { onSong: (p, i) => said.push(`${i} ${p.id}`) },
    );
    expect(said).toEqual(["0 a", "ask a", "has a", "1 b", "ask b", "has b", "2 c", "ask c", "has c"]);
    expect(report).toEqual({ look: "poster", changed: ["a", "b", "c"], failed: [], left: [], gaveUp: false });
  });

  it("notes a refusal in the server's words and goes on", async () => {
    const report = await switchSongs(songs.slice(0, 4), "poster", async (p) => {
      if (p.id === "b") throw new Error("這首歌正在處理中，完成後再換畫面風格。");
      if (p.id === "c") throw new Error("502 Bad Gateway");
    });
    expect(report.changed).toEqual(["a", "d"]);
    expect(report.failed).toEqual([
      { id: "b", title: "歌b", why: "這首歌正在處理中，完成後再換畫面風格。" },
      { id: "c", title: "歌c", why: "伺服器沒有正常回應。" },
    ]);
    expect(report).toMatchObject({ left: [], gaveUp: false });
  });

  it("stops after the song it is at", async () => {
    let stop = false;
    const send = vi.fn(async (p: ProjectSummary) => void (stop = p.id === "b"));
    const report = await switchSongs(songs, "cinema", send, { stopped: () => stop });
    expect(send).toHaveBeenCalledTimes(2);
    expect(report).toEqual({ look: "cinema", changed: ["a", "b"], failed: [], left: ["c", "d", "e", "f"], gaveUp: false });
  });

  it("gives up when song after song is refused, not when some are here and there", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const report = await switchSongs(songs, "poster", offline);
    expect(offline).toHaveBeenCalledTimes(GIVE_UP_AFTER);
    expect(report).toMatchObject({ changed: [], left: ["d", "e", "f"], gaveUp: true });
    expect(report.failed.map((f) => f.why)).toEqual(Array(GIVE_UP_AFTER).fill("無法連線到伺服器，請確認網路後再試。"));
    const some = await switchSongs(songs, "poster", async (p) => {
      if ("abde".includes(p.id)) throw new Error("x");
    });
    expect(some).toMatchObject({ changed: ["c", "f"], left: [], gaveUp: false });
    // the last song was the third: nothing is left to give up on
    expect(await switchSongs(songs.slice(0, 3), "poster", offline)).toMatchObject({ left: [], gaveUp: false });
  });
});

describe("整批換風格: what it says", () => {
  const report = (over: Partial<SwitchReport>): SwitchReport => ({ look: "poster", changed: [], failed: [], left: [], gaveUp: false, ...over });
  const refused = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `${i}`, title: `${i}`, why: "" }));

  it("all of them, some of them, none", () => {
    expect(reportText(report({ changed: ["a", "b"] }))).toBe("2 首都換成看板了。");
    expect(reportText(report({ look: "cinema", changed: ["a", "b"] }))).toBe("2 首都換成電影感了。");
    expect(reportText(report({ changed: ["a", "b"], failed: refused(1), left: ["c", "d"] }))).toBe("換了 2 首，還有 3 首沒有換。");
    expect(reportText(report({ failed: refused(1) }))).toBe("一首都沒有換。");
    expect(reportText(report({ changed: ["a"], failed: refused(3), left: ["c"], gaveUp: true }))).toBe("換了 1 首，還有 4 首沒有換。連續 3 首都沒有成功，先停下來。");
  });

  it("繼續 counts on from what changed before, and names only what is still refused", () => {
    const first = report({ changed: ["a", "b"], left: ["c", "d", "e"] });
    const second = goOn(first, report({ changed: ["c", "e"], failed: refused(1) }));
    expect(reportText(second)).toBe("換了 4 首，還有 1 首沒有換。");
    expect(reportText(goOn(second, report({ changed: ["d"] })))).toBe("5 首都換成看板了。");
    expect(goOn(undefined, first)).toBe(first);
  });

  it("復原", () => {
    expect(reportText(report({ look: "cinema", changed: ["a", "b"] }), true)).toBe("2 首都換回原本的畫面了。");
    expect(reportText(report({ look: "cinema", changed: ["a"], left: ["b"] }), true)).toBe("換回 1 首，還有 1 首沒有換回來。");
    expect(reportText(report({ look: "cinema", failed: refused(3), left: ["b"], gaveUp: true }), true)).toBe("沒有換回來。連續 3 首都沒有成功，先停下來。");
  });
});

describe("a song that gets its look back gets its picture back", () => {
  it("the still its card showed in that look, until somebody works on the song", () => {
    const memory = new StillMemory();
    const cinema = song("a", { thumb: STILL });
    memory.see([cinema, song("b", { thumb: "data:image/png;base64,AAAA" }), song("c")]);
    // the library went over to 看板: the date stays, the card has the server's rough frame
    const poster = { ...cinema, ...POSTER, thumb: "data:image/png;base64,BBBB" };
    expect(memory.of(poster, "cinema")).toBe(STILL);
    expect(memory.of(poster, "poster")).toBeUndefined();
    expect(memory.of(song("b", POSTER), "cinema")).toBeUndefined();
    // …and on the way there again, the poster's own
    memory.see([{ ...poster, thumb: "data:image/jpeg;base64,CCCC" }]);
    expect(memory.of(cinema, "poster")).toBe("data:image/jpeg;base64,CCCC");
    // designed again in between: the old picture is another design's
    expect(memory.of({ ...poster, updatedAt: "2026-12-09T00:00:00Z" }, "cinema")).toBeUndefined();
  });
});
