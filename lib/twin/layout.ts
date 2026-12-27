/**
 * To-scale site layout for the 3D twin: where every miner, container, rack
 * bay, fan, dry cooler, transformer, cable and pipe goes, in metres. Pure and
 * deterministic, with stable keys, like lib/schematicLayout.ts.
 *
 * The rule that keeps it honest: the scene always shows the engine's counts
 * (miners, 250 per container, its shelving bays, its transformers, the
 * selected fans and dry coolers). Bays are filled by the engine's own rack
 * plan (lib/racking.ts). What does not fit a container at the twin's
 * clearances is still drawn where it would have to go and flagged; nothing is
 * quietly corrected.
 */
import type { AirFanModel, DryCoolerModel, FarmConfig, Miner } from '@/types';
import type { FarmReport } from '@/lib/farmReport';
import {
  CONTAINER_MINERS_CAPACITY,
  calculateSolarAreaSqm,
  calculateSolarInstalledKw,
  calculateSolarPanelCount,
} from '@/lib/calculations';
import { AIR_FANS, DRY_COOLERS } from '@/lib/catalog';
import { autoSelectTransformer } from '@/lib/transformerData';
import { SHELVING_BAY, planRacks, type BayFill } from '@/lib/racking';
import {
  ALLOWANCE,
  CONTAINER,
  CONTAINER_FLOOR,
  CONTAINER_SHELF,
  PV_MODULE,
  containerAisle,
  containerCapacity,
  coolingClass,
  minerDimensions,
  bayShape,
  shelfFit,
  transformerEnvelope,
  RACK_POST,
} from './physical';
import { faceVelocity, siteFlows } from './flows';
import { siteFindings } from './checks';
import type {
  CoolingClass,
  DryCoolerUnit,
  FanUnit,
  HousingUnit,
  MinerDimensions,
  MinerGrid,
  PanelUnit,
  Placed,
  Run,
  SiteBounds,
  SiteLayout,
  SolarField,
  TransformerUnit,
  V3,
} from './types';

/** Past these the scene stops adding objects; the totals still carry the engine's counts. */
export const DRAW_CAP = {
  miners: 12_000,
  housing: 240,
  fans: 400,
  dryCoolers: 96,
  panels: 12_000,
} as const;

const BAY_GAP = 0.1;
const FAN_DEPTH = 0.4;
const POLE_HEIGHT = 9;
const POLE_SPAN = 28;
const CABLE_Y = 0.06;
const PIPE_Y = 0.3;
const SCALE_FIGURE_HEIGHT = 1.75;

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

/** A slice of one miner row of the farm */
interface Portion {
  /** Position of the row in the farm's miner list */
  row: number;
  miner: Miner;
  dims: MinerDimensions;
  cooling: CoolingClass;
  count: number;
}

function farmPortions(config: FarmConfig): Portion[] {
  return config.miners
    .map(({ miner, quantity }, row) => ({
      row,
      miner,
      dims: minerDimensions(miner),
      cooling: coolingClass(miner),
      count: Math.max(0, Math.floor(quantity)),
    }))
    .filter((portion) => portion.count > 0);
}

/** The miners from position `from` up to `to` in farm order. */
function slicePortions(portions: Portion[], from: number, to: number): Portion[] {
  const out: Portion[] = [];
  let cursor = 0;
  for (const portion of portions) {
    const start = Math.max(from, cursor);
    const end = Math.min(to, cursor + portion.count);
    if (end > start) out.push({ ...portion, count: end - start });
    cursor += portion.count;
    if (cursor >= to) break;
  }
  return out;
}

/** One side of a shelf run: miners stand side by side along it and blow through it. */
interface Wall {
  key: string;
  housingKey: string;
  /** Where the clear shelf length starts, on the wall's inner face at floor level */
  start: V3;
  along: V3;
  exhaust: V3;
  clearLength: number;
  clearHeight: number;
  plenum: number;
  cursor: number;
  overflowHeight: number;
  count: number;
}

