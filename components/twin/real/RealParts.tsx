"use client";

/**
 * The parts of the full-screen farm's detailed look: light from the sky, open
 * ground, a gravel pad, containers with a wall and roof that open, and miners
 * with their fans. The homepage hero and the thermal view do not use them.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BackSide,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PMREMGenerator,
  type PointLight,
  Quaternion,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import type { SceneModel } from "@/lib/twin/scene";
import type { HousingUnit, Placed, SiteLayout, V3 } from "@/lib/twin/types";
import type { Skylight } from "../atmosphere";
import { type Finish, useFinish } from "../shapes/finish";
import { FENCE_ROLES, fenceRailsGeometry } from "../shapes/plant";
import SiteShapes, { useInstances } from "../shapes/SiteShapes";
import { chainLink, concreteSurface, contactShade, earthSurface, gravelSurface, type Surface } from "./textures";
import YardProps from "./YardProps";

const Q = new Quaternion();
const P = new Vector3();
const S = new Vector3();

// ---- Light from the sky

const DOME_VERTEX = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uGlow;
uniform vec3 uSun;
varying vec3 vDirection;
void main() {
  vec3 d = normalize(vDirection);
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.5));
  vec3 below = mix(mix(uHorizon, uGround, 0.5), uGround, smoothstep(0.0, 0.35, -d.y));
  vec3 color = d.y >= 0.0 ? sky : below;
  // The bright part of the sky around the sun; the sun itself is the scene's own light.
  float toward = max(dot(d, normalize(uSun)), 0.0);
  color += uGlow * (0.3 * pow(toward, 6.0) + 1.4 * pow(toward, 40.0)) * smoothstep(-0.12, 0.06, d.y);
  gl_FragColor = vec4(color, 1.0);
}
`;

/** Sets a colour to a hue at a given luminance. A saturated blue is dark: scaling by luminance keeps "how bright" apart from "what colour". */
function tint(color: Color, hue: string, luminance: number): Color {
  color.set(hue);
  const own = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
  return color.multiplyScalar(luminance / Math.max(own, 1e-4));
}

/**
 * Lights the scene from a sky dome: blue from above, the ground's own colour
 * from below, brighter towards the sun. Surfaces in shade pick up the sky and
 * metal reflects it, which a single lamp colour cannot do. The dome is
 * redrawn only when the sky changes.
 */
export function SkyLight({ sky, sun }: { sky: Skylight; sun: V3 }) {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const target = useRef<WebGLRenderTarget | null>(null);
  const rig = useMemo(() => {
    const material = new ShaderMaterial({
      vertexShader: DOME_VERTEX,
      fragmentShader: DOME_FRAGMENT,
      side: BackSide,
      depthWrite: false,
      uniforms: { uZenith: { value: new Color() }, uHorizon: { value: new Color() }, uGround: { value: new Color() }, uGlow: { value: new Color() }, uSun: { value: new Vector3(0, 1, 0) } },
    });
    const geometry = new SphereGeometry(40, 32, 16);
    const dome = new Scene();
    dome.add(new Mesh(geometry, material));
    return { material, geometry, dome, pmrem: new PMREMGenerator(gl) };
  }, [gl]);
  // The sun moves smoothly; the dome follows in steps of about half a degree.
  const sx = Math.round(sun[0] * 120) / 120;
  const sy = Math.round(sun[1] * 120) / 120;
  const sz = Math.round(sun[2] * 120) / 120;
  const stale = useRef(true);
  useEffect(() => {
    stale.current = true;
    invalidate();
  }, [rig, invalidate, sky.zenith, sky.zenithLevel, sky.horizon, sky.horizonLevel, sky.bounce, sky.bounceLevel, sky.glow, sky.glowLevel, sx, sy, sz]);
  // Redrawn inside the frame, so at most once for each frame shown: while a day plays the clock ticks faster
  // than a slow machine draws, and every tick would otherwise redraw a sky that nobody gets to see.
  useFrame(() => {
    if (!stale.current) return;
    stale.current = false;
    const { uniforms } = rig.material;
    tint(uniforms.uZenith.value as Color, sky.zenith, sky.zenithLevel);
    tint(uniforms.uHorizon.value as Color, sky.horizon, sky.horizonLevel);
    tint(uniforms.uGround.value as Color, sky.bounce, sky.bounceLevel);
    tint(uniforms.uGlow.value as Color, sky.glow, sky.glowLevel);
    (uniforms.uSun.value as Vector3).set(sx, sy, sz);
    // A smooth dome needs few pixels.
    const next = rig.pmrem.fromScene(rig.dome, 0, 0.1, 100, { size: 64 });
    const previous = target.current;
    target.current = next;
    scene.environment = next.texture;
    previous?.dispose();
  });
  useEffect(
    () => () => {
      scene.environment = null;
      target.current?.dispose();
      target.current = null;
      rig.pmrem.dispose();
      rig.geometry.dispose();
      rig.material.dispose();
    },
    [rig, scene],
  );
  return null;
}

