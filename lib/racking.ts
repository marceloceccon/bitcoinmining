/**
 * How many rack units a farm's miners need.
 *
 * The engine's rack unit is one bay of long-span steel shelving of a standard
 * size (data/siteEquipment.json, `shelving_bay`). Miners stand side by side on
 * its shelves and blow through it, one model per shelf, and each model sets
 * its own shelf spacing. How many fit therefore follows from each model's
 * width and height: 50 of the common air-cooled chassis, fewer of a larger
 * one, more of a smaller one.
 *
 * The cost and labor calculators count bays with `rackUnits`, and the 3D twin
 * draws the same plan, so the number priced is the number that fits.
 */
import type { FarmMiner } from '@/types';
import siteEquipment from '@/data/siteEquipment.json';
import { minerDimensions, type MinerDimensions } from '@/lib/minerDimensions';

const mm = (value: number) => value / 1000;

/** One bay of long-span shelving: two end frames and the shelves between them */
export const SHELVING_BAY = {
  /** Clear shelf length between the end frames, metres */
  length: mm(siteEquipment.shelving_bay.length_mm),
  /** Frame height; no miner stands higher, so every shelf is served from the floor */
  height: mm(siteEquipment.shelving_bay.height_mm),
  depth: mm(siteEquipment.shelving_bay.depth_mm),
  source: siteEquipment.shelving_bay.source,
} as const;

/**
 * Clearances on a shelf. These are the model's own allowances, not sourced
 * figures: change one and both the rack count and the twin's fit move with it.
 */
export const SHELF = {
  /** Between neighbouring miners on a shelf */
  sideGap: 0.03,
  /** Shelf deck plus the air gap above each miner */
  deckGap: 0.06,
  /** Lowest shelf above the floor */
  base: 0.15,
} as const;

/** Height the shelves of one bay share, from the lowest shelf to the top of the frame */
export const BAY_SHELF_HEIGHT = SHELVING_BAY.height - SHELF.base;

type Size = Pick<MinerDimensions, 'width' | 'height'>;

export interface BayFit {
  /** Centre-to-centre distance of neighbours on a shelf */
  pitch: number;
  /** Centre-to-centre distance of shelves */
  step: number;
  perShelf: number;
  shelves: number;
  /** Miners of this size one bay holds */
  capacity: number;
}

/** How a miner of this size fits one bay. A unit larger than the bay still counts one per shelf, one shelf per bay. */
export function bayFit(dims: Size): BayFit {
  const pitch = dims.width + SHELF.sideGap;
  const step = dims.height + SHELF.deckGap;
  const perShelf = Math.max(1, Math.floor((SHELVING_BAY.length + 1e-9) / pitch));
  const shelves = Math.max(1, Math.floor((BAY_SHELF_HEIGHT + 1e-9) / step));
  return { pitch, step, perShelf, shelves, capacity: perShelf * shelves };
}

export interface RackRow {
  dims: Size;
  count: number;
}

/** One model's shelves in one bay */
export interface BayFill {
  /** Position of the model in the list the plan was made from */
  row: number;
  /** Shelves it takes in this bay, counted upwards */
  shelves: number;
  /** Miners on them; the top one may be part full */
  count: number;
  /** Height of its lowest shelf above the bay's lowest shelf, metres */
  bottom: number;
  fit: BayFit;
}

export interface RackPlan {
  bays: number;
  /** What stands in each of the first `limit` bays */
  drawn: BayFill[][];
}

/**
 * Fill bays in the order the miners are listed. A model takes whole shelves; the
 * next model starts on the next shelf up while the bay has the height for it,
 * and otherwise in a new bay. Bays past `limit` are counted without being listed.
 */
export function planRacks(rows: RackRow[], limit = Infinity): RackPlan {
  const drawn: BayFill[][] = [];
  let bays = 0;
  /** Shelf height still free in the bay being filled */
  let free = 0;
  rows.forEach(({ dims, count }, row) => {
    let left = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (left === 0) return;
    const fit = bayFit(dims);
    const place = (shelves: number) => {
      const here = Math.min(left, shelves * fit.perShelf);
      if (drawn.length === bays) drawn[bays - 1].push({ row, shelves, count: here, bottom: BAY_SHELF_HEIGHT - free, fit });
      left -= here;
      free = Math.max(0, free - shelves * fit.step);
    };
    // First the height the model before it left free.
    const sharing = Math.min(Math.floor((free + 1e-9) / fit.step), Math.ceil(left / fit.perShelf));
    if (sharing > 0) place(sharing);
    while (left > 0) {
      const shelvesLeft = Math.ceil(left / fit.perShelf);
      if (bays >= limit) {
        const more = Math.ceil(shelvesLeft / fit.shelves);
        const inLast = shelvesLeft - (more - 1) * fit.shelves;
        bays += more;
        free = Math.max(0, BAY_SHELF_HEIGHT - inLast * fit.step);
        left = 0;
        break;
      }
      bays += 1;
      drawn.push([]);
      free = BAY_SHELF_HEIGHT;
      place(Math.min(fit.shelves, shelvesLeft));
    }
  });
  return { bays, drawn };
}

/** The rows of a farm as the plan takes them */
export function rackRows(miners: FarmMiner[]): RackRow[] {
  return miners.map(({ miner, quantity }) => ({ dims: minerDimensions(miner), count: quantity }));
}

/** Bays of shelving the farm's miners need */
export function rackUnits(miners: FarmMiner[]): number {
  return planRacks(rackRows(miners), 0).bays;
}
