// 場地模擬: the camera maths, the hall's numbers (怡仁堂 against its published plan), the screen's
// rectangle, the views and what the geometry builder returns.

import { describe, expect, it } from "vitest";
import { aim, direction, elementMatrix, lookAlong, multiply, perspective, project, type Vec3 } from "./mat4";
import { BEAM_FLOATS, STEP_TREAD, VERTEX_FLOATS, buildVenue, eyeAt, fixturesOf, floorAt, rowZ, screenRect, seatCount, seatsOf, srgb, venueViews, viewing } from "./model";
import type { VenueSetup } from "./types";
import { DEFAULT_VENUE, venueById } from "./venues";
import { YIREN_HALL } from "./yiren-hall";

const setup: VenueSetup = { screenKind: "projection", screenWidth: YIREN_HALL.screen.width, screenBottom: YIREN_HALL.screen.bottom, houseLight: 0.1, stageLight: 0.5, band: true, audience: true };
const DEG = Math.PI / 180;

/** Apply a CSS matrix3d() string to an element point (x, y, 0, 1) and divide by w. */
function applyCss(matrix: string, x: number, y: number): [number, number] {
  const m = matrix.slice(9, -1).split(",").map(Number);
  const w = m[3] * x + m[7] * y + m[15];
  return [(m[0] * x + m[4] * y + m[12]) / w, (m[1] * x + m[5] * y + m[13]) / w];
}

describe("camera maths", () => {
  it("looks where it is aimed", () => {
    const eye: Vec3 = [2, 1.5, 10];
    const target: Vec3 = [0, 3, -4];
    const a = aim(eye, target);
    const viewProj = multiply(perspective(50 * DEG, 16 / 9, 0.1, 100), lookAlong(eye, direction(a.yaw, a.pitch)));
    const [x, y, , w] = project(viewProj, target);
    expect(x / w).toBeCloseTo(0, 5);
    expect(y / w).toBeCloseTo(0, 5);
    expect(w).toBeGreaterThan(0);
    // something to the right of the target lands right of centre, something above it lands above
    expect(project(viewProj, [1, 3, -4])[0]).toBeGreaterThan(0);
    expect(project(viewProj, [0, 4, -4])[1]).toBeGreaterThan(0);
  });

  it("lays an element's four corners exactly on the rectangle's projected corners", () => {
    const eye: Vec3 = [6, 2.4, 11];
    const a = aim(eye, [0, 2.5, -4]);
    const [vw, vh] = [1100, 900];
    const viewProj = multiply(perspective(55 * DEG, vw / vh, 0.1, 100), lookAlong(eye, direction(a.yaw + 0.1, a.pitch - 0.05)));
    const origin: Vec3 = [-2.7, 4.2, -4.3];
    const right: Vec3 = [5.4, 0, 0];
    const down: Vec3 = [0, -3.04, 0];
    const css = elementMatrix(viewProj, vw, vh, origin, right, down, 1024, 576)!;
    expect(css.startsWith("matrix3d(")).toBe(true);
    const corners: Array<[number, number, Vec3]> = [
      [0, 0, origin],
      [1024, 0, [origin[0] + right[0], origin[1], origin[2]]],
      [0, 576, [origin[0], origin[1] + down[1], origin[2]]],
      [1024, 576, [origin[0] + right[0], origin[1] + down[1], origin[2]]],
      [512, 288, [0, origin[1] + down[1] / 2, origin[2]]],
    ];
    for (const [ex, ey, world] of corners) {
      const [cx, cy, , cw] = project(viewProj, world);
      const [px, py] = applyCss(css, ex, ey);
      expect(px).toBeCloseTo(((cx / cw) * 0.5 + 0.5) * vw, 1);
      expect(py).toBeCloseTo((1 - ((cy / cw) * 0.5 + 0.5)) * vh, 1);
    }
  });

  it("gives no matrix when the rectangle is behind the camera", () => {
    const viewProj = multiply(perspective(50 * DEG, 1.5, 0.1, 100), lookAlong([0, 1.6, -1], direction(0, 0)));
    // the camera stands upstage of this rectangle and looks away from it
    expect(elementMatrix(viewProj, 800, 600, [-2, 3, 2], [4, 0, 0], [0, -2, 0], 1024, 576)).toBeNull();
  });
});

