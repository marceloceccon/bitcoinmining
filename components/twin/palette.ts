/**
 * Colours for the 3D twin. The homepage hero draws with the page's own
 * design tokens, so it changes with the theme like everything around it. The
 * full-screen farm uses a fixed daylight palette under a real sky. Thermal
 * view replaces either with a temperature ramp.
 */
import type { SiteFlows } from "@/lib/twin/types";

export type ViewMode = "site" | "thermal" | "airflow" | "power";

export interface Palette {
  pad: string;
  padLine: string;
  shell: string;
  shellOpacity: number;
  edge: string;
  floor: string;
  shelf: string;
  slat: string;
  /** Air-cooled miners: casing, and the fan ends */
  miner: string;
  minerFace: string;
  /** Liquid-cooled miners: casing, and the ends with the coolant ports */
  minerLiquid: string;
  minerLiquidFace: string;
  fanFrame: string;
  rotor: string;
  cooler: string;
  coolerCoil: string;
  transformer: string;
  fin: string;
  cabinet: string;
  concrete: string;
  steel: string;
  pole: string;
  wire: string;
  pv: string;
  figure: string;
  fence: string;
  power: string;
  supply: string;
  ret: string;
  intake: string;
  exhaust: string;
  /** Air leaving the dry coolers */
  plume: string;
  coin: string;
  warn: string;
  /** 0–1: how strongly air and heat particles show */
  particleOpacity: number;
  /** 0–1: how strongly cables and pipes show */
  runOpacity: number;
  /** Light the surfaces give off on their own, 0–1 (thermal view is self-lit) */
  glow: number;
}

type Rgb = [number, number, number];

const toHex = ([r, g, b]: Rgb) => `#${[r, g, b].map((value) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0")).join("")}`;

