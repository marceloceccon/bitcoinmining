"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { FarmConfig } from "@/types";
import type { FarmReport } from "@/lib/farmReport";
import {
  detectWebgl,
  heroView,
  readHeroChoice,
  saveHeroChoice,
  type HeroChoice,
  type WebglSupport,
} from "@/lib/twin/capability";
import { formatHashRate, formatPower } from "@/lib/utils";
import { cn } from "@/lib/utils";
import FarmSchematic from "@/components/FarmSchematic";

// three.js and the scene load only when the 3D view is actually shown
const HeroTwin = dynamic(() => import("@/components/twin/HeroTwin"), { ssr: false });

/** The hero's two-column breakpoint (Tailwind `lg`) */
const WIDE_QUERY = "(min-width: 1024px)";

interface FarmHeroProps {
  config: FarmConfig;
  report: FarmReport | null;
}

/**
 * The live farm in the hero. The SVG schematic is the first paint and stays the
 * fallback; where the 3D twin can run well it takes over once the page is idle.
 * The box keeps one size for both, so the swap moves nothing on the page.
 */
export default function FarmHero({ config, report }: FarmHeroProps) {
  const box = useRef<HTMLDivElement>(null);
  // null until mounted: the server and the first client render always show the schematic
  const [support, setSupport] = useState<WebglSupport | null>(null);
  const [choice, setChoice] = useState<HeroChoice>(null);
  const [env, setEnv] = useState({ reducedMotion: false, wideViewport: false, saveData: false });
  const [armed, setArmed] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const wide = window.matchMedia(WIDE_QUERY);
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const read = () => setEnv({ reducedMotion: motion.matches, wideViewport: wide.matches, saveData: !!connection?.saveData });
    read();
    setChoice(readHeroChoice(window.location.search));
    setSupport(detectWebgl());
    motion.addEventListener("change", read);
    wide.addEventListener("change", read);
    return () => {
      motion.removeEventListener("change", read);
      wide.removeEventListener("change", read);
    };
  }, []);

  const view = heroView({ support: failed ? "none" : (support ?? "none"), choice, ...env });
  const show3d = view.show3d && report !== null;

  // Wait until the hero is on screen and the main thread is idle before loading the 3D code
  useEffect(() => {
    if (!show3d || armed) return;
    const node = box.current;
    if (!node) return;
    let idle = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => setArmed(true);
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      if (choice === "3d") arm(); // asked for: no reason to wait
      else if ("requestIdleCallback" in window) idle = window.requestIdleCallback(arm, { timeout: 2500 });
      else timer = setTimeout(arm, 800);
    });
    io.observe(node);
    return () => {
      io.disconnect();
      if (idle) window.cancelIdleCallback(idle);
      if (timer) clearTimeout(timer);
    };
  }, [show3d, armed, choice]);

  const choose = (next: Exclude<HeroChoice, null>) => {
    setChoice(next);
    saveHeroChoice(next);
    if (next === "schematic") setReady(false);
  };
  const onReady = useCallback(() => setReady(true), []);
  const onFail = useCallback(() => {
    setFailed(true);
    setReady(false);
  }, []);

  const twinOnScreen = show3d && armed && ready;

  return (
    <div className="panel p-3">
      <div className="flex items-center justify-between gap-3 px-1 pb-1">
        <span className="label">{twinOnScreen ? "Live farm · to scale" : "Live farm schematic"}</span>
        <div className="flex items-center gap-3">
          {report && (
            <span className="label">
              {formatPower(report.totalPowerKw)} · {formatHashRate(report.totalHashRateThs)}
            </span>
          )}
          {view.canSwitch && report && (
            <div role="group" aria-label="Farm view" className="hidden rounded border border-line p-0.5 lg:inline-flex">
              {(["schematic", "3d"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={show3d === (id === "3d")}
                  onClick={() => choose(id)}
                  className={cn(
                    "rounded-sm px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider text-muted transition-colors duration-150 hover:text-fg",
                    show3d === (id === "3d") && "bg-surface-2 text-fg",
                  )}
                >
                  {id === "3d" ? "3D" : "Schematic"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div ref={box} className="relative aspect-[72/25] lg:aspect-[2/1]">
        <div
          className={cn("absolute inset-0 flex items-center transition-opacity duration-300", twinOnScreen && "opacity-0")}
          aria-hidden={twinOnScreen || undefined}
        >
          <FarmSchematic config={config} report={report} className="w-full" />
        </div>
        {show3d && armed && report && (
          <div
            role={ready ? "img" : undefined}
            aria-label={ready ? "Farm schematic in 3D, drawn to scale." : undefined}
            aria-hidden={ready ? undefined : true}
            className={cn("absolute inset-0 transition-opacity duration-300", ready ? "opacity-100" : "opacity-0")}
          >
            <HeroTwin config={config} report={report} still={view.still} onReady={onReady} onFail={onFail} />
          </div>
        )}
      </div>

      <div className="flex items-center justify-end px-1 pt-2">
        <Link
          href="/farm"
          prefetch={false}
          className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-muted transition-colors duration-150 hover:text-fg"
        >
          Enter the farm in 3D
          <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