/** Stand `portion` on the wall from its cursor on. Returns how many had no room. */
function placeOnWall(wall: Wall, portion: Portion, grids: MinerGrid[]): number {
  if (portion.count <= 0) return 0;
  const { dims } = portion;
  const fit = shelfFit(dims, wall.clearLength - wall.cursor, wall.clearHeight);
  const fitting = Math.min(portion.count, fit.columns * fit.levels);
  const yaw = Math.atan2(wall.exhaust[0], wall.exhaust[2]);
  const shelfLine = add(wall.start, mul(wall.exhaust, -(wall.plenum + dims.length / 2)));
  const colStep = mul(wall.along, fit.pitch);
  const common = {
    housingKey: wall.housingKey,
    minerId: portion.miner.id,
    minerName: portion.miner.name,
    cooling: portion.cooling,
    dims,
    colStep,
    levelStep: [0, fit.levelStep, 0] as V3,
    yaw,
  };
  if (fitting > 0) {
    grids.push({
      ...common,
      key: `${wall.key}/${portion.row}`,
      origin: add(shelfLine, add(mul(wall.along, wall.cursor + fit.pitch / 2), [0, ALLOWANCE.shelfBase + dims.height / 2, 0])),
      levels: fit.levels,
      count: fitting,
      overflow: false,
    });
    wall.cursor += Math.ceil(fitting / fit.levels) * fit.pitch;
  }
  const overflow = portion.count - fitting;
  if (overflow > 0) {
    // No room left: continue the wall upwards, through whatever is above it.
    const columns = Math.max(1, shelfFit(dims, wall.clearLength, wall.clearHeight).columns);
    const levels = Math.ceil(overflow / columns);
    grids.push({
      ...common,
      key: `${wall.key}/${portion.row}/overflow`,
      origin: add(shelfLine, add(mul(wall.along, fit.pitch / 2), [0, ALLOWANCE.shelfBase + wall.clearHeight + wall.overflowHeight + dims.height / 2, 0])),
      levels,
      count: overflow,
      overflow: true,
    });
    wall.overflowHeight += levels * fit.levelStep;
  }
  wall.count += portion.count;
  return overflow;
}

function unitLoads(portions: Portion[], parasiticPercent: number) {
  const factor = (1 + parasiticPercent / 100) / 1000;
  let airHeatKw = 0;
  let liquidHeatKw = 0;
  for (const { miner, count, cooling } of portions) {
    const kw = miner.power_watts * count * factor;
    if (cooling === 'air') airHeatKw += kw;
    else liquidHeatKw += kw;
  }
  const cooling: HousingUnit['cooling'] = airHeatKw > 0 && liquidHeatKw > 0 ? 'mixed' : liquidHeatKw > 0 ? 'liquid' : 'air';
  return { airHeatKw, liquidHeatKw, powerKw: airHeatKw + liquidHeatKw, cooling };
}

function buildContainer(index: number, cx: number, cz: number, portions: Portion[], parasiticPercent: number, drawMiners: boolean): HousingUnit {
  const key = `container-${index}`;
  const x0 = cx - CONTAINER_SHELF.length / 2;
  const half = CONTAINER.innerWidth / 2;
  const wall = (side: 'front' | 'back'): Wall => ({
    key: `${key}/${side}`,
    housingKey: key,
    start: [x0, CONTAINER_FLOOR, cz + (side === 'front' ? half : -half)],
    along: [1, 0, 0],
    exhaust: [0, 0, side === 'front' ? 1 : -1],
    clearLength: CONTAINER_SHELF.length,
    clearHeight: CONTAINER_SHELF.height,
    plenum: ALLOWANCE.plenum,
    cursor: 0,
    overflowHeight: 0,
    count: 0,
  });
  const front = wall('front');
  const back = wall('back');
  const grids: MinerGrid[] = [];
  let overflow = 0;
  for (const portion of portions) {
    // Halve each model between the walls; the odd one goes to the emptier wall.
    const toFront = Math.floor(portion.count / 2) + (portion.count % 2 === 1 && front.count <= back.count ? 1 : 0);
    overflow += placeOnWall(front, { ...portion, count: toFront }, grids);
    overflow += placeOnWall(back, { ...portion, count: portion.count - toFront }, grids);
  }
  const miners = portions.reduce((total, portion) => total + portion.count, 0);
  const longest = portions.reduce((max, portion) => Math.max(max, portion.dims.length), 0);
  return {
    key,
    kind: 'container',
    index,
    center: [cx, CONTAINER.height / 2, cz],
    size: [CONTAINER.length, CONTAINER.height, CONTAINER.width],
    yaw: 0,
    miners,
    engineCapacity: CONTAINER_MINERS_CAPACITY,
    physicalCapacity: portions.length > 0 ? containerCapacity(portions[0].dims) : 0,
    overflow,
    aisle: portions.length > 0 ? containerAisle(longest) : null,
    exhaust: [0, 1],
    grids: drawMiners ? grids : [],
    ...unitLoads(portions, parasiticPercent),
  };
}

