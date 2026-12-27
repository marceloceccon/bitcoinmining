"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft, MapPin, Pause, Play } from "lucide-react";
import type { ForecastParams, InfrastructureType, LocationData } from "@/types";
import { useCalculation, useForecast, useMiners } from "@/lib/apiClient";
import { useForecastStore } from "@/lib/forecastStore";
import { PRESETS } from "@/lib/presets";
import { useFarmStore } from "@/lib/store";
import { CAMERA_PRESETS, turnHalf, type CameraPreset } from "@/lib/twin/camera";
import { detectWebgl, type WebglSupport } from "@/lib/twin/capability";
import { describeSite } from "@/lib/twin/describe";
import { layoutSite } from "@/lib/twin/layout";
import { daylight, dayOfYear, midMonthDay, solarClock, sunDirection, sunPosition } from "@/lib/twin/sun";
import { buildTimeline, clockHorizon } from "@/lib/twin/timeline";
import type { SiteLayout } from "@/lib/twin/types";
import { useRestoreFarm } from "@/lib/useRestoreFarm";
import { cn, formatHashRate, formatNumber, formatPower, formatUsd } from "@/lib/utils";
import FarmSchematic from "@/components/FarmSchematic";
import Button from "@/components/ui/Button";
import FindingsList, { findingsSummary } from "./FindingsList";
import type { CameraCommand } from "./FarmStage";
import { THERMAL_GRADIENT, thermalRange, thermalStreams, type ViewMode } from "./palette";

// three.js, the scene and the map load only in the browser, and only when shown
const FarmStage = dynamic(() => import("./FarmStage"), { ssr: false });
const LocationMapModal = dynamic(() => import("@/components/LocationMapModal"), { ssr: false });

const VIEW_MODES: { id: ViewMode; label: string; hint: string }[] = [
  { id: "site", label: "Site", hint: "The farm as built" },
  { id: "thermal", label: "Thermal", hint: "Temperatures from the cooling model" },
  { id: "airflow", label: "Airflow", hint: "Air in, air out" },
  { id: "power", label: "Power", hint: "From the grid to the miners" },
];
const HOUSING: { id: InfrastructureType; label: string }[] = [
  { id: "containers", label: "Containers" },
  { id: "racks", label: "Racks" },
];
const NO_KEYS: readonly string[] = [];
/** On a wide screen the side panels cover about a third of the width and the clock a fifth of the height */
const WIDE_INSET = { sides: 0.36, bottom: 0.2 };
const NO_INSET = { sides: 0, bottom: 0 };
/** One simulated day takes this long when the sun clock plays */
const DAY_SECONDS = 60;
/** One forecast month takes this long when the forecast plays */
const MONTH_MS = 650;

