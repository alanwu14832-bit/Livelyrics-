import type { Metadata, Viewport } from "next";
import { ViewTransition } from "react";
import { ConsoleApp } from "@/components/console/ConsoleApp";
import { songHeader } from "@/lib/server/song-header";

// The console is always dark (a pro app for dark venues), whatever the system appearance.
export const viewport: Viewport = {
  colorScheme: "dark",
  themeColor: "#000000",
};

const UNTITLED = "未命名歌曲";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const intro = await songHeader(id);
  return {
    title: intro ? `${intro.title || UNTITLED}｜控制台` : "控制台｜Livelyrics",
    robots: { index: false, follow: false },
  };
}

/** Operator console: full information + controls; drives the projection window. */
export default async function ConsolePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // the loading state shows the song's picture and title under the same view-transition names as the
  // library card, so they morph across the navigation; the console itself loads the project through the API
  const intro = await songHeader(id);
  // data-theme="console" is rendered on the server, so every state (skeleton, not ready, not
  // found, the console itself) is dark from the first paint. The page slides in like an iOS
  // navigation push (and back out on 「‹ 作品庫」); untyped navigations do not animate.
  // key: a different project gets a fresh controller (audio, channel, clock)
  return (
    <ViewTransition enter={{ push: "push", pop: "pop", default: "none" }} exit={{ push: "push", pop: "pop", default: "none" }} default="none">
      <div data-theme="console" className="min-h-screen bg-bg text-label">
        <ConsoleApp key={id} id={id} intro={intro && { ...intro, title: intro.title || UNTITLED }} />
      </div>
    </ViewTransition>
  );
}
