// 立體主角的模型庫 (round 41). Each one is an object a lyric can name, modelled by hand in the format of
// spec.ts and lit by the stage. They wear only the song's colours: a material names a role (the
// primary, the accent, the ink, the background) and how light it is. What opens in a chorus — petals,
// a door, a lock — is the model's own `open` move.

import { BAND } from "./band";
import type { LibraryEntry } from "./kit";
import { NATURE } from "./nature";
import { NIGHT } from "./night";
import { ROOMS } from "./rooms";

export type { LibraryEntry } from "./kit";
export const MODELS: readonly LibraryEntry[] = [...NATURE, ...NIGHT, ...ROOMS, ...BAND];
