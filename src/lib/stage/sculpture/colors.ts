// 立體主角: the song's colours as light and pigment (shared by the GPU pass and the CPU probe).

import type { RGB } from "../color";
import type { ColorRole, V3 } from "./spec";

export interface SculptureColors {
  bg: RGB;
  pri: RGB;
  acc: RGB;
  ink: RGB;
  palette: readonly RGB[];
}

/** A role's colour at full value (the hue is the song's; the material's tone sets how light it is). */
export function roleColor(role: ColorRole, c: SculptureColors): RGB {
  const raw = role === "bg" ? c.bg : role === "pri" ? c.pri : role === "acc" ? c.acc : role === "ink" ? c.ink : (c.palette[Number(role.slice(3))] ?? c.pri);
  const m = Math.max(raw[0], raw[1], raw[2], 0.06);
  return [raw[0] / m, raw[1] / m, raw[2] / m];
}

/** The lamps' colours in linear light: the key nearly white with the song's tint, the rim its accent. */
export function lampColors(c: SculptureColors): { key: V3; rim: V3; fill: V3; bg: V3 } {
  const lin = (x: RGB): V3 => [x[0] * x[0], x[1] * x[1], x[2] * x[2]];
  const p = lin(roleColor("pri", c));
  const a = lin(roleColor("acc", c));
  const mix = (x: V3, y: V3, t: number): V3 => [0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as V3;
  return { key: mix([1, 0.97, 0.92], mix(p, a, 0.35), 0.38), rim: mix([1, 1, 1], a, 0.82), fill: mix([1, 1, 1], p, 0.75), bg: lin(c.bg) };
}
