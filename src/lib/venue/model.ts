// 場地模擬: the hall as triangles, and the places to look from. Pure (no DOM, no WebGL): the page's
// renderer uploads what this returns.
//
// Everything is boxes, prisms and quads with a flat colour per face; the renderer lights them.
// Colours are linear RGB here (specs give sRGB hex). Frame of reference: src/lib/venue/types.ts.

import type { Seating, VenueSetup, VenueSpec, VenueView } from "./types";

type V3 = readonly [number, number, number];
type RGB = readonly [number, number, number];

/** position (3), normal (3), colour (3), emission (1) */
export const VERTEX_FLOATS = 10;
/** position (3), radial normal (3), tone (3), along (1): a beam's cone */
export const BEAM_FLOATS = 10;

export function srgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1], 16) : 0x808080;
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
}

class Builder {
  readonly data: number[] = [];
  /** a turn about the vertical axis and a shift, applied to everything added while set */
  private frame: { x: number; z: number; cos: number; sin: number } | null = null;

  /** Build `fn`'s parts in a local frame at (x, z), turned by `yaw` (see SeatBlock.yaw). */
  at(x: number, z: number, yaw: number, fn: () => void) {
    this.frame = { x, z, cos: Math.cos(yaw), sin: Math.sin(yaw) };
    fn();
    this.frame = null;
  }
  private place(p: V3): V3 {
    const f = this.frame;
    return f ? [f.x + p[0] * f.cos + p[2] * f.sin, p[1], f.z - p[0] * f.sin + p[2] * f.cos] : p;
  }
  tri(a0: V3, b0: V3, c0: V3, color: RGB, emit = 0) {
    const a = this.place(a0);
    const b = this.place(b0);
    const c = this.place(c0);
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    for (const p of [a, b, c]) this.data.push(p[0], p[1], p[2], nx, ny, nz, color[0], color[1], color[2], emit);
  }
  quad(a: V3, b: V3, c: V3, d: V3, color: RGB, emit = 0) {
    this.tri(a, b, c, color, emit);
    this.tri(a, c, d, color, emit);
  }
  /** An axis-aligned box (in the current frame); `skip` leaves faces out ("x-", "y+", …). */
  box(min: V3, max: V3, color: RGB, emit = 0, skip = "") {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    if (!skip.includes("z+")) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, emit);
    if (!skip.includes("z-")) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, emit);
    if (!skip.includes("x+")) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, emit);
    if (!skip.includes("x-")) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, emit);
    if (!skip.includes("y+")) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, emit);
    if (!skip.includes("y-")) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, emit);
  }
  /** A convex outline in plan (x, z), counter-clockwise seen from above, from y0 up to y1: its top and its sides. */
  prism(outline: ReadonlyArray<readonly [number, number]>, y0: number, y1: number, top: RGB, side: RGB) {
    const n = outline.length;
    for (let i = 1; i < n - 1; i++) this.tri([outline[0][0], y1, outline[0][1]], [outline[i][0], y1, outline[i][1]], [outline[i + 1][0], y1, outline[i + 1][1]], top);
    for (let i = 0; i < n; i++) {
      const a = outline[i];
      const c = outline[(i + 1) % n];
      this.quad([a[0], y0, a[1]], [c[0], y0, c[1]], [c[0], y1, c[1]], [a[0], y1, a[1]], side);
    }
  }
}

