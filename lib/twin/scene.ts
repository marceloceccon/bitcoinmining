/**
 * What the renderer draws, derived from a site layout: boxes grouped by
 * material, fan rotors, particle emitters, wires and labels. Still pure data
 * (no three.js), so the mapping from engine numbers to motion can be tested.
 *
 * Motion is engine-driven: a fan turns in proportion to the airflow it
 * carries, particles travel at a fixed fraction of the real air speed, and a
 * cable's pulses follow the power it carries.
 */
import { formatNumber, formatPower } from '@/lib/utils';
import { ALLOWANCE, CONTAINER, CONTAINER_FLOOR, RACK_POST } from './physical';
import { dryCoolerFans } from './layout';
import { shelfDeck } from './shelving';
import type { DryCoolerUnit, Placed, Run, SiteLayout, SolarField, TransformerUnit, V3 } from './types';

export interface Box {
  center: V3;
  size: V3;
  yaw: number;
  /** Radians about the box's own x axis, applied before the yaw (solar panels) */
  pitch?: number;
  /** Marks a box that does not fit, for the warning colour */
  warn?: boolean;
}

export type BoxRole =
  | 'shell'
  | 'floor'
  | 'shelf'
  | 'slat'
  | 'fanFrame'
  | 'cooler'
  | 'coolerCoil'
  | 'transformer'
  | 'fin'
  | 'cabinet'
  | 'concrete'
  | 'steel'
  | 'pv'
  | 'fencePost';

export interface Rotor {
  key: string;
  center: V3;
  /** Direction the fan blows, radians about y; ignored when `flat` */
  yaw: number;
  /** A horizontal rotor that blows upwards (dry coolers) */
  flat: boolean;
  diameter: number;
  /** Turns per second on screen: a slowed-down, proportional stand-in for the real speed */
  revPerSec: number;
  warn: boolean;
}

/**
 * Air into the housing, air out of the exhaust fans, air off the dry coolers,
 * bitcoin mined, and the pulses that travel along cables and coolant pipes.
 */
export type EmitterKind = 'intake' | 'exhaust' | 'plume' | 'coin' | 'power' | 'supply' | 'return';

export interface Emitter {
  kind: EmitterKind;
  /** Centre of the face particles start from */
  origin: V3;
  /** Half-extents of that face */
  u: V3;
  v: V3;
  /** Travel over one lifetime, metres */
  travel: V3;
  /** Lifetimes per second */
  rate: number;
  /** Share of the particle budget */
  weight: number;
  /** How far a particle drifts sideways over one lifetime, metres: a jet widens, a cable does not */
  spread: number;
  /** 0 to 1: how full the flow is against what its hardware can move. A fan turning over barely any air gets a wisp, not a jet. */
  density: number;
}

export type LabelTone = 'neutral' | 'power' | 'heat' | 'cool' | 'warn' | 'good';

export interface Label {
  key: string;
  position: V3;
  title: string;
  detail?: string;
  tone: LabelTone;
  /** The point on the object the label refers to; a leader line joins the two */
  anchor?: V3;
}

export interface Outline {
  key: string;
  center: V3;
  size: V3;
  yaw: number;
  warn: boolean;
  dashed: boolean;
}

export interface Cylinder {
  base: V3;
  height: number;
  radius: number;
}

export interface SceneModel {
  boxes: Record<BoxRole, Box[]>;
  outlines: Outline[];
  rotors: Rotor[];
  cylinders: { pole: Cylinder[]; can: Cylinder[] };
  /** Overhead conductors, as polylines with sag */
  wires: V3[][];
  emitters: Emitter[];
  labels: Label[];
}

/** Fraction of the real air speed particles move at, so a plume reads as flow and not as noise */
export const AIR_SPEED_SCALE = 0.3;
const EXHAUST_REACH = 7;
const INTAKE_REACH = 2.4;
const PLUME_REACH = 6;
/** On-screen speed of the pulses, m/s. A drawing convention: the engine sizes no cable or pipe. */
const PULSE_SPEED = { power: 6, supply: 2, return: 2 } as const;