/**
 * Nothing that casts a shadow here moves by itself: fans turn inside their
 * frames and air is not solid. So the shadow map, the costliest thing in a
 * frame, is drawn only when `stamp` changes (the sun, the site, the cutaway),
 * and for a moment after, while the cutaway fades.
 */
export function HeldShadows({ stamp }: { stamp: object }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const until = useRef(0);
  useEffect(() => {
    gl.shadowMap.autoUpdate = false;
    return () => {
      gl.shadowMap.autoUpdate = true;
      gl.shadowMap.needsUpdate = true;
    };
  }, [gl]);
  useEffect(() => {
    until.current = performance.now() + 1200;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [gl, stamp, invalidate]);
  useFrame(() => {
    if (performance.now() < until.current) gl.shadowMap.needsUpdate = true;
  });
  return null;
}

// ---- Ground

/** Smooth noise from a hash, for the large patches of the open ground. */
function patch(x: number, z: number): number {
  const hash = (ix: number, iz: number) => {
    const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const tx = x - ix;
  const tz = z - iz;
  const ex = tx * tx * (3 - 2 * tx);
  const ez = tz * tz * (3 - 2 * tz);
  const top = hash(ix, iz) * (1 - ex) + hash(ix + 1, iz) * ex;
  const bottom = hash(ix, iz + 1) * (1 - ex) + hash(ix + 1, iz + 1) * ex;
  return top * (1 - ez) + bottom * ez;
}

const EARTH_TILE = 10;

/** Open ground out to the horizon: rings of triangles that grow with distance, tinted in patches tens of metres across. */
function groundGeometry(center: V3, reach: number): BufferGeometry {
  const rings: number[] = [];
  for (let radius = 4; radius < reach; radius *= 1.2) rings.push(radius);
  rings.push(reach);
  const segments = 96;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  const add = (x: number, z: number) => {
    positions.push(center[0] + x, 0, center[2] + z);
    uvs.push((center[0] + x) / EARTH_TILE, (center[2] + z) / EARTH_TILE);
    const wx = center[0] + x;
    const wz = center[2] + z;
    const tone = 0.74 + 0.3 * patch(wx / 34, wz / 34) + 0.2 * patch(wx / 140 + 7, wz / 140 + 3);
    const green = 0.95 + 0.11 * patch(wx / 90 + 31, wz / 90 + 17);
    colors.push(tone, tone * green, tone * 0.95);
  };
  add(0, 0);
  rings.forEach((radius) => {
    for (let s = 0; s < segments; s += 1) {
      const angle = (s / segments) * Math.PI * 2;
      add(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
  });
  for (let s = 0; s < segments; s += 1) index.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let ring = 1; ring < rings.length; ring += 1) {
    const inner = 1 + (ring - 1) * segments;
    const outer = 1 + ring * segments;
    for (let s = 0; s < segments; s += 1) {
      const next = (s + 1) % segments;
      index.push(inner + s, inner + next, outer + next, inner + s, outer + next, outer + s);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function OpenGround({ center, level }: { center: V3; level: number }) {
  const geometry = useMemo(() => groundGeometry(center, 2600), [center]);
  const surface = useMemo(() => earthSurface(), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} position={[0, level, 0]} receiveShadow>
      <meshStandardMaterial map={surface.map} normalMap={surface.normalMap} vertexColors roughness={0.96} metalness={0} />
    </mesh>
  );
}

/** A surface's textures, repeated so one tile keeps its real size on a slab of the given footprint. */
function useTiled(surface: Surface, width: number, depth: number, tile: number): Surface {
  const tiled = useMemo(() => {
    const map = surface.map.clone();
    const normalMap = surface.normalMap.clone();
    for (const texture of [map, normalMap]) {
      texture.repeat.set(Math.max(1, width / tile), Math.max(1, depth / tile));
      texture.needsUpdate = true;
    }
    return { map, normalMap };
  }, [surface, width, depth, tile]);
  useEffect(
    () => () => {
      tiled.map.dispose();
      tiled.normalMap.dispose();
    },
    [tiled],
  );
  return tiled;
}

/** The fenced pad, in crushed stone. */
function GravelPad({ center, size, thickness = 0.12 }: { center: V3; size: readonly [number, number]; thickness?: number }) {
  const surface = useTiled(useMemo(() => gravelSurface(), []), size[0], size[1], 1.5);
  return (
    <mesh position={[center[0], -thickness / 2, center[2]]} receiveShadow>
      <boxGeometry args={[size[0], thickness, size[1]]} />
      <meshStandardMaterial map={surface.map} normalMap={surface.normalMap} roughness={0.92} metalness={0} />
    </mesh>
  );
}

// ---- Things that lie on the pad

const FLAT = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

const footprintOf = (item: Placed, margin: number): [number, number] => {
  const turned = Math.abs(Math.sin(item.yaw)) > 0.5;
  return [(turned ? item.size[2] : item.size[0]) + margin, (turned ? item.size[0] : item.size[2]) + margin];
};

/** Concrete aprons under the containers. All are the same size, so they share one tiling. */
function Aprons({ items, margin = 0.9 }: { items: Placed[]; margin?: number }) {
  const [width, depth] = items.length > 0 ? footprintOf(items[0], margin) : [1, 1];
  const surface = useTiled(useMemo(() => concreteSurface(), []), width, depth, 2);
  const place = useCallback(
    (item: Placed, matrix: Matrix4) => {
      const [w, d] = footprintOf(item, margin);
      matrix.compose(P.set(item.center[0], 0.012, item.center[2]), Q.identity(), S.set(w, 1, d));
    },
    [margin],
  );
  const ref = useInstances(items, place);
  if (items.length === 0) return null;
  return (
    <instancedMesh key={items.length} ref={ref} args={[FLAT, undefined, items.length]} receiveShadow>
      <meshStandardMaterial map={surface.map} normalMap={surface.normalMap} roughness={0.88} metalness={0} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} />
    </instancedMesh>
  );
}

/** The shade that gathers on the ground around whatever stands on it. A lamp's shadow alone leaves boxes floating. */
function ContactShade({ items, strength = 0.5 }: { items: Placed[]; strength?: number }) {
  const material = useMemo(() => new MeshBasicMaterial({ map: contactShade(), color: "#000000", transparent: true, opacity: strength, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), [strength]);
  useEffect(() => () => material.dispose(), [material]);
  const place = useCallback((item: Placed, matrix: Matrix4) => {
    // The patch fades over its outer fifth, so it reaches a little past the object on every side.
    const [w, d] = footprintOf(item, 0);
    const reach = Math.min(1.1, Math.max(0.35, item.size[1] * 0.4));
    matrix.compose(P.set(item.center[0], 0.02, item.center[2]), Q.identity(), S.set((w + reach) / 0.78, 1, (d + reach) / 0.78));
  }, []);
  const ref = useInstances(items, place);
  if (items.length === 0) return null;
  return <instancedMesh key={items.length} ref={ref} args={[FLAT, material, items.length]} renderOrder={1} />;
}

// ---- The fence

/** Size of one diamond of the fence's mesh, metres: about twice the real thing, so it still reads as mesh from across the pad */
const LINK = 0.11;

/** Chain-link mesh between the fence posts, with a rail along the top. */
function Fence({ fence, finish }: { fence: Placed; finish: Finish }) {
  const [width, height, depth] = fence.size;
  const mesh = useMemo(() => {
    const corners = [[-width / 2, depth / 2], [width / 2, depth / 2], [width / 2, -depth / 2], [-width / 2, -depth / 2]];
    const positions: number[] = [];
    const uvs: number[] = [];
    const index: number[] = [];
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const base = positions.length / 3;
      positions.push(a[0], 0, a[1], b[0], 0, b[1], b[0], height, b[1], a[0], height, a[1]);
      uvs.push(0, 0, length / LINK, 0, length / LINK, height / LINK, 0, height / LINK);
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  }, [width, height, depth]);
  const rails = useMemo(() => fenceRailsGeometry({ width, depth, height }), [width, depth, height]);
  const wire = useMemo(() => new MeshStandardMaterial({ map: chainLink(), transparent: true, side: DoubleSide, depthWrite: false, roughness: 0.45, metalness: 0.6 }), []);
  useEffect(
    () => () => {
      mesh.dispose();
      rails.dispose();
    },
    [mesh, rails],
  );
  useEffect(() => () => wire.dispose(), [wire]);
  return (
    <group position={[fence.center[0], 0, fence.center[2]]}>
      <mesh geometry={mesh} material={wire} renderOrder={2} />
      <mesh geometry={rails} material={finish.of(FENCE_ROLES)} castShadow />
    </group>
  );
}

// ---- Inside the containers

/** Strength of the lamp under a container's roof, candela */
const LAMP_CANDELA = 11;

/**
 * The lamp under the first container's roof, where the Inside camera stands.
 * It burns while someone can see inside, and takes a moment to come on. It
 * stays in the scene at zero when off: adding and removing a light rebuilds
 * every material's program, which would stutter exactly as the camera moves.
 */
function InteriorLamp({ unit, on, still }: { unit: HousingUnit; on: boolean; still: boolean }) {
  const lamp = useRef<PointLight>(null);
  const level = useRef(on ? 1 : 0);
  const invalidate = useThree((state) => state.invalidate);
  const apply = useCallback((value: number) => {
    if (lamp.current) lamp.current.intensity = LAMP_CANDELA * value;
  }, []);
  useLayoutEffect(() => {
    if (still) level.current = on ? 1 : 0;
    apply(level.current);
    invalidate();
  }, [on, still, apply, invalidate]);
  useFrame((_, delta) => {
    const wanted = on ? 1 : 0;
    if (level.current === wanted) return;
    const next = level.current + (wanted - level.current) * Math.min(1, delta * 6);
    level.current = Math.abs(next - wanted) < 0.01 ? wanted : next;
    apply(level.current);
    invalidate();
  });
  return <pointLight ref={lamp} position={[unit.center[0], unit.size[1] - 0.32, unit.center[2]]} intensity={0} distance={9} decay={2} color="#ffe9c8" />;
}

// ---- The detailed site

/** What is left of the front wall and roof when they are cut away: a trace, so the box still reads as a box. */
const GHOST = 0.07;

export interface RealSiteProps {
  layout: SiteLayout;
  model: SceneModel;
  /** Open the containers' front wall and roof */
  cutaway: boolean;
  /** Hold one frame: changes happen at once instead of fading */
  still: boolean;
}

/**
 * The full-screen farm's detailed look: the site's objects as painted steel
 * and bare aluminium under the sky, on a gravel pad. SiteScene, told
 * `detail="real"`, leaves the objects and the pad out and draws the rest.
 */
export function RealSite({ layout, model, cutaway, still }: RealSiteProps) {
  const { fence } = layout;
  const finish = useFinish("sky");
  const parts = useMemo(() => {
    const containers = layout.housing.filter((unit) => unit.kind === "container");
    const standing: Placed[] = [...containers, ...layout.dryCoolers, ...layout.transformers.filter((unit) => unit.mount === "pad"), ...layout.panels, layout.scaleFigure];
    if (layout.switchboard && layout.switchboard.key !== "service-panel") standing.push(layout.switchboard);
    return { containers, standing };
  }, [layout]);
  // Whether anyone can see into the containers: the lamp inside burns only then.
  const [seen, setSeen] = useState(false);
  return (
    <>
      <GravelPad center={fence.center} size={[fence.size[0], fence.size[2]]} />
      <Aprons items={parts.containers} />
      <ContactShade items={parts.standing} />
      <SiteShapes layout={layout} model={model} finish={finish} cutaway={cutaway} ghost={GHOST} still={still} onSeen={setSeen} />
      <Fence fence={fence} finish={finish} />
      <YardProps layout={layout} />
      {parts.containers.length > 0 && <InteriorLamp unit={parts.containers[0]} on={seen} still={still} />}
    </>
  );
}
