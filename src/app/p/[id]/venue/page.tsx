import type { Metadata } from "next";
import { VenueSim } from "@/components/venue/VenueSim";
import { isValidProjectId } from "@/lib/server/storage";
import { venueById } from "@/lib/venue/venues";

export const metadata: Metadata = { title: "場地模擬｜Livelyrics" };

/**
 * 場地模擬: the song's stage picture in a 3D model of the hall, from any seat.
 * Query: ?venue=<id> (the only hall so far is 臺大一活怡仁堂, the default).
 */
export default async function VenuePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const query = await searchParams;
  const venue = venueById(typeof query.venue === "string" ? query.venue : null);
  return (
    // dark from the first paint, like the console
    <div data-theme="console" className="min-h-screen bg-bg text-label">
      {isValidProjectId(id) ? <VenueSim projectId={id} venue={venue} /> : <p className="p-6 text-[15px] text-label-2">找不到這首歌。</p>}
    </div>
  );
}