const emptyBoxes = (): Record<BoxRole, Box[]> => ({
  shell: [], floor: [], shelf: [], slat: [], fanFrame: [], cooler: [], coolerCoil: [], transformer: [], fin: [], cabinet: [],
  concrete: [], steel: [], pv: [], fencePost: [],
});

const rotate = (offset: V3, yaw: number): V3 => [
  offset[0] * Math.cos(yaw) + offset[2] * Math.sin(yaw),
  offset[1],
  -offset[0] * Math.sin(yaw) + offset[2] * Math.cos(yaw),
];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const local = (item: Placed, offset: V3): V3 => add(item.center, rotate(offset, item.yaw));

/** Height of the legs a dry cooler stands on */
export const coolerLegs = (height: number) => Math.min(0.5, height * 0.25);

/**
 * Where a dry cooler's fans sit on its deck, as offsets [x, z] from its
 * centre: the count and diameter its model name states, one or two abreast.
 */
export function dryCoolerFanSpots(cooler: Pick<DryCoolerUnit, 'model' | 'size'>): { diameter: number; spots: [number, number][]; rows: number } {
  const [width, , length] = cooler.size;
  const { count, diameter } = dryCoolerFans(cooler.model);
  const across = count > 1 && width >= diameter * 2 + 0.2 ? 2 : 1;
  const along = Math.ceil(count / across);
  const spots = Array.from({ length: count }, (_, i): [number, number] => [((i % across) - (across - 1) / 2) * (width / across), (Math.floor(i / across) - (along - 1) / 2) * (length / along)]);
  return { diameter, spots, rows: along };
}

/** The open steel frame on a rack room's front edge: rails top and bottom, and posts, so the racks stay visible through it. */
export function exhaustWallFrame(wall: Placed): Box[] {
  const { center, size } = wall;
  const frame: Box[] = [];
  for (const y of [0.1, size[1] - 0.1]) frame.push({ center: [center[0], y, center[2]], size: [size[0], 0.12, 0.12], yaw: 0 });
  const posts = Math.max(2, Math.round(size[0] / 2.2) + 1);
  for (let i = 0; i < posts; i += 1) {
    frame.push({ center: [center[0] - size[0] / 2 + (i * size[0]) / (posts - 1), size[1] / 2, center[2]], size: [0.1, size[1], 0.1], yaw: 0 });
  }
  return frame;
}

/** The concrete a pad-mounted transformer stands on */
export function transformerPad(transformer: TransformerUnit): Box {
  const [depth, , width] = transformer.size;
  return { center: [transformer.center[0], 0.075, transformer.center[2]], size: [depth + 0.5, 0.15, width + 0.5], yaw: 0 };
}

/** The concrete under a switchboard */
export function switchboardPlinth(board: Placed): Box {
  return { center: [board.center[0], 0.05, board.center[2]], size: [board.size[0] + 0.6, 0.1, board.size[2] + 0.6], yaw: 0 };
}

/**
 * How thick cables and pipes are drawn, metres. A drawing convention: the
 * engine sizes no cable or pipe, so they are as thick as it takes to follow
 * them across the site, and thicker on a larger one.
 */
export function runWidth(layout: Pick<SiteLayout, 'fence'>): { grid: number; power: number; pipe: number } {
  const span = Math.hypot(layout.fence.size[0], layout.fence.size[2]);
  const base = Math.min(0.5, Math.max(0.07, span * 0.0022));
  return { grid: base * 0.7, power: base, pipe: base * 1.5 };
}