/** One shelving bay, filled as the engine's rack plan fills it: one model per shelf, each shelf from the front end back. */
function buildBay(index: number, cx: number, cz: number, facing: 1 | -1, depth: number, fills: BayFill[], portions: Portion[], parasiticPercent: number, drawMiners: boolean): HousingUnit {
  const key = `rack-${index}`;
  const shape = bayShape(0);
  const exhaust: V3 = [facing, 0, 0];
  const along: V3 = [0, 0, -1];
  const yaw = Math.atan2(exhaust[0], exhaust[2]);
  // Where the clear shelf length starts, on the bay's exhaust face at floor level
  const start: V3 = [cx + facing * (depth / 2), 0, cz + SHELVING_BAY.length / 2];
  const grids: MinerGrid[] = [];
  const held: Portion[] = [];
  for (const fill of fills) {
    const portion = portions[fill.row];
    const { dims } = portion;
    held.push({ ...portion, count: fill.count });
    const shelfLine = add(start, mul(exhaust, -(RACK_POST + dims.length / 2)));
    const full = Math.floor(fill.count / fill.fit.perShelf);
    const blocks = [
      { suffix: '', levels: full, count: full * fill.fit.perShelf, level: 0 },
      { suffix: '/top', levels: 1, count: fill.count - full * fill.fit.perShelf, level: full },
    ];
    for (const block of blocks) {
      if (block.count <= 0) continue;
      grids.push({
        key: `${key}/${portion.row}${block.suffix}`,
        housingKey: key,
        minerId: portion.miner.id,
        minerName: portion.miner.name,
        cooling: portion.cooling,
        dims,
        origin: add(shelfLine, add(mul(along, fill.fit.pitch / 2), [0, ALLOWANCE.shelfBase + fill.bottom + block.level * fill.fit.step + dims.height / 2, 0])),
        colStep: mul(along, fill.fit.pitch),
        levelStep: [0, fill.fit.step, 0],
        levels: block.levels,
        count: block.count,
        yaw,
        overflow: false,
      });
    }
  }
  const capacity = fills.length > 0 ? fills[0].fit.capacity : 0;
  return {
    key,
    kind: 'rack',
    index,
    center: [cx, shape.height / 2, cz],
    size: [shape.length, shape.height, depth],
    yaw: (facing * Math.PI) / 2,
    miners: held.reduce((total, portion) => total + portion.count, 0),
    engineCapacity: capacity,
    physicalCapacity: capacity,
    overflow: 0,
    aisle: null,
    exhaust: [facing, 0],
    grids: drawMiners ? grids : [],
    ...unitLoads(held, parasiticPercent),
  };
}

/** Split `count` between shares in proportion to `weights`, by largest remainder. */
export function apportion(count: number, weights: number[]): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (weights.length === 0) return [];
  if (total <= 0) return weights.map((_, index) => (index === 0 ? count : 0));
  const quotas = weights.map((weight) => (count * weight) / total);
  const shares = quotas.map(Math.floor);
  let left = count - shares.reduce((sum, share) => sum + share, 0);
  const order = quotas.map((quota, index) => ({ index, rest: quota - Math.floor(quota) })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let i = 0; left > 0; i = (i + 1) % order.length, left -= 1) shares[order[i].index] += 1;
  return shares;
}

function flattenSelections<T extends { model: string }>(selections: { model: string; quantity: number }[] | undefined, catalog: T[]): T[] {
  const out: T[] = [];
  for (const selection of selections ?? []) {
    const model = catalog.find((entry) => entry.model === selection.model);
    if (!model) continue;
    for (let i = 0; i < Math.floor(selection.quantity); i += 1) out.push(model);
  }
  return out;
}

/** Fan count and diameter as a dry cooler's model name states them: D4-792-16X800 has 16 fans of 800 mm. */
export function dryCoolerFans(model: string): { count: number; diameter: number } {
  const match = /(\d+)\s*[xX]\s*(\d+)\s*$/.exec(model);
  return match ? { count: Number(match[1]), diameter: Number(match[2]) / 1000 } : { count: 0, diameter: 0 };
}

interface FanWall {
  housingKey: string | null;
  /** Centre of the wall's outer face at ground level */
  face: V3;
  /** Unit vector along the wall, on the ground plane */
  along: V3;
  yaw: number;
  width: number;
  height: number;
  count: number;
}

/** Put `models` on a wall, top row first; fans the wall has no room for stack above it. */
function mountFans(wall: FanWall, models: AirFanModel[], share: number, firstIndex: number): FanUnit[] {
  if (models.length === 0) return [];
  const frameWidth = models[0].width_mm / 1000;
  const frameHeight = models[0].height_mm / 1000;
  const usable = wall.width - 0.4;
  const perRow = Math.max(1, Math.floor(usable / (frameWidth + 0.1)));
  const rows = Math.floor((wall.height - 0.3) / frameHeight);
  const slots = perRow * Math.max(0, rows);
  const fitting = Math.min(models.length, slots);
  const outward: V3 = [Math.sin(wall.yaw), 0, Math.cos(wall.yaw)];
  return models.map((model, index) => {
    const fits = index < slots;
    const local = fits ? index : index - slots;
    const row = Math.floor(local / perRow);
    const inRow = fits ? Math.min(perRow, fitting - row * perRow) : Math.min(perRow, models.length - slots - row * perRow);
    const offset = ((local % perRow) - (inRow - 1) / 2) * (usable / inRow);
    const height = model.height_mm / 1000;
    const y = fits ? wall.height - 0.25 - height / 2 - row * frameHeight : wall.height + 0.1 + height / 2 + row * frameHeight;
    const diameter = model.diameter_mm / 1000;
    return {
      key: `fan-${firstIndex + index}`,
      center: add(add(wall.face, mul(wall.along, offset)), add(mul(outward, FAN_DEPTH / 2), [0, y, 0])),
      size: [model.width_mm / 1000, height, FAN_DEPTH] as V3,
      yaw: wall.yaw,
      model: model.model,
      diameter,
      rpm: model.rpm,
      ratedM3h: model.airflow_m3h,
      airflowM3h: share,
      faceVelocity: faceVelocity(share, diameter),
      powerW: model.power_w,
      housingKey: wall.housingKey,
      fits,
    };
  });
}

