"use client";

import { forwardRef } from "react";
import type { Label } from "@/lib/twin/scene";
import { cn } from "@/lib/utils";

const TONE_DOT: Record<Label["tone"], string> = {
  neutral: "bg-muted",
  power: "bg-power",
  heat: "bg-heat",
  cool: "bg-cool",
  warn: "bg-bad",
  good: "bg-good",
};

/**
 * The scene's labels as ordinary page elements over the canvas: a leader line
 * per label first, then the labels in the order given. The scene moves each
 * one to where its 3D point lands on screen and keeps them off each other
 * (see SiteScene). They repeat what the scene's description already says, so
 * they are hidden from assistive technology.
 */
const SceneLabels = forwardRef<HTMLDivElement, { labels: Label[] }>(function SceneLabels({ labels }, ref) {
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <svg className="absolute inset-0 h-full w-full text-fg-2" aria-hidden>
        {labels.map((label) => (
          <line key={label.key} stroke="currentColor" strokeWidth={1} strokeOpacity={0.7} style={{ visibility: "hidden" }} />
        ))}
      </svg>
      {labels.map((label) => (
        <div
          key={label.key}
          data-label={label.key}
          style={{ visibility: "hidden" }}
          className={cn(
            "absolute left-0 top-0 select-none whitespace-nowrap rounded border border-line bg-surface px-1.5 py-0.5 text-center font-mono text-[10px] leading-tight text-fg will-change-transform",
            label.tone === "warn" && "border-bad",
          )}
        >
          <div>
            <span className={cn("mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle", TONE_DOT[label.tone])} />
            {label.title}
          </div>
          {label.detail && <div className="text-fg-2">{label.detail}</div>}
        </div>
      ))}
    </div>
  );
});

export default SceneLabels;