const clock = (hour: number) => {
  const minutes = Math.round((((hour % 24) + 24) % 24) * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};
const usd = (amount: number) => formatUsd(Math.round(amount));

function Readout({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <dt className="label shrink-0">{label}</dt>
      <dd className="min-w-0 text-right font-mono text-xs tabular-nums text-fg">
        {value}
        {note && <span className="block text-[11px] text-fg-2">{note}</span>}
      </dd>
    </div>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  options: { id: T; label: string; hint?: string }[];
  /** The chosen option; null for a row of one-shot actions, which have no pressed state */
  value: T | null;
  onChange: (id: T) => void;
}

function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap rounded border border-line bg-surface p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          title={option.hint}
          aria-pressed={value === null ? undefined : value === option.id}
          onClick={() => onChange(option.id)}
          className={cn(
            "rounded-sm px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-fg-2 transition-colors duration-150 hover:text-fg",
            value === option.id && "bg-fg text-bg hover:text-bg",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The thermal ramp with the model's own temperatures marked on it. */
function ThermalLegend({ layout }: { layout: SiteLayout }) {
  const { min, max } = thermalRange(layout.flows);
  const streams = thermalStreams(layout.flows);
  const marks: { label: string; at: number }[] = [{ label: "Intake", at: streams.intake }];
  if (layout.flows.airHeatKw > 0) marks.push({ label: "Exhaust", at: streams.exhaust });
  if (layout.flows.liquidHeatKw > 0) {
    marks.push({ label: "Coolant return", at: streams.ret });
    marks.push({ label: "Dry-cooler air", at: streams.plume });
  }
  return (
    <div className="panel w-full max-w-md space-y-1.5 px-3 py-2">
      <div className="flex justify-between font-mono text-[11px] tabular-nums text-fg-2">
        <span>{formatNumber(min)} °C</span>
        <span className="label">Design-day temperatures</span>
        <span>{formatNumber(max)} °C</span>
      </div>
      <div className="relative h-2.5 rounded-sm" style={{ background: THERMAL_GRADIENT }}>
        {marks.map((mark) => (
          <span key={mark.label} className="absolute top-[-3px] h-4 w-px bg-fg" style={{ left: `${Math.min(100, Math.max(0, ((mark.at - min) / (max - min)) * 100))}%` }} />
        ))}
      </div>
      <p className="font-mono text-[11px] leading-snug text-fg-2">
        {marks.map((mark) => `${mark.label} ${formatNumber(mark.at, 1)} °C${mark.at > max ? " (off the scale)" : ""}`).join(" · ")}.
        {layout.flows.liquidHeatKw > 0 && " Coolant is shown at its coldest: supplied at the ambient, which a dry cooler approaches but never reaches."} Grey parts have no temperature in the model.
      </p>
    </div>
  );
}

/**
 * The farm in 3D, full screen: the calculator's inputs on the left, what the
 * to-scale model shows on the right, and a clock for the sun and the forecast.
 * It edits the same farm as the calculator.
 */
export default function FarmExperience() {
  useRestoreFarm();
  const config = useFarmStore((state) => state.config);
  const applyPreset = useFarmStore((state) => state.applyPreset);
  const updateMinerQuantity = useFarmStore((state) => state.updateMinerQuantity);
  const addMiner = useFarmStore((state) => state.addMiner);
  const removeMiner = useFarmStore((state) => state.removeMiner);
  const updateInfrastructureType = useFarmStore((state) => state.updateInfrastructureType);
  const updateTemperature = useFarmStore((state) => state.updateTemperature);
  const updateRegional = useFarmStore((state) => state.updateRegional);
  const updateSolar = useFarmStore((state) => state.updateSolar);
  const { miners: catalog } = useMiners();
  const { data: report } = useCalculation(config);

  const layout = useMemo(() => (report ? layoutSite(config, report) : null), [config, report]);
  const description = useMemo(() => (report && layout ? describeSite(config, report, layout) : ""), [config, report, layout]);

  // ---- What this browser can do. Unknown until mounted, so the server and the first render agree.
  const [env, setEnv] = useState<{ support: WebglSupport | null; reduced: boolean; small: boolean }>({ support: null, reduced: false, small: false });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const small = window.matchMedia("(max-width: 1023px), (pointer: coarse)");
    const read = () => setEnv((current) => ({ support: current.support ?? detectWebgl(), reduced: motion.matches, small: small.matches }));
    read();
    motion.addEventListener("change", read);
    small.addEventListener("change", read);
    return () => {
      motion.removeEventListener("change", read);
      small.removeEventListener("change", read);
    };
  }, []);
  const mounted = env.support !== null;
  const canDraw = mounted && env.support !== "none" && !failed;
  // Without a GPU every frame is drawn on the processor, so the scene holds still and redraws only when something changes.
  const software = env.support === "software";
  const still = env.reduced || software;

  // ---- View
  const [mode, setMode] = useState<ViewMode>("site");
  const [view, setView] = useState<CameraCommand>({ preset: "overview", nonce: 0 });
  const [orbit, setOrbit] = useState(true);
  const [labels, setLabels] = useState(true);
  // The detailed drawing needs a graphics card with room to spare; a link can ask for either with ?look=flat or ?look=real.
  const [lookAsked, setLookAsked] = useState<"flat" | "real" | null>(null);
  const [cutaway, setCutaway] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const stopOrbit = useCallback(() => setOrbit(false), []);
  const onFail = useCallback(() => setFailed(true), []);
  const onReady = useCallback(() => undefined, []);
  const lookFrom = (preset: CameraPreset) => {
    setView((current) => ({ preset, nonce: current.nonce + 1 }));
    // Circling makes sense around the whole site, not from inside a container.
    if (preset !== "overview") setOrbit(false);
    // Going inside opens the container; any other position closes it again. The Cutaway button overrides either.
    setCutaway(preset === "inside");
  };
  const look = lookAsked ?? (env.small || software ? "flat" : "real");
  // Only a detailed container has a wall to open.
  const cutawayOffered = look === "real" && mode === "site" && (layout?.housing.some((unit) => unit.kind === "container") ?? false);
  const findings = layout?.findings ?? [];
  const highlight = useMemo(() => layout?.findings.find((finding) => finding.id === active)?.keys ?? NO_KEYS, [layout, active]);

  // ---- Sun clock: solar time at the pinned site, or the visitor's own clock over the default climate
  const site = config.temperature?.location ?? null;
  const latitude = report?.climate.lat ?? 40;
  const longitude = site?.lng ?? null;
  const [hour, setHour] = useState(10.5);
  const [today, setToday] = useState(172);
  const [sunPlaying, setSunPlaying] = useState(false);
  // A link can open the page at a set hour, view and camera position: /farm?t=12&view=thermal&cam=inside
  const hourFromLink = useRef(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const t = Number(query.get("t"));
    if (query.has("t") && Number.isFinite(t) && t >= 0 && t <= 24) {
      hourFromLink.current = true;
      setHour(t);
    }
    const wanted = query.get("view");
    if (VIEW_MODES.some((option) => option.id === wanted)) setMode(wanted as ViewMode);
    const cam = query.get("cam");
    if (CAMERA_PRESETS.some((option) => option.id === cam)) {
      setView({ preset: cam as CameraPreset, nonce: 1 });
      if (cam !== "overview") setOrbit(false);
    }
    const cut = query.get("cut");
    setCutaway(cut === "1" || (cut !== "0" && cam === "inside"));
    const wantedLook = query.get("look");
    if (wantedLook === "flat" || wantedLook === "real") setLookAsked(wantedLook);
  }, []);
  const syncNow = useCallback(
    (keepHour = false) => {
      const now = new Date();
      const at = longitude === null ? { solarHour: now.getHours() + now.getMinutes() / 60, dayOfYear: dayOfYear(now) } : solarClock(now, longitude);
      if (!keepHour) setHour(at.solarHour);
      setToday(at.dayOfYear);
    },
    [longitude],
  );
  useEffect(() => syncNow(hourFromLink.current), [syncNow]);
  useEffect(() => {
    if (!sunPlaying) return;
    const step = 50;
    const timer = setInterval(() => setHour((current) => (current + (step / 1000) * (24 / DAY_SECONDS)) % 24), step);
    return () => clearInterval(timer);
  }, [sunPlaying]);

  // ---- Forecast clock: the calculator's own projection. When its horizon stops short of the next halving it is
  // extended to pass it, never shortened, so every month it shares with the Projections tab reads the same.
  // A target-price scenario reaches its price in the last month, so its horizon is left as the user set it.
  // The longer horizon stays local to this page: the saved projection settings are not touched.
  const params = useForecastStore((state) => state.params);
  const { data: base } = useForecast(config, params);
  const halvingDate = base?.assumptions.nextHalving.estimatedDate;
  const months = useMemo(
    () => clockHorizon({ months: params.months, btcPriceModel: params.btcPriceModel }, halvingDate, new Date()),
    [halvingDate, params.months, params.btcPriceModel],
  );
  const throughHalving = useMemo(() => (months === params.months ? params : { ...params, months }), [params, months]);
  const { data: forecast } = useForecast(config, throughHalving);
  const timeline = useMemo(() => (forecast ? buildTimeline(forecast) : null), [forecast]);
  const lastStep = timeline?.frames.length ?? 0;
  const [rawStep, setStep] = useState(0);
  const [forecastPlaying, setForecastPlaying] = useState(false);
  const step = Math.min(rawStep, lastStep);
  // Step 0 is today; step n is the nth month of the forecast.
  const frame = step > 0 && timeline ? timeline.frames[step - 1] : null;
  useEffect(() => {
    if (!forecastPlaying) return;
    if (step >= lastStep) {
      setForecastPlaying(false);
      return;
    }
    const timer = setTimeout(() => setStep(step + 1), MONTH_MS);
    return () => clearTimeout(timer);
  }, [forecastPlaying, step, lastStep]);
  const coinRate = frame && timeline && timeline.firstBtcMined > 0 ? Math.min(1, Math.max(0, frame.btcMined / timeline.firstBtcMined)) : 1;

  // ---- Where the sun stands. The site's front faces the equator, so a southern site sees the compass turned half round.
  const day = frame ? midMonthDay(frame.date.getUTCMonth()) : today;
  const sun = useMemo(() => sunPosition(latitude, day, hour), [latitude, day, hour]);
  const sunVector = useMemo(() => {
    const direction = sunDirection(sun);
    return latitude < 0 ? turnHalf(direction) : direction;
  }, [sun, latitude]);
  const light = useMemo(() => daylight(latitude, day), [latitude, day]);

  const flows = layout?.flows ?? null;
  const transformer = layout?.transformers[0] ?? null;

  return (
    <div className="relative lg:h-[calc(100dvh-3.4rem)] lg:min-h-[680px] lg:overflow-hidden">
      <div data-testid="farm-stage" className="relative h-[58dvh] min-h-[320px] overflow-hidden bg-surface-2 lg:absolute lg:inset-0 lg:h-auto">
        {layout && canDraw && (
          <div role="img" aria-label={description} className="absolute inset-0" data-testid="farm-canvas">
            <FarmStage
              layout={layout}
              mode={mode}
              sun={sunVector}
              elevation={sun.elevation}
              still={still}
              low={env.small || software}
              look={look}
              cutaway={cutaway}
              labels={labels}
              highlight={highlight}
              coinRate={coinRate}
              view={view}
              inset={env.small ? NO_INSET : WIDE_INSET}
              orbit={orbit && !still}
              onGrab={stopOrbit}
              onReady={onReady}
              onFail={onFail}
            />
          </div>
        )}
        {mounted && !canDraw && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 lg:px-[22rem]" data-testid="farm-fallback">
            <FarmSchematic config={config} report={report} className="w-full max-w-3xl" />
            <p className="max-w-xl text-center text-sm text-fg-2">
              This browser could not start WebGL, so the farm is shown as a schematic. The to-scale checks and the forecast clock still work.
            </p>
          </div>
        )}
        {!layout && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <p className="text-sm text-fg-2">This farm has no miners yet. Pick a preset to start.</p>
          </div>
        )}
      </div>

      <div className="relative z-10 grid gap-3 p-3 lg:pointer-events-none lg:absolute lg:inset-0 lg:grid-cols-[19rem_minmax(0,1fr)_21rem] lg:grid-rows-[auto_minmax(0,1fr)_auto]">
        <header className="panel space-y-1 p-3 lg:pointer-events-auto lg:col-start-1 lg:row-start-1">
          <Link href="/" className="inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-wider text-muted transition-colors duration-150 hover:text-fg">
            <ArrowLeft className="h-3 w-3" aria-hidden />
            Calculator
          </Link>
          <h1 className="text-lg font-semibold tracking-tight text-fg">Your farm in 3D, to scale</h1>
          {report && (
            <p className="font-mono text-xs tabular-nums text-fg-2">
              {formatPower(report.totalPowerKw)} · {formatHashRate(report.totalHashRateThs)}
            </p>
          )}
        </header>

        {/* View controls */}
        <div className="flex flex-col items-center gap-2 lg:col-start-2 lg:row-start-1 lg:[&>*]:pointer-events-auto">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Segmented label="View" options={VIEW_MODES} value={mode} onChange={setMode} />
            <Segmented label="Camera position" options={CAMERA_PRESETS} value={null} onChange={lookFrom} />
            <div className="inline-flex rounded border border-line bg-surface p-0.5">
              {[
                { label: "Labels", on: labels, toggle: () => setLabels((value) => !value) },
                ...(cutawayOffered ? [{ label: "Cutaway", on: cutaway, toggle: () => setCutaway((value) => !value) }] : []),
                { label: "Orbit", on: orbit && !still, toggle: () => setOrbit((value) => !value), disabled: still },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  aria-pressed={item.on}
                  disabled={item.disabled}
                  onClick={item.toggle}
                  className={cn(
                    "rounded-sm px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-fg-2 transition-colors duration-150 hover:text-fg disabled:opacity-50",
                    item.on && "bg-fg text-bg hover:text-bg",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {mode === "thermal" && layout && <ThermalLegend layout={layout} />}
        </div>

        {/* Clock */}
        <section aria-label="Clock" className="panel space-y-2 p-3 lg:pointer-events-auto lg:col-start-2 lg:row-start-3 lg:mx-auto lg:w-full lg:max-w-2xl">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button size="sm" aria-label={sunPlaying ? "Pause the sun" : "Play a day"} aria-pressed={sunPlaying} onClick={() => setSunPlaying((value) => !value)} className="w-8 px-0">
              {sunPlaying ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
            </Button>
            <label className="flex min-w-[10rem] flex-1 items-center gap-3">
              <span className="label w-16 shrink-0">Sun</span>
              <input
                type="range"
                min={0}
                max={24}
                step={0.05}
                value={hour}
                onChange={(event) => {
                  setSunPlaying(false);
                  setHour(Number(event.target.value));
                }}
                aria-valuetext={`${clock(hour)} solar time`}
                className="min-w-0 flex-1"
              />
            </label>
            <span className="w-40 shrink-0 font-mono text-xs tabular-nums text-fg sm:text-right" data-testid="sun-readout">
              {clock(hour)} solar · {sun.elevation > 0 ? `${formatNumber(sun.elevation)}° up` : "night"}
            </span>
            <Button
              size="sm"
              onClick={() => {
                setSunPlaying(false);
                hourFromLink.current = false;
                syncNow();
              }}
            >
              Now
            </Button>
          </div>
          <p className="font-mono text-[11px] leading-snug text-fg-2">
            {site ? site.city : "No site pinned: temperate default"} · {formatNumber(Math.abs(latitude), 1)}° {latitude < 0 ? "S" : "N"}
            {light ? ` · sunrise ${clock(light.sunrise)}, sunset ${clock(light.sunset)}` : ""}
            {frame ? ` · mid-${frame.label.split(" ")[0]} sun` : ""}
            {canDraw && software ? " · no graphics processor here, so motion is paused" : ""}
          </p>
          {mounted && timeline && lastStep > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-2">
                <Button
                  size="sm"
                  aria-label={forecastPlaying ? "Pause the forecast" : "Play the forecast"}
                  aria-pressed={forecastPlaying}
                  onClick={() => {
                    if (!forecastPlaying && step >= lastStep) setStep(0);
                    setForecastPlaying((value) => !value);
                  }}
                  className="w-8 px-0"
                >
                  {forecastPlaying ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
                </Button>
                <label className="flex min-w-[10rem] flex-1 items-center gap-3">
                  <span className="label w-16 shrink-0">Forecast</span>
                  <span className="relative min-w-0 flex-1">
                    <input
                      type="range"
                      min={0}
                      max={lastStep}
                      step={1}
                      value={step}
                      onChange={(event) => {
                        setForecastPlaying(false);
                        setStep(Number(event.target.value));
                      }}
                      aria-valuetext={frame ? frame.label : "Today"}
                      className="block w-full"
                    />
                    {timeline.halvingIndex !== null && (
                      <span aria-hidden title="Halving" className="pointer-events-none absolute -bottom-1 h-1.5 w-0.5 bg-btc" style={{ left: `${((timeline.halvingIndex + 1) / lastStep) * 100}%` }} />
                    )}
                    {timeline.paybackIndex !== null && (
                      <span aria-hidden title="Payback" className="pointer-events-none absolute -bottom-1 h-1.5 w-0.5 bg-good" style={{ left: `${((timeline.paybackIndex + 1) / lastStep) * 100}%` }} />
                    )}
                  </span>
                </label>
                <span className="w-40 shrink-0 font-mono text-xs tabular-nums text-fg sm:text-right" data-testid="forecast-readout">
                  {frame ? frame.label : "Today"}
                  {frame?.halving ? " · halving" : ""}
                </span>
                <Button size="sm" onClick={() => { setForecastPlaying(false); setStep(0); }}>
                  Today
                </Button>
              </div>
              <p className="font-mono text-[11px] leading-snug text-fg-2" data-testid="forecast-detail">
                {frame ? (
                  <>
                    Subsidy {formatNumber(frame.blockReward, 3)} BTC · mined {formatNumber(frame.btcMined, 4)} BTC · revenue {usd(frame.revenueUsd)} · costs {usd(frame.opexUsd)} ·{" "}
                    <span className={frame.marginUsd >= 0 ? "text-good" : "text-bad"}>margin {usd(frame.marginUsd)}</span> · position {usd(frame.netPositionUsd)}
                    {frame.paidBack ? " · paid back" : ""}
                  </>
                ) : (
                  <>
                    {lastStep} months
                    {timeline.halvingIndex !== null
                      ? `, through the halving in ${timeline.frames[timeline.halvingIndex].label}`
                      : ", ending before the next halving (the target-price scenario keeps the horizon set in Projections)"}
                    .{" "}
                    {timeline.paybackIndex !== null ? `Pays back in ${timeline.frames[timeline.paybackIndex].label}.` : "Does not pay back within it."} Orange dots over the housing are bitcoin mined: they thin
                    as the monthly yield falls.
                  </>
                )}
              </p>
            </>
          )}
        </section>

        {/* Inputs: the same farm the calculator edits */}
        <section aria-label="Farm inputs" className="panel space-y-3 p-3 lg:pointer-events-auto lg:col-start-1 lg:row-span-2 lg:row-start-2 lg:max-h-full lg:self-start lg:overflow-y-auto">
          <div className="space-y-1.5">
            <p className="label">Start from</p>
            <div className="grid grid-cols-2 gap-1.5">
              {PRESETS.map((preset) => (
                <Button key={preset.id} size="sm" onClick={() => applyPreset(preset.id)}>
                  {preset.name}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="label">Miners</p>
            {config.miners.map(({ miner, quantity }) => (
              <div key={miner.id} className="flex items-center gap-1.5">
                <select
                  aria-label={`Model, currently ${miner.name}`}
                  value={miner.id}
                  onChange={(event) => {
                    const next = catalog.find((candidate) => candidate.id === event.target.value);
                    if (!next || config.miners.some((row) => row.miner.id === next.id)) return;
                    removeMiner(miner.id);
                    addMiner({ miner: next, quantity });
                  }}
                  className="h-8 min-w-0 flex-1 rounded border border-line bg-surface px-1.5 text-xs text-fg"
                >
                  {catalog
                    .filter((candidate) => candidate.id === miner.id || candidate.status !== "announced")
                    .map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name}
                      </option>
                    ))}
                </select>
                <input
                  type="number"
                  aria-label={`Quantity of ${miner.name}`}
                  min={1}
                  max={100000}
                  value={quantity}
                  onChange={(event) => {
                    const value = Math.round(Number(event.target.value));
                    if (Number.isFinite(value) && value >= 1) updateMinerQuantity(miner.id, Math.min(100000, value));
                  }}
                  className="h-8 w-20 rounded border border-line bg-surface px-1.5 text-right font-mono text-xs tabular-nums text-fg"
                />
              </div>
            ))}
            {config.miners.length === 0 && <p className="text-xs text-fg-2">No miners. Pick a preset above.</p>}
          </div>

          <div className="space-y-1.5">
            <p className="label">Housing</p>
            <Segmented label="Housing" options={HOUSING} value={config.infrastructureType} onChange={updateInfrastructureType} />
          </div>

          <div className="space-y-1.5">
            <p className="label">Site</p>
            <p className="text-xs text-fg-2">
              {site
                ? `${site.city}: design day ${formatNumber(site.maxTempC)} °C, ${formatNumber(site.avgHumidityPercent)}% humidity.`
                : "No site pinned. Sun and cooling use a temperate default at 40° N."}
            </p>
            <Button size="sm" onClick={() => setMapOpen(true)}>
              <MapPin className="h-3.5 w-3.5" aria-hidden />
              {site ? "Move the site" : "Pin the site"}
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="label block">Power, $/kWh</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.005}
                value={config.regional.electricityPriceKwh}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value) && value >= 0) updateRegional({ electricityPriceKwh: value });
                }}
                className="h-8 w-full rounded border border-line bg-surface px-1.5 text-right font-mono text-xs tabular-nums text-fg"
              />
            </label>
            <label className="space-y-1">
              <span className="label block">Solar, {formatNumber(config.solar.coveragePercent)}%</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={config.solar.coveragePercent}
                onChange={(event) => updateSolar({ coveragePercent: Number(event.target.value) })}
                className="h-8 w-full"
              />
            </label>
          </div>
        </section>

        {/* What the model shows */}
        <section aria-labelledby="farm-readouts" className="panel space-y-3 p-3 lg:pointer-events-auto lg:col-start-3 lg:row-span-3 lg:row-start-1 lg:max-h-full lg:self-start lg:overflow-y-auto">
          <h2 id="farm-readouts" className="label">
            Engineering readout
          </h2>
          {layout && flows && report ? (
            <dl className="divide-y divide-line">
              <Readout label="Load" value={formatPower(flows.powerKw)} note={`${formatNumber(flows.kva, 1)} kVA`} />
              <Readout
                label="Transformer"
                value={transformer ? `${layout.totals.transformers} × ${formatNumber(transformer.kva)} kVA` : "None needed"}
                note={flows.transformerLoad !== null ? `${formatNumber(flows.transformerLoad * 100)}% loaded, ${transformer?.phase === 3 ? "three-phase" : "single-phase"}` : undefined}
              />
              <Readout
                label="Current"
                value={flows.ampsPerLine !== null ? `${formatNumber(flows.ampsPerLine)} A per line` : `${formatNumber(flows.ampsSinglePhase)} A`}
                note={flows.ampsPerLine !== null ? "three-phase, 380/220 V" : "single-phase, 220 V"}
              />
              {flows.airHeatKw > 0 && (
                <Readout
                  label="Air"
                  value={`${formatNumber(flows.airRequiredM3h)} m³/h`}
                  note={`${formatNumber(flows.ambientC)} °C in, ${formatNumber(flows.exhaustC)} °C out${flows.airUtilisation !== null ? `, fans at ${formatNumber(flows.airUtilisation * 100)}%` : ""}`}
                />
              )}
              {flows.liquidHeatKw > 0 && (
                <Readout
                  label="Liquid"
                  value={formatPower(flows.liquidHeatKw)}
                  note={
                    flows.coolantM3h && flows.coolantDeltaT
                      ? `${formatNumber(flows.coolantM3h[0])}–${formatNumber(flows.coolantM3h[1])} m³/h, ${formatNumber(flows.coolantDeltaT[0], 1)}–${formatNumber(flows.coolantDeltaT[1], 1)} K rise`
                      : `dry coolers at ${formatNumber((flows.liquidUtilisation ?? 0) * 100)}%`
                  }
                />
              )}
              <Readout
                label="Housing"
                value={`${formatNumber(layout.totals.housingUnits)} ${layout.infrastructure === "containers" ? "container" : "rack bay"}${layout.totals.housingUnits === 1 ? "" : "s"}`}
                note={`${formatNumber(layout.totals.miners)} miner${layout.totals.miners === 1 ? "" : "s"}`}
              />
              <Readout label="Pad" value={`${formatNumber(layout.footprint.width)} × ${formatNumber(layout.footprint.depth)} m`} note={`${formatNumber(layout.footprint.areaM2)} m² fenced`} />
            </dl>
          ) : (
            <p className="text-xs text-fg-2">Add miners to see the readout.</p>
          )}

          <div className="space-y-1.5">
            <h2 className="label">To-scale check: {layout ? findingsSummary(findings) : "no farm"}</h2>
            {layout && <FindingsList findings={findings} active={active} onToggle={(id) => setActive((current) => (current === id ? null : id))} />}
          </div>
          <p className="text-[11px] leading-snug text-fg-2">
            Sizes come from maker documents; clearances and arrangement are this model&apos;s assumptions. Costs and yields are the calculator&apos;s and do not change here.{" "}
            <Link href="/methodology" className="underline underline-offset-2 hover:text-fg">
              Methodology
            </Link>
          </p>
        </section>
      </div>

      {mapOpen && (
        <LocationMapModal
          onClose={() => setMapOpen(false)}
          onConfirm={(location: LocationData) => {
            updateTemperature({ location });
            setMapOpen(false);
          }}
        />
      )}
    </div>
  );
}
