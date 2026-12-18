"use client";

// 場地模擬: the hall from above. Shows where the viewer sits and which way the screen is; a click
// (or the arrow keys on the marker) moves the viewer there.

import type { KeyboardEvent, MouseEvent } from "react";
import { cx } from "@/components/ui";
import { screenRect, seatsOf } from "@/lib/venue/model";
import type { VenueSetup, VenueSpec } from "@/lib/venue/types";

export function VenueMap({
  venue,
  setup,
  aspect,
  eye,
  onPick,
  className,
}: {
  venue: VenueSpec;
  setup: VenueSetup;
  aspect: number;
  eye: readonly [number, number, number];
  onPick: (x: number, z: number) => void;
  className?: string;
}) {
  const { hall, stage } = venue;
  const pad = 0.6;
  const x0 = -hall.width / 2 - pad;
  const z0 = -stage.depth - pad;
  const w = hall.width + pad * 2;
  const h = hall.depth + stage.depth + pad * 2;
  const rect = screenRect(venue, setup, aspect);
  const seats = seatsOf(venue.seating);
  const sw = venue.seating.seatWidth;
  // the forestage in plan: straight at the front, rounded at the corners
  const r = Math.max(0.2, stage.apron - 0.08);
  const half = stage.apronWidth / 2;
  const apron = `M ${-half - r} 0 A ${r} ${r} 0 0 0 ${-half} ${stage.apron} L ${half} ${stage.apron} A ${r} ${r} 0 0 0 ${half + r} 0 Z`;

  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onPick(x0 + ((e.clientX - box.left) / box.width) * w, z0 + ((e.clientY - box.top) / box.height) * h);
  };
  const nudge = (e: KeyboardEvent<SVGGElement>) => {
    const step = e.shiftKey ? 3 : 1;
    const pitch = venue.seating.pitch;
    const d: Record<string, [number, number]> = { ArrowLeft: [-sw * step, 0], ArrowRight: [sw * step, 0], ArrowUp: [0, -pitch * step], ArrowDown: [0, pitch * step] };
    const move = d[e.key];
    if (!move) return;
    e.preventDefault();
    e.stopPropagation();
    onPick(eye[0] + move[0], eye[2] + move[1]);
  };

  return (
    <svg
      viewBox={`${x0} ${z0} ${w} ${h}`}
      className={cx("block w-full cursor-crosshair rounded-md bg-surface", className)}
      style={{ aspectRatio: `${w} / ${h}`, maxHeight: 320 }}
      onClick={pick}
      role="group"
      aria-label={`${venue.name}平面圖：舞台在上方。點一下換到那個位置看。`}
      data-venue-map=""
    >
      <rect x={-hall.width / 2} y={0} width={hall.width} height={hall.depth} fill="none" stroke="currentColor" strokeWidth={0.08} className="text-label-3" />
      <rect x={-venue.stage.openingWidth / 2} y={-stage.depth} width={venue.stage.openingWidth} height={stage.depth} className="fill-fill-2" />
      {stage.apron > 0 && <path d={apron} className="fill-fill-2" />}
      <text x={0} y={-0.6} textAnchor="middle" fontSize={0.8} className="fill-label-2 select-none">
        舞台
      </text>
      <line x1={-rect.width / 2} x2={rect.width / 2} y1={-venue.screen.setback} y2={-venue.screen.setback} strokeWidth={0.24} strokeLinecap="round" className="stroke-tint" />
      {seats.map((q, i) => (
        <rect
          key={i}
          x={-sw / 2 + 0.06}
          y={-0.3}
          width={sw - 0.12}
          height={0.44}
          rx={0.06}
          transform={`translate(${q.x} ${q.z}) rotate(${(-q.yaw * 180) / Math.PI})`}
          className="fill-fill-1"
        />
      ))}
      <rect x={-venue.desk.width / 2} y={venue.desk.z - venue.desk.depth / 2} width={venue.desk.width} height={venue.desk.depth} rx={0.1} className="fill-fill-2" />
      <text x={0} y={venue.desk.z + 0.25} textAnchor="middle" fontSize={0.6} className="fill-label-2 select-none">
        音控台
      </text>
      {/* the viewer, and the sight line to the middle of the screen */}
      <line x1={eye[0]} y1={eye[2]} x2={0} y2={-venue.screen.setback} strokeWidth={0.05} strokeDasharray="0.25 0.2" className="stroke-tint" opacity={0.7} />
      <g tabIndex={0} role="button" aria-label={`觀看位置：離舞台前緣 ${Math.max(0, eye[2]).toFixed(1)} 公尺。方向鍵移動。`} onKeyDown={nudge} onClick={(e) => e.stopPropagation()} className="outline-none focus-visible:[&>circle:first-child]:stroke-white" data-venue-eye="">
        <circle cx={eye[0]} cy={eye[2]} r={0.62} className="fill-tint" stroke="transparent" strokeWidth={0.14} />
        <circle cx={eye[0]} cy={eye[2]} r={0.22} fill="white" />
      </g>
      <text x={-hall.width / 2 + 0.3} y={hall.depth - 0.35} fontSize={0.6} className="fill-label-3 select-none">
        {hall.width.toFixed(1)} × {hall.depth.toFixed(1)} m
      </text>
    </svg>
  );
}
