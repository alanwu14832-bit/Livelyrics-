// What a generated clip says about itself (round 33): the length and the frame size of an MP4, read
// from its movie header (moov / mvhd) and its first video track header (trak / tkhd). Enough for the
// asset record; the browser reads the real numbers again when it plays the file. A WebM, or an MP4
// whose boxes cannot be followed, answers nothing and the caller falls back to what it asked for.

export interface ClipInfo {
  /** seconds */
  duration?: number;
  width?: number;
  height?: number;
}

interface Box {
  type: string;
  /** where the box's payload starts and ends (exclusive) */
  start: number;
  end: number;
}

/** The boxes laid end to end in bytes[start, end). Stops at the first box that does not fit. */
function boxes(bytes: Uint8Array, view: DataView, start: number, end: number): Box[] {
  const out: Box[] = [];
  let at = start;
  for (let guard = 0; guard < 4096 && at + 8 <= end; guard++) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    let header = 8;
    if (size === 1) {
      // a 64-bit size follows the type
      if (at + 16 > end) break;
      const high = view.getUint32(at + 8);
      if (high !== 0) break; // larger than 4 GB: not a clip
      size = view.getUint32(at + 12);
      header = 16;
    } else if (size === 0) size = end - at; // to the end of the file
    if (size < header || at + size > end) break;
    out.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return out;
}

export function clipInfo(bytes: Uint8Array, family: "mp4" | "webm"): ClipInfo {
  if (family !== "mp4" || bytes.length < 16) return {};
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const moov = boxes(bytes, view, 0, bytes.length).find((b) => b.type === "moov");
    if (!moov) return {};
    const inside = boxes(bytes, view, moov.start, moov.end);
    const info: ClipInfo = {};
    const mvhd = inside.find((b) => b.type === "mvhd");
    if (mvhd && mvhd.end - mvhd.start >= 20) {
      const version = bytes[mvhd.start];
      let timescale = 0;
      let duration = 0;
      if (version === 1 && mvhd.end - mvhd.start >= 32) {
        timescale = view.getUint32(mvhd.start + 20);
        duration = view.getUint32(mvhd.start + 24) * 2 ** 32 + view.getUint32(mvhd.start + 28);
      } else if (version === 0) {
        timescale = view.getUint32(mvhd.start + 12);
        duration = view.getUint32(mvhd.start + 16);
      }
      const seconds = timescale > 0 ? duration / timescale : 0;
      if (Number.isFinite(seconds) && seconds > 0 && seconds < 600) info.duration = Math.round(seconds * 1000) / 1000;
    }
    for (const trak of inside.filter((b) => b.type === "trak")) {
      const tkhd = boxes(bytes, view, trak.start, trak.end).find((b) => b.type === "tkhd");
      if (!tkhd || tkhd.end - tkhd.start < 8) continue;
      // width and height close the box, as 16.16 fixed point (0 for a sound track)
      const width = view.getUint32(tkhd.end - 8) / 65536;
      const height = view.getUint32(tkhd.end - 4) / 65536;
      if (width >= 16 && height >= 16 && width <= 8192 && height <= 8192) {
        info.width = Math.round(width);
        info.height = Math.round(height);
        break;
      }
    }
    return info;
  } catch {
    return {};
  }
}