/** Where each solar module sits: in rows that face the front, tilted to the site's latitude, their lower edge half a metre up. */
export function solarModules(solar: SolarField): Box[] {
  const tilt = (solar.tiltDeg * Math.PI) / 180;
  const x0 = solar.center[0] - ((solar.perRow - 1) / 2) * solar.colPitch;
  const z0 = solar.center[2] + ((solar.rows - 1) / 2) * solar.rowPitch;
  const y = 0.5 + (solar.module[0] / 2) * Math.sin(tilt);
  return Array.from({ length: solar.panelsDrawn }, (_, i) => ({
    center: [x0 + (i % solar.perRow) * solar.colPitch, y, z0 - Math.floor(i / solar.perRow) * solar.rowPitch] as V3,
    size: [solar.module[1], solar.module[2], solar.module[0]] as V3,
    yaw: 0,
    // Face the front, where the sun is.
    pitch: tilt,
  }));
}

/**
 * What the solar modules of the detailed look are mounted on: two rails under
 * each row and a pair of legs every few modules. A drawing convention; the
 * engine prices the field as a whole.
 */
export function solarMounting(solar: SolarField): { rails: Box[]; legs: Box[] } {
  const rails: Box[] = [];
  const legs: Box[] = [];
  const tilt = (solar.tiltDeg * Math.PI) / 180;
  const [length, , thickness] = solar.module;
  const x0 = solar.center[0] - ((solar.perRow - 1) / 2) * solar.colPitch;
  const z0 = solar.center[2] + ((solar.rows - 1) / 2) * solar.rowPitch;
  const y = 0.5 + (length / 2) * Math.sin(tilt);
  const rail = 0.04;
  const every = Math.max(1, Math.round(3.2 / solar.colPitch));
  for (let row = 0; row * solar.perRow < solar.panelsDrawn; row += 1) {
    const inRow = Math.min(solar.perRow, solar.panelsDrawn - row * solar.perRow);
    const width = inRow * solar.colPitch;
    const middle = x0 + ((inRow - 1) / 2) * solar.colPitch;
    for (const along of [-0.28, 0.28]) {
      // A point under the module, `along` of its length from its middle, in the module's own tilted frame
      const down = thickness / 2 + rail / 2;
      const ry = y - down * Math.cos(tilt) - along * length * Math.sin(tilt);
      const rz = z0 - row * solar.rowPitch - down * Math.sin(tilt) + along * length * Math.cos(tilt);
      rails.push({ center: [middle, ry, rz], size: [width, rail, rail], yaw: 0, pitch: tilt });
      const height = ry - rail / 2;
      for (let column = 0; column <= inRow; column += 1) {
        if (column % every !== 0 && column !== inRow) continue;
        // Between two modules, or just inside the end of the row
        const x = Math.min(middle + width / 2 - 0.05, Math.max(middle - width / 2 + 0.05, x0 + (column - 0.5) * solar.colPitch));
        legs.push({ center: [x, height / 2, rz], size: [0.05, height, 0.05], yaw: 0 });
      }
    }
  }
  return { rails, legs };
}

/** Stands under the coolant pipes, where the pipes are drawn thin enough to clear the ground. */
export function pipeStands(layout: Pick<SiteLayout, 'runs' | 'fence'>): Box[] {
  const stands: Box[] = [];
  const radius = runWidth(layout).pipe / 2;
  for (const run of layout.runs) {
    if (run.kind !== 'supply' && run.kind !== 'return') continue;
    for (let i = 1; i < run.points.length; i += 1) {
      const from = run.points[i - 1];
      const to = run.points[i];
      const length = Math.hypot(to[0] - from[0], to[2] - from[2]);
      const height = Math.min(from[1], to[1]) - radius;
      if (Math.abs(to[1] - from[1]) > 0.01 || length < 1 || height < 0.04) continue;
      const count = Math.max(1, Math.round(length / 3));
      for (let k = 0; k < count; k += 1) {
        const t = (k + 0.5) / count;
        stands.push({ center: [from[0] + (to[0] - from[0]) * t, height / 2, from[2] + (to[2] - from[2]) * t], size: [0.06, height, 0.06], yaw: 0 });
      }
    }
  }
  return stands;
}

/** A sagging span between two supports. */
function span(from: V3, to: V3, sag: number, segments = 10): V3[] {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t - sag * 4 * t * (1 - t), from[2] + (to[2] - from[2]) * t] as V3;
  });
}

