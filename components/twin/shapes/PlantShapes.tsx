"use client";

/**
 * The plant around the housing, drawn from the models in plant.ts: the
 * electrical yard, fans, dry coolers, shelving, cables and pipes, the fence
 * and the solar field. Every object is one instanced batch per size, in the
 * finish it is given.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, Color, CylinderGeometry, Euler, type InstancedMesh, type Material, Matrix4, Quaternion, SphereGeometry, Vector3 } from "three";
import { minerSlotPosition } from "@/lib/twin/layout";
import { type Box, coolerLegs, dryCoolerFanSpots, exhaustWallFrame, pipeStands, runWidth, type SceneModel, solarMounting, switchboardPlinth, transformerPad } from "@/lib/twin/scene";
import { siteShelving } from "@/lib/twin/shelving";
import type { DryCoolerUnit, FanUnit, MinerGrid, Placed, SiteLayout, TransformerUnit, V3 } from "@/lib/twin/types";
import type { Finish, Role } from "./finish";
import { blockGeometry, type MinerDetail } from "./models";
import {
  CABINET_ROLES,
  cabinetGeometry,
  type CabinetShape,
  DRY_COOLER_ROLES,
  dryCoolerDeck,
  dryCoolerGeometry,
  FENCE_ROLES,
  fencePostGeometry,
  fanRotorGeometry,
  LIQUID_MINER_ROLES,
  liquidMinerGeometry,
  PAD_TRANSFORMER_ROLES,
  padTransformerGeometry,
  POLE_ROLES,
  POLE_TRANSFORMER_ROLES,
  poleGeometry,
  poleTransformerGeometry,
  PV_ROLES,
  pvModuleGeometry,
  ROTOR_ROLES,
  WALL_FAN_ROLES,
  WALL_FAN_ROTOR_OFFSET,
  wallFanGeometry,
} from "./plant";

const M = new Matrix4();
const Q = new Quaternion();
const Q2 = new Quaternion();
const E = new Euler();
const P = new Vector3();
const S = new Vector3();
const C = new Color();
const X_AXIS = new Vector3(1, 0, 0);
const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);
const ONE = new Vector3(1, 1, 1);

// Models are built once per size and kept: the catalogues are short.
const shapes = new Map<string, BufferGeometry>();
function shape(key: string, build: () => BufferGeometry): BufferGeometry {
  let made = shapes.get(key);
  if (!made) {
    made = build();
    shapes.set(key, made);
  }
  return made;
}

function grouped<T>(items: readonly T[], keyOf: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()];
}

const mm = (value: number) => Math.round(value * 1000);

interface BatchProps<T> {
  geometry: BufferGeometry;
  materials: Material | Material[];
  items: T[];
  /** Must keep its identity between renders */
  write: (item: T, matrix: Matrix4) => void;
  cast?: boolean;
  receive?: boolean;
  /** One colour per item, for a part coloured per instance */
  colors?: string[];
  /** False for what stands behind closed walls: it is neither drawn nor does it cast a shadow */
  visible?: boolean;
}

