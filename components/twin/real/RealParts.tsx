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
  BoxGeometry,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  type InstancedMesh,
  Matrix4,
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
import { minerSlotPosition } from "@/lib/twin/layout";
import { CONTAINER, CONTAINER_FLOOR } from "@/lib/twin/physical";
import type { FanUnit, HousingUnit, MinerGrid, Placed, SiteLayout, V3 } from "@/lib/twin/types";
import type { Skylight } from "../atmosphere";
import { airMinerGeometry, containerGeometry, type ContainerGeometry } from "./models";
import { concreteSurface, contactShade, earthSurface, gravelSurface, type Surface } from "./textures";

const M = new Matrix4();
const Q = new Quaternion();
const P = new Vector3();
const S = new Vector3();
const Y_AXIS = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);
const UNIT_BOX = new BoxGeometry(1, 1, 1);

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

/** Writes one matrix per item into an instanced mesh. `write` must keep its identity between renders. */
function useInstances<T>(items: T[], write: (item: T, matrix: Matrix4) => void) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((item, index) => {
      write(item, M);
      mesh.setMatrixAt(index, M);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, write, invalidate]);
  return ref;
}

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

// ---- Containers

let containerParts: ContainerGeometry | null = null;
const containerShape = () => (containerParts ??= containerGeometry({ length: CONTAINER.length, width: CONTAINER.width, height: CONTAINER.height, floor: CONTAINER_FLOOR }));

/** How much of the sky's light reaches what stands inside a closed container. */
const ENCLOSED = 0.1;
/** What is left of the front wall and roof when they are cut away: a trace, so the box still reads as a box. */
const GHOST = 0.07;

interface ContainersProps {
  units: HousingUnit[];
  /** Open the front wall and the roof, to show what stands inside */
  cutaway: boolean;
  /** Change at once instead of fading (held frames) */
  still: boolean;
}

/** White-painted 20 ft containers. The front wall and roof fade to a trace when cut away, and stop casting shadow. */
function Containers({ units, cutaway, still }: ContainersProps) {
  const parts = containerShape();
  const invalidate = useThree((state) => state.invalidate);
  const materials = useMemo(() => {
    const paint = new MeshStandardMaterial({ vertexColors: true, roughness: 0.56, metalness: 0.05 });
    const strip = new MeshStandardMaterial({ color: "#1a1a1a", emissive: "#fff1d6", emissiveIntensity: 3, roughness: 0.6 });
    const lining = new MeshStandardMaterial({ vertexColors: true, roughness: 0.74, metalness: 0.03 });
    const lidPaint = paint.clone();
    const lidLining = lining.clone();
    return { body: [paint, strip, lining], lid: [lidPaint, lidLining], all: [paint, strip, lining, lidPaint, lidLining] };
  }, []);
  useEffect(() => () => materials.all.forEach((material) => material.dispose()), [materials]);
  const level = useRef(cutaway ? 0 : 1);
  const apply = useCallback(
    (closed: number) => {
      const opacity = GHOST + (1 - GHOST) * closed;
      const open = closed < 0.995;
      for (const material of materials.lid) {
        if (material.transparent !== open) {
          material.transparent = open;
          material.depthWrite = !open;
          material.needsUpdate = true;
        }
        material.opacity = opacity;
      }
      // With the lid off, daylight falls in; with it on, only what comes through the louvres does.
      const sky = ENCLOSED + (1 - ENCLOSED) * (1 - closed);
      materials.body[2].envMapIntensity = sky;
      materials.lid[1].envMapIntensity = sky;
    },
    [materials],
  );
  useLayoutEffect(() => {
    if (still) level.current = cutaway ? 0 : 1;
    apply(level.current);
    invalidate();
  }, [cutaway, still, units, apply, invalidate]);
  useFrame((_, delta) => {
    const wanted = cutaway ? 0 : 1;
    if (level.current === wanted) return;
    const next = level.current + (wanted - level.current) * Math.min(1, delta * 7);
    level.current = Math.abs(next - wanted) < 0.004 ? wanted : next;
    apply(level.current);
    invalidate();
  });
  const place = useCallback((unit: HousingUnit, matrix: Matrix4) => {
    matrix.compose(P.set(unit.center[0], 0, unit.center[2]), Q.identity(), ONE);
  }, []);
  const body = useInstances(units, place);
  const lid = useInstances(units, place);
  if (units.length === 0) return null;
  return (
    <>
      <instancedMesh key={`body-${units.length}`} ref={body} args={[parts.body, materials.body, units.length]} castShadow receiveShadow />
      {/* A wall that has been cut away casts no shadow, from the moment it starts to fade */}
      <instancedMesh key={`lid-${units.length}`} ref={lid} args={[parts.lid, materials.lid, units.length]} castShadow={!cutaway} receiveShadow renderOrder={3} />
    </>
  );
}

/** The dark box behind each wall fan: on a closed wall a rotor needs an opening behind it to read as a fan. */
function FanBoxes({ fans }: { fans: FanUnit[] }) {
  const place = useCallback((fan: FanUnit, matrix: Matrix4) => {
    const [width, height, depth] = fan.size;
    const back = depth * 0.3;
    matrix.compose(
      P.set(fan.center[0] - Math.sin(fan.yaw) * back, fan.center[1], fan.center[2] - Math.cos(fan.yaw) * back),
      Q.setFromAxisAngle(Y_AXIS, fan.yaw),
      S.set(width - 0.03, height - 0.03, depth * 0.36),
    );
  }, []);
  const ref = useInstances(fans, place);
  if (fans.length === 0) return null;
  return (
    <instancedMesh key={fans.length} ref={ref} args={[UNIT_BOX, undefined, fans.length]}>
      <meshStandardMaterial color="#0d0f11" roughness={0.9} metalness={0.1} />
    </instancedMesh>
  );
}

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

