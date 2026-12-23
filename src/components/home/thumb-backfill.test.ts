import { describe, expect, it } from "vitest";
import type { ProjectSummary } from "@/lib/types";
import { thumbCandidates, withStill } from "./thumb-backfill";

const song = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary =>
  ({ id, title: id, artist: "", status: "ready", hasPlan: true, duration: 73, createdAt: "2026-12-01T00:00:00Z", updatedAt: `2026-12-0${id.slice(-1)}T00:00:00Z`, ...over }) as ProjectSummary;
const FRAME = "data:image/png;base64,AAAA";
const STILL = "data:image/jpeg;base64,BBBB";

describe("stills for the library's cards", () => {
  it("are made for songs without one, also where only the server's quick frame stands, newest first", () => {
    const songs = [song("s1"), song("s2", { thumb: FRAME }), song("s3", { thumb: STILL }), song("s4", { hasPlan: false }), song("s5", { status: "processing" }), song("s6")];
    expect(thumbCandidates(songs, new Set())).toEqual(["s6", "s2", "s1"]);
    expect(thumbCandidates(songs, new Set(["s6"]))).toEqual(["s2", "s1"]);
    expect(thumbCandidates(songs, new Set(), 1)).toEqual(["s6"]);
  });

  it("take the place of a rough picture, never of a stored still", () => {
    const made = { s2: STILL, s3: "data:image/jpeg;base64,CCCC" };
    expect(withStill(song("s1"), made).thumb).toBeUndefined();
    expect(withStill(song("s2", { thumb: FRAME }), made).thumb).toBe(STILL);
    expect(withStill(song("s3", { thumb: STILL }), made).thumb).toBe(STILL);
  });
});
