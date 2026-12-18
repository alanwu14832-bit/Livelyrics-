// 場地模擬: the halls the simulator knows.

import type { VenueSpec } from "./types";
import { YIREN_HALL } from "./yiren-hall";

export const VENUES: readonly VenueSpec[] = [YIREN_HALL];
export const DEFAULT_VENUE = YIREN_HALL;

export function venueById(id: string | null | undefined): VenueSpec {
  return VENUES.find((v) => v.id === id) ?? DEFAULT_VENUE;
}