function parse(color: string): Rgb {
  const hex = color.replace("#", "");
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** Blend two hex colours; `amount` 0 gives the first, 1 the second. */
export function mix(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return toHex([ar + (br - ar) * amount, ag + (bg - ag) * amount, ab + (bb - ab) * amount]);
}

export const TOKEN_NAMES = ["bg", "surface", "surface-2", "fg", "fg-2", "muted", "faint", "line", "line-strong", "btc", "good", "bad", "warn", "heat", "cool", "power"] as const;
export type TokenName = (typeof TOKEN_NAMES)[number];
export type Tokens = Record<TokenName, string>;

/** The design tokens as hex colours, read from the document (they are stored as "r g b" triplets). */
export function readTokens(): Tokens {
  const style = getComputedStyle(document.documentElement);
  const out = {} as Tokens;
  for (const name of TOKEN_NAMES) {
    const parts = style.getPropertyValue(`--${name}`).trim().split(/[\s,]+/).map(Number);
    out[name] = parts.length >= 3 && parts.every(Number.isFinite) ? toHex([parts[0], parts[1], parts[2]]) : "#808080";
  }
  return out;
}

/** The homepage look: ink on the panel, with the semantic hues kept for power, cold air and heat. */
export function tokenPalette(t: Tokens): Palette {
  return {
    pad: mix(t.surface, t.fg, 0.07),
    padLine: t["line-strong"],
    shell: mix(t.surface, t.fg, 0.25),
    shellOpacity: 0.26,
    edge: t["fg-2"],
    floor: mix(t["fg-2"], t.surface, 0.35),
    shelf: mix(t.muted, t.surface, 0.3),
    slat: mix(t.muted, t.surface, 0.2),
    miner: mix(t.fg, t.surface, 0.32),
    minerFace: mix(t.fg, t.surface, 0.05),
    minerLiquid: mix(mix(t.fg, t.surface, 0.32), t.cool, 0.22),
    minerLiquidFace: mix(mix(t.fg, t.surface, 0.05), t.cool, 0.3),
    fanFrame: mix(t["fg-2"], t.surface, 0.25),
    rotor: t.fg,
    cooler: mix(t["fg-2"], t.surface, 0.55),
    coolerCoil: mix(t["fg-2"], t.surface, 0.2),
    transformer: mix(t["fg-2"], t.surface, 0.3),
    fin: mix(t["fg-2"], t.surface, 0.1),
    cabinet: mix(t["fg-2"], t.surface, 0.45),
    concrete: mix(t["line-strong"], t.surface, 0.45),
    steel: t.muted,
    pole: t.muted,
    wire: t["fg-2"],
    pv: mix(t.cool, t.fg, 0.55),
    figure: t["fg-2"],
    fence: t["line-strong"],
    power: t.power,
    supply: t.cool,
    ret: t.heat,
    intake: t.cool,
    exhaust: t.heat,
    plume: mix(t.heat, t.warn, 0.4),
    coin: t.btc,
    warn: t.bad,
    particleOpacity: 0.8,
    runOpacity: 0.95,
    glow: 0,
  };
}

/** The full-screen look: white containers on a gravel pad in daylight. */
export const DAYLIGHT_PALETTE: Palette = {
  pad: "#8f8b80",
  padLine: "#b9b5a8",
  shell: "#f1f2ef",
  shellOpacity: 0.32,
  edge: "#f8f8f6",
  floor: "#4a4f55",
  shelf: "#868d95",
  slat: "#c5c9c6",
  miner: "#40464d",
  minerFace: "#16191c",
  minerLiquid: "#3a4a57",
  minerLiquidFace: "#152833",
  fanFrame: "#aeb4b9",
  rotor: "#23272b",
  cooler: "#cdd2d6",
  coolerCoil: "#6c757d",
  transformer: "#5d7462",
  fin: "#4c5f50",
  cabinet: "#9da6ab",
  concrete: "#bdbab0",
  steel: "#8d9399",
  pole: "#6d5c49",
  wire: "#1d2023",
  pv: "#1b3357",
  figure: "#f28c28",
  fence: "#a4aab0",
  power: "#f5c542",
  supply: "#4cc9f0",
  ret: "#ff6b35",
  intake: "#7fd8f5",
  exhaust: "#ff7a45",
  plume: "#ffb07a",
  coin: "#f7931a",
  warn: "#ff3b30",
  particleOpacity: 0.85,
  runOpacity: 1,
  glow: 0,
};

/** Dark blue through magenta and orange to pale yellow, like a thermal camera. */
const THERMAL_STOPS: [number, string][] = [
  [0, "#0b0724"],
  [0.22, "#420a68"],
  [0.45, "#932667"],
  [0.65, "#dd513a"],
  [0.84, "#fca50a"],
  [1, "#fcffa4"],
];

/** Colour at a position on the thermal ramp, 0 (coldest) to 1 (hottest). */
export function thermalColor(position: number): string {
  const p = Math.max(0, Math.min(1, position));
  for (let i = 1; i < THERMAL_STOPS.length; i += 1) {
    const [end, colour] = THERMAL_STOPS[i];
    const [start, previous] = THERMAL_STOPS[i - 1];
    if (p <= end) return mix(previous, colour, (p - start) / (end - start));
  }
  return THERMAL_STOPS[THERMAL_STOPS.length - 1][1];
}

export const THERMAL_GRADIENT = `linear-gradient(90deg, ${THERMAL_STOPS.map(([stop, colour]) => `${colour} ${stop * 100}%`).join(", ")})`;

/** Coolant temperature rise for the thermal view: from the makers' flow figures, else the dry coolers' rating point. */
export function coolantRise(flows: SiteFlows): number {
  return flows.coolantDeltaT?.[1] ?? flows.ratedCoolantDeltaT ?? 5;
}

/** The ramp runs from 10 K under the design ambient to 5 K over the hottest stream. */
export function thermalRange(flows: SiteFlows): { min: number; max: number } {
  const hottest = Math.max(flows.airHeatKw > 0 ? flows.exhaustC : flows.ambientC, flows.liquidHeatKw > 0 ? flows.ambientC + coolantRise(flows) : flows.ambientC);
  return { min: flows.ambientC - 10, max: Math.max(flows.ambientC + 15, hottest + 5) };
}

/** Parts the model gives no temperature: drawn off the ramp, in grey. */
export const THERMAL_NEUTRAL = { dark: "#15141d", mid: "#262431", light: "#55526a" } as const;

/** The temperatures the thermal view draws, °C. All are the engine's, or follow from its figures and the catalog's. */
export function thermalStreams(flows: SiteFlows) {
  const rise = coolantRise(flows);
  return {
    intake: flows.ambientC,
    exhaust: flows.exhaustC,
    airMiner: flows.ambientC + flows.airDeltaT / 2,
    /** Coolant is drawn from the design ambient: a floor a dry cooler approaches and never reaches (the catalog states no approach to add) */
    supply: flows.ambientC,
    ret: flows.ambientC + rise,
    liquidMiner: flows.ambientC + rise / 2,
    plume: flows.ambientC + (flows.coolerAirDeltaT ?? rise),
  };
}

/**
 * Thermal view: only what the engine gives a temperature is on the ramp. Air
 * enters at the design ambient and leaves at ambient plus the design rise;
 * coolant runs from the ambient up by its own rise; a miner sits at the mean of
 * the stream that cools it. Everything else is grey.
 */
export function thermalPalette(flows: SiteFlows, base: Palette): Palette {
  const { min, max } = thermalRange(flows);
  const at = (celsius: number) => thermalColor((celsius - min) / (max - min));
  const t = thermalStreams(flows);
  const { dark, mid, light } = THERMAL_NEUTRAL;
  return {
    ...base,
    pad: dark,
    padLine: mid,
    shell: mid,
    shellOpacity: 0.16,
    edge: light,
    floor: mid,
    shelf: mid,
    slat: mid,
    miner: at(t.airMiner),
    minerFace: at(t.exhaust),
    minerLiquid: at(t.liquidMiner),
    minerLiquidFace: at(t.ret),
    fanFrame: mid,
    rotor: at(t.exhaust),
    cooler: at(t.liquidMiner),
    coolerCoil: at(t.ret),
    transformer: mid,
    fin: mid,
    cabinet: mid,
    concrete: mid,
    steel: mid,
    pole: mid,
    wire: light,
    pv: mid,
    figure: light,
    fence: mid,
    power: light,
    supply: at(t.supply),
    ret: at(t.ret),
    intake: at(t.intake),
    exhaust: at(t.exhaust),
    plume: at(t.plume),
    coin: light,
    particleOpacity: 0.9,
    runOpacity: 1,
    glow: 0.85,
  };
}

/** Airflow and power views keep the base colours and push everything but their subject back. */
export function modePalette(mode: ViewMode, base: Palette, flows: SiteFlows): Palette {
  if (mode === "thermal") return thermalPalette(flows, base);
  if (mode === "site") return base;
  const fade = (colour: string) => mix(colour, base.pad, 0.6);
  const faded: Palette = {
    ...base,
    shellOpacity: base.shellOpacity * 0.45,
    floor: fade(base.floor),
    shelf: fade(base.shelf),
    miner: fade(base.miner),
    minerFace: fade(base.minerFace),
    minerLiquid: fade(base.minerLiquid),
    minerLiquidFace: fade(base.minerLiquidFace),
    cooler: fade(base.cooler),
    coolerCoil: fade(base.coolerCoil),
    concrete: fade(base.concrete),
    pv: fade(base.pv),
    cabinet: mode === "power" ? base.cabinet : fade(base.cabinet),
    transformer: mode === "power" ? base.transformer : fade(base.transformer),
    fin: mode === "power" ? base.fin : fade(base.fin),
    fanFrame: mode === "airflow" ? base.fanFrame : fade(base.fanFrame),
    rotor: mode === "airflow" ? base.rotor : fade(base.rotor),
    slat: mode === "airflow" ? base.slat : fade(base.slat),
  };
  return mode === "airflow"
    ? { ...faded, particleOpacity: 1, runOpacity: 0.18 }
    : { ...faded, particleOpacity: 0.12, runOpacity: 1 };
}
