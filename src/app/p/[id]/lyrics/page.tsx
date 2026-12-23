import type { Metadata } from "next";
import { ViewTransition } from "react";
import { PAGE_TRANSITION } from "@/components/home/transitions";
import { LyricsEditorClient } from "@/components/lyrics-editor/LyricsEditorClient";
import { songHeader } from "@/lib/server/song-header";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const song = (await songHeader(id))?.title ?? "";
  return { title: song ? `${song}｜歌詞編輯` : "歌詞編輯｜Livelyrics" };
}

/** Lyrics editor: timing table, import/export, LRCLIB, tap-sync, auto-distribute. */
export default async function LyricsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initial = await songHeader(id);
  return (
    <ViewTransition enter={PAGE_TRANSITION} exit={PAGE_TRANSITION} default="none">
      <LyricsEditorClient key={id} id={id} initial={initial} />
    </ViewTransition>
  );
}
