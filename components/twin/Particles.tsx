"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, NormalBlending, ShaderMaterial, Vector2 } from "three";
import { particleShares, type Emitter, type EmitterKind } from "@/lib/twin/scene";
import type { Palette } from "./palette";

/** Order of the kinds in the shader's colour and size tables */
const KINDS: EmitterKind[] = ["intake", "exhaust", "plume", "coin", "power", "supply", "return"];
/** Drawn size of one particle of each kind, metres */
const SIZES = [0.07, 0.09, 0.16, 0.13, 0.15, 0.13, 0.13];
const PALETTE_KEY: Record<EmitterKind, keyof Palette> = {
  intake: "intake",
  exhaust: "exhaust",
  plume: "plume",
  coin: "coin",
  power: "power",
  supply: "supply",
  return: "ret",
};

const VERTEX = /* glsl */ `
uniform float uTime;
uniform float uHeight;
uniform float uSizeScale;
uniform float uCoin;
uniform float uAir;
uniform float uRuns;
uniform float uStreak;
uniform float uAspect;
uniform vec3 uColors[7];
uniform float uSizes[7];
attribute vec3 aTravel;
attribute vec3 aSpread;
attribute vec4 aMisc; // phase, lifetimes per second, kind, seed
varying vec3 vColor;
varying float vAlpha;
varying vec3 vStreak; // direction on screen (x, y) and how many times longer than wide

void main() {
  int kind = int(aMisc.z + 0.5);
  float t = fract(aMisc.x + uTime * aMisc.y);
  vec3 p = position + aTravel * t + aSpread * t;
  float alpha = uRuns;
  if (kind < 4) {
    // Air: a jet widens and wavers, and warm air lifts as it slows.
    float s = aMisc.w * 40.0;
    p += 0.07 * vec3(sin(uTime * 1.7 + s), cos(uTime * 1.3 + s * 0.8), sin(uTime * 1.1 + s * 0.4));
    if (kind == 1) p.y += 1.6 * t * t;
    alpha = uAir * smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t));
    if (kind == 3) alpha *= step(aMisc.w, uCoin);
  }
  vColor = uColors[kind];
  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  // Air particles vary in size, so a jet reads as turbulent and not as a grid of dots.
  float vary = kind < 3 ? 0.6 + 0.9 * fract(aMisc.w * 7.31) : 1.0;
  // Capped, so a particle next to the camera (inside a container) stays a mote and not a disc.
  gl_PointSize = clamp(uSizes[kind] * vary * uSizeScale * uHeight * 0.5 * projectionMatrix[1][1] / -mv.z, 1.5, uHeight * 0.011);
  vStreak = vec3(1.0, 0.0, 1.0);
  if (uStreak > 1.0 && kind < 3) {
    // Moving air drawn as a short streak along its path on screen; one that comes straight at the eye stays a dot.
    vec3 velocity = aTravel + aSpread;
    if (kind == 1) velocity.y += 3.2 * t;
    vec4 ahead = projectionMatrix * modelViewMatrix * vec4(p + normalize(velocity) * 0.1, 1.0);
    vec2 step = (ahead.xy / ahead.w - gl_Position.xy / gl_Position.w) * vec2(uAspect, 1.0);
    float across = length(step) / (0.1 * projectionMatrix[1][1] / -mv.z);
    float stretch = 1.0 + (uStreak - 1.0) * clamp(across, 0.0, 1.0);
    vStreak = vec3(length(step) > 1e-6 ? normalize(step) : vec2(1.0, 0.0), stretch);
    vAlpha = alpha * 0.85;
    gl_PointSize = clamp(gl_PointSize * stretch, 1.5, uHeight * 0.011 * stretch);
  }
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying vec3 vStreak;

void main() {
  float d = length(gl_PointCoord - 0.5);
  if (vStreak.z > 1.0) {
    vec2 c = vec2(gl_PointCoord.x - 0.5, 0.5 - gl_PointCoord.y);
    d = length(vec2(dot(c, vStreak.xy), dot(c, vec2(-vStreak.y, vStreak.x)) * vStreak.z));
  }
  float a = smoothstep(0.5, 0.18, d) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
  #include <colorspace_fragment>
}
`;

