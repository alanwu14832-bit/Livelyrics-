// What stands on a song's wall, by name, as the library's entry says it (round 44). 整批換風格 remembers what it
// gave a song, and 復原 takes it back only while the song still wears it. Pure (server and browser).

import type { RecentLook } from "../types";

/** The poster's style and inks (「print/ember」), or 「cinema」. */
export const wallName = ({ look }: { look?: RecentLook }): string => (look?.poster ? `${look.poster}/${look.inks}` : "cinema");

/** …with every other pick of that poster: another 主角, 一個字 or 排法 is another poster. */
export const wallPicks = (song: { look?: RecentLook }): string => [wallName(song), ...(song.look?.poster && song.look.picks ? [song.look.picks] : [])].join("/");

/** What a song was given whose answer got lost is not known: it counts while nobody works on the song (整批換風格 leaves its date alone). */
export const unknownWall = (song: { updatedAt: string }): string => `@${song.updatedAt}`;
export const isUnknownWall = (given: string): boolean => given.startsWith("@");

/** Does a song still wear what it was given? */
export const stillWears = (song: { look?: RecentLook; updatedAt: string }, given: string | undefined): boolean => given === wallPicks(song) || given === unknownWall(song);
