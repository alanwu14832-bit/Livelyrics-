"use client";

// 場地模擬 (/p/[id]/venue): the song's real stage picture on the screen of a 3D model of the hall,
// seen from any seat. The live stage (StageView: scene, lyrics, every layer, the LED safety pass, as
// the projection window shows it) is laid on the screen's rectangle with a CSS matrix3d; the hall is
// a WebGL canvas on top with a hole where the screen is visible (./VenueRenderer.ts). The picture
// lights the room in its own colour, room light washes a projected picture out, the band stands in
// front of it. The numbers of the hall come from src/lib/venue (each one marked sourced or
// estimated); the screen's size and height, the lights, the band and the audience are the operator's.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { StageView } from "@/components/stage/StageView";
import { Button, SegmentedControl, Slider, Spinner, Switch, cx } from "@/components/ui";
import { ArrowLeftIcon, PauseIcon, PlayIcon } from "@/components/ui/Icon";
import { api } from "@/lib/api-client";
import { ahead, DRAW_DELAY } from "@/lib/console/lead";
import { outputAspect } from "@/lib/output";
import { sectionColors } from "@/lib/poster/colors";
import { DEFAULT_OVERRIDES, createStageStore, initialStageState, type StageState } from "@/lib/stage/protocol";
import { lineIndexAt, sectionIndexAt } from "@/lib/timeline";
import type { Project } from "@/lib/types";
import { aim, direction, elementMatrix, lookAlong, multiply, perspective, type Vec3 } from "@/lib/venue/mat4";
import { buildVenue, eyeAt, screenRect, seatCount, srgb, venueViews, viewing } from "@/lib/venue/model";
import type { VenueSetup, VenueSpec, VenueView } from "@/lib/venue/types";
import { VenueMap } from "./VenueMap";
import { VenueRenderer } from "./VenueRenderer";

/** the live stage's own size in CSS pixels (the camera scales it; its WebGL resolution follows this box) */
const STAGE_WIDTH = 1280;
const DEG = Math.PI / 180;
const GRADE_TEXT = {
  detail: "細字也讀得清楚",
  text: "一般大小的字讀得清楚",
  large: "只有大字讀得清楚",
  far: "太遠：只適合很大的字和畫面",
} as const;

function formatTime(t: number): string {
  const s = Math.max(0, Math.floor(t));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Camera {
  eye: [number, number, number];
  yaw: number;
  pitch: number;
  fov: number;
}

function cameraFor(view: VenueView, screenCenter: Vec3): Camera {
  const a = aim(view.eye, view.target ?? screenCenter);
  return { eye: [view.eye[0], view.eye[1], view.eye[2]], yaw: a.yaw, pitch: a.pitch, fov: view.fov };
}

export function VenueSim({ projectId, venue }: { projectId: string; venue: VenueSpec }) {
  const [project, setProject] = useState<Project | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing">("loading");
  useEffect(() => {
    let active = true;
    api
      .getProject(projectId)
      .then((p) => {
        if (!active) return;
        setProject(p);
        setStatus("ready");
      })
      .catch(() => active && setStatus("missing"));
    return () => {
      active = false;
    };
  }, [projectId]);

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-[15px] text-label-2">
        <Spinner size={16} />
        載入場地模擬…
      </div>
    );
  }
  if (!project || !project.plan) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[17px] font-semibold text-label">{project ? "這首歌還沒有設計好的畫面" : "找不到這首歌"}</p>
        <p className="max-w-[420px] text-[15px] leading-6 text-label-2">{project ? "主視覺設計完成後，才能在場地裡預覽。" : "它可能已經被刪除。"}</p>
        <Button href={project ? `/p/${projectId}/process` : "/"} variant="tinted">
          {project ? "回到設計總覽" : "回到作品庫"}
        </Button>
      </div>
    );
  }
  return <Simulator project={project} venue={venue} />;
}

