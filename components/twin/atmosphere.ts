/**
 * Light and air for the full-screen farm, from how high the sun stands. Pure,
 * so the day, dusk and night looks can be checked without a renderer.
 */
import { mix } from "./palette";

export interface Atmosphere {
  /** 0 at night, 1 in full daylight */
  day: number;
  sunIntensity: number;
  sunColor: string;
  /** Moonlight, for when the sun is down */
  moonIntensity: number;
  skyColor: string;
  groundColor: string;
  skyIntensity: number;
  /** Colour the far ground fades to: the horizon */
  fog: string;
  exposure: number;
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** `elevation` is the sun's height over the horizon in degrees (negative at night). */
export function atmosphere(elevation: number): Atmosphere {
  const day = smooth(-6, 10, elevation);
  const high = smooth(0, 28, elevation);
  return {
    day,
    sunIntensity: 3.6 * smooth(-1.5, 14, elevation),
    sunColor: mix("#ffb680", "#fff3de", high),
    moonIntensity: 1.1 * (1 - smooth(-8, 0, elevation)),
    skyColor: mix("#33457e", mix("#eab596", "#cfe0ff", high), day),
    groundColor: mix("#10131f", "#8c8672", day),
    skyIntensity: lerp(1.3, 2.1, day),
    fog: mix("#0a0e1c", mix("#d6a184", "#c8d6e3", high), day),
    exposure: lerp(0.95, 0.62, day),
  };
}
