"use client";

// The design overview on the song's channel: a poster picked here shows on an open console's preview and
// on its projection at once, the way a 排版 edit does (the `plan` message; the console takes the poster and
// the type system and sends the project on). The page listens too: what the 排版 editor or another
// overview changed since this page loaded would otherwise be saved over by the next pick.

import { useCallback, useEffect, useRef } from "react";
import { adoptShared } from "@/lib/console/plan-edit";
import { channelName, parseStageMessage } from "@/lib/stage/protocol";
import type { DesignPlan, Project } from "@/lib/types";

export function usePlanLink(id: string, setProject: (update: (p: Project | null) => Project | null) => void): (plan: DesignPlan | null | undefined) => void {
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(channelName(id));
    channel.current = ch;
    ch.onmessage = (ev: MessageEvent<unknown>) => {
      const msg = parseStageMessage(ev.data);
      if (msg?.type !== "plan" || msg.projectId !== id) return;
      setProject((p) => {
        if (!p?.plan) return p;
        const plan = adoptShared(p.plan, { typeSystem: msg.plan.typeSystem, poster: msg.plan.poster });
        return plan === p.plan ? p : { ...p, plan };
      });
    };
    return () => {
      ch.onmessage = null;
      ch.close();
      channel.current = null;
    };
  }, [id, setProject]);
  return useCallback(
    (plan) => {
      if (!plan || typeof BroadcastChannel === "undefined") return;
      const ch = channel.current ?? new BroadcastChannel(channelName(id));
      ch.postMessage({ type: "plan", projectId: id, plan });
      // the page was left while its last pick was being saved: a console opened meanwhile still hears of it
      if (ch !== channel.current) ch.close();
    },
    [id],
  );
}
