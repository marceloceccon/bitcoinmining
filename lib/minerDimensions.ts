/**
 * The size of each miner, in metres, from data/minerDimensions.json. The
 * engine counts shelving from it (lib/racking.ts) and the 3D twin draws to it.
 * Every row carries its source; a miner outside the catalog takes the
 * reference chassis of its cooling class, marked as an estimate.
 */
import type { Miner } from '@/types';
import minerDimensionRows from '@/data/minerDimensions.json';

/** How a dimension was obtained */
export type DimensionBasis =
  /** The maker's own manual, datasheet or product page for this model */
  | 'spec'
  /** A third-party listing for this exact model */
  | 'reseller'
  /** The maker's document for a sibling in the same series */
  | 'family'
  /** Nothing published: borrowed from the reference model of its class */
  | 'estimate';

export interface MinerDimensions {
  /** Front to back, along the airflow, metres */
  length: number;
  width: number;
  height: number;
  basis: DimensionBasis;
  source: string;
  /** The model the figures were borrowed from, for `family` and `estimate` */
  borrowedFrom?: string;
  /** Coolant flow per unit the maker asks for, litres per minute [min, max] */
  coolantLpm?: readonly [number, number];
}

/** How the engine cools a miner: `watercooled` units get dry coolers, the rest get fans */
export type CoolingClass = 'air' | 'liquid';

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

/** The chassis a miner without a row of its own is counted and drawn as */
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

export function coolingClass(miner: Pick<Miner, 'watercooled'>): CoolingClass {
  return miner.watercooled ? 'liquid' : 'air';
}

/** Size of a miner. One outside the catalog takes the reference chassis of its cooling class, as an estimate. */
export function minerDimensions(miner: Pick<Miner, 'id' | 'watercooled'>): MinerDimensions {
  const row = ROWS_BY_ID.get(miner.id);
  if (row) return fromRow(row);
  const reference = ROWS_BY_ID.get(CLASS_REFERENCE[coolingClass(miner)]);
  if (!reference) throw new Error(`Miner dimension data lacks the reference model for ${coolingClass(miner)} cooling`);
  // Its own coolant flow is unknown, so the reference's is not carried over.
  const { coolantLpm: _unknown, ...dims } = fromRow(reference);
  return { ...dims, basis: 'estimate', borrowedFrom: reference.id };
}