describe("怡仁堂 against its published plan", () => {
  it("has the 288 seats of the drawing: 87 on the left, 121 in the middle, 80 on the right", () => {
    const seats = seatsOf(YIREN_HALL.seating);
    expect(seatCount(YIREN_HALL)).toBe(288);
    expect([0, 1, 2].map((b) => seats.filter((q) => q.block === b).length)).toEqual([87, 121, 80]);
    // the middle block's front row is one seat wider; the right block has no front row of its own
    expect(seats.filter((q) => q.block === 1 && q.row === 0)).toHaveLength(13);
    expect(seats.filter((q) => q.block === 0 && q.row === -1)).toHaveLength(7);
    expect(Math.min(...seats.filter((q) => q.block === 2).map((q) => q.row))).toBe(0);
  });

  it("keeps every seat inside the hall, clear of the forestage and of the control desk", () => {
    const { hall, stage, desk } = YIREN_HALL;
    for (const q of seatsOf(YIREN_HALL.seating)) {
      expect(Math.abs(q.x)).toBeLessThan(hall.width / 2 - 0.3);
      // in front of the forestage's straight edge there is a metre of floor; the side blocks begin beside its rounded corners
      if (Math.abs(q.x) < stage.apronWidth / 2) expect(q.z - 0.5).toBeGreaterThan(stage.apron + 0.9);
      expect(q.z).toBeGreaterThan(stage.apron);
      const corner = Math.hypot(Math.max(0, Math.abs(q.x) - stage.apronWidth / 2), q.z - 0.5 - 0.08);
      expect(corner).toBeGreaterThan(stage.apron - 0.08 + stage.steps * STEP_TREAD);
      expect(q.z).toBeLessThan(hall.depth - 1);
      const atDesk = Math.abs(q.x) < desk.width / 2 && q.z > desk.z - desk.depth / 2 - 0.1;
      expect(atDesk).toBe(false);
    }
  });

  it("no two seats overlap, the turned side blocks included", () => {
    const seats = seatsOf(YIREN_HALL.seating);
    let nearest = Infinity;
    for (let i = 0; i < seats.length; i++) for (let j = i + 1; j < seats.length; j++) nearest = Math.min(nearest, Math.hypot(seats[i].x - seats[j].x, seats[i].z - seats[j].z));
    expect(nearest).toBeGreaterThan(YIREN_HALL.seating.seatWidth - 0.02);
  });

  it("the stage's plan dimensions are the drawing's", () => {
    const { stage } = YIREN_HALL;
    expect(stage.width).toBe(11.0);
    expect(stage.apronWidth).toBe(7.25);
    // 842 on the centre line: the upstage line to the forestage's front edge, through the wall's thickness
    expect(stage.depth + stage.apron).toBeGreaterThan(7.8);
    expect(stage.depth + stage.apron).toBeLessThan(8.5);
  });

  it("the house screen is 270 inches at 4:3, and every fact says whether it is sourced", () => {
    const surface = YIREN_HALL.screen.surface!;
    expect(Math.hypot(surface.width, surface.height) / 0.0254).toBeCloseTo(270, 5);
    expect(surface.width / surface.height).toBeCloseTo(4 / 3, 6);
    for (const f of YIREN_HALL.facts) expect(f.estimated ? f.source === undefined : f.source?.url.startsWith("https://www.active.ntu.edu.tw")).toBe(true);
    // nothing published gives a height: every height in the list is marked as an estimate
    for (const f of YIREN_HALL.facts.filter((f) => /高|升高/.test(f.label))) expect(f.estimated).toBe(true);
    expect(YIREN_HALL.caveat).toContain("估");
    expect(venueById("nope")).toBe(DEFAULT_VENUE);
  });
});

describe("the floor and the seats on it", () => {
  const s = YIREN_HALL.seating;
  it("is flat under the front row, rises one step per row and stays level behind the last", () => {
    expect(floorAt(s, 1)).toBe(0);
    expect(floorAt(s, rowZ(s, 0))).toBe(0);
    expect(floorAt(s, rowZ(s, -1))).toBe(0);
    for (let row = 1; row <= s.lastRow; row++) expect(floorAt(s, rowZ(s, row))).toBeCloseTo(row * s.rise, 9);
    expect(floorAt(s, YIREN_HALL.hall.depth)).toBeCloseTo(s.lastRow * s.rise, 9);
    // feet in front of the seat line stand on the same step as the seat
    expect(floorAt(s, rowZ(s, 4) - 0.5)).toBeCloseTo(4 * s.rise, 9);
  });

  it("every seat stands on the floor under it", () => {
    for (const q of seatsOf(s)) expect(q.y).toBe(floorAt(s, q.z));
  });
});