function boundsOf(items: Placed[]): SiteBounds {
  const min: [number, number, number] = [Infinity, 0, Infinity];
  const max: [number, number, number] = [-Infinity, 0, -Infinity];
  for (const item of items) {
    // A quarter turn swaps the footprint; anything else here is axis-aligned.
    const quarter = Math.abs(Math.sin(item.yaw)) > 0.5;
    const halfX = (quarter ? item.size[2] : item.size[0]) / 2;
    const halfZ = (quarter ? item.size[0] : item.size[2]) / 2;
    min[0] = Math.min(min[0], item.center[0] - halfX);
    max[0] = Math.max(max[0], item.center[0] + halfX);
    min[2] = Math.min(min[2], item.center[2] - halfZ);
    max[2] = Math.max(max[2], item.center[2] + halfZ);
    max[1] = Math.max(max[1], item.center[1] + item.size[1] / 2);
  }
  return { min, max };
}

function layoutSolar(config: FarmConfig, latitude: number, core: SiteBounds): SolarField | null {
  const panels = calculateSolarPanelCount(config);
  if (panels <= 0) return null;
  const areaM2 = calculateSolarAreaSqm(config);
  const colPitch = PV_MODULE.width + 0.02;
  // The engine's land take per panel sets the row spacing, so the field covers exactly its area.
  const rowPitch = Math.max(PV_MODULE.length * 0.6, areaM2 / panels / colPitch);
  // About twice as wide as deep.
  const perRow = Math.max(1, Math.round(Math.sqrt((2 * panels * rowPitch) / colPitch)));
  const rows = Math.ceil(panels / perRow);
  const width = perRow * colPitch;
  const depth = rows * rowPitch;
  const tiltDeg = Math.min(35, Math.max(10, Math.abs(latitude)));
  return {
    key: 'solar',
    center: [(core.min[0] + core.max[0]) / 2, 0, core.min[2] - 6 - depth / 2],
    size: [width, PV_MODULE.length * Math.sin((tiltDeg * Math.PI) / 180) + 0.6, depth],
    yaw: 0,
    panels,
    panelsDrawn: Math.min(panels, DRAW_CAP.panels),
    rows,
    perRow,
    module: [PV_MODULE.length, PV_MODULE.width, PV_MODULE.thickness],
    rowPitch,
    colPitch,
    tiltDeg,
    installedKw: calculateSolarInstalledKw(config),
    areaM2,
  };
}

