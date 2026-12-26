/**
 * Physical envelopes for the 3D twin, in metres. Miner, container, rack,
 * transformer and PV module sizes come from data/minerDimensions.json and
 * data/siteEquipment.json, each with its source. The clearances the layout
 * leaves around them are design allowances of the twin, not sourced figures.
 */
import type { Miner } from '@/types';
import minerDimensionRows from '@/data/minerDimensions.json';
import siteEquipment from '@/data/siteEquipment.json';
import { RACK_MINERS_CAPACITY } from '@/lib/calculations';
import type { CoolingClass, DimensionBasis, MinerDimensions } from './types';

export interface MinerDimensionRow {
  id: string;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  basis: DimensionBasis;
  borrowed_from?: string;
  height_basis?: DimensionBasis;
  coolant_lpm?: number[];
  source: string;
  document?: string;
  as_of: string;
  notes?: string;
}

export const MINER_DIMENSION_ROWS = minerDimensionRows as unknown as MinerDimensionRow[];

const ROWS_BY_ID = new Map(MINER_DIMENSION_ROWS.map((row) => [row.id, row]));

/** Reference models for miners the data file does not list (a custom miner, an old share link) */
const CLASS_REFERENCE: Record<CoolingClass, string> = { air: 's21', liquid: 's21-xp-hyd' };

function fromRow(row: MinerDimensionRow, override?: Partial<MinerDimensions>): MinerDimensions {
  return {
    length: row.length_mm / 1000,
    width: row.width_mm / 1000,
    height: row.height_mm / 1000,
    basis: row.basis,
    source: row.source,
    ...(row.borrowed_from ? { borrowedFrom: row.borrowed_from } : {}),
    ...(row.coolant_lpm?.length === 2 ? { coolantLpm: [row.coolant_lpm[0], row.coolant_lpm[1]] as const } : {}),
    ...override,
  };
}

/** The engine's cooling rule: `watercooled` miners (hydro and immersion) reject heat to dry coolers. */
export function coolingClass(miner: Pick<Miner, 'watercooled'>): CoolingClass {
  return miner.watercooled ? 'liquid' : 'air';
}

/** Dimensions for a miner. One the data file does not list borrows its class's reference chassis and says so. */
export function minerDimensions(miner: Pick<Miner, 'id' | 'watercooled'>): MinerDimensions {
  const row = ROWS_BY_ID.get(miner.id);
  if (row) return fromRow(row);
  const reference = ROWS_BY_ID.get(CLASS_REFERENCE[coolingClass(miner)]);
  if (!reference) throw new Error(`Miner dimension data lacks the reference model for ${coolingClass(miner)} cooling`);
  // Its own coolant flow is unknown, so the reference's is not carried over.
  const { coolantLpm: _unknown, ...dims } = fromRow(reference);
  return { ...dims, basis: 'estimate', borrowedFrom: reference.id };
}

const mm = (value: number) => value / 1000;

/** ISO 668 20 ft general purpose container, 8 ft 6 in high. x = length, y = height, z = width. */
export const CONTAINER = {
  length: mm(siteEquipment.container_20ft.external_mm.length),
  width: mm(siteEquipment.container_20ft.external_mm.width),
  height: mm(siteEquipment.container_20ft.external_mm.height),
  innerLength: mm(siteEquipment.container_20ft.internal_min_mm.length),
  innerWidth: mm(siteEquipment.container_20ft.internal_min_mm.width),
  innerHeight: mm(siteEquipment.container_20ft.internal_min_mm.height),
  source: siteEquipment.container_20ft.source,
} as const;

/** Floor build-up of the container: what the external height leaves once the clear height and a 60 mm roof are taken. */
export const CONTAINER_FLOOR = CONTAINER.height - CONTAINER.innerHeight - 0.06;

/** A 42U 19-inch rack (EIA-310) and a common enclosure around it */
export const RACK_42U = {
  units: siteEquipment.rack_42u.units,
  unitHeight: mm(siteEquipment.rack_42u.unit_height_mm),
  panelWidth: mm(siteEquipment.rack_42u.panel_width_mm),
  /** Clear opening between the mounting rails, about 450 mm for a 19-inch rack */
  opening: 0.45,
  usableHeight: mm(siteEquipment.rack_42u.units * siteEquipment.rack_42u.unit_height_mm),
  source: siteEquipment.rack_42u.source,
} as const;

/** One 400 W module: [length, width, thickness] */
export const PV_MODULE = {
  length: mm(siteEquipment.pv_module_400w.length_mm),
  width: mm(siteEquipment.pv_module_400w.width_mm),
  thickness: mm(siteEquipment.pv_module_400w.thickness_mm),
  watts: siteEquipment.pv_module_400w.watts,
  source: siteEquipment.pv_module_400w.source,
} as const;

export interface TransformerEnvelope {
  /** Across the front, metres */
  width: number;
  height: number;
  depth: number;
  mount: 'pad' | 'pole';
  basis: DimensionBasis;
  source: string;
}

