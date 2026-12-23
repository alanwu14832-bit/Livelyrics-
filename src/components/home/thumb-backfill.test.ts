import { describe, expect, it } from "vitest";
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
    const made = { [was]: STILL };
    expect(withStill(poster, made).thumb).toBe(FRAME);
    expect(thumbCandidates([poster], new Set([was]))).toHaveLength(1);
    expect(withStill({ ...poster, look: { form: "rain" } }, made).thumb).toBe(STILL);
  });

  it("take the place of a rough picture, never of a stored still", () => {
    const rough = song("s2", { thumb: FRAME });
    const made = { [`s2@${rough.updatedAt}@cinema`]: STILL, [`s3@${song("s3").updatedAt}@cinema`]: "data:image/jpeg;base64,CCCC" };
    expect(withStill(song("s1"), made).thumb).toBeUndefined();
    expect(withStill(rough, made).thumb).toBe(STILL);
    expect(withStill(song("s3", { thumb: STILL }), made).thumb).toBe(STILL);
    // designed again in another window: the server's frame of the new design, and a still to make
    const again = { ...rough, updatedAt: "2026-12-09T00:00:00Z" };
    expect(withStill(again, made).thumb).toBe(FRAME);
    expect(thumbCandidates([again], new Set(Object.keys(made)))).toHaveLength(1);
  });
});
