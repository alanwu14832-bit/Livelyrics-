// Designer module input/callback types (re-exported from ./index).

import type { Asset, AudioAnalysis, BandBible, CollectedVisual, DesignPlan, Lyrics, MoodImage, PublicInfo, Research, SceneId, SongArcDirective, SongMeta } from "@/lib/types";
import type { VisionImage } from "./moodboard";
import type { RecentLook } from "./recent";

export interface DesignerInput {
  meta: SongMeta;
  lyrics: Lyrics;
  analysis: AudioAnalysis | null;
  /** the band's uploaded material (album art, photos, MV clips, logo); sections may only show these */
  assets?: Asset[];
  /** the band's visual bible: a hard constraint for research and design (stay in this world) */
  bible?: BandBible | null;
  bandName?: string;
  /** mood board (參考圖): the band's, then the song's; never stage media */
  moodboard?: MoodImage[];
  /** the mood board images the server could read, for Claude's vision input (ids match `moodboard`) */
  moodboardImages?: VisionImage[];
  /**
   * 研究找到的素材 (phase 8): the band's real cover, MV stills, key visual, logo, live photos. All are
   * design references; those with `use: "stage"` are also in `assets` (a section may show them).
   */
  collected?: CollectedVisual[];
  /** the collected images the server could read, for Claude's vision input (ids match `collected`) */
  collectedImages?: VisionImage[];
  /**
   * 免費研究: the public facts found about the song and artist (MusicBrainz, Wikipedia), cached on
   * the project's research. The research step reuses it; the offline designer and directions read
   * the genre from it. Absent / null = none (lyrics and audio only).
   */
  publicInfo?: PublicInfo | null;
  /** key-visual titles already used in the library: the offline designer picks another one */
  takenTitles?: string[];
  /** the project id: the composer's seed mixes it in, so two songs with one title and artist differ */
  songId?: string;
  /**
   * Round 12: the band's other songs (most recently designed first): their programs' recipes
   * (form/texture/motion#salt) and their last chorus scene, so consecutive songs of one band never
   * wear the same form + texture and never climax on the same built-in scene.
   */
  bandSongs?: BandSongSummary[];
  /**
   * The forms the library's most recently designed other songs wear (most recent first, any band):
   * a soft nudge — the two most recent forms weigh less — so a catalogue of different bands does
   * not come out as the same picture three times in a row.
   */
  recentForms?: string[];
  /**
   * Round 18: the looks the library's most recently designed other songs wear (most recent first):
   * form, texture, type voice, font pair and palette family, each weighed down by how often the last
   * songs used it.
   */
  recentLooks?: RecentLook[];
}

export interface BandSongSummary {
  id: string;
  recipe?: string | null;
  chorusScene?: SceneId | null;
}

export interface DesignerCallbacks {
  onLog?: (message: string) => void;
  /** streaming text (research brief as it is written / designer progress notes) */
  onDelta?: (text: string) => void;
  /** a web search Claude issued */
  onSearch?: (query: string) => void;
  signal?: AbortSignal;
}

export interface DesignRequest extends DesignerInput {
  research: Research | null;
  /** operator's art-direction instruction for a re-design */
  instruction?: string;
  /** round 43: only what the operator wrote, when `instruction` says more (a revised direction is introduced by name and pitch) */
  words?: string;
  /** the current plan (re-design keeps what the instruction does not ask to change) */
  previous?: DesignPlan | null;
  /** the song's place in a show's arc (energy, palette emphasis, role) */
  arc?: SongArcDirective | null;
  /**
   * round 20 (m9): 「重新研究並設計」 without an instruction — the new plan keeps `previous`'s world
   * (key visual, 字體語言, 專屬畫面); only the sections, lines, cues and notes follow the new research
   */
  keepWorld?: boolean;
  /** round 43: the song's 音樂祭看板 stays as it is (ProcessRequest.keepLook); an arc run keeps its style and subject anyway */
  keepLook?: boolean;
  /** round 43: a scene step follows in this run, so a poster may wait for the model Claude wants to build for it */
  sceneStep?: boolean;
}

/** Callbacks that never throw into the designer. */
export function safeCallbacks(cb: DesignerCallbacks = {}): Required<Omit<DesignerCallbacks, "signal">> & { signal?: AbortSignal } {
  const wrap =
    <T>(fn: ((v: T) => void) | undefined) =>
    (v: T) => {
      try {
        fn?.(v);
      } catch {
        /* a UI callback must never break design generation */
      }
    };
  return { onLog: wrap(cb.onLog), onDelta: wrap(cb.onDelta), onSearch: wrap(cb.onSearch), signal: cb.signal };
}