describe("the picture on the screen", () => {
  it("a 16:9 picture on the 4:3 house screen is the screen's width, centred, with the fabric showing above and below", () => {
    const r = screenRect(YIREN_HALL, setup, 16 / 9);
    const surface = YIREN_HALL.screen.surface!;
    expect(r.width).toBeCloseTo(surface.width, 9);
    expect(r.height).toBeCloseTo(surface.width / (16 / 9), 9);
    expect(r.fabric).not.toBeNull();
    const top = r.origin[1];
    const bottom = top - r.height;
    expect(bottom - r.fabric!.y0).toBeCloseTo(r.fabric!.y1 - top, 9);
    expect(bottom - r.fabric!.y0).toBeGreaterThan(0.4);
    // the XGA projector gives it 1024 pixels across
    expect(r.pixels).toBe(1024);
    expect(r.center[2]).toBe(-YIREN_HALL.screen.setback);
  });

  it("a picture never spills off the fabric: a tall one is fitted by height, a wide request is held to the fabric", () => {
    const tall = screenRect(YIREN_HALL, setup, 9 / 16);
    const surface = YIREN_HALL.screen.surface!;
    expect(tall.height).toBeCloseTo(surface.height, 9);
    expect(tall.pixels).toBeLessThan(1024);
    const wide = screenRect(YIREN_HALL, { ...setup, screenWidth: 20 }, 16 / 9);
    expect(wide.width).toBeCloseTo(surface.width, 9);
  });

  it("an LED wall is the picture itself, at the size asked for", () => {
    const r = screenRect(YIREN_HALL, { ...setup, screenKind: "led", screenWidth: 8, screenBottom: 0.3 }, 16 / 9);
    expect(r.fabric).toBeNull();
    expect(r.pixels).toBeNull();
    expect(r.width).toBe(8);
    expect(r.origin[1] - r.height).toBeCloseTo(YIREN_HALL.stage.height + 0.3, 9);
  });

  it("grades the view by distance in picture heights", () => {
    const at = (z: number) => viewing(YIREN_HALL, setup, 16 / 9, [0, 2.5, z]);
    const h = at(0).pictureHeight;
    const z = -YIREN_HALL.screen.setback;
    expect(at(z + h * 3.9).grade).toBe("detail");
    expect(at(z + h * 5.9).grade).toBe("text");
    expect(at(z + h * 7.9).grade).toBe("large");
    expect(at(z + h * 9).grade).toBe("far");
    // 20 minutes of arc: about 5.8 mm of letter per metre of distance
    expect(at(z + 10).minLetter / at(z + 10).distance).toBeCloseTo(0.00582, 4);
  });
});

describe("the places to look from", () => {
  const views = venueViews(YIREN_HALL);
  it("offers seats through the house, the desk, the stage and an overview, all inside the hall", () => {
    expect(views.map((v) => v.id)).toEqual(["middle", "front", "back", "side", "booth", "stage", "overview"]);
    const { hall, stage } = YIREN_HALL;
    for (const v of views) {
      expect(Math.abs(v.eye[0])).toBeLessThan(hall.width / 2);
      expect(v.eye[1]).toBeGreaterThan(1);
      expect(v.eye[1]).toBeLessThan(hall.height);
      expect(v.eye[2]).toBeGreaterThan(-stage.depth);
      expect(v.eye[2]).toBeLessThan(hall.depth);
    }
    const z = (id: string) => views.find((v) => v.id === id)!.eye[2];
    expect(z("front")).toBeLessThan(z("middle"));
    expect(z("middle")).toBeLessThan(z("back"));
    expect(z("back")).toBeLessThan(z("booth"));
    // the back row sits higher than the front row
    expect(views.find((v) => v.id === "back")!.eye[1]).toBeGreaterThan(views.find((v) => v.id === "front")!.eye[1] + 1);
  });

  it("a click on the plan sits in the nearest seat, stands in an aisle, and stands on the stage in front of the screen", () => {
    const seat = seatsOf(YIREN_HALL.seating).find((q) => q.block === 1 && q.row === 5)!;
    const seated = eyeAt(YIREN_HALL, seat.x + 0.1, seat.z + 0.2);
    expect(seated[0]).toBeCloseTo(seat.x, 9);
    expect(seated[1]).toBeCloseTo(seat.y + 1.2, 9);
    // the rear cross aisle: standing, on the top step
    const aisle = eyeAt(YIREN_HALL, 8, YIREN_HALL.hall.depth - 0.6);
    expect(aisle[1]).toBeCloseTo(floorAt(YIREN_HALL.seating, aisle[2]) + 1.6, 9);
    const onStage = eyeAt(YIREN_HALL, 0, -30);
    expect(onStage[1]).toBeCloseTo(YIREN_HALL.stage.height + 1.6, 9);
    expect(onStage[2]).toBeGreaterThan(-YIREN_HALL.screen.setback);
    // outside the walls is brought inside
    expect(Math.abs(eyeAt(YIREN_HALL, 99, 10)[0])).toBeLessThan(YIREN_HALL.hall.width / 2);
  });
});

