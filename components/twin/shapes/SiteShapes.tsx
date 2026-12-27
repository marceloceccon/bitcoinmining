"use client";

/**
 * The site's objects as detailed shapes: containers with a wall and roof that
 * open, miners with their fans, and the plant around them. The finish decides
 * what they are made of, so the full-screen farm (painted steel under the sky)
 * and the homepage hero (the page's flat colours) draw the same shapes.
 * SiteScene, told to leave the objects out, draws what stays the same in every
 * look: flows, labels, warnings.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { BoxGeometry, type BufferGeometry, type InstancedMesh, type Material, Matrix4, type MeshStandardMaterial, Quaternion, Vector3 } from "three";
import { minerSlotPosition } from "@/lib/twin/layout";
import { CONTAINER, CONTAINER_FLOOR } from "@/lib/twin/physical";
import type { SceneModel } from "@/lib/twin/scene";
import type { FanUnit, HousingUnit, MinerGrid, SiteLayout } from "@/lib/twin/types";
import type { Finish } from "./finish";
import { AIR_MINER_ROLES, airMinerGeometry, CONTAINER_BODY_ROLES, CONTAINER_LID_ROLES, containerGeometry, type ContainerGeometry, type MinerDetail, minerDetail } from "./models";
import PlantShapes from "./PlantShapes";

const M = new Matrix4();
const Q = new Quaternion();
const P = new Vector3();
const S = new Vector3();
const Y_AXIS = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);
const UNIT_BOX = new BoxGeometry(1, 1, 1);

/** Writes one matrix per item into an instanced mesh. `write` must keep its identity between renders. */
export function useInstances<T>(items: T[], write: (item: T, matrix: Matrix4) => void) {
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

// ---- Containers

let containerParts: ContainerGeometry | null = null;
const containerShape = () => (containerParts ??= containerGeometry({ length: CONTAINER.length, width: CONTAINER.width, height: CONTAINER.height, floor: CONTAINER_FLOOR }));

/** How much of the sky's light reaches what stands inside a closed container. */
export const ENCLOSED = 0.1;

interface ContainersProps {
  units: HousingUnit[];
  finish: Finish;
  /** Open the front wall and the roof, to show what stands inside */
  cutaway: boolean;
  /** What is left of the front wall and roof when they are cut away, 0 to 1 */
  ghost: number;
  /** Change at once instead of fading (held frames) */
  still: boolean;
}

/** 20 ft containers. The front wall and roof fade to a trace when cut away, and stop casting shadow. */
function Containers({ units, finish, cutaway, ghost, still }: ContainersProps) {
  const parts = containerShape();
  const invalidate = useThree((state) => state.invalidate);
  const materials = useMemo(() => {
    const body = CONTAINER_BODY_ROLES.map((role) => finish.make(role));
    const lid = CONTAINER_LID_ROLES.map((role) => finish.make(role));
    return { body, lid, all: [...body, ...lid] };
  }, [finish]);
  useEffect(() => () => materials.all.forEach((material) => material.dispose()), [materials]);
  const level = useRef(cutaway ? 0 : 1);
  const apply = useCallback(
    (closed: number) => {
      const opacity = ghost + (1 - ghost) * closed;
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
    [materials, ghost],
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
      <instancedMesh key={`body-${units.length}`} ref={body} args={[parts.body, undefined, units.length]} material={materials.body} castShadow receiveShadow />
      {/* A wall that has been cut away casts no shadow, from the moment it starts to fade */}
      <instancedMesh key={`lid-${units.length}`} ref={lid} args={[parts.lid, undefined, units.length]} material={materials.lid} castShadow={!cutaway} receiveShadow renderOrder={3} />
    </>
  );
}

/** The dark box behind each wall fan: on a closed wall a rotor needs an opening behind it to read as a fan. */
function FanBoxes({ fans, finish }: { fans: FanUnit[]; finish: Finish }) {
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
  const material = useMemo(() => {
    const made = finish.make("dark");
    made.vertexColors = false;
    if (finish.kind === "sky") {
      made.color.set("#0d0f11");
      made.metalness = 0.1;
    }
    return made;
  }, [finish]);
  useEffect(() => () => material.dispose(), [material]);
  if (fans.length === 0) return null;
  return <instancedMesh key={fans.length} ref={ref} args={[UNIT_BOX, undefined, fans.length]} material={material} />;
}

// ---- Miners

const minerShapes = new Map<string, BufferGeometry>();
const sizeKey = (grid: MinerGrid) => `${grid.dims.width}|${grid.dims.height}|${grid.dims.length}`;

function MinerBatch({ grids, materials, visible, detail }: { grids: MinerGrid[]; materials: Material[]; visible: boolean; detail: MinerDetail }) {
  const key = `${sizeKey(grids[0])}|${detail}`;
  const geometry = useMemo(() => {
    let shape = minerShapes.get(key);
    if (!shape) {
      const [width, height, length] = key.split("|").map(Number);
      shape = airMinerGeometry({ width, height, length }, detail);
      minerShapes.set(key, shape);
    }
    return shape;
  }, [key, detail]);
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
  return <instancedMesh key={`${count}-${key}`} ref={ref} args={[geometry, undefined, count]} material={materials} visible={visible} castShadow receiveShadow />;
}

interface AirMinersProps {
  grids: MinerGrid[];
  finish: Finish;
  /** Hidden behind closed walls: nothing is drawn */
  visible: boolean;
  /** 0 to 1: how much of the sky's light reaches them */
  sky: number;
  detail: MinerDetail;
}

/** Air-cooled miners with their fans and power supplies, one batch per size. */
function AirMiners({ grids, finish, visible, sky, detail }: AirMinersProps) {
  const invalidate = useThree((state) => state.invalidate);
  const materials = useMemo(() => {
    const made = new Map<string, MeshStandardMaterial>();
    // Blades are the same plastic as the frames under the sky, and one material draws both.
    return AIR_MINER_ROLES.map((role) => {
      const share = finish.kind === "sky" && role === "minerBlade" ? "minerFace" : role;
      if (!made.has(share)) made.set(share, finish.make(share));
      return made.get(share)!;
    });
  }, [finish]);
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
        <MinerBatch key={key} grids={batch} materials={materials} visible={visible} detail={detail} />
      ))}
    </>
  );
}

