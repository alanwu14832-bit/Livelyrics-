import { describe, expect, it } from "vitest";
import { storedMonument } from "@/lib/stage/monument/spec";
import { normalizeSceneProgram } from "@/lib/stage/program/model";
import type { Project, SceneProgram } from "@/lib/types";
import { withoutPiece, withPiece } from "./piece-model";

const sections = [
  { id: "a", kind: "verse", start: 0, end: 20, energy: 0.4 },
  { id: "b", kind: "chorus", start: 20, end: 40, energy: 0.9 },
];
const drawn: SceneProgram = {
  version: 1,
  engine: "claude",
  title: "雨窗",
  concept: "一扇窗",
  source: "vec3 scene(vec2 fc) { return uBg; }",
  sections: sections.map((s) => ({ sectionId: s.id, mode: 0, params: [0.5, 0.5, 0.5, 0.5] as [number, number, number, number], zone: { x: 0.1, y: 0.2, w: 0.4, h: 0.5 }, relation: "plain" as const, note: "" })),
  enabled: true,
};
const song = (sceneProgram: SceneProgram | null) => ({ id: "p-1", lyrics: { lines: [{ id: "l", text: "啊" }], synced: true }, plan: { sections, sceneProgram } }) as unknown as Project;
const before = (p: SceneProgram | null) => p?.replaced as SceneProgram | undefined;
/** what the server keeps of it */
const stored = (p: SceneProgram | null) => normalizeSceneProgram(p, { sections: sections as never });

describe("雕塑畫面: picks in the panel", () => {
  it("a form becomes the picture; the one it replaced travels along, one deep, and comes back unchanged", () => {
    const first = stored(withPiece(song(drawn), { form: "ribbon" }))!;
    expect(storedMonument(first.monument)).toMatchObject({ form: "ribbon", material: "silver", tone: "song" });
    expect(before(first)?.source).toBe(drawn.source);
    const second = stored(withPiece(song(first), { form: "lily" }))!;
    expect(storedMonument(second.monument)?.form).toBe("lily");
    expect(before(second)?.source).toBe(drawn.source);
    expect(before(second)!.replaced).toBeUndefined();
    const back = stored(withoutPiece(second))!;
    expect(back).toEqual(stored(drawn));
  });

  it("the material, the light and the side keep the pose; another pose changes it", () => {
    const first = stored(withPiece(song(drawn), { form: "ribbon", mirror: false }))!;
    const vary = storedMonument(first.monument)!.vary;
    for (const pick of [{ material: "copper" }, { tone: "ice" }, { mirror: true }, { form: "ribbon" }] as const) expect(storedMonument(withPiece(song(first), pick)!.monument)!.vary, JSON.stringify(pick)).toEqual(vary);
    expect(storedMonument(withPiece(song(first), { pose: 7 })!.monument)!.vary).not.toEqual(vary);
    const other = withPiece(song(first), { mirror: true })!;
    expect(other.sections[1].zone.x).toBeGreaterThan(0.5);
    expect(first.sections[1].zone.x).toBeLessThan(0.2);
  });

  it("works for a song without a picture of its own, and for one whose picture was switched off", () => {
    const bare = withPiece(song(null), { form: "ring" })!;
    expect(bare.enabled).toBe(true);
    expect(bare.replaced).toBeUndefined();
    expect(withoutPiece(bare)).toBeNull();
    const off = withPiece(song({ ...drawn, enabled: false }), { form: "ring" })!;
    expect(off.enabled).toBe(true);
    expect(withoutPiece(off)!.enabled).toBe(false);
    // switched off while the piece was on: the first picture comes back off too
    expect(withoutPiece({ ...withPiece(song(drawn), { form: "ring" })!, enabled: false })!.enabled).toBe(false);
    // tuning a piece that is off does not switch it on
    expect(withPiece(song({ ...bare, enabled: false }), { material: "ice" })!.enabled).toBe(false);
    expect(withPiece({ ...song(null), plan: null }, { form: "ring" })).toBeNull();
  });

  it("a 3D model the song was designed with is a picture to come back to; a designed piece is not, Claude's is", () => {
    const model: SceneProgram = { ...drawn, engine: "offline", recipe: "model/lantern/night#0", sculpture: { library: "lantern" } as never };
    expect(before(withPiece(song(model), { form: "veil" }))?.recipe).toBe("model/lantern/night#0");
    const designed = withPiece(song(null), { form: "veil" })!;
    expect(withPiece(song(designed), { form: "wing" })!.replaced).toBeUndefined();
    expect(before(withPiece(song({ ...designed, engine: "claude" }), { form: "wing" }))?.engine).toBe("claude");
  });
});