/** One instanced mesh: the same model at many places. */
function Batch<T>({ geometry, materials, items, write, cast = true, receive = true, colors, visible = true }: BatchProps<T>) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    items.forEach((item, index) => {
      write(item, M);
      mesh.setMatrixAt(index, M);
      if (colors) mesh.setColorAt(index, C.set(colors[index]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [items, write, colors, invalidate]);
  if (items.length === 0) return null;
  // The material is a prop and not a constructor argument: a new finish then changes the surface and leaves the instances alone.
  return <instancedMesh key={items.length} ref={ref} args={[geometry, undefined, items.length]} material={materials} visible={visible} castShadow={cast} receiveShadow={receive} />;
}

const placeOnGround = (item: Placed, matrix: Matrix4) => matrix.compose(P.set(item.center[0], 0, item.center[2]), Q.setFromAxisAngle(Y_AXIS, item.yaw), ONE);
const placeAtCentre = (item: Placed, matrix: Matrix4) => matrix.compose(P.set(item.center[0], item.center[1], item.center[2]), Q.setFromAxisAngle(Y_AXIS, item.yaw), ONE);
const placeOnBase = (item: Placed, matrix: Matrix4) => matrix.compose(P.set(item.center[0], item.center[1] - item.size[1] / 2, item.center[2]), Q.setFromAxisAngle(Y_AXIS, item.yaw), ONE);
const placeBox = (box: Box, matrix: Matrix4) => {
  E.set(box.pitch ?? 0, box.yaw, 0, "YXZ");
  return matrix.compose(P.set(box.center[0], box.center[1], box.center[2]), Q.setFromEuler(E), S.set(box.size[0], box.size[1], box.size[2]));
};

// ---- Plain blocks: concrete, bars and plates

/** The colours plain blocks are painted under the sky; on the page their role decides */
const BLOCK = {
  concrete: "#a9a69e",
  galvanised: "#b3b9be",
  upright: "#3b5f8f",
  beam: "#d9731c",
  deck: "#a3a9ae",
} as const;

function Blocks({ boxes, role, color, finish, cast = true, visible = true }: { boxes: Box[]; role: Role; color: string; finish: Finish; cast?: boolean; visible?: boolean }) {
  const geometry = shape(`block|${color}`, () => blockGeometry(color));
  const [material] = finish.of([role]);
  return <Batch geometry={geometry} materials={material} items={boxes} write={placeBox} cast={cast} visible={visible} />;
}

// ---- Electrical yard

const cabinetKey = (shape: CabinetShape) => `${shape.size.map(mm).join("x")}|${shape.face}|${shape.sections}|${mm(shape.plinth)}|${shape.meter ? 1 : 0}`;

function Yard({ layout, finish }: { layout: SiteLayout; finish: Finish }) {
  const parts = useMemo(() => {
    const pad = layout.transformers.filter((unit) => unit.mount === "pad");
    const pole = layout.transformers.filter((unit) => unit.mount === "pole");
    const cabinets: { at: Placed; shape: CabinetShape }[] = [];
    const concrete: Box[] = pad.map(transformerPad);
    const steel: Box[] = [];
    const board = layout.switchboard;
    if (board) {
      if (board.key === "service-panel") {
        // A meter cabinet on a post
        cabinets.push({ at: board, shape: { size: board.size, face: "+x", sections: 1, plinth: 0, meter: true } });
        steel.push({ center: [board.center[0] - board.size[0] / 2 - 0.03, (board.center[1] + board.size[1] / 2) / 2, board.center[2]], size: [0.06, board.center[1] + board.size[1] / 2, 0.06], yaw: 0 });
      } else {
        cabinets.push({ at: board, shape: { size: board.size, face: "+x", sections: Math.max(1, Math.round(board.size[2] / 0.8)), plinth: 0.1 } });
        concrete.push(switchboardPlinth(board));
      }
    }
    for (const panel of layout.panels) {
      // Deeper than wide: hung on the end of a container. Wider than deep: standing at the head of a line of racks.
      const hung = panel.size[0] < panel.size[2];
      cabinets.push({ at: panel, shape: { size: panel.size, face: hung ? "-x" : "-z", sections: hung ? 1 : 2, plinth: hung ? 0 : 0.06 } });
    }
    if (layout.building) concrete.push({ center: layout.building.center, size: layout.building.size, yaw: 0 });
    if (layout.exhaustWall) steel.push(...exhaustWallFrame(layout.exhaustWall));
    return {
      pad: grouped(pad, (unit) => unit.size.map(mm).join("x")),
      pole: grouped(pole, (unit) => unit.size.map(mm).join("x")),
      cabinets: grouped(cabinets, (item) => cabinetKey(item.shape)),
      poles: grouped(layout.gridPoles, (pole) => String(mm(pole.size[1]))),
      concrete,
      steel,
    };
  }, [layout]);
  const placeCabinet = useCallback((item: { at: Placed }, matrix: Matrix4) => placeAtCentre(item.at, matrix), []);
  return (
    <>
      {parts.pad.map(([key, units]) => (
        <Batch
          key={key}
          geometry={shape(`pad-transformer|${key}`, () => padTransformerGeometry({ depth: units[0].size[0], height: units[0].size[1], width: units[0].size[2] }))}
          materials={finish.of(PAD_TRANSFORMER_ROLES)}
          items={units}
          write={placeOnBase}
        />
      ))}
      {parts.pole.map(([key, units]) => (
        <Batch
          key={key}
          geometry={shape(`pole-transformer|${key}`, () => poleTransformerGeometry({ radius: Math.min(units[0].size[0], units[0].size[2]) / 2, height: units[0].size[1] }))}
          materials={finish.of(POLE_TRANSFORMER_ROLES)}
          items={units as TransformerUnit[]}
          write={placeAtCentre}
        />
      ))}
      {parts.cabinets.map(([key, items]) => (
        <Batch key={key} geometry={shape(`cabinet|${key}`, () => cabinetGeometry(items[0].shape))} materials={finish.of(CABINET_ROLES)} items={items} write={placeCabinet} />
      ))}
      {parts.poles.map(([key, poles]) => (
        <Batch key={key} geometry={shape(`pole|${key}`, () => poleGeometry({ height: poles[0].size[1] }))} materials={finish.of(POLE_ROLES)} items={poles} write={placeOnGround} />
      ))}
      <Blocks boxes={parts.concrete} role="concrete" color={BLOCK.concrete} finish={finish} />
      <Blocks boxes={parts.steel} role="steel" color={BLOCK.galvanised} finish={finish} />
    </>
  );
}

// ---- Fans and dry coolers

interface Spinner {
  center: V3;
  /** Direction it blows, radians about y; ignored when `flat` */
  yaw: number;
  /** A horizontal rotor that blows upwards */
  flat: boolean;
  diameter: number;
  revPerSec: number;
}

/** Fan rotors, turning at the speed the scene model gives each fan. */
function Spinners({ items, finish, still }: { items: Spinner[]; finish: Finish; still: boolean }) {
  const ref = useRef<InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  const time = useRef(0);
  const geometry = shape("rotor", () => fanRotorGeometry());
  const facing = useMemo(() => items.map((item) => (item.flat ? new Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2) : new Quaternion().setFromAxisAngle(Y_AXIS, item.yaw))), [items]);
  const spin = useCallback(
    (seconds: number) => {
      const mesh = ref.current;
      if (!mesh) return;
      items.forEach((item, index) => {
        Q.copy(facing[index]).multiply(Q2.setFromAxisAngle(Z_AXIS, (index * 0.37 + seconds * item.revPerSec) * Math.PI * 2));
        mesh.setMatrixAt(index, M.compose(P.set(item.center[0], item.center[1], item.center[2]), Q, S.setScalar(item.diameter)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    [items, facing],
  );
  useLayoutEffect(() => {
    spin(time.current);
    ref.current?.computeBoundingSphere();
    invalidate();
  }, [spin, invalidate]);
  useFrame((_, delta) => {
    if (still) return;
    time.current += Math.min(delta, 0.1);
    spin(time.current);
  });
  if (items.length === 0) return null;
  return <instancedMesh key={items.length} ref={ref} args={[geometry, undefined, items.length]} material={finish.of(ROTOR_ROLES)} />;
}

const fanKey = (fan: FanUnit) => `${fan.size.map(mm).join("x")}|${mm(fan.diameter)}`;
const coolerKey = (cooler: DryCoolerUnit) => `${cooler.size.map(mm).join("x")}|${cooler.model}`;

function Air({ layout, model, finish, still }: { layout: SiteLayout; model: SceneModel; finish: Finish; still: boolean }) {
  const parts = useMemo(() => {
    const speed = new Map(model.rotors.map((rotor) => [rotor.key, rotor.revPerSec]));
    // A fan its wall has no room for stays a warning outline: SiteScene draws it.
    const fans = layout.fans.filter((fan) => fan.fits);
    const spinners: Spinner[] = fans.map((fan) => {
      const ahead = fan.size[2] * WALL_FAN_ROTOR_OFFSET;
      return {
        center: [fan.center[0] + Math.sin(fan.yaw) * ahead, fan.center[1], fan.center[2] + Math.cos(fan.yaw) * ahead],
        yaw: fan.yaw,
        flat: false,
        diameter: fan.diameter,
        revPerSec: speed.get(fan.key) ?? 0,
      };
    });
    for (const cooler of layout.dryCoolers) {
      const { diameter, spots } = dryCoolerFanSpots(cooler);
      const { deck, ring } = dryCoolerDeck(cooler.size[1], coolerLegs(cooler.size[1]));
      spots.forEach(([x, z], index) => {
        spinners.push({ center: [cooler.center[0] + x, deck + ring * 0.45, cooler.center[2] + z], yaw: 0, flat: true, diameter: diameter * 0.96, revPerSec: speed.get(`${cooler.key}/fan-${index}`) ?? 0 });
      });
    }
    return { fans: grouped(fans, fanKey), coolers: grouped(layout.dryCoolers, coolerKey), spinners };
  }, [layout, model]);
  return (
    <>
      {parts.fans.map(([key, fans]) => (
        <Batch
          key={key}
          geometry={shape(`wall-fan|${key}`, () => wallFanGeometry({ width: fans[0].size[0], height: fans[0].size[1], depth: fans[0].size[2], diameter: fans[0].diameter }))}
          materials={finish.of(WALL_FAN_ROLES)}
          items={fans}
          write={placeAtCentre}
        />
      ))}
      {parts.coolers.map(([key, coolers]) => (
        <Batch
          key={key}
          geometry={shape(`dry-cooler|${key}`, () => {
            const [width, height, length] = coolers[0].size;
            const { diameter, spots, rows } = dryCoolerFanSpots(coolers[0]);
            return dryCoolerGeometry({ width, height, length, legs: coolerLegs(height), diameter, spots, bays: Math.max(1, rows) });
          })}
          materials={finish.of(DRY_COOLER_ROLES)}
          items={coolers}
          write={placeOnGround}
        />
      ))}
      <Spinners items={parts.spinners} finish={finish} still={still} />
    </>
  );
}

// ---- Shelving and liquid-cooled miners

function Shelving({ layout, finish, visible }: { layout: SiteLayout; finish: Finish; visible: boolean }) {
  const steel = useMemo(() => siteShelving(layout), [layout]);
  return (
    <>
      <Blocks boxes={steel.posts} role="steel" color={BLOCK.upright} finish={finish} visible={visible} />
      <Blocks boxes={steel.beams} role="steel" color={BLOCK.beam} finish={finish} cast={false} visible={visible} />
      <Blocks boxes={steel.decks} role="shelf" color={BLOCK.deck} finish={finish} visible={visible} />
    </>
  );
}

function LiquidBatch({ grids, materials, visible, detail }: { grids: MinerGrid[]; materials: Material[]; visible: boolean; detail: MinerDetail }) {
  const { width, height, length } = grids[0].dims;
  const geometry = shape(`liquid-miner|${mm(width)}x${mm(height)}x${mm(length)}|${detail}`, () => liquidMinerGeometry({ width, height, length }, detail));
  const slots = useMemo(() => grids.flatMap((grid) => Array.from({ length: grid.count }, (_, slot) => ({ at: minerSlotPosition(grid, slot), yaw: grid.yaw }))), [grids]);
  const place = useCallback((slot: { at: V3; yaw: number }, matrix: Matrix4) => matrix.compose(P.set(slot.at[0], slot.at[1], slot.at[2]), Q.setFromAxisAngle(Y_AXIS, slot.yaw), ONE), []);
  return <Batch geometry={geometry} materials={materials} items={slots} write={place} visible={visible} />;
}

/** Liquid-cooled miners with their couplings, one batch per size. */
function LiquidMiners({ layout, finish, visible, detail }: { layout: SiteLayout; finish: Finish; visible: boolean; detail: MinerDetail }) {
  const batches = useMemo(() => {
    const grids = layout.housing.flatMap((unit) => unit.grids).filter((grid) => !grid.overflow && grid.cooling === "liquid" && grid.count > 0);
    return grouped(grids, (grid) => `${grid.dims.width}|${grid.dims.height}|${grid.dims.length}`);
  }, [layout]);
  const materials = finish.of(LIQUID_MINER_ROLES);
  return (
    <>
      {batches.map(([key, grids]) => (
        <LiquidBatch key={key} grids={grids} materials={materials} visible={visible} detail={detail} />
      ))}
    </>
  );
}

// ---- Cables and pipes

const TUBE = new CylinderGeometry(0.5, 0.5, 1, 10, 1, true).rotateX(Math.PI / 2);
const JOINT = new SphereGeometry(0.5, 10, 6);

interface Stretch {
  from: V3;
  to: V3;
  width: number;
}

const placeStretch = ({ from, to, width }: Stretch, matrix: Matrix4) => {
  const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const length = Math.hypot(d[0], d[1], d[2]);
  E.set(-Math.asin(Math.max(-1, Math.min(1, d[1] / length))), Math.atan2(d[0], d[2]), 0, "YXZ");
  return matrix.compose(P.set((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2), Q.setFromEuler(E), S.set(width, width, length));
};
const placeJoint = ({ at, width }: { at: V3; width: number }, matrix: Matrix4) => matrix.compose(P.set(at[0], at[1], at[2]), Q.identity(), S.setScalar(width));

/** Cables and pipes as round runs with rounded bends, each in the colour the legend gives its kind. */
function Runs({ layout, finish }: { layout: SiteLayout; finish: Finish }) {
  const { palette } = finish;
  const parts = useMemo(() => {
    const widths = runWidth(layout);
    const stretches: Stretch[] = [];
    const joints: { at: V3; width: number }[] = [];
    const stretchColors: string[] = [];
    const jointColors: string[] = [];
    for (const run of layout.runs) {
      // The incoming line is drawn as three sagging conductors instead.
      if (run.key === "grid-line") continue;
      const width = run.kind === "grid" ? widths.grid : run.kind === "power" ? widths.power : widths.pipe;
      const color = run.kind === "grid" ? palette.wire : run.kind === "power" ? palette.power : run.kind === "supply" ? palette.supply : palette.ret;
      run.points.forEach((point, index) => {
        joints.push({ at: point, width });
        jointColors.push(color);
        const next = run.points[index + 1];
        if (!next || Math.hypot(next[0] - point[0], next[1] - point[1], next[2] - point[2]) < 0.02) return;
        stretches.push({ from: point, to: next, width });
        stretchColors.push(color);
      });
    }
    return { stretches, joints, stretchColors, jointColors, stands: pipeStands(layout) };
  }, [layout, palette]);
  const material = useMemo(() => {
    const made = finish.make("run");
    if (palette.runOpacity < 1) {
      made.transparent = true;
      made.opacity = palette.runOpacity;
    }
    return made;
  }, [finish, palette]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <>
      <Batch geometry={TUBE} materials={material} items={parts.stretches} write={placeStretch} colors={parts.stretchColors} cast={false} />
      <Batch geometry={JOINT} materials={material} items={parts.joints} write={placeJoint} colors={parts.jointColors} cast={false} />
      <Blocks boxes={parts.stands} role="steel" color={BLOCK.galvanised} finish={finish} cast={false} />
    </>
  );
}

// ---- Fence and solar field

/** Past this many modules the field is drawn without the lines between cells, which no longer show at the distance it takes to see it. */
export const LEAN_MODULES_FROM = 240;

function Field({ layout, model, finish }: { layout: SiteLayout; model: SceneModel; finish: Finish }) {
  const { fence, solar } = layout;
  const posts = model.boxes.fencePost;
  const mounting = useMemo(() => (solar ? solarMounting(solar) : { rails: [], legs: [] }), [solar]);
  const placePost = useCallback((post: Box, matrix: Matrix4) => matrix.compose(P.set(post.center[0], 0, post.center[2]), Q.identity(), ONE), []);
  const lean = model.boxes.pv.length > LEAN_MODULES_FROM;
  const placeModule = useCallback((box: Box, matrix: Matrix4) => {
    E.set(box.pitch ?? 0, box.yaw, 0, "YXZ");
    return matrix.compose(P.set(box.center[0], box.center[1], box.center[2]), Q.setFromEuler(E), ONE);
  }, []);
  return (
    <>
      <Batch geometry={shape(`fence-post|${mm(fence.size[1])}`, () => fencePostGeometry(fence.size[1]))} materials={finish.of(FENCE_ROLES)} items={posts} write={placePost} />
      {solar && (
        <>
          <Batch
            key={lean ? "lean" : "full"}
            geometry={shape(`pv|${solar.module.map(mm).join("x")}|${lean ? "lean" : "full"}`, () => pvModuleGeometry({ length: solar.module[0], width: solar.module[1], thickness: solar.module[2] }, lean))}
            materials={finish.of(PV_ROLES)}
            items={model.boxes.pv}
            write={placeModule}
          />
          <Blocks boxes={mounting.rails} role="steel" color={BLOCK.galvanised} finish={finish} cast={false} />
          <Blocks boxes={mounting.legs} role="steel" color={BLOCK.galvanised} finish={finish} cast={false} />
        </>
      )}
    </>
  );
}

// ---- All of it

export interface PlantShapesProps {
  layout: SiteLayout;
  model: SceneModel;
  finish: Finish;
  still: boolean;
  /** Whether anyone can see what stands inside the housing: always in a rack room, in containers only when they are open or the camera is in one */
  housed: boolean;
  minerDetail: MinerDetail;
}

export default function PlantShapes({ layout, model, finish, still, housed, minerDetail }: PlantShapesProps) {
  return (
    <>
      <Yard layout={layout} finish={finish} />
      <Air layout={layout} model={model} finish={finish} still={still} />
      <Shelving layout={layout} finish={finish} visible={housed} />
      <LiquidMiners layout={layout} finish={finish} visible={housed} detail={minerDetail} />
      <Runs layout={layout} finish={finish} />
      <Field layout={layout} model={model} finish={finish} />
    </>
  );
}