describe("the hall as triangles", () => {
  it("builds whole triangles of finite numbers, and the picture's quad is the screen's rectangle", () => {
    const mesh = buildVenue(YIREN_HALL, setup, 16 / 9);
    expect(mesh.vertices.length % (VERTEX_FLOATS * 3)).toBe(0);
    expect(mesh.beams.length % (BEAM_FLOATS * 3)).toBe(0);
    expect(mesh.vertices.length).toBeGreaterThan(20000);
    expect(mesh.vertices.every(Number.isFinite)).toBe(true);
    expect(mesh.beams.every(Number.isFinite)).toBe(true);
    const r = screenRect(YIREN_HALL, setup, 16 / 9);
    const xs = [0, 3, 6, 9, 12, 15].map((i) => mesh.screen[i]);
    const ys = [1, 4, 7, 10, 13, 16].map((i) => mesh.screen[i]);
    expect(Math.min(...xs)).toBeCloseTo(-r.width / 2, 5);
    expect(Math.max(...xs)).toBeCloseTo(r.width / 2, 5);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(r.height, 5);
    // every normal is a unit vector
    for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) expect(Math.hypot(mesh.vertices[i + 3], mesh.vertices[i + 4], mesh.vertices[i + 5])).toBeCloseTo(1, 4);
  });

  it("stays inside the building", () => {
    const { hall, stage } = YIREN_HALL;
    const mesh = buildVenue(YIREN_HALL, setup, 16 / 9);
    for (let i = 0; i < mesh.vertices.length; i += VERTEX_FLOATS) {
      expect(Math.abs(mesh.vertices[i])).toBeLessThanOrEqual(hall.width / 2 + 1e-4);
      expect(mesh.vertices[i + 1]).toBeGreaterThanOrEqual(-1e-6);
      // the stage house behind the front wall is a little taller than the hall
      expect(mesh.vertices[i + 1]).toBeLessThanOrEqual(hall.height + (mesh.vertices[i + 2] <= 0 ? 0.1 : 1e-4));
      expect(mesh.vertices[i + 2]).toBeGreaterThanOrEqual(-stage.depth - 0.31);
      expect(mesh.vertices[i + 2]).toBeLessThanOrEqual(hall.depth + 1e-4);
    }
  });

  it("the band, the audience and the viewer's own seat change what is built", () => {
    const count = (s: VenueSetup, viewer?: Vec3) => buildVenue(YIREN_HALL, s, 16 / 9, viewer).vertices.length;
    const full = count(setup);
    expect(count({ ...setup, band: false })).toBeLessThan(full);
    expect(count({ ...setup, audience: false })).toBeLessThan(count({ ...setup, band: false }));
    // sitting in an occupied seat removes exactly that sitter (two boxes)
    const middle = venueViews(YIREN_HALL)[0].eye;
    const diff = full - count(setup, middle);
    expect([0, 2 * 36 * VERTEX_FLOATS]).toContain(diff);
    // deterministic
    expect(count(setup)).toBe(full);
  });

  it("an LED wall has no fabric and no projector; lights hang inside the opening and aim down at the stage", () => {
    const led = buildVenue(YIREN_HALL, { ...setup, screenKind: "led", screenWidth: 7 }, 16 / 9);
    expect(led.screen[3] - led.screen[0]).toBeCloseTo(7, 5);
    const fixtures = fixturesOf(YIREN_HALL);
    expect(fixtures.length).toBeLessThanOrEqual(8);
    for (const f of fixtures) {
      expect(Math.abs(f.position[0])).toBeLessThan(YIREN_HALL.stage.openingWidth / 2);
      expect(f.position[1]).toBeLessThan(YIREN_HALL.stage.height + YIREN_HALL.stage.openingHeight);
      expect(f.target[1]).toBe(YIREN_HALL.stage.height);
      expect(f.position[2]).toBeLessThan(0);
    }
    expect(srgb("#ffffff")).toEqual([1, 1, 1]);
    expect(srgb("#000000")).toEqual([0, 0, 0]);
  });
});