/** Outline of a transformer of this rating. A rating the table lacks takes the nearest one of its phase, as an estimate. */
export function transformerEnvelope(kva: number, phase: 1 | 3): TransformerEnvelope {
  const samePhase = siteEquipment.transformers.filter((row) => row.phase === phase);
  const pool = samePhase.length > 0 ? samePhase : siteEquipment.transformers;
  const row = pool.reduce((best, candidate) => (Math.abs(candidate.kva - kva) < Math.abs(best.kva - kva) ? candidate : best));
  return {
    width: mm(row.width_mm),
    height: mm(row.height_mm),
    depth: mm(row.depth_mm),
    mount: row.mount === 'pole' ? 'pole' : 'pad',
    basis: row.kva === kva && row.phase === phase ? 'spec' : 'estimate',
    source: row.source,
  };
}

/**
 * Clearances the twin leaves around equipment. These are its own design
 * allowances: change one and the fit checks move with it.
 */
export const ALLOWANCE = {
  /** Between neighbouring miners on a shelf */
  minerSideGap: 0.03,
  /** Shelf deck plus the air gap above each miner */
  shelfGap: 0.06,
  /** Lowest shelf above the floor */
  shelfBase: 0.15,
  /** Between a miner's exhaust and the container wall it blows through */
  plenum: 0.2,
  /** Kept clear at each end of a container for its doors and intake filters */
  containerEnd: 0.45,
  /** Narrowest walkway between shelf walls that can still be serviced */
  minAisle: 0.6,
  /** Highest shelf top a person services from the floor */
  reach: 2.0,
  /** Aisles between rack lines */
  rackAisle: 1.2,
  /** Hot aisle between rows of containers, long wall to long wall */
  containerRowGap: 3.0,
  /** Between containers end to end */
  containerEndGap: 2.0,
  /** Height of the frame that carries a rack room's exhaust fans */
  exhaustWallHeight: 4.0,
  /** Working space around a pad-mounted transformer */
  transformerClearance: 1.5,
  /** Between dry coolers, for their own air intake */
  dryCoolerGap: 1.5,
} as const;

export interface ShelfFit {
  /** Centre-to-centre distance of neighbours along the shelf */
  pitch: number;
  /** Centre-to-centre distance of shelves */
  levelStep: number;
  levels: number;
  columns: number;
}

/** How many of a miner fit a shelf wall of the given clear length and height. */
export function shelfFit(dims: Pick<MinerDimensions, 'width' | 'height'>, clearLength: number, clearHeight: number): ShelfFit {
  const pitch = dims.width + ALLOWANCE.minerSideGap;
  const levelStep = dims.height + ALLOWANCE.shelfGap;
  return {
    pitch,
    levelStep,
    levels: Math.max(1, Math.floor((clearHeight + 1e-9) / levelStep)),
    columns: Math.max(0, Math.floor((clearLength + 1e-9) / pitch)),
  };
}

/** Clear shelf length and height inside a 20 ft container */
export const CONTAINER_SHELF = {
  length: CONTAINER.innerLength - 2 * ALLOWANCE.containerEnd,
  height: CONTAINER.innerHeight - ALLOWANCE.shelfBase,
} as const;

/** Miners of this size one container holds on its two shelf walls at the twin's clearances. */
export function containerCapacity(dims: Pick<MinerDimensions, 'width' | 'height'>): number {
  const fit = shelfFit(dims, CONTAINER_SHELF.length, CONTAINER_SHELF.height);
  return 2 * fit.columns * fit.levels;
}

/** Walkway left between a container's two shelf walls for a miner of this length. */
export function containerAisle(length: number): number {
  return CONTAINER.innerWidth - 2 * (ALLOWANCE.plenum + length);
}

/** Miners of this size a 42U 19-inch rack holds on shelves: side by side in the rail opening, one row per shelf. */
export function rack42uCapacity(dims: Pick<MinerDimensions, 'width' | 'height'>): number {
  const perShelf = Math.max(0, Math.floor((RACK_42U.opening + 1e-9) / dims.width));
  const shelves = Math.max(0, Math.floor((RACK_42U.usableHeight + 1e-9) / (dims.height + ALLOWANCE.shelfGap)));
  return perShelf * shelves;
}

/** Shelf post and bracing around a rack bay */
export const RACK_POST = 0.05;

export interface BayShape {
  levels: number;
  columns: number;
  shelfLength: number;
  length: number;
  depth: number;
  height: number;
}

/** A shelving bay that holds the engine's 50 miners of this size within reach of the floor. */
export function rackBayShape(dims: Pick<MinerDimensions, 'length' | 'width' | 'height'>): BayShape {
  const fit = shelfFit(dims, 0, ALLOWANCE.reach - ALLOWANCE.shelfBase);
  const columns = Math.ceil(RACK_MINERS_CAPACITY / fit.levels);
  const shelfLength = columns * fit.pitch;
  return {
    levels: fit.levels,
    columns,
    shelfLength,
    length: shelfLength + 2 * RACK_POST,
    depth: dims.length + 2 * RACK_POST,
    height: ALLOWANCE.shelfBase + fit.levels * fit.levelStep,
  };
}