// ---- Miners

const minerShapes = new Map<string, BufferGeometry>();
const sizeKey = (grid: MinerGrid) => `${grid.dims.width}|${grid.dims.height}|${grid.dims.length}`;

function MinerBatch({ grids, materials, visible }: { grids: MinerGrid[]; materials: MeshStandardMaterial[]; visible: boolean }) {
  const key = sizeKey(grids[0]);
  const geometry = useMemo(() => {
    let shape = minerShapes.get(key);
    if (!shape) {
      const [width, height, length] = key.split("|").map(Number);
      shape = airMinerGeometry({ width, height, length });
      minerShapes.set(key, shape);
    }
    return shape;
  }, [key]);
  const count = grids.reduce((total, grid) => total + grid.count, 0);
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let index = 0;
    for (const grid of grids) {
      Q.setFromAxisAngle(Y_AXIS, grid.yaw);
      for (let slot = 0; slot < grid.count; slot += 1) {
        const [x, y, z] = minerSlotPosition(grid, slot);
        mesh.setMatrixAt(index, M.compose(P.set(x, y, z), Q, ONE));
        index += 1;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [grids, invalidate]);
  if (count === 0) return null;
  return <instancedMesh key={count} ref={ref} args={[geometry, materials, count]} visible={visible} castShadow receiveShadow />;
}

interface AirMinersProps {
  grids: MinerGrid[];
  /** Hidden behind closed walls: nothing is drawn */
  visible: boolean;
  /** 0 to 1: how much of the sky's light reaches them */
  sky: number;
}

/** Air-cooled miners with their fans and power supplies, one batch per size. */
function AirMiners({ grids, visible, sky }: AirMinersProps) {
  const invalidate = useThree((state) => state.invalidate);
  const materials = useMemo(
    () => [
      new MeshStandardMaterial({ vertexColors: true, metalness: 0.78, roughness: 0.42 }),
      new MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.62 }),
      new MeshStandardMaterial({ color: "#04140a", emissive: "#3dff7c", emissiveIntensity: 2.4, roughness: 0.5 }),
    ],
    [],
  );
  useEffect(() => () => materials.forEach((material) => material.dispose()), [materials]);
  useEffect(() => {
    for (const material of materials) material.envMapIntensity = sky;
    invalidate();
  }, [materials, sky, invalidate]);
  const batches = useMemo(() => {
    const bySize = new Map<string, MinerGrid[]>();
    for (const grid of grids) {
      if (grid.count <= 0) continue;
      bySize.set(sizeKey(grid), [...(bySize.get(sizeKey(grid)) ?? []), grid]);
    }
    return [...bySize.entries()];
  }, [grids]);
  return (
    <>
      {batches.map(([key, batch]) => (
        <MinerBatch key={key} grids={batch} materials={materials} visible={visible} />
      ))}
    </>
  );
}

// ---- The detailed site

/** Reports whether the camera stands inside one of the containers. */
function useCameraInside(units: HousingUnit[]): boolean {
  const [inside, setInside] = useState(false);
  const last = useRef(false);
  useFrame(({ camera }) => {
    const { x, y, z } = camera.position;
    const now = units.some((unit) => Math.abs(x - unit.center[0]) < unit.size[0] / 2 && Math.abs(z - unit.center[2]) < unit.size[2] / 2 && y < unit.size[1]);
    if (now !== last.current) {
      last.current = now;
      setInside(now);
    }
  });
  return inside;
}

export interface RealSiteProps {
  layout: SiteLayout;
  /** Open the containers' front wall and roof */
  cutaway: boolean;
  /** Hold one frame: changes happen at once instead of fading */
  still: boolean;
}

/**
 * What the detailed look draws in place of the flat scene's pad, container
 * shells and air-cooled miners. SiteScene, told `detail="real"`, leaves those
 * out and draws the rest.
 */
export function RealSite({ layout, cutaway, still }: RealSiteProps) {
  const { fence } = layout;
  const parts = useMemo(() => {
    const containers = layout.housing.filter((unit) => unit.kind === "container");
    const keys = new Set(containers.map((unit) => unit.key));
    const standing: Placed[] = [...containers, ...layout.dryCoolers, ...layout.transformers.filter((unit) => unit.mount === "pad"), ...layout.panels, layout.scaleFigure];
    if (layout.switchboard && layout.switchboard.key !== "service-panel") standing.push(layout.switchboard);
    return {
      containers,
      standing,
      grids: layout.housing.flatMap((unit) => unit.grids).filter((grid) => !grid.overflow && grid.cooling === "air"),
      wallFans: layout.fans.filter((fan) => fan.fits && fan.housingKey !== null && keys.has(fan.housingKey)),
    };
  }, [layout]);
  const inside = useCameraInside(parts.containers);
  const enclosed = parts.containers.length > 0;
  // Behind closed walls nothing shows, so nothing is drawn.
  const seen = !enclosed || cutaway || inside;
  return (
    <>
      <GravelPad center={fence.center} size={[fence.size[0], fence.size[2]]} />
      <Aprons items={parts.containers} />
      <ContactShade items={parts.standing} />
      <Containers units={parts.containers} cutaway={cutaway} still={still} />
      <FanBoxes fans={parts.wallFans} />
      <AirMiners grids={parts.grids} visible={seen} sky={enclosed && !cutaway ? ENCLOSED : 1} />
      {enclosed && <InteriorLamp unit={parts.containers[0]} on={cutaway || inside} still={still} />}
    </>
  );
}
