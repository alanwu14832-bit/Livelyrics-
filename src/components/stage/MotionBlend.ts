// AI 背景圖's motion clip (round 33): the clip's frame dissolved toward its still near the loop point
// (src/lib/stage/media/background.ts motionSeam). Shared by the live StageEngine and the export's
// OfflineStage, so both show the same picture. Away from the loop point the clip's own element is the
// texture source (no copy); inside the dissolve the two are composed on a canvas of the clip's size.

import type { MediaPixels } from "@/lib/stage/media/draw";

export class MotionBlend {
  private canvas: HTMLCanvasElement | null = null;
  private version = 0;

  /**
   * The pixels for this frame: `seam` 0 = the clip, 1 = the still. A clip without a frame yet (still
   * loading, seeking, failed) is the still.
   */
  compose(clip: MediaPixels, still: MediaPixels, seam: number): MediaPixels {
    if (!clip.source || clip.hold || !(clip.width > 0) || !(clip.height > 0)) return still;
    if (!still.source || !(seam > 0.002)) return clip;
    if (seam >= 0.998) return still;
    try {
      const canvas = (this.canvas ??= document.createElement("canvas"));
      if (canvas.width !== clip.width || canvas.height !== clip.height) {
        canvas.width = clip.width;
        canvas.height = clip.height;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return clip;
      ctx.globalAlpha = 1;
      ctx.drawImage(clip.source as CanvasImageSource, 0, 0, clip.width, clip.height);
      // the still, cover-fitted onto the clip's frame (the two are the same picture, nearly the same shape)
      const k = Math.max(clip.width / still.width, clip.height / still.height);
      const w = still.width * k;
      const h = still.height * k;
      ctx.globalAlpha = seam;
      ctx.drawImage(still.source as CanvasImageSource, (clip.width - w) / 2, (clip.height - h) / 2, w, h);
      ctx.globalAlpha = 1;
      return { source: canvas, width: clip.width, height: clip.height, version: ++this.version };
    } catch {
      // a frame that cannot be drawn (a tainted or lost source): the still alone
      return still;
    }
  }
}