// ---- The site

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

export interface SiteShapesProps {
  layout: SiteLayout;
  /** The layout's scene model: where the fans are and how fast each turns */
  model: SceneModel;
  finish: Finish;
  /** Open the containers' front wall and roof */
  cutaway: boolean;
  /** What is left of an opened wall and roof, 0 to 1: a trace under the sky, a tinted pane on the homepage */
  ghost: number;
  /** Hold one frame: changes happen at once instead of fading */
  still: boolean;
  /** Told whether anyone can see into the containers: through an opened wall, or from inside */
  onSeen?: (seen: boolean) => void;
}

/** The objects of a site, drawn as detailed shapes in the given finish. */
export default function SiteShapes({ layout, model, finish, cutaway, ghost, still, onSeen }: SiteShapesProps) {
  const parts = useMemo(() => {
    const containers = layout.housing.filter((unit) => unit.kind === "container");
    const keys = new Set(containers.map((unit) => unit.key));
    const grids = layout.housing.flatMap((unit) => unit.grids).filter((grid) => !grid.overflow);
    return {
      containers,
      grids: grids.filter((grid) => grid.cooling === "air"),
      // Air- and liquid-cooled together: the frame pays for all of them.
      detail: minerDetail(grids.reduce((total, grid) => total + grid.count, 0)),
      wallFans: layout.fans.filter((fan) => fan.fits && fan.housingKey !== null && keys.has(fan.housingKey)),
    };
  }, [layout]);
  const inside = useCameraInside(parts.containers);
  const enclosed = parts.containers.length > 0;
  // Behind closed walls nothing shows, so nothing is drawn.
  const seen = !enclosed || cutaway || inside;
  const lit = cutaway || inside;
  useEffect(() => onSeen?.(enclosed && lit), [onSeen, enclosed, lit]);
  return (
    <>
      <Containers units={parts.containers} finish={finish} cutaway={cutaway} ghost={ghost} still={still} />
      <FanBoxes fans={parts.wallFans} finish={finish} />
      <AirMiners grids={parts.grids} finish={finish} visible={seen} sky={enclosed && !cutaway ? ENCLOSED : 1} detail={parts.detail} />
      <PlantShapes layout={layout} model={model} finish={finish} still={still} housed={seen} minerDetail={parts.detail} />
    </>
  );
}
