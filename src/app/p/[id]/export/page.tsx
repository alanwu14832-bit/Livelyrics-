import type { Metadata } from "next";
import { ViewTransition } from "react";
import { PAGE_TRANSITION } from "@/components/home/transitions";
import { ExportClient } from "@/components/export/ExportClient";
import { songHeader } from "@/lib/server/song-header";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const song = (await songHeader(id))?.title ?? "";
  return { title: song ? `${song}｜匯出影片` : "匯出影片｜Livelyrics" };
}

/**
 * Pre-rendered video export for festival media servers. Query: ?t=<seconds> puts the 單格預覽 at
 * that song time (the console passes its playhead).
 */
export default async function ExportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const rawT = Array.isArray(query.t) ? query.t[0] : query.t;
  const t = rawT != null && Number.isFinite(Number(rawT)) ? Math.max(0, Number(rawT)) : null;
  const initial = await songHeader(id);
  return (
    <ViewTransition enter={PAGE_TRANSITION} exit={PAGE_TRANSITION} default="none">
      <ExportClient key={id} id={id} initial={initial} initialTime={t} />
    </ViewTransition>
  );
}
