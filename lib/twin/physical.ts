/**
 * Physical envelopes for the 3D twin, in metres. Miner, container, shelving,
 * transformer and PV module sizes come from data/minerDimensions.json and
 * data/siteEquipment.json, each with its source. The clearances the layout
 * leaves around them are design allowances of the twin, not sourced figures.
 */
import siteEquipment from '@/data/siteEquipment.json';
import { SHELF, SHELVING_BAY } from '@/lib/racking';
import type { DimensionBasis, MinerDimensions } from './types';

export { MINER_DIMENSION_ROWS, coolingClass, minerDimensions, type MinerDimensionRow } from '@/lib/minerDimensions';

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
  /** Between neighbouring miners on a shelf; the engine's rack count uses the same figure */
  minerSideGap: SHELF.sideGap,
  /** Shelf deck plus the air gap above each miner */
  shelfGap: SHELF.deckGap,
  /** Lowest shelf above the floor */
  shelfBase: SHELF.base,
  /** Between a miner's exhaust and the container wall it blows through */
  plenum: 0.2,
  /** Kept clear at each end of a container for its doors and intake filters */
  containerEnd: 0.45,
  /** Narrowest walkway between shelf walls that can still be serviced */
  minAisle: 0.6,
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

/** Post and bracing at each end of a shelving bay */
export const RACK_POST = 0.05;

export interface BayShape {
  /** Along the shelves, end frames included */
  length: number;
  depth: number;
  height: number;
}

/** Outline of one shelving bay. Its shelves are as deep as the longest miner on them needs. */
export function bayShape(longestMiner: number): BayShape {
  return {
    length: SHELVING_BAY.length + 2 * RACK_POST,
    depth: Math.max(SHELVING_BAY.depth, longestMiner + 2 * RACK_POST),
    height: SHELVING_BAY.height,
  };
}