function Simulator({ project, venue }: { project: Project; venue: VenueSpec }) {
  const aspect = outputAspect(project.output);
  const duration = project.meta.duration;

  const [setup, setSetup] = useState<VenueSetup>(() => ({
    screenKind: venue.screen.kind,
    screenWidth: venue.screen.width,
    screenBottom: venue.screen.bottom,
    houseLight: 0.08,
    stageLight: 0.5,
    band: true,
    audience: true,
  }));
  const views = useMemo(() => venueViews(venue), [venue]);
  const rect = useMemo(() => screenRect(venue, setup, aspect), [venue, setup, aspect]);
  const [viewId, setViewId] = useState<string | null>(views[0].id);
  const [eye, setEye] = useState<[number, number, number]>(() => [views[0].eye[0], views[0].eye[1], views[0].eye[2]]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  // ---- the song's clock: the same publisher as the console, on a local store
  const startAt = useMemo(() => {
    // open on the first chorus (or a third of the way in), so the screen is not on the intro
    const sections = project.plan?.sections ?? [];
    const chorus = sections.find((s) => /chorus/i.test(String(s.kind ?? "")));
    return Math.min(Math.max(0, duration - 1), (chorus?.start ?? duration / 3) + 2);
  }, [project.plan, duration]);
  const [store] = useState(() => createStageStore({ ...initialStageState(project.id), t: 0 }));
  const clock = useRef({ t: 0, at: 0, playing: false, started: false });
  const audioRef = useRef<HTMLAudioElement>(null);
  /** the sound's position at the last look, to tell a running sound from a stalled one */
  const audioSeen = useRef(-1);

  const currentTime = useCallback(() => {
    const c = clock.current;
    if (!c.started) {
      c.started = true;
      c.t = startAt;
      c.at = Date.now();
    }
    return c.playing ? c.t + (Date.now() - c.at) / 1000 : c.t;
  }, [startAt]);

  const publish = useCallback(() => {
    const c = clock.current;
    const now = Date.now();
    let t = currentTime();
    if (t >= duration) {
      t = 0;
      c.t = 0;
      c.at = now;
      const audio = audioRef.current;
      if (audio && c.playing) audio.currentTime = 0;
    }
    // (while it plays, the picture is drawn for the moment the frame is seen)
    const shown = c.playing ? ahead(t, DRAW_DELAY, duration) : t;
    const lineIndex = lineIndexAt(project.lyrics, shown, duration);
    const prev = store.get();
    const next: StageState = {
      ...prev,
      projectId: project.id,
      t: shown,
      playing: c.playing,
      sentAt: now,
      lineIndex,
      lineStartedAt: lineIndex !== prev.lineIndex ? now : prev.lineStartedAt,
      sectionIndex: sectionIndexAt(project.plan, shown),
      overrides: DEFAULT_OVERRIDES,
    };
    store.set(next);
    return t;
  }, [currentTime, duration, project, store]);

  useEffect(() => {
    let ticks = 0;
    publish();
    const id = window.setInterval(() => {
      const t = publish();
      // the song's sound leads while it really runs: the clock follows it. A sound that is not
      // moving (still loading, no output device, blocked by the browser) is ignored and the picture plays on.
      const audio = audioRef.current;
      const c = clock.current;
      if (audio && c.playing && !audio.paused && audio.readyState >= 2) {
        const moving = audio.currentTime !== audioSeen.current;
        audioSeen.current = audio.currentTime;
        const off = audio.currentTime - t;
        if (moving && Math.abs(off) > 0.25) {
          c.t = audio.currentTime;
          c.at = Date.now();
        } else if (moving) {
          // a little apart: drawn together over a few looks, so that a drum and the picture it moves meet
          c.t += off * 0.2;
        }
      }
      if (++ticks % 6 === 0) setTime(t);
    }, 33);
    return () => window.clearInterval(id);
  }, [publish]);

  const seek = useCallback(
    (t: number) => {
      const c = clock.current;
      c.started = true;
      c.t = Math.min(Math.max(0, duration - 0.05), Math.max(0, t));
      c.at = Date.now();
      const audio = audioRef.current;
      if (audio) {
        try {
          audio.currentTime = c.t;
        } catch {
          /* not seekable yet */
        }
      }
      setTime(c.t);
      publish();
    },
    [duration, publish],
  );

  const togglePlay = useCallback(() => {
    const c = clock.current;
    c.t = currentTime();
    c.at = Date.now();
    c.playing = !c.playing;
    const audio = audioRef.current;
    if (audio) {
      if (c.playing) {
        try {
          audio.currentTime = c.t;
        } catch {
          /* not seekable yet */
        }
        void audio.play().catch(() => {});
      } else audio.pause();
    }
    setPlaying(c.playing);
    publish();
  }, [currentTime, publish]);

  // ---- the camera: where it is going (target) and where it is now (eased toward it every frame)
  const target = useRef<Camera>(cameraFor(views[0], rect.center));
  const camera = useRef<Camera>(cameraFor(views[0], rect.center));
  const rectRef = useRef(rect);
  const setupRef = useRef(setup);
  useEffect(() => {
    rectRef.current = rect;
    setupRef.current = setup;
  });

  const goTo = useCallback(
    (view: VenueView) => {
      target.current = cameraFor(view, rectRef.current.center);
      setViewId(view.id);
      setEye([view.eye[0], view.eye[1], view.eye[2]]);
    },
    [],
  );
  const sitAt = useCallback(
    (x: number, z: number) => {
      const e = eyeAt(venue, x, z);
      const onStage = z <= venue.stage.apron;
      const mid = venue.seating.firstRow + (venue.seating.lastRow * venue.seating.pitch) / 2;
      const a = aim(e, onStage ? [0, 1.2, mid] : rectRef.current.center);
      target.current = { eye: e, yaw: a.yaw, pitch: a.pitch, fov: target.current.fov };
      setViewId(null);
      setEye(e);
    },
    [venue],
  );

  // ---- the hall
  const viewportRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<VenueRenderer | null>(null);
  const mesh = useMemo(() => buildVenue(venue, setup, aspect, eye), [venue, setup, aspect, eye]);
  const meshRef = useRef(mesh);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: VenueRenderer;
    try {
      renderer = new VenueRenderer(canvas);
    } catch (e) {
      console.error("[Livelyrics] 場地模擬無法啟動：", e);
      // told after this effect: the canvas stays, the message covers it
      queueMicrotask(() => setFailed(true));
      return;
    }
    rendererRef.current = renderer;
    renderer.setMesh(meshRef.current);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const probe = document.createElement("canvas");
    probe.width = 16;
    probe.height = 9;
    const probeCtx = probe.getContext("2d", { willReadFrequently: true });
    const screenColor: [number, number, number] = [0.02, 0.02, 0.03];
    let frame = 0;
    let last = performance.now();
    let raf = 0;
    const lin = (v: number) => Math.pow(v / 255, 2.2);

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const viewport = viewportRef.current;
      const holder = holderRef.current;
      if (!viewport || !holder) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const vw = viewport.clientWidth;
      const vh = viewport.clientHeight;
      if (vw < 2 || vh < 2) return;
      renderer.resize(vw, vh, window.devicePixelRatio || 1);

      // ease the camera toward its target (a jump for reduced motion)
      const c = camera.current;
      const g = target.current;
      const k = reduce ? 1 : 1 - Math.exp(-dt * 5.5);
      for (let i = 0; i < 3; i++) c.eye[i] += (g.eye[i] - c.eye[i]) * k;
      let dyaw = g.yaw - c.yaw;
      dyaw = ((dyaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      c.yaw += dyaw * k;
      c.pitch += (g.pitch - c.pitch) * k;
      c.fov += (g.fov - c.fov) * k;

      const viewProj = multiply(perspective(c.fov * DEG, vw / vh, 0.08, 220), lookAlong(c.eye, direction(c.yaw, c.pitch)));
      const r = rectRef.current;
      const matrix = elementMatrix(viewProj, vw, vh, r.origin, r.right, r.down, holder.clientWidth || 1, holder.clientHeight || 1);
      if (matrix) {
        holder.style.transform = matrix;
        holder.style.visibility = "visible";
      } else holder.style.visibility = "hidden";

      // the picture's mean colour lights the room (read a few times a second from the stage's own canvas)
      if (frame++ % 8 === 0 && probeCtx) {
        const source = holder.querySelector("canvas");
        if (source && source.width > 0) {
          try {
            probeCtx.drawImage(source, 0, 0, 16, 9);
            const d = probeCtx.getImageData(0, 0, 16, 9).data;
            let rr = 0;
            let gg = 0;
            let bb = 0;
            for (let i = 0; i < d.length; i += 4) {
              rr += lin(d[i]);
              gg += lin(d[i + 1]);
              bb += lin(d[i + 2]);
            }
            const n = d.length / 4;
            const mix = reduce ? 1 : 0.35;
            screenColor[0] += (rr / n - screenColor[0]) * mix;
            screenColor[1] += (gg / n - screenColor[1]) * mix;
            screenColor[2] += (bb / n - screenColor[2]) * mix;
          } catch {
            /* a frame that cannot be read: keep the last colour */
          }
        }
      }

      // the stage wash takes the section's own two colours
      const state = store.get();
      const section = project.plan?.sections[state.sectionIndex ?? 0];
      const colorway = section ? sectionColors(project.plan, section) : [];
      const s = setupRef.current;
      renderer.render({
        viewProj,
        eye: c.eye,
        houseLight: s.houseLight,
        stageLight: s.stageLight,
        screenColor,
        screenCenter: r.center,
        screenSize: [r.width, r.height],
        projection: s.screenKind === "projection",
        tones: [srgb(colorway[1] ?? "#8090ff"), srgb(colorway[2] ?? "#ff9060")],
      });
      canvas.dataset.frames = String(frame);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      rendererRef.current = null;
      renderer.dispose();
    };
  }, [project, store]);

  useEffect(() => {
    meshRef.current = mesh;
    rendererRef.current?.setMesh(mesh);
  }, [mesh]);

  // a preset view keeps looking at the screen when the screen moves
  useEffect(() => {
    const view = views.find((v) => v.id === viewId);
    if (view && !view.target) {
      const a = aim(target.current.eye, rect.center);
      target.current = { ...target.current, yaw: a.yaw, pitch: a.pitch };
    }
  }, [rect, viewId, views]);

  // ---- looking around: drag to turn, wheel or pinch keys to zoom
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const k = (target.current.fov * DEG) / Math.max(200, e.currentTarget.clientHeight);
    target.current = {
      ...target.current,
      yaw: target.current.yaw - (e.clientX - d.x) * k,
      pitch: Math.max(-1.3, Math.min(1.3, target.current.pitch + (e.clientY - d.y) * k)),
    };
    // dragging follows the hand at once
    camera.current.yaw = target.current.yaw;
    camera.current.pitch = target.current.pitch;
    drag.current = { id: d.id, x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      target.current = { ...target.current, fov: Math.max(18, Math.min(85, target.current.fov * Math.exp(e.deltaY * 0.0012))) };
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);
  const lookAtScreen = () => {
    const a = aim(target.current.eye, rectRef.current.center);
    target.current = { ...target.current, yaw: a.yaw, pitch: a.pitch };
  };

  const read = viewing(venue, setup, aspect, eye);
  const onStage = eye[2] <= venue.stage.apron;
  const patch = (p: Partial<VenueSetup>) => setSetup((s) => ({ ...s, ...p }));
  // a projected picture cannot be larger than the house screen; an LED wall may fill the opening
  const fabric = setup.screenKind === "projection" ? venue.screen.surface : undefined;
  const maxWidth = fabric ? Math.min(fabric.width, fabric.height * aspect) : Math.min(venue.stage.openingWidth, venue.stage.width) - 0.4;
  const maxBottom = Math.max(0.2, venue.stage.openingHeight - (fabric ? fabric.height : rect.height) - 0.1);
  // the stage element is as many pixels wide as the projector gives the picture
  const stageWidth = rect.pixels ?? STAGE_WIDTH;
  const title = project.meta.title || project.meta.fileName || "未命名";

  return (
    <div className="flex h-dvh min-h-[560px] flex-col lg:flex-row" data-testid="venue-sim">
      <div ref={viewportRef} className="relative min-h-[46dvh] flex-1 overflow-hidden bg-black lg:min-h-0" data-venue-viewport="">
        <div
          ref={holderRef}
          className="absolute top-0 left-0 bg-black"
          style={{ width: stageWidth, height: Math.round(stageWidth / aspect), transformOrigin: "0 0", willChange: "transform", visibility: "hidden" }}
          aria-hidden="true"
          data-venue-stage=""
        >
          <StageView project={project} store={store} inspect className="absolute inset-0" style={{ aspectRatio: "auto" }} />
        </div>
        <canvas
          ref={canvasRef}
          className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="img"
          aria-label={`${venue.name}的 3D 模擬：從${views.find((v) => v.id === viewId)?.label ?? "自選位置"}看舞台`}
          data-venue-canvas=""
        />
        {failed && (
          <p className="absolute inset-0 flex items-center justify-center bg-black px-6 text-center text-[15px] leading-6 text-label-2">
            這台裝置的瀏覽器無法啟動 3D 繪圖（WebGL 2），場地模擬沒辦法顯示。
          </p>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
          <Link
            href={`/p/${project.id}/process`}
            className="pointer-events-auto inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-black/55 px-3 text-[13px] font-medium whitespace-nowrap text-white backdrop-blur-md hover:bg-black/70 max-sm:h-11"
          >
            <ArrowLeftIcon size={14} />
            設計總覽
          </Link>
          <p className="rounded-md bg-black/55 px-3 py-2 text-right text-[12px] leading-4 text-white/80 backdrop-blur-md" data-venue-readout="">
            {onStage ? (
              "站在舞台上"
            ) : (
              <>
                <span className="block text-[13px] font-semibold text-white tabular">
                  距離畫面 {read.distance.toFixed(1)} m・畫面高的 {read.heights.toFixed(1)} 倍
                </span>
                {GRADE_TEXT[read.grade]}・舒適字高至少 {Math.round(read.minLetter * 100)} cm
              </>
            )}
          </p>
        </div>

        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-linear-to-t from-black/80 to-transparent px-3 pt-8 pb-3">
          <Button variant="gray" size="icon" icon={playing ? PauseIcon : PlayIcon} onClick={togglePlay} aria-label={playing ? "暫停" : "播放"} className="size-10! shrink-0" data-venue-play="" />
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.floor(duration))}
            step={1}
            value={Math.floor(time)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="歌曲時間"
            className="h-7 min-w-0 flex-1 accent-white"
          />
          <span className="shrink-0 text-[12px] text-white/80 tabular">
            {formatTime(time)} / {formatTime(duration)}
          </span>
        </div>
        {/* the song itself; its words are on the stage */}
        <audio ref={audioRef} src={api.audioUrl(project.id)} preload="metadata" />
      </div>

      <aside className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto bg-bg p-4 lg:h-dvh lg:w-[340px]" aria-label="場地模擬的設定">
        <header>
          <h1 className="text-[17px] leading-6 font-semibold text-label">場地模擬</h1>
          <p className="mt-0.5 text-[13px] leading-5 text-label-2">
            「{title}」在{venue.place}
            {venue.name}
          </p>
        </header>

        <section aria-labelledby="venue-views">
          <h2 id="venue-views" className="mb-1.5 text-[13px] leading-5 text-label-2">
            從哪裡看
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => goTo(v)}
                aria-pressed={viewId === v.id}
                className={cx(
                  "min-h-9 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-[18px] transition-colors duration-(--dur-fast)",
                  viewId === v.id ? "bg-tint text-white" : "bg-fill-3 text-label hover:bg-fill-2",
                )}
                data-venue-view={v.id}
              >
                {v.label}
              </button>
            ))}
          </div>
          <VenueMap venue={venue} setup={setup} aspect={aspect} eye={eye} onPick={sitAt} className="mt-2.5" />
          <p className="mt-1.5 text-[12px] leading-4 text-label-2">點平面圖換位置；在畫面上拖曳可以轉頭，滾輪縮放。</p>
          <Button variant="gray" onClick={lookAtScreen} className="mt-2 w-full">
            看回畫面
          </Button>
        </section>

        <section aria-labelledby="venue-screen" className="flex flex-col gap-3">
          <h2 id="venue-screen" className="text-[13px] leading-5 text-label-2">
            畫面
          </h2>
          <SegmentedControl
            label="畫面的種類"
            fullWidth
            value={setup.screenKind}
            onChange={(screenKind) => patch({ screenKind, screenWidth: screenKind === "projection" ? venue.screen.width : setup.screenWidth, screenBottom: screenKind === "projection" ? venue.screen.bottom : setup.screenBottom })}
            options={[
              { value: "projection", label: "投影幕", caption: "場燈和舞台燈會把投影洗淡：燈越亮，黑色越灰。" },
              { value: "led", label: "LED 牆", caption: "LED 自己發光，幾乎不受場內燈光影響。" },
            ]}
          />
          <Slider label="畫面寬度" value={Math.min(setup.screenWidth, maxWidth)} min={2} max={maxWidth} step={0.1} onChange={(screenWidth) => patch({ screenWidth })} format={(v) => `${v.toFixed(1)} m`} resetValue={venue.screen.width} />
          <Slider
            label={fabric ? "投影幕下緣離舞台地板" : "畫面下緣離舞台地板"}
            value={Math.min(setup.screenBottom, maxBottom)}
            min={0}
            max={maxBottom}
            step={0.05}
            onChange={(screenBottom) => patch({ screenBottom })}
            format={(v) => `${v.toFixed(2)} m`}
            resetValue={venue.screen.bottom}
          />
          <p className="text-[12px] leading-4 text-label-2 tabular" data-venue-picture="">
            畫面 {rect.width.toFixed(1)} × {rect.height.toFixed(1)} m
            {rect.pixels ? `・投影機給這個畫面約 ${rect.pixels} × ${Math.round(rect.pixels / aspect)} 像素` : ""}
          </p>
          {fabric && Math.abs(fabric.width / fabric.height - aspect) > 0.05 && (
            <p className="text-[12px] leading-4 text-label-2">
              場地的投影幕是 {fabric.width.toFixed(1)} × {fabric.height.toFixed(1)} m，比例和這首歌的畫面不同，所以上下會留白。
            </p>
          )}
        </section>

        <section aria-labelledby="venue-lights" className="flex flex-col gap-3">
          <h2 id="venue-lights" className="text-[13px] leading-5 text-label-2">
            燈光與人
          </h2>
          <Slider label="場燈" value={setup.houseLight} min={0} max={1} step={0.01} onChange={(houseLight) => patch({ houseLight })} format={(v) => `${Math.round(v * 100)}%`} resetValue={0.08} />
          <Slider label="舞台燈" value={setup.stageLight} min={0} max={1} step={0.01} onChange={(stageLight) => patch({ stageLight })} format={(v) => `${Math.round(v * 100)}%`} resetValue={0.5} />
          <label className="flex min-h-9 items-center justify-between gap-3 text-[15px] text-label">
            樂團站在台上
            <Switch checked={setup.band} onChange={(band) => patch({ band })} aria-label="樂團站在台上" />
          </label>
          <label className="flex min-h-9 items-center justify-between gap-3 text-[15px] text-label">
            觀眾入座
            <Switch checked={setup.audience} onChange={(audience) => patch({ audience })} aria-label="觀眾入座" />
          </label>
        </section>

        <section aria-labelledby="venue-facts">
          <h2 id="venue-facts" className="mb-1.5 text-[13px] leading-5 text-label-2">
            這個模型用的場地資料
          </h2>
          <p className="mb-2 text-[12px] leading-4 text-label-2">{venue.caveat}</p>
          <dl className="divide-y divide-separator rounded-md bg-surface text-[13px] leading-[18px]">
            {venue.facts.map((f) => (
              <div key={f.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <dt className="min-w-0 text-label-2">{f.label}</dt>
                <dd className="shrink-0 text-right text-label">
                  {f.value}
                  <span className={cx("ml-1.5 text-[11px]", f.estimated ? "text-orange" : "text-label-2")}>
                    {f.estimated ? (
                      "估計"
                    ) : f.source ? (
                      <a href={f.source.url} target="_blank" rel="noreferrer" className="underline">
                        {f.source.name}
                      </a>
                    ) : (
                      "已查證"
                    )}
                  </span>
                </dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 px-3 py-2">
              <dt className="text-label-2">模型裡的座位數</dt>
              <dd className="text-label tabular">{seatCount(venue)}</dd>
            </div>
          </dl>
        </section>
      </aside>
    </div>
  );
}