/** Particle density for a flow running at `utilisation` of what its hardware can move. */
const fill = (utilisation: number | null) => Math.min(1, Math.max(0.04, utilisation ?? 1));

const rating = (kva: number) => formatNumber(kva, Number.isInteger(kva) ? 0 : 1);

export function buildSceneModel(layout: SiteLayout): SceneModel {
  const boxes = emptyBoxes();
  const outlines: Outline[] = [];
  const rotors: Rotor[] = [];
  const cylinders: SceneModel['cylinders'] = { pole: [], can: [] };
  const wires: V3[][] = [];
  const emitters: Emitter[] = [];
  const labels: Label[] = [];
  const { flows, totals } = layout;

  // ---- Housing
  for (const unit of layout.housing) {
    const warn = unit.overflow > 0 || (unit.aisle !== null && unit.aisle < ALLOWANCE.minAisle);
    outlines.push({ key: unit.key, center: unit.center, size: unit.size, yaw: unit.yaw, warn, dashed: false });
    if (unit.kind === 'container') {
      boxes.shell.push({ center: unit.center, size: unit.size, yaw: 0 });
      boxes.floor.push({ center: [unit.center[0], CONTAINER_FLOOR / 2, unit.center[2]], size: [CONTAINER.length, CONTAINER_FLOOR, CONTAINER.width], yaw: 0 });
      // Louvred ends: where the air comes in.
      for (const end of [-1, 1]) {
        for (let i = 0; i < 14; i += 1) {
          boxes.slat.push({
            center: [unit.center[0] + end * (CONTAINER.length / 2 - 0.02), CONTAINER_FLOOR + 0.2 + i * 0.155, unit.center[2]],
            size: [0.06, 0.035, CONTAINER.width - 0.3],
            yaw: 0,
            pitch: 0,
          });
        }
      }
      if (unit.airHeatKw > 0 && flows.airHeatKw > 0) {
        const share = flows.airRequiredM3h * (unit.airHeatKw / flows.airHeatKw);
        const faceArea = CONTAINER.innerWidth * CONTAINER.innerHeight;
        const speed = (share / 3600 / 2 / faceArea) * AIR_SPEED_SCALE;
        for (const end of [-1, 1]) {
          emitters.push({
            kind: 'intake',
            origin: [unit.center[0] + end * (CONTAINER.length / 2 + INTAKE_REACH * 0.75), CONTAINER_FLOOR + CONTAINER.innerHeight / 2, unit.center[2]],
            u: [0, 0, CONTAINER.innerWidth / 2],
            v: [0, CONTAINER.innerHeight / 2, 0],
            travel: [-end * INTAKE_REACH, 0, 0],
            rate: Math.max(0.08, speed / INTAKE_REACH),
            weight: share / 2,
            spread: 0,
            density: fill(flows.airUtilisation),
          });
        }
      }
    } else {
      // A shelving bay: a base, two end frames, and the decks under each level.
      boxes.floor.push({ center: [unit.center[0], 0.04, unit.center[2]], size: [unit.size[0], 0.08, unit.size[2]], yaw: unit.yaw });
      for (const end of [-1, 1]) {
        boxes.steel.push({ center: local(unit, [end * (unit.size[0] / 2 - RACK_POST / 2), 0, 0]), size: [RACK_POST, unit.size[1], unit.size[2]], yaw: unit.yaw });
      }
    }
    for (const grid of unit.grids) {
      if (grid.overflow) continue;
      for (let level = 0; level < Math.min(grid.levels, grid.count); level += 1) boxes.shelf.push(shelfDeck(grid, level));
    }
    if (unit.miners > 0) {
      emitters.push({
        kind: 'coin',
        origin: [unit.center[0], unit.center[1] + unit.size[1] / 2 + 0.3, unit.center[2]],
        u: rotate([unit.size[0] * 0.4, 0, 0], unit.yaw),
        v: rotate([0, 0, unit.size[2] * 0.4], unit.yaw),
        travel: [0, 5, 0],
        rate: 0.2,
        weight: unit.miners,
        spread: 0.4,
        density: 1,
      });
    }
  }
  if (layout.building) {
    const { center, size } = layout.building;
    boxes.concrete.push({ center, size, yaw: 0 });
    outlines.push({ key: 'building', center: [center[0], ALLOWANCE.exhaustWallHeight / 2, center[2]], size: [size[0], ALLOWANCE.exhaustWallHeight, size[2]], yaw: 0, warn: false, dashed: true });
    if (flows.airHeatKw > 0) {
      const speed = (flows.airRequiredM3h / 3600 / (size[0] * 2.5)) * AIR_SPEED_SCALE;
      emitters.push({
        kind: 'intake',
        origin: [center[0], 1.3, center[2] - size[2] / 2 - INTAKE_REACH * 0.6],
        u: [size[0] / 2, 0, 0],
        v: [0, 1.1, 0],
        travel: [0, 0, INTAKE_REACH],
        rate: Math.max(0.08, speed / INTAKE_REACH),
        weight: flows.airRequiredM3h,
        spread: 0,
        density: fill(flows.airUtilisation),
      });
    }
  }
  if (layout.exhaustWall) {
    boxes.steel.push(...exhaustWallFrame(layout.exhaustWall));
  }

  // ---- Exhaust fans
  for (const fan of layout.fans) {
    const [width, height, depth] = fan.size;
    const bar = Math.max(0.06, (width - fan.diameter) / 2);
    for (const side of [-1, 1]) {
      boxes.fanFrame.push({ center: local(fan, [side * (width / 2 - bar / 2), 0, 0]), size: [bar, height, depth], yaw: fan.yaw, warn: !fan.fits });
      boxes.fanFrame.push({ center: local(fan, [0, side * (height / 2 - bar / 2), 0]), size: [width - 2 * bar, bar, depth], yaw: fan.yaw, warn: !fan.fits });
    }
    const utilisation = fan.ratedM3h > 0 ? Math.min(1, fan.airflowM3h / fan.ratedM3h) : 0;
    rotors.push({ key: fan.key, center: fan.center, yaw: fan.yaw, flat: false, diameter: fan.diameter, revPerSec: fan.airflowM3h > 0 ? 0.5 + 1.5 * utilisation : 0, warn: !fan.fits });
    if (fan.airflowM3h > 0) {
      const outward = rotate([0, 0, 1], fan.yaw);
      const speed = fan.faceVelocity * AIR_SPEED_SCALE;
      emitters.push({
        kind: 'exhaust',
        origin: add(fan.center, [outward[0] * (depth / 2), 0, outward[2] * (depth / 2)]),
        u: rotate([fan.diameter * 0.42, 0, 0], fan.yaw),
        v: [0, fan.diameter * 0.42, 0],
        travel: [outward[0] * EXHAUST_REACH, 0, outward[2] * EXHAUST_REACH],
        rate: Math.max(0.1, speed / EXHAUST_REACH),
        weight: fan.airflowM3h,
        spread: fan.diameter * 0.9,
        density: fill(utilisation),
      });
    }
  }

  // ---- Dry coolers: a coil block on legs with a row of fans on top
  for (const cooler of layout.dryCoolers) {
    const [width, height, length] = cooler.size;
    const legs = coolerLegs(height);
    boxes.cooler.push({ center: [cooler.center[0], legs + (height - legs) / 2, cooler.center[2]], size: [width, height - legs, length], yaw: 0 });
    for (const side of [-1, 1]) {
      boxes.coolerCoil.push({ center: [cooler.center[0] + side * (width / 2 + 0.005), legs + (height - legs) / 2, cooler.center[2]], size: [0.02, (height - legs) * 0.8, length * 0.94], yaw: 0 });
      for (const end of [-1, 1]) {
        boxes.steel.push({ center: [cooler.center[0] + side * (width / 2 - 0.06), legs / 2, cooler.center[2] + end * (length / 2 - 0.06)], size: [0.1, legs, 0.1], yaw: 0 });
      }
    }
    const { diameter, spots } = dryCoolerFanSpots(cooler);
    const count = spots.length;
    const utilisation = cooler.capacityKw > 0 ? Math.min(1, cooler.heatKw / cooler.capacityKw) : 0;
    spots.forEach(([x, z], i) => {
      rotors.push({
        key: `${cooler.key}/fan-${i}`,
        center: [cooler.center[0] + x, height + 0.06, cooler.center[2] + z],
        yaw: 0,
        flat: true,
        diameter,
        revPerSec: cooler.heatKw > 0 ? 0.4 + 1.3 * utilisation : 0,
        warn: false,
      });
    });
    if (cooler.heatKw > 0) {
      const disc = count > 0 && diameter > 0 ? count * Math.PI * (diameter / 2) ** 2 : width * length * 0.5;
      const speed = (cooler.airflowM3h / 3600 / disc) * AIR_SPEED_SCALE * 0.5;
      emitters.push({
        kind: 'plume',
        origin: [cooler.center[0], height + 0.2, cooler.center[2]],
        u: [width * 0.4, 0, 0],
        v: [0, 0, length * 0.45],
        travel: [0, PLUME_REACH, 0],
        rate: Math.max(0.1, speed / PLUME_REACH),
        weight: cooler.heatKw,
        spread: 1.4,
        density: fill(utilisation),
      });
    }
  }

  // ---- Electrical yard
  for (const transformer of layout.transformers) {
    const [depth, height, width] = transformer.size;
    if (transformer.mount === 'pole') {
      cylinders.can.push({ base: [transformer.center[0], transformer.center[1] - height / 2, transformer.center[2]], height, radius: Math.min(depth, width) / 2 });
      continue;
    }
    boxes.concrete.push(transformerPad(transformer));
    boxes.transformer.push({ center: transformer.center, size: [depth * 0.72, height, width], yaw: 0 });
    // Cooling fins on the tank side that faces the line.
    const fins = Math.max(4, Math.round(width / 0.16));
    for (let i = 0; i < fins; i += 1) {
      boxes.fin.push({
        center: [transformer.center[0] - depth * 0.36 - depth * 0.13, transformer.center[1] - height * 0.05, transformer.center[2] - width * 0.42 + (i * width * 0.84) / (fins - 1)],
        size: [depth * 0.26, height * 0.72, 0.03],
        yaw: 0,
      });
    }
  }
  if (layout.switchboard) {
    boxes.cabinet.push({ center: layout.switchboard.center, size: layout.switchboard.size, yaw: 0 });
    if (layout.switchboard.key === 'service-panel') {
      boxes.steel.push({ center: [layout.switchboard.center[0], layout.switchboard.center[1] / 2, layout.switchboard.center[2]], size: [0.08, layout.switchboard.center[1], 0.08], yaw: 0 });
    } else {
      boxes.concrete.push(switchboardPlinth(layout.switchboard));
    }
  }
  for (const panel of layout.panels) boxes.cabinet.push({ center: panel.center, size: panel.size, yaw: 0 });
  // The middle conductor of the incoming line, from the far pole to the site's own: the path its pulses follow.
  const incoming: V3[] = [];
  layout.gridPoles.forEach((pole, index) => {
    const height = pole.size[1];
    cylinders.pole.push({ base: [pole.center[0], 0, pole.center[2]], height, radius: 0.13 });
    boxes.steel.push({ center: [pole.center[0], height - 0.5, pole.center[2]], size: [0.1, 0.1, 2.2], yaw: 0 });
    const next = layout.gridPoles[index + 1];
    if (next) {
      for (const offset of [-0.95, 0, 0.95]) {
        const wire = span([next.center[0], height - 0.4, next.center[2] + offset], [pole.center[0], height - 0.4, pole.center[2] + offset], 0.9);
        wires.push(wire);
        if (offset === 0) incoming.unshift(...wire);
      }
    }
  });

  // ---- Fence and solar field
  const fence = layout.fence;
  const posts = (length: number) => Math.max(2, Math.round(length / 3) + 1);
  for (const side of [-1, 1]) {
    const nx = posts(fence.size[0]);
    for (let i = 0; i < nx; i += 1) {
      boxes.fencePost.push({ center: [fence.center[0] - fence.size[0] / 2 + (i * fence.size[0]) / (nx - 1), fence.size[1] / 2, fence.center[2] + (side * fence.size[2]) / 2], size: [0.05, fence.size[1], 0.05], yaw: 0 });
    }
    const nz = posts(fence.size[2]);
    for (let i = 1; i < nz - 1; i += 1) {
      boxes.fencePost.push({ center: [fence.center[0] + (side * fence.size[0]) / 2, fence.size[1] / 2, fence.center[2] - fence.size[2] / 2 + (i * fence.size[2]) / (nz - 1)], size: [0.05, fence.size[1], 0.05], yaw: 0 });
    }
  }
  if (layout.solar) {
    boxes.pv.push(...solarModules(layout.solar));
  }

  // ---- Pulses along cables and pipes: more of them where more power or heat is carried
  const carried = (run: Run) => (run.kind === 'supply' || run.kind === 'return' ? run.heatKw : run.powerKw);
  const most: Record<'power' | 'supply' | 'return', number> = { power: 0, supply: 0, return: 0 };
  const pulseKind = (run: Run) => (run.kind === 'grid' ? 'power' : run.kind);
  for (const run of layout.runs) most[pulseKind(run)] = Math.max(most[pulseKind(run)], carried(run));
  for (const run of layout.runs) {
    const kind = pulseKind(run);
    if (carried(run) <= 0 || most[kind] <= 0) continue;
    const density = 0.3 + 0.7 * (carried(run) / most[kind]);
    const points = run.key === 'grid-line' && incoming.length > 1 ? incoming : run.points;
    for (let i = 1; i < points.length; i += 1) {
      const from = points[i - 1];
      const to = points[i];
      const travel: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
      const length = Math.hypot(travel[0], travel[1], travel[2]);
      if (length < 0.05) continue;
      emitters.push({ kind, origin: from, u: [0, 0, 0], v: [0, 0, 0], travel, rate: PULSE_SPEED[kind] / length, weight: length * density, spread: 0, density: 1 });
    }
  }

  // ---- Labels: the few facts that explain the scene
  const pole = layout.gridPoles[0];
  labels.push({ key: 'grid', position: [pole.center[0], Math.min(pole.size[1] + 0.8, 4.6), pole.center[2]], title: 'Grid', detail: layout.empty ? undefined : formatPower(flows.powerKw), tone: 'power' });
  if (layout.transformers.length > 0) {
    const first = layout.transformers[0];
    const top = Math.max(...layout.transformers.map((t) => t.center[1] + t.size[1] / 2));
    labels.push({
      key: 'transformer',
      position: [first.center[0], top + 1.3, layout.transformers.reduce((sum, t) => sum + t.center[2], 0) / layout.transformers.length],
      anchor: [first.center[0], top, layout.transformers.reduce((sum, t) => sum + t.center[2], 0) / layout.transformers.length],
      title: `${totals.transformers > 1 ? `${totals.transformers} × ` : ''}${rating(first.kva)} kVA`,
      detail: flows.transformerLoad !== null ? `${formatNumber(flows.transformerLoad * 100)}% loaded` : undefined,
      tone: 'power',
    });
  }
  if (layout.housing.length > 0) {
    const first = layout.housing[0];
    const top = layout.infrastructure === 'containers' ? CONTAINER.height : first.size[1];
    labels.push({
      key: 'housing',
      position: [first.center[0], top + 1.6, first.center[2]],
      anchor: [first.center[0], top, first.center[2]],
      title: layout.infrastructure === 'containers'
        ? `${formatNumber(totals.housingUnits)} × 20 ft container${totals.housingUnits === 1 ? '' : 's'}`
        : `${formatNumber(totals.housingUnits)} rack bay${totals.housingUnits === 1 ? '' : 's'}`,
      detail: `${formatNumber(totals.miners)} miner${totals.miners === 1 ? '' : 's'}`,
      tone: 'neutral',
    });
    const overflowing = layout.housing.find((unit) => unit.overflow > 0);
    if (overflowing) {
      const overflow = layout.housing.reduce((total, unit) => total + unit.overflow, 0);
      labels.push({ key: 'overflow', position: [overflowing.center[0] + overflowing.size[0] * 0.3, layout.bounds.max[1] + 0.6, overflowing.center[2]], title: `${formatNumber(overflow)} do not fit`, tone: 'warn' });
    }
  }
  if (layout.fans.length > 0) {
    // Where the first front-facing fan's jet runs out, so the label does not cover the jet itself.
    const front = layout.fans.find((fan) => Math.cos(fan.yaw) > 0.5) ?? layout.fans[0];
    const outward = rotate([0, 0, 1], front.yaw);
    labels.push({
      key: 'fans',
      position: [front.center[0] + outward[0] * 5, 0.7, front.center[2] + outward[2] * 5],
      title: `${formatNumber(totals.fans)} exhaust fan${totals.fans === 1 ? '' : 's'}`,
      detail: `${formatNumber(flows.airRequiredM3h)} m³/h out at ${formatNumber(flows.exhaustC)} °C`,
      tone: 'heat',
    });
  }
  if (layout.dryCoolers.length > 0) {
    const centre = layout.dryCoolers.reduce((sum, cooler) => sum + cooler.center[0], 0) / layout.dryCoolers.length;
    const first = layout.dryCoolers[0];
    labels.push({
      key: 'dry-coolers',
      position: [centre, first.size[1] + 2.4, first.center[2]],
      anchor: [centre, first.size[1] + 0.2, first.center[2]],
      title: `${formatNumber(totals.dryCoolers)} dry cooler${totals.dryCoolers === 1 ? '' : 's'}`,
      detail: `${formatPower(flows.liquidHeatKw)} of heat`,
      tone: 'heat',
    });
  }
  if (layout.solar) {
    labels.push({
      key: 'solar',
      position: [layout.solar.center[0], layout.solar.size[1] + 1.5, layout.solar.center[2] + layout.solar.size[2] / 2],
      anchor: [layout.solar.center[0], layout.solar.size[1], layout.solar.center[2] + layout.solar.size[2] / 2],
      title: `${formatNumber(layout.solar.panels)} solar panels`,
      detail: `${formatNumber(layout.solar.areaM2)} m²`,
      tone: 'good',
    });
  }

  return { boxes, outlines, rotors, cylinders, wires, emitters, labels };
}

/** How the particle budget is divided between the kinds of flow that are present */
export const KIND_SHARE: Record<EmitterKind, number> = { intake: 0.17, exhaust: 0.31, plume: 0.31, coin: 0.035, power: 0.085, supply: 0.05, return: 0.05 };

/**
 * Particles per emitter. Each kind of flow present gets its share of the
 * budget, emitters of a kind divide it by weight, and a flow running well
 * under what its hardware can move is thinned in proportion. Every emitter
 * keeps at least one, so the total can run over the budget on a very large site.
 */
export function particleShares(emitters: Emitter[], budget: number): number[] {
  const byKind = new Map<EmitterKind, number>();
  for (const emitter of emitters) byKind.set(emitter.kind, (byKind.get(emitter.kind) ?? 0) + emitter.weight);
  let present = 0;
  for (const kind of byKind.keys()) present += KIND_SHARE[kind];
  if (present === 0) return [];
  return emitters.map((emitter) => {
    const total = byKind.get(emitter.kind) ?? 0;
    if (total <= 0) return 0;
    return Math.max(1, Math.round(budget * (KIND_SHARE[emitter.kind] / present) * (emitter.weight / total) * emitter.density));
  });
}