/** Small seeded generator, so the same farm always draws the same particles. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildGeometry(emitters: Emitter[], budget: number): BufferGeometry {
  const shares = particleShares(emitters, budget);
  const total = shares.reduce((sum, share) => sum + share, 0);
  const origin = new Float32Array(total * 3);
  const travel = new Float32Array(total * 3);
  const spread = new Float32Array(total * 3);
  const misc = new Float32Array(total * 4);
  const random = mulberry32(20090103);
  let k = 0;
  emitters.forEach((emitter, index) => {
    const count = shares[index];
    const kind = KINDS.indexOf(emitter.kind);
    for (let n = 0; n < count; n += 1) {
      const a = random() * 2 - 1;
      const b = random() * 2 - 1;
      for (let axis = 0; axis < 3; axis += 1) {
        origin[k * 3 + axis] = emitter.origin[axis] + a * emitter.u[axis] + b * emitter.v[axis];
        travel[k * 3 + axis] = emitter.travel[axis];
        spread[k * 3 + axis] = (random() * 2 - 1) * emitter.spread * 0.5;
      }
      // Phases are spread evenly along the path, so a cable's pulses keep their spacing.
      misc[k * 4] = (n + random() * 0.6) / count;
      misc[k * 4 + 1] = emitter.rate * (emitter.spread > 0 ? 0.8 + random() * 0.4 : 1);
      misc[k * 4 + 2] = kind;
      misc[k * 4 + 3] = random();
      k += 1;
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(origin, 3));
  geometry.setAttribute("aTravel", new Float32BufferAttribute(travel, 3));
  geometry.setAttribute("aSpread", new Float32BufferAttribute(spread, 3));
  geometry.setAttribute("aMisc", new Float32BufferAttribute(misc, 4));
  return geometry;
}

interface ParticlesProps {
  emitters: Emitter[];
  palette: Palette;
  budget: number;
  /** Hold one frame: flows are shown mid-flight and do not move */
  still: boolean;
  /** Share of the coin particles shown, 0 to 1 */
  coinRate: number;
  /** Enlarges the particles on big sites, so they stay visible from far away */
  sizeScale: number;
  /** Particles add light instead of covering what is behind them: right under a sky, wrong on a white page */
  glow: boolean;
  /** 0 to 1: how strongly air and coins show against the scene. The detailed look turns them down, so they read as air and not as confetti. */
  strength?: number;
  /** How many times longer than wide moving air is drawn. 1 (the default) draws dots; more draws streaks along the flow. */
  streak?: number;
}

/**
 * Every moving dot or streak in the scene in one draw call: air into and out of the
 * housing, air off the dry coolers, bitcoin mined, and the pulses on cables
 * and pipes. Positions are computed in the vertex shader from a start point, a
 * travel vector and a rate, so nothing is updated per particle on the CPU.
 */
export default function Particles({ emitters, palette, budget, still, coinRate, sizeScale, glow, strength = 1, streak = 1 }: ParticlesProps) {
  const invalidate = useThree((state) => state.invalidate);
  const time = useRef(2);
  const buffer = useRef(new Vector2());
  const geometry = useMemo(() => buildGeometry(emitters, budget), [emitters, budget]);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 2 },
          uHeight: { value: 600 },
          uSizeScale: { value: 1 },
          uCoin: { value: 1 },
          uAir: { value: 1 },
          uRuns: { value: 1 },
          uStreak: { value: 1 },
          uAspect: { value: 1 },
          uColors: { value: KINDS.map(() => new Color()) },
          uSizes: { value: SIZES },
        },
      }),
    [],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useEffect(() => {
    const { uniforms } = material;
    KINDS.forEach((kind, index) => (uniforms.uColors.value[index] as Color).set(palette[PALETTE_KEY[kind]] as string));
    uniforms.uAir.value = palette.particleOpacity * strength;
    uniforms.uRuns.value = palette.runOpacity;
    uniforms.uCoin.value = coinRate;
    uniforms.uSizeScale.value = sizeScale;
    uniforms.uStreak.value = streak;
    material.blending = glow ? AdditiveBlending : NormalBlending;
    invalidate();
  }, [material, palette, coinRate, sizeScale, glow, strength, streak, invalidate]);

  useFrame((state, delta) => {
    if (!still) time.current += Math.min(delta, 0.1);
    material.uniforms.uTime.value = time.current;
    material.uniforms.uHeight.value = state.gl.getDrawingBufferSize(buffer.current).y;
    material.uniforms.uAspect.value = buffer.current.x / Math.max(1, buffer.current.y);
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={4} />;
}
