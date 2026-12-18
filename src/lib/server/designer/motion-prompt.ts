// AI 背景圖's motion clip (round 33): the prompt that turns one generated still into a short clip
// (English: video models follow it best).
//
// What the stage does with the clip decides what to ask for. The clip plays behind the song as a
// loop: its last frame is dissolved back into the still it started from (src/lib/stage/media/
// background.ts motionSeam), the compositor keeps only its luminance, caps it far below the lyrics
// and clears it under the words. So the clip must stay the still's own picture the whole way through:
// the same framing, the same dark ground and empty lyric zone, and movement slow enough that the
// dissolve at the loop point reads as a breath, never as a cut. No flashes: the LED safety pass
// measures the still, not every frame of the clip.
//
// Round 37: where the model takes a last frame, the still is given as both ends of the clip and the
// text asks for cyclic movement; the stage then only needs a short dissolve at the loop point.
//
// Privacy: nothing about the song leaves the server here. The still itself is the only subject; the
// text only says how it may move.

import { MAX_AI_BACKGROUNDS } from "@/lib/ai-background";
import type { MotionShape } from "../ai-motion-provider";

/** How much the picture may move, by the still's place in the song (calm, building, peak). */
const PACE = [
  "Barely moving: a slow drift of haze and a faint breathing of the light, as if the air itself were alive.",
  "Gentle, continuous movement: light and haze drifting steadily in one direction, soft shapes slowly shifting.",
  "Fuller, flowing movement: the light shapes drift and swell slowly, still smooth and unhurried.",
] as const;

/**
 * The prompt for the clip of still `index` (0, 1, 2: the calm, building and peak plates).
 * Deterministic.
 *
 * `loop` (round 37): the request also gives this picture as the last frame, so the text says the
 * movement returns to where it began instead of only ending near it. `plate` (round 36): the still is
 * the song's main picture, not a near-black texture, so the words' part of it is described as calm
 * rather than as empty and dark.
 */
export function motionPrompt(index: number, shape: MotionShape, opts: { loop?: boolean; plate?: boolean } = {}): string {
  const role = Math.max(0, Math.min(MAX_AI_BACKGROUNDS - 1, Math.floor(Number.isFinite(index) ? index : 0)));
  const empty = shape === "portrait" ? "the lower half" : "the centre and the lower third";
  return [
    `Animate this image into a slow ambient background loop for a live concert projection; animated lyrics are set over it later.`,
    "Keep exactly this picture: the same composition, subject, colours and darkness in every frame. Nothing new enters and nothing leaves.",
    PACE[role],
    "The camera is locked off: no pan, tilt, zoom, dolly, shake or change of angle. One continuous shot with no cuts, no fades and no transitions.",
    opts.loop
      ? "It is a perfect loop: the last frame is this same picture again. Every movement is cyclic and eases back to exactly where it began, so the clip repeats with no visible jump."
      : "End very close to where it starts, so the clip can repeat without a visible jump.",
    opts.plate
      ? `The calm, darker part of the picture (${empty} of the frame) stays calm, dark and almost still for the lyrics.`
      : `The ground stays near-black and ${empty} of the frame stays dark, flat and still for the lyrics.`,
    "Brightness stays steady: no flashes, flicker, strobing, lightning, glare or sudden changes of light.",
    "No text, letters, numbers, logos or watermarks; no people, faces or hands. Silent.",
  ].join(" ");
}
