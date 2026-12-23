import type { Metadata } from "next";
import { ViewTransition } from "react";
import { PAGE_TRANSITION } from "@/components/home/transitions";
import { ProcessClient } from "@/components/process/ProcessClient";
import { firstParam, parseRunParam, parseStepsParam } from "@/components/process/steps";
import { aiBackgroundEnabled } from "@/lib/server/ai-background-provider";
import { songHeader } from "@/lib/server/song-header";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const song = (await songHeader(id))?.title ?? "";
  return { title: song ? `${song}｜設計總覽` : "設計總覽｜Livelyrics" };
}

/**
 * Runs / observes the processing pipeline and shows the resulting key visual.
 * Query: ?run=1 [&steps=design|research,design] [&instruction=...] [&keepLook=1] (see components/process/steps.ts).
 */
export default async function ProcessPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const initial = await songHeader(id);
  return (
    <ViewTransition enter={PAGE_TRANSITION} exit={PAGE_TRANSITION} default="none">
      <ProcessClient
        key={id}
        id={id}
        run={parseRunParam(query.run)}
        steps={parseStepsParam(query.steps)}
        instruction={firstParam(query.instruction)?.slice(0, 4000)}
        keepLook={parseRunParam(query.keepLook)}
        initial={initial}
        aiBackgroundsEnabled={aiBackgroundEnabled()}
      />
    </ViewTransition>
  );
}
