// 立體空間 (round 40): the space kit (injected only where it is used), its geometry checked on the CPU
// evaluator, the four spatial forms' grammar, and what an instruction says about depth.

import { describe, expect, it } from "vitest";
import { FORM_IDS, composeSceneProgram, type FormId } from "./composer";
import { buildProgramFragment } from "./contract";
import { compileForCpu, type Uniforms } from "./glsl-eval";
import { SPACE_KIT_DOC, SPACE_NAMES, spaceHelpersOf, withSpaceKit } from "./space";
import { SPATIAL_FORM_IDS, isSpatialForm } from "./spatial-forms";
import { validateProgram } from "./validate";
import { offlineDesign } from "@/lib/server/designer/offline";
import { AUDIT_SONGS, auditInput } from "@/lib/server/designer/testing/audit-songs";
import { composerSalt, depthWish, offlineSceneProgram, redrawSalt, spatialChoice } from "@/lib/server/designer/scene-program";

const U: Uniforms = {
  uRes: [320, 180], uTime: 10, uClock: 1, uSongTime: 10, uSongProgress: 0.3, uSeed: 3, uBeat: 0, uBeatN: 0, uBar: 0, uTempo: 2, uPulse: 0, uEnergy: 0.5, uLevel: 0, uBass: 0, uOnset: 0,
  uIntensity: 1, uMaster: 1, uReact: 0, uSection: 0, uSectionKind: 1, uSectionEnergy: 0.5, uSectionProgress: 0.5, uMode: 0, uParams: [0.5, 0.5, 0.5, 0.5],
  uBg: [0.02, 0.03, 0.06], uPri: [0.2, 0.4, 1], uAcc: [1, 0.5, 0.3], uInk: [1, 1, 1], uPal: [[0, 0, 0]], uZone: [0.05, 0.2, 0.45, 0.8], uRelation: 0, uTypeBox: [0, 0, 0, 0], uTypeAmt: 0,
};
const sections = (["intro", "verse", "chorus", "bridge", "chorus"] as const).map((kind, i) => ({ id: `s${i}`, kind, energy: 0.3 + 0.12 * i }));
/** Evaluate an expression that yields a vec3 (kept inside 0..1 by the evaluator's output clamp). */
const run = (expr: string, before = "") => compileForCpu(`vec3 scene(vec2 fc) { ${before} return ${expr}; }`, U).scene([160, 90]).color;

