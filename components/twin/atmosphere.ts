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

/**
 * The detailed look's light: a sky that lights the scene from every side, and
 * the sun as the one direct light. A colour gives the hue only; its level is
 * the luminance that part of the sky has, where 1 is a white surface in full
 * light.
 */
export interface Skylight {
  /** Straight up */
  zenith: string;
  zenithLevel: number;
  /** Low in the sky, all round */
  horizon: string;
  horizonLevel: number;
  /** Light the ground sends back up */
  bounce: string;
  bounceLevel: number;
  /** The bright part of the sky around the sun */
  glow: string;
  glowLevel: number;
  sunIntensity: number;
  moonIntensity: number;
  /** Rises as the sun sinks, the way a camera opens up at dusk */
  exposure: number;
}

/** `elevation` is the sun's height over the horizon in degrees (negative at night). */
export function skylight(elevation: number): Skylight {
  const day = smooth(-6, 10, elevation);
  const high = smooth(0, 28, elevation);
  const up = smooth(-1.5, 8, elevation);
  return {
    zenith: mix("#1b2750", mix("#8494bd", "#6c97dc", high), day),
    zenithLevel: lerp(0.012, lerp(0.3, 0.27, high), day),
    horizon: mix("#27335f", mix("#ecd0ae", "#c9dcf2", high), day),
    horizonLevel: lerp(0.02, lerp(0.6, 0.85, high), day),
    bounce: mix("#0e111c", "#8a7b60", day),
    bounceLevel: lerp(0.008, lerp(0.05, 0.1, high), day),
    glow: mix("#ffb680", "#fff3de", high),
    glowLevel: 1.3 * up,
    sunIntensity: lerp(5.6, 7.2, high) * up,
    moonIntensity: 1.3 * (1 - smooth(-8, 0, elevation)),
    exposure: lerp(0.95, lerp(1.15, 0.66, high), day),
  };
}