const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/** Deterministic 0..1 from two integers (which seats are taken, small variations). */
export function hash2(a: number, b: number): number {
  let h = (Math.imul(a + 374761393, 668265263) ^ Math.imul(b + 1274126177, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** the going of each step around the forestage */
export const STEP_TREAD = 0.3;
/** The seat backs stand this far behind a row's seat line; the row's step begins there. */
const TREAD_BACK = 0.12;
const EYE_SEATED = 1.2;
const EYE_STANDING = 1.6;
/** a sitter's eyes are this far in front of the seat line */
const HEAD_FORWARD = 0.12;

/** The seat line of row `row` of the hall's row grid. */
export function rowZ(seating: Seating, row: number): number {
  return seating.firstRow + row * seating.pitch;
}

/** The audience floor's level at depth z: flat at the front, one step per row, flat again behind the last row. */
export function floorAt(seating: Seating, z: number): number {
  const row = Math.floor((z - seating.firstRow - TREAD_BACK) / seating.pitch) + 1;
  const steps = Math.max(0, Math.min(row, seating.lastRow) - seating.flatRows + 1);
  return steps * seating.rise;
}

export interface Seat {
  x: number;
  y: number;
  z: number;
  /** the row of the hall's grid */
  row: number;
  /** which block, in the spec's order */
  block: number;
  yaw: number;
}

/** Every seat: where its sitter is, at floor level. */
export function seatsOf(seating: Seating): Seat[] {
  const out: Seat[] = [];
  seating.blocks.forEach((block, b) => {
    const yaw = block.yaw ?? 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const z0 = rowZ(seating, block.startRow);
    for (let r = 0; r < block.rows; r++) {
      const n = r === 0 && block.frontSeats ? block.frontSeats : block.seats;
      for (let i = 0; i < n; i++) {
        // each row is turned toward the stage; the rows themselves stack straight back, so the aisles stay straight
        const lx = (i + 0.5 - n / 2) * seating.seatWidth + (r === 0 ? (block.frontShift ?? 0) : 0);
        const x = block.center + lx * cos;
        const z = z0 + r * seating.pitch - lx * sin;
        out.push({ x, y: floorAt(seating, z), z, row: block.startRow + r, block: b, yaw });
      }
    }
  });
  return out;
}

export function seatCount(spec: VenueSpec): number {
  return seatsOf(spec.seating).length;
}

/**
 * The picture's rectangle in the hall (its top-left corner and its edges, for the element laid on
 * it), and a projection screen's own fabric around it. A projected picture sits in the middle of the
 * fabric; an LED wall is the picture.
 */
export function screenRect(spec: VenueSpec, setup: Pick<VenueSetup, "screenWidth" | "screenBottom" | "screenKind">, aspect: number) {
  const fabric = setup.screenKind === "projection" ? spec.screen.surface : undefined;
  const width = fabric ? Math.min(setup.screenWidth, fabric.width, fabric.height * aspect) : setup.screenWidth;
  const height = width / aspect;
  const base = spec.stage.height + setup.screenBottom;
  const bottom = fabric ? base + (fabric.height - height) / 2 : base;
  const z = -spec.screen.setback;
  return {
    width,
    height,
    origin: [-width / 2, bottom + height, z] as V3,
    right: [width, 0, 0] as V3,
    down: [0, -height, 0] as V3,
    center: [0, bottom + height / 2, z] as V3,
    fabric: fabric ? { x0: -fabric.width / 2, x1: fabric.width / 2, y0: base, y1: base + fabric.height } : null,
    /** how many of the projector's pixels the picture is wide (null for an LED wall, or an unknown projector) */
    pixels: fabric && spec.screen.pixelsWide ? Math.round((width / fabric.width) * spec.screen.pixelsWide) : null,
  };
}

/** The places to look from: seats through the house, the control desk, the stage itself, an overview. */
export function venueViews(spec: VenueSpec): VenueView[] {
  const s = spec.seating;
  const seats = seatsOf(s);
  const eyeOf = (seat: Seat): [number, number, number] => [seat.x, seat.y + EYE_SEATED, seat.z - HEAD_FORWARD];
  // the seat of a row nearest to x
  const pick = (row: number, x: number): Seat => {
    const inRow = seats.filter((q) => q.row === row);
    const from = inRow.length ? inRow : seats;
    return from.reduce((best, q) => (Math.abs(q.x - x) < Math.abs(best.x - x) ? q : best), from[0]);
  };
  const mid = Math.round(s.lastRow / 2);
  const widest = Math.max(...seats.map((q) => q.x));
  const deskFloor = floorAt(s, spec.desk.z);
  return [
    { id: "middle", label: "中段中央", eye: eyeOf(pick(mid, 0)), fov: 52 },
    { id: "front", label: "第一排", eye: eyeOf(pick(0, 0)), fov: 66 },
    { id: "back", label: "最後一排", eye: eyeOf(pick(s.lastRow, 0)), fov: 44 },
    { id: "side", label: "側邊座位", eye: eyeOf(pick(Math.round(s.lastRow / 3), widest)), fov: 58 },
    { id: "booth", label: "音控台", eye: [0, deskFloor + EYE_STANDING, spec.desk.z + spec.desk.depth / 2 + 0.35], fov: 42 },
    { id: "stage", label: "舞台上（樂手看觀眾）", eye: [0, spec.stage.height + EYE_STANDING, -0.4], target: [0, floorAt(s, rowZ(s, mid)) + 1, rowZ(s, mid)], fov: 72 },
    { id: "overview", label: "俯瞰全場", eye: [spec.hall.width * 0.36, spec.hall.height - 0.5, spec.hall.depth - 0.9], target: [0, spec.stage.height + 1.4, 0], fov: 62 },
  ];
}

/** The eye of someone at floor position (x, z): seated in the nearest seat when there is one, else standing there. */
export function eyeAt(spec: VenueSpec, x: number, z: number): [number, number, number] {
  const s = spec.seating;
  const half = spec.hall.width / 2 - 0.4;
  const cx = Math.max(-half, Math.min(half, x));
  if (z <= spec.stage.apron) {
    const reach = (z > 0 ? spec.stage.apronWidth : spec.stage.width) / 2 - 0.3;
    return [Math.max(-reach, Math.min(reach, cx)), spec.stage.height + EYE_STANDING, Math.max(-spec.screen.setback + 0.6, Math.min(spec.stage.apron - 0.3, z))];
  }
  let best: Seat | null = null;
  let bestD = 0.75;
  for (const seat of seatsOf(s)) {
    const d = Math.hypot(seat.x - cx, seat.z - z);
    if (d < bestD) {
      best = seat;
      bestD = d;
    }
  }
  if (best) return [best.x, best.y + EYE_SEATED, best.z - HEAD_FORWARD];
  const cz = Math.max(spec.stage.apron + 0.4, Math.min(spec.hall.depth - 0.5, z));
  return [cx, floorAt(s, cz) + EYE_STANDING, cz];
}

/**
 * How the picture reads from `eye`: the distance to its middle, and that distance in picture
 * heights. AV practice's rule of thumb (the 4 / 6 / 8 rule): up to 4 heights fine detail reads, up
 * to 6 ordinary text, up to 8 only large type. `minLetter` is the letter height that subtends 20
 * minutes of arc, the size ergonomics standards give for comfortable reading.
 */
export function viewing(spec: VenueSpec, setup: Pick<VenueSetup, "screenWidth" | "screenBottom" | "screenKind">, aspect: number, eye: V3) {
  const rect = screenRect(spec, setup, aspect);
  const distance = Math.hypot(eye[0] - rect.center[0], eye[1] - rect.center[1], eye[2] - rect.center[2]);
  const heights = distance / rect.height;
  const grade: "detail" | "text" | "large" | "far" = heights <= 4 ? "detail" : heights <= 6 ? "text" : heights <= 8 ? "large" : "far";
  const minLetter = distance * Math.tan((20 / 60) * (Math.PI / 180));
  return { distance, heights, grade, minLetter, pictureHeight: rect.height };
}

export interface Fixture {
  position: V3;
  target: V3;
  /** which of the stage's two colours it carries (0 = primary, 1 = accent) */
  tone: 0 | 1;
  /** cone half-angle in radians */
  spread: number;
}

/** The stage wash: two pipes behind the top of the opening, aimed down at the band. */
export function fixturesOf(spec: VenueSpec): Fixture[] {
  const { stage } = spec;
  const top = stage.height + stage.openingHeight - 0.45;
  const span = stage.openingWidth * 0.4;
  const out: Fixture[] = [];
  const bars: Array<{ z: number; aim: number; n: number }> = [
    { z: -0.7, aim: stage.apron * 0.45, n: 4 },
    { z: -Math.min(2.2, stage.depth * 0.45), aim: -Math.min(1.9, stage.depth * 0.4), n: 3 },
  ];
  bars.forEach((bar, b) => {
    for (let i = 0; i < bar.n; i++) {
      const u = bar.n === 1 ? 0 : (i / (bar.n - 1)) * 2 - 1;
      out.push({ position: [u * span, top, bar.z], target: [u * span * 0.72, stage.height, bar.aim], tone: ((i + b) % 2) as 0 | 1, spread: 0.3 });
    }
  });
  return out;
}

/**
 * The forestage's outline in plan: straight at the front, a quarter round at each corner. `grow`
 * widens the rounds only (the steps run around the corners; the straight front has none).
 */
function apronOutline(spec: VenueSpec, grow: number): Array<[number, number]> {
  const { stage } = spec;
  const front = stage.apronWidth / 2;
  const r = Math.max(0.2, stage.apron - 0.08);
  const out: Array<[number, number]> = [];
  const cz = stage.apron - r;
  const STEPS = 8;
  out.push([front + r + grow, 0]);
  for (let i = 0; i <= STEPS; i++) {
    const a = (i / STEPS) * (Math.PI / 2);
    out.push([front + Math.cos(a) * (r + grow), Math.min(stage.apron, cz + Math.sin(a) * (r + grow))]);
  }
  for (let i = STEPS; i >= 0; i--) {
    const a = (i / STEPS) * (Math.PI / 2);
    out.push([-front - Math.cos(a) * (r + grow), Math.min(stage.apron, cz + Math.sin(a) * (r + grow))]);
  }
  out.push([-front - r - grow, 0]);
  return out;
}

function seating(b: Builder, spec: VenueSpec, setup: VenueSetup, viewer?: V3) {
  const s = spec.seating;
  const seat = srgb(spec.colors.seat);
  const back = srgb(spec.colors.seatBack);
  const w = s.seatWidth / 2 - 0.03;
  seatsOf(s).forEach((q, index) => {
    const mine = !!viewer && Math.hypot(viewer[0] - q.x, viewer[2] + HEAD_FORWARD - q.z) < 0.4 && Math.abs(viewer[1] - q.y - EYE_SEATED) < 0.5;
    b.at(q.x, q.z, q.yaw, () => {
      // the cushion, the upholstered front of the back, and the plywood shell behind it
      b.box([-w, q.y + 0.4, -0.44], [w, q.y + 0.47, 0.02], seat);
      b.box([-w, q.y + 0.47, 0.02], [w, q.y + 0.98, 0.07], seat, 0, "z+");
      b.box([-w, q.y + 0.12, 0.07], [w, q.y + 0.98, 0.1], back);
      b.box([-w - 0.03, q.y + 0.2, -0.4], [-w, q.y + 0.62, 0.08], mul(back, 0.8));
      if (!setup.audience || mine || hash2(index, q.row + 40) > 0.8) return;
      const tone = 0.03 + hash2(index + 7, q.row) * 0.06;
      const body: RGB = [tone * (0.8 + hash2(index, q.row + 3) * 0.5), tone, tone * (0.8 + hash2(index + 5, q.row) * 0.6)];
      const lean = (hash2(index + 11, q.row) - 0.5) * 0.06;
      b.box([-0.21 + lean, q.y + 0.47, -0.22], [0.21 + lean, q.y + 1.0, -0.02], body);
      const head = 1.01 + hash2(index + 13, q.row) * 0.07;
      b.box([-0.09 + lean, q.y + head, -0.22], [0.09 + lean, q.y + head + 0.22, -0.03], mul(body, 1.6));
    });
  });
}

function person(b: Builder, x: number, y: number, z: number, opts: { seated?: boolean; tall?: number } = {}) {
  const c: RGB = [0.02, 0.02, 0.024];
  const h = opts.tall ?? 1.72;
  if (opts.seated) {
    b.box([x - 0.2, y + 0.45, z - 0.15], [x + 0.2, y + 1.05, z + 0.12], c);
    b.box([x - 0.1, y + 1.07, z - 0.1], [x + 0.1, y + 1.31, z + 0.1], c);
    return;
  }
  b.box([x - 0.17, y, z - 0.1], [x - 0.02, y + h * 0.48, z + 0.1], c);
  b.box([x + 0.02, y, z - 0.1], [x + 0.17, y + h * 0.48, z + 0.1], c);
  b.box([x - 0.22, y + h * 0.48, z - 0.12], [x + 0.22, y + h * 0.84, z + 0.12], c);
  b.box([x - 0.1, y + h * 0.86, z - 0.1], [x + 0.1, y + h, z + 0.1], c);
}

/** A five-piece band in a usual layout: drums upstage centre on a riser, the singer on the forestage. */
function band(b: Builder, spec: VenueSpec) {
  const { stage } = spec;
  const y = stage.height;
  const kit: RGB = [0.03, 0.03, 0.035];
  const metal: RGB = [0.12, 0.11, 0.09];
  // drums: a low riser, the player, a kick, two toms, cymbals, in front of the screen
  const dz = -Math.min(spec.screen.setback - 1.9, stage.depth * 0.45);
  b.box([-1.1, y, dz - 0.9], [1.1, y + 0.3, dz + 0.9], [0.015, 0.015, 0.018]);
  person(b, 0, y + 0.3, dz - 0.35, { seated: true });
  b.box([-0.28, y + 0.3, dz + 0.1], [0.28, y + 0.86, dz + 0.55], kit);
  b.box([-0.62, y + 0.75, dz - 0.05], [-0.32, y + 0.98, dz + 0.25], kit);
  b.box([0.32, y + 0.75, dz - 0.05], [0.62, y + 0.98, dz + 0.25], kit);
  b.box([-0.95, y + 1.28, dz - 0.2], [-0.5, y + 1.3, dz + 0.25], metal);
  b.box([0.5, y + 1.36, dz - 0.25], [0.98, y + 1.38, dz + 0.2], metal);
  // the singer and a straight mic stand
  const front = stage.apron > 1 ? stage.apron * 0.45 : -1.2;
  person(b, 0, y, front);
  b.box([-0.015, y, front + 0.42], [0.015, y + 1.45, front + 0.45], metal);
  // guitar (house right) and bass (house left), each in front of an amp
  const gx = Math.min(stage.openingWidth / 2 - 1.6, 3.0);
  person(b, gx, y, front - 0.9, { tall: 1.76 });
  person(b, -gx, y, front - 1.0, { tall: 1.7 });
  b.box([gx - 0.3, y, dz - 0.2], [gx + 0.4, y + 0.95, dz + 0.2], kit);
  b.box([-gx - 0.45, y, dz - 0.25], [-gx + 0.35, y + 1.15, dz + 0.25], kit);
  // keys further out on house left
  const kx = -Math.min(stage.openingWidth / 2 - 0.9, gx + 1.5);
  person(b, kx, y, -1.0, { tall: 1.68 });
  b.box([kx - 0.6, y + 0.88, -0.65], [kx + 0.6, y + 0.98, -0.35], kit);
  // wedges along the forestage's front
  const wz = Math.max(0.2, stage.apron - 0.75);
  for (const x of [-2.2, 0, 2.2]) b.box([x - 0.3, y, wz], [x + 0.3, y + 0.32, wz + 0.4], kit);
}

export interface VenueMesh {
  /** VERTEX_FLOATS per vertex */
  vertices: Float32Array;
  /** BEAM_FLOATS per vertex */
  beams: Float32Array;
  /** the picture's quad: 6 vertices of 3 floats */
  screen: Float32Array;
  fixtures: Fixture[];
}

/** The whole hall as triangles, for a setup and a picture aspect. `viewer`: the eye, whose own seat stays empty. */
export function buildVenue(spec: VenueSpec, setup: VenueSetup, aspect: number, viewer?: V3): VenueMesh {
  const b = new Builder();
  const { hall, stage } = spec;
  const s = spec.seating;
  const hw = hall.width / 2;
  const wall = srgb(spec.colors.wall);
  const frontWall = srgb(spec.colors.front);
  const floor = srgb(spec.colors.floor);
  const ceiling = srgb(spec.colors.ceiling);
  const curtain = srgb(spec.colors.curtain);
  const boards = srgb(spec.colors.stage);
  const black: RGB = [0.006, 0.006, 0.007];
  const rear = floorAt(s, hall.depth);

  // the house floor: flat to the first step, then one step per row, level behind the last row
  const firstRiser = s.firstRow + TREAD_BACK + (s.flatRows - 1) * s.pitch;
  b.quad([-hw, 0, firstRiser], [hw, 0, firstRiser], [hw, 0, 0], [-hw, 0, 0], floor);
  for (let row = s.flatRows; row <= s.lastRow; row++) {
    const z0 = s.firstRow + TREAD_BACK + (row - 1) * s.pitch;
    const z1 = row === s.lastRow ? hall.depth : z0 + s.pitch;
    const y1 = (row - s.flatRows + 1) * s.rise;
    b.box([-hw, y1 - s.rise, z0], [hw, y1, z1], floor, 0, "y- x- x+ z+");
    // a pale nosing on each step, as in the hall
    b.box([-hw, y1 - 0.012, z0 - 0.004], [hw, y1 + 0.002, z0 + 0.04], mul(floor, 1.9), 0, "y- x- x+ z+");
  }

  // side walls with their band of black curtain, back wall with its doors, ceiling
  b.quad([-hw, 0, 0], [-hw, 0, hall.depth], [-hw, hall.height, hall.depth], [-hw, hall.height, 0], wall);
  b.quad([hw, 0, hall.depth], [hw, 0, 0], [hw, hall.height, 0], [hw, hall.height, hall.depth], wall);
  b.quad([hw, 0, hall.depth], [hw, hall.height, hall.depth], [-hw, hall.height, hall.depth], [-hw, 0, hall.depth], mul(wall, 0.85));
  b.quad([-hw, hall.height, 0], [-hw, hall.height, hall.depth], [hw, hall.height, hall.depth], [hw, hall.height, 0], ceiling);
  const bandY = Math.min(hall.height - 2.2, rear + 1.9);
  for (const sx of [-1, 1]) {
    const x0 = sx * (hw - 0.05);
    b.box([Math.min(x0, sx * hw), bandY, 1.2], [Math.max(x0, sx * hw), bandY + 1.0, hall.depth - 0.4], [0.012, 0.012, 0.014]);
    b.box([Math.min(x0, sx * hw), bandY + 1.5, 0.3], [Math.max(x0, sx * hw), hall.height, hall.depth - 0.3], mul(wall, 0.45));
    // the rear doors and the side exits by the stage
    const door: RGB = [0.07, 0.04, 0.025];
    b.box([sx * 4.4 - 0.9, rear, hall.depth - 0.06], [sx * 4.4 + 0.9, rear + 2.2, hall.depth - 0.01], door);
    b.box([Math.min(x0, sx * hw), 0, 1.0], [Math.max(x0, sx * hw), 2.15, 2.6], door);
    b.box([sx * 4.4 - 0.25, rear + 2.3, hall.depth - 0.07], [sx * 4.4 + 0.25, rear + 2.46, hall.depth - 0.02], [0.05, 0.9, 0.25], 1.1);
  }

  // the front wall with the stage opening and its cut-off upper corners
  const ow = Math.min(stage.openingWidth, hall.width) / 2;
  const top = Math.min(hall.height, stage.height + stage.openingHeight);
  b.quad([-hw, 0, 0], [-hw, hall.height, 0], [-ow, hall.height, 0], [-ow, 0, 0], frontWall);
  b.quad([ow, 0, 0], [ow, hall.height, 0], [hw, hall.height, 0], [hw, 0, 0], frontWall);
  if (top < hall.height - 0.01) b.quad([-ow, top, 0], [-ow, hall.height, 0], [ow, hall.height, 0], [ow, top, 0], frontWall);
  const cut = 0.55;
  b.tri([-ow, top - cut, 0.001], [-ow, top, 0.001], [-ow + cut, top, 0.001], frontWall);
  b.tri([ow, top, 0.001], [ow, top - cut, 0.001], [ow - cut, top, 0.001], frontWall);
  // the wall below the boards, either side of the forestage
  b.quad([-ow, 0, 0], [-ow, stage.height, 0], [ow, stage.height, 0], [ow, 0, 0], mul(frontWall, 0.6));

  // the boards behind the wall, the forestage in front of it, and the steps around the forestage
  const sw = Math.max(ow, stage.width / 2);
  const back = -stage.depth;
  b.quad([-sw, stage.height, 0], [sw, stage.height, 0], [sw, stage.height, back], [-sw, stage.height, back], boards);
  if (stage.apron > 0) {
    const riser = stage.height / (stage.steps + 1);
    for (let k = stage.steps; k >= 1; k--) b.prism(apronOutline(spec, k * STEP_TREAD), 0, stage.height - k * riser, boards, mul(boards, 0.55));
    b.prism(apronOutline(spec, 0), 0, stage.height, boards, mul(boards, 0.5));
  }
  // the stage house in black, the upstage curtain and the legs at the sides in the house colour
  const houseTop = top + 0.8;
  b.quad([-sw, stage.height, back - 0.3], [sw, stage.height, back - 0.3], [sw, houseTop, back - 0.3], [-sw, houseTop, back - 0.3], black);
  b.quad([-sw, houseTop, 0], [-sw, houseTop, back - 0.3], [sw, houseTop, back - 0.3], [sw, houseTop, 0], black);
  b.box([-sw, stage.height, back - 0.12], [sw, houseTop, back], mul(curtain, 0.85));
  for (const sx of [-1, 1]) {
    const x = sx * (stage.width / 2 + 0.05);
    b.box([Math.min(x, x + sx * 0.1), stage.height, back], [Math.max(x, x + sx * 0.1), houseTop, -0.35], mul(curtain, 0.7));
    // the main curtain drawn open: a gathered stack just inside the opening
    for (let i = 0; i < 5; i++) {
      const x0 = sx * (ow - 0.14 - i * 0.18);
      const x1 = sx * (ow - 0.02 - i * 0.18);
      b.box([Math.min(x0, x1), stage.height, -0.34 - (i % 2) * 0.07], [Math.max(x0, x1), top, -0.2 - (i % 2) * 0.07], mul(curtain, 0.8 + (i % 2) * 0.35));
    }
  }
  // the valance along the top of the opening
  for (let i = 0; i < 9; i++) {
    const x0 = -ow + (i / 9) * ow * 2;
    b.box([x0, top - 0.5 - (i % 2) * 0.12, -0.3], [x0 + (ow * 2) / 9, top, -0.16], mul(curtain, 0.9 + (i % 2) * 0.2));
  }

  // the screen: a projection screen's fabric with its black edge, or an LED wall's frame and legs
  const rect = screenRect(spec, setup, aspect);
  const z = rect.origin[2];
  const px0 = -rect.width / 2;
  const px1 = rect.width / 2;
  const py1 = rect.origin[1];
  const py0 = py1 - rect.height;
  if (rect.fabric) {
    const f = rect.fabric;
    const white: RGB = [0.62, 0.62, 0.6];
    // the fabric around the picture (the picture itself is the renderer's)
    if (py0 > f.y0 + 0.005) b.quad([f.x0, f.y0, z], [f.x1, f.y0, z], [f.x1, py0, z], [f.x0, py0, z], white);
    if (py1 < f.y1 - 0.005) b.quad([f.x0, py1, z], [f.x1, py1, z], [f.x1, f.y1, z], [f.x0, f.y1, z], white);
    if (px0 > f.x0 + 0.005) b.quad([f.x0, py0, z], [px0, py0, z], [px0, py1, z], [f.x0, py1, z], white);
    if (px1 < f.x1 - 0.005) b.quad([px1, py0, z], [f.x1, py0, z], [f.x1, py1, z], [px1, py1, z], white);
    const edge: RGB = [0.008, 0.008, 0.009];
    b.box([f.x0 - 0.06, f.y0 - 0.06, z - 0.03], [f.x1 + 0.06, f.y0, z + 0.004], edge);
    b.box([f.x0 - 0.06, f.y0, z - 0.03], [f.x0, f.y1, z + 0.004], edge);
    b.box([f.x1, f.y0, z - 0.03], [f.x1 + 0.06, f.y1, z + 0.004], edge);
    // the roller's housing above
    b.box([f.x0 - 0.15, f.y1, z - 0.12], [f.x1 + 0.15, f.y1 + 0.18, z + 0.06], [0.5, 0.5, 0.48]);
  } else {
    const edge: RGB = [0.004, 0.004, 0.004];
    b.box([px0 - 0.05, py0 - 0.05, z - 0.09], [px1 + 0.05, py0, z + 0.004], edge);
    b.box([px0 - 0.05, py1, z - 0.09], [px1 + 0.05, py1 + 0.05, z + 0.004], edge);
    b.box([px0 - 0.05, py0, z - 0.09], [px0, py1, z + 0.004], edge);
    b.box([px1, py0, z - 0.09], [px1 + 0.05, py1, z + 0.004], edge);
    b.box([px0 - 0.05, py0, z - 0.1], [px1 + 0.05, py1, z - 0.012], edge);
    for (const x of [px0 + 0.3, px1 - 0.3]) b.box([x - 0.05, stage.height, z - 0.12], [x + 0.05, py0, z - 0.02], edge);
  }

  // lighting pipes and fixtures, the speakers and the flat displays on the front wall
  const fixtures = fixturesOf(spec);
  const metal: RGB = [0.02, 0.02, 0.022];
  for (const barZ of new Set(fixtures.map((f) => f.position[2]))) b.box([-ow + 0.3, fixtures[0].position[1] + 0.14, barZ - 0.025], [ow - 0.3, fixtures[0].position[1] + 0.19, barZ + 0.025], metal);
  for (const f of fixtures) b.box([f.position[0] - 0.13, f.position[1] - 0.14, f.position[2] - 0.13], [f.position[0] + 0.13, f.position[1] + 0.14, f.position[2] + 0.13], metal);
  const speaker: RGB = [0.012, 0.012, 0.013];
  for (const sx of [-1, 1]) {
    const x = sx * Math.min(hw - 0.8, ow + 1.5);
    b.box([x - 0.3, top - 0.9, 0.02], [x + 0.3, top + 0.1, 0.5], speaker);
    if (spec.sideDisplays) {
      const d = spec.sideDisplays;
      b.box([sx * d.x - d.width / 2, d.y - d.height / 2, 0.01], [sx * d.x + d.width / 2, d.y + d.height / 2, 0.07], [0.004, 0.004, 0.005]);
    }
  }
  b.box([-0.35, top + 0.15, 0.02], [0.35, top + 0.5, 0.4], speaker);

  // the control desk behind the last row, and the projector on the back wall
  const deskY = floorAt(s, spec.desk.z);
  const wood = srgb(spec.colors.seatBack);
  b.box([-spec.desk.width / 2, deskY, spec.desk.z - spec.desk.depth / 2], [spec.desk.width / 2, deskY + 1.0, spec.desk.z + spec.desk.depth / 2], mul(wood, 0.7));
  b.box([-0.45, deskY + 1.01, spec.desk.z - 0.25], [0.45, deskY + 1.04, spec.desk.z + 0.15], [0.3, 0.5, 0.9], 0.45);
  if (setup.screenKind === "projection") b.box([-0.3, rear + 2.75, hall.depth - 0.75], [0.3, rear + 3.0, hall.depth - 0.15], [0.55, 0.55, 0.55]);

  seating(b, spec, setup, viewer);
  if (setup.band) band(b, spec);

  // the beams: one cone per fixture, from the lens to the stage floor
  const beams: number[] = [];
  const SEGMENTS = 18;
  fixtures.forEach((f) => {
    const ax: V3 = [f.target[0] - f.position[0], f.target[1] - f.position[1], f.target[2] - f.position[2]];
    const len = Math.hypot(ax[0], ax[1], ax[2]);
    const a: V3 = [ax[0] / len, ax[1] / len, ax[2] / len];
    const ref: V3 = Math.abs(a[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let u: V3 = [a[1] * ref[2] - a[2] * ref[1], a[2] * ref[0] - a[0] * ref[2], a[0] * ref[1] - a[1] * ref[0]];
    const ul = Math.hypot(u[0], u[1], u[2]);
    u = [u[0] / ul, u[1] / ul, u[2] / ul];
    const v: V3 = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
    const r0 = 0.1;
    const r1 = r0 + Math.tan(f.spread) * len;
    const ring = (t: number, k: number): { p: V3; n: V3 } => {
      const ang = (k / SEGMENTS) * Math.PI * 2;
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      const n: V3 = [u[0] * c + v[0] * sn, u[1] * c + v[1] * sn, u[2] * c + v[2] * sn];
      const r = r0 + (r1 - r0) * t;
      return { p: [f.position[0] + a[0] * len * t + n[0] * r, f.position[1] + a[1] * len * t + n[1] * r, f.position[2] + a[2] * len * t + n[2] * r], n };
    };
    for (let k = 0; k < SEGMENTS; k++) {
      const q = [
        { ...ring(0, k), t: 0 },
        { ...ring(0, k + 1), t: 0 },
        { ...ring(1, k + 1), t: 1 },
        { ...ring(1, k), t: 1 },
      ];
      for (const i of [0, 1, 2, 0, 2, 3]) beams.push(q[i].p[0], q[i].p[1], q[i].p[2], q[i].n[0], q[i].n[1], q[i].n[2], f.tone, 0, 0, q[i].t);
    }
  });

  const screen = new Float32Array([px0, py0, z, px1, py0, z, px1, py1, z, px0, py0, z, px1, py1, z, px0, py1, z]);
  return { vertices: new Float32Array(b.data), beams: new Float32Array(beams), screen, fixtures };
}
