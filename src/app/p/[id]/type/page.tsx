import type { Metadata } from "next";
import { ViewTransition } from "react";
import { PAGE_TRANSITION } from "@/components/home/transitions";
import { TypeEditorClient } from "@/components/type-editor/TypeEditorClient";
import { songHeader } from "@/lib/server/song-header";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const song = (await songHeader(id))?.title ?? "";
  return { title: song ? `${song}｜排版` : "排版｜Livelyrics" };
}

/** 排版 (字體藝術): the song's typographic voice and every line's composition, desktop and phone. */
export default async function TypePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initial = await songHeader(id);
  return (
    <ViewTransition enter={PAGE_TRANSITION} exit={PAGE_TRANSITION} default="none">
      <TypeEditorClient key={id} id={id} initial={initial} />
    </ViewTransition>
  );
}
