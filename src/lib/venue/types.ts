// 場地模擬: what the 3D hall is built from. All lengths in metres.
//
// The hall's frame of reference: the origin is on the floor under the first row, in the middle of
// the front wall (the wall the stage opening is in); +x is to the right as the audience sees it,
// +y is up, +z runs from the stage into the house. The stage house is at z < 0; a forestage
// (`stage.apron`) comes out in front of the wall, and the seats follow it.

export type ScreenKind = "projection" | "led";

export interface VenueFact {
  /** 繁中: what the number is */
  label: string;
  /** 繁中: the number with its unit, or what is known */
  value: string;
  /** where it comes from; absent for an estimate */
  source?: { name: string; url: string };
  /** true: not published anywhere found; read off a photo or a drawing by scale, to be checked on site */
  estimated: boolean;
}

export interface SeatBlock {
  /** x of the block's middle at its first row */
  center: number;
  /** seats in a row */
  seats: number;
  rows: number;
  /** which row of the hall's row grid the block starts on (-1: one row ahead of the others) */
  startRow: number;
  /** a different count for the block's first row */
  frontSeats?: number;
  /** the first row moved sideways along the row, metres (a shorter front row that keeps to the outer aisle) */
  frontShift?: number;
  /** each row turned toward the stage, radians (positive turns a block on the right to face the centre) */
  yaw?: number;
}

export interface Seating {
  /** z of row 0's seat line */
  firstRow: number;
  /** row to row */
  pitch: number;
  /** how much each row stands above the one in front */
  rise: number;
  /** rows of the grid that stay on the flat floor (1: only row 0) */
  flatRows: number;
  /** the last row of the grid (the floor stays level behind it) */
  lastRow: number;
  seatWidth: number;
  blocks: SeatBlock[];
}

export interface VenueSpec {
  id: string;
  /** 繁中 */
  name: string;
  /** 繁中: the building / institution */
  place: string;
  /** the audience chamber: wall to wall, the front wall to the back wall, the front floor to the ceiling */
  hall: { width: number; depth: number; height: number };
  stage: {
    /** the acting area's width behind the opening */
    width: number;
    /** from the front wall back to the upstage line */
    depth: number;
    /** the boards above the front floor */
    height: number;
    openingWidth: number;
    openingHeight: number;
    /** the forestage in front of the wall: how far it comes out, and how wide its top is */
    apron: number;
    apronWidth: number;
    /** steps around the forestage down to the floor */
    steps: number;
  };
  screen: {
    kind: ScreenKind;
    /** the picture's width (the operator may change it) */
    width: number;
    /** a projection screen's own fabric; the picture sits in its middle */
    surface?: { width: number; height: number };
    /** the fabric's (or the LED wall's) lower edge above the stage floor */
    bottom: number;
    /** how far behind the front wall it hangs */
    setback: number;
    /** the house projector's pixels across the full width of the fabric */
    pixelsWide?: number;
  };
  seating: Seating;
  /** the control desk: its middle (z) and its size */
  desk: { z: number; width: number; depth: number };
  /** flat displays on the front wall beside the opening: the middle of each (x is mirrored), and their size */
  sideDisplays?: { x: number; y: number; width: number; height: number };
  colors: { wall: string; front: string; floor: string; seat: string; seatBack: string; curtain: string; ceiling: string; stage: string };
  facts: VenueFact[];
  /** 繁中: one or two sentences on how far this model can be trusted */
  caveat: string;
}

/** What the operator changes in the simulator (the venue's own numbers are the starting point). */
export interface VenueSetup {
  screenKind: ScreenKind;
  /** the picture's width, metres */
  screenWidth: number;
  screenBottom: number;
  /** 0..1: the house lights */
  houseLight: number;
  /** 0..1: the stage wash and its haze */
  stageLight: number;
  band: boolean;
  audience: boolean;
}

export interface VenueView {
  id: string;
  /** 繁中 */
  label: string;
  eye: readonly [number, number, number];
  /** what the view looks at; absent = the middle of the picture */
  target?: readonly [number, number, number];
  /** vertical field of view in degrees */
  fov: number;
}
