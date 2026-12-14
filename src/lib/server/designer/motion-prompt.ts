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
 */
export function motionPrompt(index: number, shape: MotionShape): string {
  const role = Math.max(0, Math.min(MAX_AI_BACKGROUNDS - 1, Math.floor(Number.isFinite(index) ? index : 0)));
  const empty = shape === "portrait" ? "the lower half" : "the centre and the lower third";
  return [
    "Animate this image into a slow ambient background loop for a live concert projection; animated lyrics are set over it later.",
    "Keep exactly this picture: the same composition, subject, colours and darkness in every frame. Nothing new enters and nothing leaves.",
    PACE[role],
    "The camera is locked off: no pan, tilt, zoom, dolly, shake or change of angle. One continuous shot with no cuts, no fades and no transitions.",
    "End very close to where it starts, so the clip can repeat without a visible jump.",
    `The ground stays near-black and ${empty} of the frame stays dark, flat and still for the lyrics.`,
    "Brightness stays steady: no flashes, flicker, strobing, lightning, glare or sudden changes of light.",
    "No text, letters, numbers, logos or watermarks; no people, faces or hands. Silent.",
  ].join(" ");
}
