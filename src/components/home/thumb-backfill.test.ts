import { describe, expect, it } from "vitest";
import { bakedLine } from "@/lib/stage/sculpture/baked/list";
import type { ProjectSummary } from "@/lib/types";
import { thumbCandidates, withStill } from "./thumb-backfill";

const song = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary =>
  ({ id, title: id, artist: "", status: "ready", hasPlan: true, duration: 73, createdAt: "2026-12-01T00:00:00Z", updatedAt: `2026-12-0${id.slice(-1)}T00:00:00Z`, ...over }) as ProjectSummary;
const FRAME = "data:image/png;base64,AAAA";
const STILL = "data:image/jpeg;base64,BBBB";

describe("stills for the library's cards", () => {
  it("are made for songs without one, also where only the server's quick frame stands, newest first", () => {
    const songs = [song("s1"), song("s2", { thumb: FRAME }), song("s3", { thumb: STILL }), song("s4", { hasPlan: false }), song("s5", { status: "processing" }), song("s6", { status: "error" })];
    const ids = (done: string[] = [], max?: number) => thumbCandidates(songs, new Set(done), undefined, max).map((s) => s.split("@")[0]);
    expect(ids()).toEqual(["s6", "s2", "s1"]);
    expect(ids([`s6@${songs[5].updatedAt}@cinema`])).toEqual(["s2", "s1"]);
    expect(ids([], 1)).toEqual(["s6"]);
  });

  it("are made for every song 整批換風格 changed, however many, and for a few of the others", () => {
    const songs = [1, 2, 3, 4, 5, 6].map((n) => song(`s${n}`, { thumb: FRAME }));
    const ids = (changed: string[], max: number) => thumbCandidates(songs, new Set(), new Set(changed), max).map((s) => s.split("@")[0]);
    expect(ids(["s1", "s2", "s4"], 1)).toEqual(["s6", "s4", "s2", "s1"]);
    expect(ids(["s1", "s2", "s4"], 0)).toEqual(["s4", "s2", "s1"]);
  });

  it("belong to one look: the other one's card shows its own, and the first one is found again", () => {
    const cinema = song("s2", { thumb: FRAME, look: { form: "rain" } });
    // (整批換風格 leaves the date of a song alone)
    const poster = { ...cinema, look: { form: "rain", poster: "print", inks: "ember" } };
    const [was] = thumbCandidates([cinema], new Set());
    const made = { [was]: { url: STILL } };
    expect(withStill(poster, made).thumb).toBe(FRAME);
    expect(thumbCandidates([poster], new Set([was]))).toHaveLength(1);
    expect(withStill({ ...poster, look: { form: "rain" } }, made).thumb).toBe(STILL);
  });

  it("take the place of a rough picture, never of a stored still", () => {
    const rough = song("s2", { thumb: FRAME });
    const made = { [`s2@${rough.updatedAt}@cinema`]: { url: STILL }, [`s3@${song("s3").updatedAt}@cinema`]: { url: "data:image/jpeg;base64,CCCC" } };
    expect(withStill(song("s1"), made).thumb).toBeUndefined();
    expect(withStill(rough, made).thumb).toBe(STILL);
    expect(withStill(song("s3", { thumb: STILL }), made).thumb).toBe(STILL);
    // designed again in another window: the server's frame of the new design, and a still to make
    const again = { ...rough, updatedAt: "2026-12-09T00:00:00Z" };
    expect(withStill(again, made).thumb).toBe(FRAME);
    expect(thumbCandidates([again], new Set(Object.keys(made)))).toHaveLength(1);
  });

  it("are made again where the picture shows a 立體主角 as it was before its file was made anew", () => {
    const now = bakedLine("peony")!.v;
    const before = song("s8", { thumb: STILL, wallModel: "peony" });
    const songs = [
      song("s1"),
      before,
      song("s2", { thumb: STILL, thumbModel: "0123456789", wallModel: "peony" }),
      // as it is now; no model on its wall; a model this library does not have
      song("s3", { thumb: STILL, thumbModel: now, wallModel: "peony" }),
      song("s4", { thumb: STILL }),
      song("s5", { thumb: STILL, wallModel: "gone" }),
    ];
    const ids = (max?: number) => thumbCandidates(songs, new Set(), undefined, max).map((s) => s.split("@")[0]);
    // (the song without a picture first, however old)
    expect(ids()).toEqual(["s1", "s8", "s2"]);
    expect(ids(2)).toEqual(["s1", "s8"]);
    // the old picture stands until the new one is there
    const [stamp] = thumbCandidates([before], new Set());
    expect(withStill(before, {}).thumb).toBe(STILL);
    expect(withStill(before, { [stamp]: { url: "data:image/jpeg;base64,CCCC", model: now } })).toMatchObject({ thumb: "data:image/jpeg;base64,CCCC", thumbModel: now });
    expect(thumbCandidates([before], new Set([stamp]))).toHaveLength(0);
  });

  it("old ones a few a visit, however often the list is read again meanwhile; a song without a picture never waits for them", () => {
    const old = [1, 2, 3, 4, 5, 6].map((n) => song(`s${n}`, { thumb: STILL, wallModel: "peony" }));
    const ids = (stamps: Iterable<string>) => [...stamps].map((s) => s.split("@")[0]);
    const done = new Set<string>();
    // (整批換風格 has changed one of them: that one is made besides)
    const changed = new Set(["s1"]);
    let renewed = 0;
    for (let i = 0; i < 6; i++) {
      const next = thumbCandidates(old, done, changed, 3, renewed)[0];
      if (!next) break;
      done.add(next);
      if (next.split("@")[0] !== "s1") renewed++;
    }
    expect(ids(done).sort()).toEqual(["s1", "s4", "s5", "s6"]);
    expect(renewed).toBe(3);
    // songs that are designed meanwhile
    const fresh = [7, 8, 9].map((n) => song(`s${n}`, { thumb: FRAME }));
    expect(ids(thumbCandidates([...old, ...fresh], done, changed, 3, renewed))).toEqual(["s9", "s8", "s7"]);
    // the library is opened again: the next ones, after those without a picture
    expect(ids(thumbCandidates(old, done, changed, 3))).toEqual(["s3", "s2"]);
    expect(ids(thumbCandidates([...old, ...fresh], done, changed, 4))).toEqual(["s9", "s8", "s7", "s3"]);
  });
});