describe("the kit is added only where it is called", () => {
  it("a program that uses none is compiled exactly as before", () => {
    const body = "vec3 scene(vec2 fc) { return uBg; }";
    expect(withSpaceKit(body)).toBe(body);
    expect(buildProgramFragment(body, true)).not.toContain("spRay");
  });

  it("a program gets the helpers it calls, once, on its own first line", () => {
    const body = "vec3 scene(vec2 fc) { return vec3(spFog(1.0, 2.0)) + spShow(uPri); }\n// second line";
    expect(spaceHelpersOf(body)).toEqual(["spShow", "spFog"]);
    const out = withSpaceKit(body);
    expect(out.split("\n")).toHaveLength(body.split("\n").length);
    expect(out.match(/float spFog\(/g)).toHaveLength(1);
    expect(out).not.toContain("spSphere");
  });

  it("a stored program with a function of the same name keeps its own", () => {
    const body = "float spFog(float t, float k) { return t * k; }\nvec3 scene(vec2 fc) { return vec3(spFog(0.5, 0.5)); }";
    expect(withSpaceKit(body)).toBe(body);
    expect(compileForCpu(body, U).scene([1, 1]).color[0]).toBeCloseTo(0.25, 9);
  });

  it("every helper passes the program validator and is described to the designer", () => {
    for (const name of SPACE_NAMES) expect(SPACE_KIT_DOC, name).toContain(name);
    const all = `vec3 scene(vec2 fc) { vec3 n; return vec3(${SPACE_NAMES.map((n) => `0.0 * float(${n.length})`).join(" + ")}); }`;
    expect(validateProgram(all).ok).toBe(true);
    const kit = withSpaceKit(SPACE_NAMES.map((n) => `${n}(`).join(" ")).replace(/spLin\( .*$/, "");
    const checked = validateProgram(`${kit}\nvec3 scene(vec2 fc) { return uBg; }`);
    expect(checked.ok, checked.ok ? "" : checked.errors.join("; ")).toBe(true);
  });
});

describe("the kit's geometry and light", () => {
  it("rays hit a floor, a sphere and a box at the right distance, with the right face", () => {
    expect(run("vec3(spFloor(vec3(0.0, 1.0, 0.0), normalize(vec3(0.0, -1.0, 1.0)), 0.0) * 0.5)")[0]).toBeCloseTo(Math.SQRT2 / 2, 5);
    expect(run("vec3(spFloor(vec3(0.0, 1.0, 0.0), normalize(vec3(0.0, 1.0, 1.0)), 0.0) + 1.5)")[0]).toBeCloseTo(0.5, 6);
    expect(run("vec3(spSphere(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(0.0, 0.0, 5.0), 1.0) * 0.1)")[0]).toBeCloseTo(0.4, 6);
    expect(run("vec3(spSphere(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(3.0, 0.0, 5.0), 1.0) + 1.5)")[0]).toBeCloseTo(0.5, 6);
    const [t, , nz] = run("vec3(d * 0.1, 0.0, -n.z)", "vec3 n; float d = spBox(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(0.0, 0.0, 5.0), vec3(1.0), n);");
    expect(t).toBeCloseTo(0.4, 4);
    expect(nz).toBeCloseTo(1, 6);
    expect(run("vec3(d + 1.5)", "vec3 n; float d = spBox(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(4.0, 0.0, 5.0), vec3(1.0), n);")[0]).toBeCloseTo(0.5, 6);
  });

  it("the camera looks along +z, right with yaw and up with pitch", () => {
    const [x, y, z] = run("spRay(vec2(0.0), 0.0, 0.0, 1.5)");
    expect([x, y, z].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 1]);
    expect(run("spRay(vec2(0.0), 0.5, 0.0, 1.5)")[0]).toBeCloseTo(Math.sin(0.5), 6);
    expect(run("spRay(vec2(0.0), 0.0, 0.5, 1.5)")[1]).toBeCloseTo(Math.sin(0.5), 6);
  });

  it("a tube is as far from the ray as its nearest point", () => {
    const [d, t] = run("vec3(k * vec2(1.0, 0.1), 0.0)", "vec2 k = spTube(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(0.5, -1.0, 4.0), vec3(0.5, 1.0, 4.0));");
    expect(d).toBeCloseTo(0.5, 5);
    expect(t).toBeCloseTo(0.4, 5);
  });

  it("the exposure keeps the order and the hue, and never reaches white however strong the light", () => {
    let last = -1;
    for (const k of [0.01, 0.1, 0.4, 1, 3, 10, 100]) {
      const c = run(`spShow(vec3(1.0, 0.5, 0.2) * ${k.toFixed(2)})`);
      expect(c[0]).toBeGreaterThanOrEqual(last);
      expect(c[0]).toBeGreaterThan(c[1]);
      expect(c[1]).toBeGreaterThan(c[2]);
      expect(c[0]).toBeLessThan(0.93);
      last = c[0];
    }
    expect(run("spShow(spLin(vec3(0.3, 0.2, 0.1)))")[1]).toBeCloseTo(0.2, 3);
  });

  it("light in the air falls off with the distance from the lamp, and a shadow is dark behind the ball", () => {
    const air = (y: number) => run(`vec3(spAir(vec3(0.0), vec3(0.0, 0.0, 1.0), vec3(0.0, ${y.toFixed(1)}, 5.0), 20.0) * 0.2)`)[0];
    expect(air(1)).toBeGreaterThan(air(2) * 1.6);
    expect(run("vec3(spShade(vec3(0.0), vec3(0.0, 1.0, 0.0), vec3(0.0, 3.0, 0.0), 1.0, 0.1))")[0]).toBe(0);
    expect(run("vec3(spShade(vec3(0.0), vec3(0.0, 1.0, 0.0), vec3(3.0, 3.0, 0.0), 1.0, 0.1))")[0]).toBe(1);
    expect(run("vec3(spShade(vec3(0.0), vec3(0.0, 1.0, 0.0), vec3(0.0, -3.0, 0.0), 1.0, 0.1))")[0]).toBe(1);
  });
});

describe("the four places", () => {
  it("are composer forms, valid programs, lit in linear light by the song's own colours", () => {
    for (const form of SPATIAL_FORM_IDS) {
      expect(FORM_IDS as readonly string[]).toContain(form);
      for (const lyrics of [true, false])
        for (let layout = 0; layout < 4; layout++) {
          const p = composeSceneProgram({ seed: 11 + layout, forms: [form], sections, layout, lyrics });
          const v = validateProgram(p.source);
          expect(v.ok, `${form}: ${v.ok ? "" : v.errors.join("; ")}`).toBe(true);
          const code = p.source.replace(/\/\/.*$/gm, "");
          for (const w of ["spRay(", "spShow(", "wordsMask(", "inkOf(", "uPri", "uAcc"]) expect(code, `${form} ${w}`).toContain(w);
          expect(code).not.toMatch(/mix\([^;]*vec3\(1\.0\)/);
        }
    }
    expect(isSpatialForm("orbits")).toBe(false);
  });

  it("give way under the line on screen", () => {
    for (const form of SPATIAL_FORM_IDS) {
      const p = composeSceneProgram({ seed: 5, forms: [form], sections });
      const chorus = p.sections[4];
      const base: Uniforms = { ...U, uMode: chorus.mode, uParams: chorus.params as [number, number, number, number], uSection: 4, uSectionKind: 3, uSongProgress: 0.9 };
      const box: [number, number, number, number] = [0.55, 0.3, 0.85, 0.7];
      const light = (amt: number) => {
        const c = compileForCpu(p.source, { ...base, uTypeBox: box, uTypeAmt: amt });
        let sum = 0;
        for (let j = 0; j < 6; j++) for (let i = 0; i < 8; i++) {
          const [r, g, b] = c.scene([(box[0] + ((i + 0.5) / 8) * 0.3) * 320, (box[1] + ((j + 0.5) / 6) * 0.4) * 180]).color;
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        return sum / 48;
      };
      expect(light(1), form).toBeLessThan(Math.max(0.12, light(0) * 0.5));
    }
  });
});

describe("asking for depth", () => {
  it("reads 立體 / 3D / 空間感 as places and 平面 / 不要立體 as none", () => {
    for (const t of ["要有立體空間感", "想要 3D 的感覺", "更有縱深", "３Ｄ一點"]) expect(depthWish(t), t).toBe("spatial");
    for (const t of ["平面一點", "不要那麼立體", "別用 3D"]) expect(depthWish(t), t).toBe("flat");
    for (const t of ["更安靜、留白更多", "", null, undefined]) expect(depthWish(t)).toBeNull();
  });

  it("keeps the draw inside or outside the places, whatever the genre's set", () => {
    const weights = Object.fromEntries(FORM_IDS.map((f) => [f, 1])) as Record<FormId, number>;
    const spatial = spatialChoice("立體空間", weights, ["horizon", "strata"]);
    expect(Object.keys(spatial.weights).sort()).toEqual([...SPATIAL_FORM_IDS].sort());
    expect(spatial.fit.every(isSpatialForm)).toBe(true);
    const flat = spatialChoice("平面就好", weights, ["hall", "horizon"]);
    expect(flat.fit).toEqual(["horizon"]);
    expect(Object.keys(flat.weights).some(isSpatialForm)).toBe(false);
    expect(spatialChoice("更安靜", weights, ["hall"])).toEqual({ weights, fit: ["hall"] });
    for (let salt = 0; salt < 8; salt++) expect(isSpatialForm(composeSceneProgram({ seed: 77, forms: ["horizon"], ...spatial, salt, sections }).recipe!.split("/")[0])).toBe(true);
  });

  it("a redraw never comes back with the form the song wears, even when the library's rotation changed in between", () => {
    const input = auditInput(AUDIT_SONGS.find((x) => x.key === "demo")!);
    let plan = offlineDesign(input);
    const form = () => plan.sceneProgram!.recipe!.split("/")[0];
    for (const recentForms of [[], ["hall", "gate"], ["blocks", "spheres", "hall"], ["gate"], ["spheres", "spheres"], ["blocks"]]) {
      const req = { ...input, recentForms, instruction: "要有立體空間感" };
      const worn = form();
      plan = { ...plan, sceneProgram: offlineSceneProgram(req, plan, redrawSalt(req, plan, composerSalt(plan.sceneProgram) + 1)) };
      expect(isSpatialForm(form())).toBe(true);
      expect(form()).not.toBe(worn);
    }
  });
});