/** Lay the farm out to scale. */
export function layoutSite(config: FarmConfig, report: FarmReport): SiteLayout {
  const portions = farmPortions(config);
  const totalMiners = portions.reduce((total, portion) => total + portion.count, 0);
  const infrastructure = config.infrastructureType;
  const parasitic = config.parasiticLoadPercent;
  const fanModels = flattenSelections(config.temperature?.airFanSelections, AIR_FANS);
  const coolerModels = flattenSelections(config.temperature?.dryCoolerSelections, DRY_COOLERS);
  const flows = siteFlows(config, report, { fans: fanModels, dryCoolers: coolerModels });

  // ---- Housing: containers in a grid, or rack bays in lines inside a room outline
  const housing: HousingUnit[] = [];
  let building: Placed | null = null;
  let exhaustWall: Placed | null = null;
  let blockWidth = 0;
  let blockDepth = 0;
  let minersDrawn = 0;
  // The engine's own rack plan: the bays it prices are the bays drawn.
  const rackPlan = planRacks(portions, infrastructure === 'racks' ? DRAW_CAP.housing : 0);
  const racks = rackPlan.bays;
  const housingUnits = infrastructure === 'containers' ? Math.ceil(totalMiners / CONTAINER_MINERS_CAPACITY) : racks;
  const housingDrawn = Math.min(housingUnits, DRAW_CAP.housing);
  /** Units that share a distribution panel: each container, or each line of bays */
  const feedGroups: { key: string; units: HousingUnit[]; panel: V3; panelSize: V3 }[] = [];
  const rackLines: { x: number; units: HousingUnit[] }[] = [];

  if (infrastructure === 'containers' && housingDrawn > 0) {
    const cellX = CONTAINER.length + ALLOWANCE.containerEndGap;
    const cellZ = CONTAINER.width + ALLOWANCE.containerRowGap;
    const columns = Math.max(1, Math.round(Math.sqrt((housingDrawn * cellZ * 1.6) / cellX)));
    const rows = Math.ceil(housingDrawn / columns);
    blockWidth = columns * cellX - ALLOWANCE.containerEndGap;
    blockDepth = rows * cellZ - ALLOWANCE.containerRowGap;
    for (let index = 0; index < housingDrawn; index += 1) {
      const cx = (index % columns) * cellX + CONTAINER.length / 2;
      const cz = blockDepth / 2 - CONTAINER.width / 2 - Math.floor(index / columns) * cellZ;
      const unitPortions = slicePortions(portions, index * CONTAINER_MINERS_CAPACITY, (index + 1) * CONTAINER_MINERS_CAPACITY);
      const unit = buildContainer(index, cx, cz, unitPortions, parasitic, minersDrawn < DRAW_CAP.miners);
      minersDrawn += unit.grids.reduce((total, grid) => total + grid.count, 0);
      housing.push(unit);
      feedGroups.push({
        key: unit.key,
        units: [unit],
        panel: [cx - CONTAINER.length / 2 - 0.13, 1.2, cz],
        panelSize: [0.24, 1.5, 0.9],
      });
    }
  } else if (housingDrawn > 0) {
    const longest = (fills: BayFill[]) => fills.reduce((max, fill) => Math.max(max, portions[fill.row].dims.length), 0);
    const cellLength = bayShape(0).length;
    // Every bay of the room is as deep as its deepest one, so the lines stay straight.
    const cellDepth = bayShape(Math.max(...rackPlan.drawn.map(longest))).depth;
    const stepX = cellDepth + ALLOWANCE.rackAisle;
    const stepZ = cellLength + BAY_GAP;
    const perLine = Math.ceil(housingDrawn / Math.max(1, Math.round(Math.sqrt((housingDrawn * stepZ * 1.6) / stepX))));
    const lines = Math.ceil(housingDrawn / perLine);
    const margin = ALLOWANCE.rackAisle;
    blockWidth = 2 * margin + lines * cellDepth + (lines - 1) * ALLOWANCE.rackAisle;
    blockDepth = 2 * margin + perLine * stepZ - BAY_GAP;
    rackPlan.drawn.forEach((fills, index) => {
      const line = Math.floor(index / perLine);
      const cx = margin + cellDepth / 2 + line * stepX;
      const cz = blockDepth / 2 - margin - cellLength / 2 - (index % perLine) * stepZ;
      // Neighbouring lines blow at each other, so hot and cold aisles alternate.
      const unit = buildBay(index, cx, cz, line % 2 === 0 ? 1 : -1, cellDepth, fills, portions, parasitic, minersDrawn < DRAW_CAP.miners);
      minersDrawn += unit.grids.reduce((total, grid) => total + grid.count, 0);
      housing.push(unit);
      if (!rackLines[line]) rackLines[line] = { x: cx, units: [] };
      rackLines[line].units.push(unit);
    });
    rackLines.forEach((line, index) => {
      feedGroups.push({
        key: `rack-line-${index}`,
        units: line.units,
        panel: [line.x, 0.9, -blockDepth / 2 + 0.3],
        panelSize: [0.8, 1.6, 0.25],
      });
    });
    building = { key: 'building', center: [blockWidth / 2, 0.05, 0], size: [blockWidth, 0.1, blockDepth], yaw: 0 };
    exhaustWall = {
      key: 'exhaust-wall',
      center: [blockWidth / 2, ALLOWANCE.exhaustWallHeight / 2, blockDepth / 2 + 0.1],
      size: [blockWidth, ALLOWANCE.exhaustWallHeight, 0.2],
      yaw: 0,
    };
  }

  // ---- Fans: on the long walls of the containers they serve, or on the rack room's exhaust wall
  const fans: FanUnit[] = [];
  const fansDrawn = Math.min(fanModels.length, DRAW_CAP.fans);
  const drawnFanModels = fanModels.slice(0, fansDrawn);
  const fanShare = fanModels.length > 0 ? flows.airRequiredM3h / fanModels.length : 0;
  if (infrastructure === 'containers') {
    const shares = apportion(drawnFanModels.length, housing.map((unit) => unit.airHeatKw));
    let next = 0;
    housing.forEach((unit, index) => {
      const mine = drawnFanModels.slice(next, next + shares[index]);
      next += shares[index];
      // Alternate between the two long walls, front first: both shelf walls exhaust.
      const frontModels = mine.filter((_, i) => i % 2 === 0);
      const backModels = mine.filter((_, i) => i % 2 === 1);
      const wall = (side: 1 | -1): FanWall => ({
        housingKey: unit.key,
        face: [unit.center[0], 0, unit.center[2] + (side * CONTAINER.width) / 2],
        along: [1, 0, 0],
        yaw: side === 1 ? 0 : Math.PI,
        width: CONTAINER.length,
        height: CONTAINER.height,
        count: 0,
      });
      const mounted = [...mountFans(wall(1), frontModels, fanShare, 0), ...mountFans(wall(-1), backModels, fanShare, 0)];
      mounted.forEach((fan) => fans.push({ ...fan, key: `fan-${fans.length}` }));
    });
  } else if (exhaustWall) {
    const wall: FanWall = {
      housingKey: null,
      face: [exhaustWall.center[0], 0, exhaustWall.center[2] + exhaustWall.size[2] / 2],
      along: [1, 0, 0],
      yaw: 0,
      width: exhaustWall.size[0],
      height: exhaustWall.size[1],
      count: 0,
    };
    fans.push(...mountFans(wall, drawnFanModels, fanShare, 0));
  }

  // ---- Electrical yard, upstream of the housing
  const selection = totalMiners > 0 ? autoSelectTransformer(report.metrics.transformerKva) : null;
  const transformers: TransformerUnit[] = [];
  const SWITCHBOARD_X = -2.6;
  let poleX = -8;
  if (selection) {
    const envelope = transformerEnvelope(selection.model.kva_rating, selection.model.phase);
    const base = { kva: selection.model.kva_rating, phase: selection.model.phase, model: selection.model.model, basis: envelope.basis, source: envelope.source };
    if (envelope.mount === 'pole') {
      poleX = -7;
      for (let i = 0; i < selection.quantity; i += 1) {
        transformers.push({
          ...base,
          key: `transformer-${i}`,
          mount: 'pole',
          center: [poleX + 0.2 + envelope.depth / 2, 6.4 - i * (envelope.height + 0.3), 0],
          size: [envelope.depth, envelope.height, envelope.width],
          yaw: 0,
        });
      }
    } else {
      const perColumn = 6;
      const stepZ = envelope.width + ALLOWANCE.transformerClearance;
      const stepX = envelope.depth + ALLOWANCE.transformerClearance;
      const columns = Math.ceil(selection.quantity / perColumn);
      for (let i = 0; i < selection.quantity; i += 1) {
        const column = Math.floor(i / perColumn);
        const inColumn = Math.min(perColumn, selection.quantity - column * perColumn);
        transformers.push({
          ...base,
          key: `transformer-${i}`,
          mount: 'pad',
          center: [-5.4 - envelope.depth / 2 - column * stepX, envelope.height / 2 + 0.15, ((inColumn - 1) / 2 - (i % perColumn)) * stepZ],
          size: [envelope.depth, envelope.height, envelope.width],
          yaw: 0,
        });
      }
      poleX = -5.4 - envelope.depth - (columns - 1) * stepX - 4;
    }
  }
  const switchboard: Placed | null = totalMiners === 0
    ? null
    : selection
      ? { key: 'switchboard', center: [SWITCHBOARD_X, 1, 0], size: [0.6, 2, Math.min(6, Math.max(1.2, 0.8 * feedGroups.length))], yaw: 0 }
      : { key: 'service-panel', center: [SWITCHBOARD_X, 1.35, 0], size: [0.25, 0.7, 0.5], yaw: 0 };
  const gridPoles: Placed[] = [0, 1, 2].map((i) => ({
    key: `grid-pole-${i}`,
    center: [poleX - i * POLE_SPAN, POLE_HEIGHT / 2, 0],
    size: [0.28, POLE_HEIGHT, 0.28],
    yaw: 0,
  }));

  const panels: PanelUnit[] = feedGroups.map((group) => ({
    key: `panel-${group.key}`,
    center: group.panel,
    size: group.panelSize,
    yaw: 0,
    powerKw: group.units.reduce((total, unit) => total + unit.powerKw, 0),
    feeds: group.units.map((unit) => unit.key),
  }));

  // ---- Dry coolers, downstream of the housing
  const dryCoolers: DryCoolerUnit[] = [];
  const coolersDrawn = Math.min(coolerModels.length, DRAW_CAP.dryCoolers);
  const ratedTotal = coolerModels.reduce((total, model) => total + model.kw_capacity_35c, 0);
  const yardX = blockWidth + 5;
  const manifoldX = yardX - 1.2;
  const coolerRowFronts: { z: number; xEnd: number }[] = [];
  if (coolersDrawn > 0) {
    const drawn = coolerModels.slice(0, coolersDrawn);
    const maxWidth = Math.max(...drawn.map((model) => model.width_mm)) / 1000;
    const maxLength = Math.max(...drawn.map((model) => model.length_mm)) / 1000;
    const stepX = maxWidth + ALLOWANCE.dryCoolerGap;
    const stepZ = maxLength + 2;
    const rows = Math.ceil(coolersDrawn / 8);
    const perRow = Math.ceil(coolersDrawn / rows);
    drawn.forEach((model: DryCoolerModel, index) => {
      const row = Math.floor(index / perRow);
      const column = index % perRow;
      const { count, diameter } = dryCoolerFans(model.model);
      const z = ((rows - 1) / 2 - row) * stepZ;
      const x = yardX + maxWidth / 2 + column * stepX;
      dryCoolers.push({
        key: `dry-cooler-${index}`,
        center: [x, model.height_mm / 2000, z],
        size: [model.width_mm / 1000, model.height_mm / 1000, model.length_mm / 1000],
        yaw: 0,
        model: model.model,
        fanCount: count,
        fanDiameter: diameter,
        ratedKw: model.kw_capacity_35c,
        capacityKw: model.kw_capacity_35c * flows.derating,
        heatKw: ratedTotal > 0 ? (flows.liquidHeatKw * model.kw_capacity_35c) / ratedTotal : 0,
        airflowM3h: model.air_flow_m3h,
        waterFlowM3h: model.water_flow_m3h,
      });
      const front = z + maxLength / 2 + 0.6;
      const existing = coolerRowFronts[row];
      coolerRowFronts[row] = { z: front, xEnd: Math.max(existing?.xEnd ?? 0, x) };
    });
  }

  // ---- Cable and pipe routes
  const runs: Run[] = [];
  const poleTop: V3 = [poleX, POLE_HEIGHT - 0.4, 0];
  const board: V3 = [SWITCHBOARD_X, CABLE_Y, 0];
  runs.push({
    key: 'grid-line',
    kind: 'grid',
    points: [[poleX - 2 * POLE_SPAN, POLE_HEIGHT - 0.4, 0], [poleX - POLE_SPAN, POLE_HEIGHT - 0.4, 0], poleTop],
    powerKw: flows.powerKw,
    heatKw: 0,
  });
  if (totalMiners > 0) {
    if (transformers.length === 0 && switchboard) {
      runs.push({ key: 'service-drop', kind: 'grid', points: [poleTop, switchboard.center], powerKw: flows.powerKw, heatKw: 0 });
    }
    transformers.forEach((transformer, index) => {
      const share = flows.powerKw / transformers.length;
      const [tx, ty, tz] = transformer.center;
      if (transformer.mount === 'pole') {
        runs.push({ key: `grid-${index}`, kind: 'grid', points: [poleTop, [tx, ty + transformer.size[1] / 2, tz]], powerKw: share, heatKw: 0 });
        runs.push({ key: `feeder-${index}`, kind: 'power', points: [[tx, ty - transformer.size[1] / 2, tz], [poleX + 0.2, CABLE_Y, 0], board], powerKw: share, heatKw: 0 });
      } else {
        runs.push({ key: `grid-${index}`, kind: 'grid', points: [poleTop, [poleX, CABLE_Y, 0], [poleX, CABLE_Y, tz], [tx, CABLE_Y, tz]], powerKw: share, heatKw: 0 });
        runs.push({ key: `feeder-${index}`, kind: 'power', points: [[tx, CABLE_Y, tz], [-4, CABLE_Y, tz], [-4, CABLE_Y, 0], board], powerKw: share, heatKw: 0 });
      }
    });
    const trunkX = -1.2;
    panels.forEach((panel, index) => {
      const [px, , pz] = panel.center;
      const laneZ = infrastructure === 'containers' ? pz + CONTAINER.width / 2 + 0.6 : pz;
      runs.push({
        key: `branch-${feedGroups[index].key}`,
        kind: 'power',
        points: [board, [trunkX, CABLE_Y, 0], [trunkX, CABLE_Y, laneZ], [px, CABLE_Y, laneZ], [px, CABLE_Y, pz]],
        powerKw: panel.powerKw,
        heatKw: 0,
      });
    });
  }
  if (dryCoolers.length > 0 && flows.liquidHeatKw > 0) {
    const returnShift: V3 = [-0.2, 0.2, -0.2];
    const pipe = (key: string, heatKw: number, path: V3[]) => {
      // Hot coolant runs from the miners to the coolers; the supply comes back the same way.
      runs.push({ key: `return-${key}`, kind: 'return', points: path.map((point) => add(point, returnShift)), powerKw: 0, heatKw });
      runs.push({ key: `supply-${key}`, kind: 'supply', points: [...path].reverse(), powerKw: 0, heatKw });
    };
    let zMin = 0;
    let zMax = 0;
    const reach = (z: number) => {
      zMin = Math.min(zMin, z);
      zMax = Math.max(zMax, z);
    };
    if (infrastructure === 'containers') {
      for (const unit of housing) {
        if (unit.liquidHeatKw <= 0) continue;
        const east = unit.center[0] + CONTAINER.length / 2;
        const lane = unit.center[2] - CONTAINER.width / 2 - 0.9;
        reach(lane);
        pipe(unit.key, unit.liquidHeatKw, [[east + 0.1, PIPE_Y, unit.center[2]], [east + 0.6, PIPE_Y, unit.center[2]], [east + 0.6, PIPE_Y, lane], [manifoldX, PIPE_Y, lane]]);
      }
    } else {
      const lane = -blockDepth / 2 - 0.8;
      rackLines.forEach((line, index) => {
        const heatKw = line.units.reduce((total, unit) => total + unit.liquidHeatKw, 0);
        if (heatKw <= 0) return;
        reach(lane);
        pipe(`rack-line-${index}`, heatKw, [[line.x + 0.5, PIPE_Y, -blockDepth / 2 + 0.6], [line.x + 0.5, PIPE_Y, lane], [manifoldX, PIPE_Y, lane]]);
      });
    }
    coolerRowFronts.forEach((row, index) => {
      reach(row.z);
      const heatKw = dryCoolers.filter((_, i) => Math.floor(i / Math.ceil(coolersDrawn / coolerRowFronts.length)) === index).reduce((total, cooler) => total + cooler.heatKw, 0);
      pipe(`cooler-row-${index}`, heatKw, [[manifoldX, PIPE_Y, row.z], [row.xEnd, PIPE_Y, row.z]]);
    });
    pipe('manifold', flows.liquidHeatKw, [[manifoldX, PIPE_Y, zMin], [manifoldX, PIPE_Y, zMax]]);
  }

  // ---- Extents, scale figure, fence, solar
  const scaleFigure: Placed = {
    key: 'scale-figure',
    // Beside the switchboard: clear of the exhaust jets, which leave towards the front and the back
    center: [SWITCHBOARD_X + 0.9, SCALE_FIGURE_HEIGHT / 2, 1.5],
    size: [0.5, SCALE_FIGURE_HEIGHT, 0.3],
    yaw: 0,
  };
  const pad: Placed[] = [...housing, ...fans, ...dryCoolers, ...transformers.filter((t) => t.mount === 'pad'), ...panels, gridPoles[0], scaleFigure];
  if (building) pad.push(building);
  if (exhaustWall) pad.push(exhaustWall);
  if (switchboard) pad.push(switchboard);
  const bounds = boundsOf(pad);
  // Overflowing miners stand taller than the unit that holds them.
  for (const unit of housing) {
    for (const grid of unit.grids) {
      const top = grid.origin[1] + (grid.levels - 1) * grid.levelStep[1] + grid.dims.height / 2;
      (bounds.max as [number, number, number])[1] = Math.max(bounds.max[1], top);
    }
  }
  const width = bounds.max[0] - bounds.min[0];
  const depth = bounds.max[2] - bounds.min[2];
  const FENCE_MARGIN = 2.5;
  const fence: Placed = {
    key: 'fence',
    center: [(bounds.min[0] + bounds.max[0]) / 2, 0.9, (bounds.min[2] + bounds.max[2]) / 2],
    size: [width + 2 * FENCE_MARGIN, 1.8, depth + 2 * FENCE_MARGIN],
    yaw: 0,
  };

  const layout: SiteLayout = {
    empty: totalMiners === 0,
    infrastructure,
    housing,
    building,
    exhaustWall,
    fans,
    dryCoolers,
    transformers,
    switchboard,
    panels,
    gridPoles,
    runs,
    solar: layoutSolar(config, report.climate.lat, bounds),
    scaleFigure,
    fence,
    bounds,
    footprint: { width: fence.size[0], depth: fence.size[2], areaM2: fence.size[0] * fence.size[2] },
    totals: {
      miners: totalMiners,
      minersDrawn,
      housingUnits,
      housingDrawn,
      racks,
      fans: fanModels.length,
      fansDrawn: fans.length,
      dryCoolers: coolerModels.length,
      dryCoolersDrawn: dryCoolers.length,
      transformers: transformers.length,
    },
    flows,
    findings: [],
  };
  layout.findings = siteFindings(config, layout);
  return layout;
}

/** Centre of slot `slot` of a miner grid. */
export function minerSlotPosition(grid: MinerGrid, slot: number): V3 {
  const column = Math.floor(slot / grid.levels);
  const level = slot % grid.levels;
  return [
    grid.origin[0] + column * grid.colStep[0] + level * grid.levelStep[0],
    grid.origin[1] + column * grid.colStep[1] + level * grid.levelStep[1],
    grid.origin[2] + column * grid.colStep[2] + level * grid.levelStep[2],
  ];
}
