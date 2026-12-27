import { describe, it, expect } from 'vitest';
import { MINERS } from '@/lib/catalog';
import { TRANSFORMERS } from '@/lib/transformerData';
import { requiredAirflowM3h } from '@/lib/cooling';
import siteEquipment from '@/data/siteEquipment.json';
import { SHELF } from '@/lib/racking';
import {
  ALLOWANCE,
  CONTAINER,
  MINER_DIMENSION_ROWS,
  PV_MODULE,
  containerAisle,
  containerCapacity,
  coolingClass,
  minerDimensions,
  bayShape,
  shelfFit,
  transformerEnvelope,
} from '@/lib/twin/physical';
import { WATER_KW_PER_M3H_K, airDeltaT, coolantDeltaT, faceVelocity } from '@/lib/twin/flows';

const byId = new Map(MINER_DIMENSION_ROWS.map((row) => [row.id, row]));
const miner = (id: string) => {
  const found = MINERS.find((m) => m.id === id);
  if (!found) throw new Error(`no miner ${id}`);
  return found;
};

describe('data/minerDimensions.json', () => {
  it('has exactly one row for every catalog miner', () => {
    expect(MINER_DIMENSION_ROWS.map((row) => row.id).sort()).toEqual(MINERS.map((m) => m.id).sort());
  });

  it('gives every row plausible dimensions, a basis, a dated https source', () => {
    for (const row of MINER_DIMENSION_ROWS) {
      for (const value of [row.length_mm, row.width_mm, row.height_mm]) {
        expect(value, row.id).toBeGreaterThanOrEqual(40);
        expect(value, row.id).toBeLessThanOrEqual(1000);
      }
      expect(['spec', 'reseller', 'family', 'estimate'], row.id).toContain(row.basis);
      expect(row.source, row.id).toMatch(/^https:\/\//);
      expect(row.as_of, row.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('says where a borrowed size comes from, and copies it exactly when that is a catalog model', () => {
    for (const row of MINER_DIMENSION_ROWS) {
      if (row.basis !== 'family' && row.basis !== 'estimate') continue;
      expect(row.borrowed_from, row.id).toBeTruthy();
      const reference = byId.get(row.borrowed_from ?? '');
      if (reference) {
        expect([row.length_mm, row.width_mm, row.height_mm], row.id).toEqual([reference.length_mm, reference.width_mm, reference.height_mm]);
        expect(reference.basis, row.id).toBe('spec');
      }
    }
  });

  it('never points at the site whose terms forbid reuse', () => {
    for (const row of MINER_DIMENSION_ROWS) expect(row.source).not.toMatch(/asicminervalue/i);
  });

  it('carries a coolant flow only for liquid-cooled units', () => {
    for (const row of MINER_DIMENSION_ROWS) {
      if (!row.coolant_lpm) continue;
      expect(coolingClass(miner(row.id)), row.id).toBe('liquid');
      expect(row.coolant_lpm).toHaveLength(2);
      expect(row.coolant_lpm[0]).toBeLessThanOrEqual(row.coolant_lpm[1]);
    }
  });
});

describe('physical envelopes', () => {
  it('reads the preset miners from the makers documents', () => {
    expect(minerDimensions(miner('s21-xp'))).toMatchObject({ length: 0.45, width: 0.219, height: 0.293, basis: 'spec' });
    expect(minerDimensions(miner('s21-xp-hyd'))).toMatchObject({ length: 0.339, width: 0.173, height: 0.207, coolantLpm: [8, 10] });
    expect(minerDimensions(miner('avalon-q'))).toMatchObject({ length: 0.455, width: 0.1305, height: 0.44 });
  });

  it('borrows a reference chassis for a miner the data does not list, and says so', () => {
    const custom = minerDimensions({ id: 'my-custom-rig', watercooled: false });
    expect(custom).toMatchObject({ basis: 'estimate', borrowedFrom: 's21', length: 0.4 });
    const liquid = minerDimensions({ id: 'my-custom-hydro', watercooled: true });
    expect(liquid).toMatchObject({ basis: 'estimate', borrowedFrom: 's21-xp-hyd' });
    expect(liquid.coolantLpm).toBeUndefined();
  });

  it('uses the ISO 668 20 ft container', () => {
    expect(CONTAINER).toMatchObject({ length: 6.058, width: 2.438, height: 2.591, innerLength: 5.898, innerWidth: 2.35, innerHeight: 2.35 });
  });

  it('has an outline for every transformer the engine can select, with the mount its name states', () => {
    for (const model of TRANSFORMERS) {
      const envelope = transformerEnvelope(model.kva_rating, model.phase);
      expect(envelope.basis, model.model).toBe('spec');
      expect(envelope.mount, model.model).toBe(/pole/i.test(model.model) ? 'pole' : 'pad');
      expect(envelope.height, model.model).toBeGreaterThan(0.5);
    }
    expect(transformerEnvelope(500, 3)).toMatchObject({ width: 2.261, height: 1.27, depth: 1.346 });
    expect(siteEquipment.transformers).toHaveLength(TRANSFORMERS.length);
  });

  it('estimates the outline of a rating the table lacks from the nearest one', () => {
    expect(transformerEnvelope(600, 3)).toMatchObject({ basis: 'estimate', width: 2.261 });
  });

  it('describes a shelving bay and a 400 W module', () => {
    expect(siteEquipment.shelving_bay).toMatchObject({ length_mm: 2400, height_mm: 2000, depth_mm: 600 });
    expect(siteEquipment.shelving_bay.source).toMatch(/^https:\/\//);
    expect(PV_MODULE).toMatchObject({ length: 1.722, width: 1.134, watts: 400 });
  });
});

describe('fit arithmetic', () => {
  const s21xp = { length: 0.45, width: 0.219, height: 0.293 };

  it('counts columns and levels on a shelf wall', () => {
    expect(shelfFit(s21xp, 4.998, 2.2)).toMatchObject({ columns: 20, levels: 6 });
    expect(shelfFit(s21xp, 4.998, 2.2).pitch).toBeCloseTo(0.249);
    expect(shelfFit(s21xp, 0.1, 0.1)).toMatchObject({ columns: 0, levels: 1 });
  });

  it('fits 240 S21 XP in a container, short of the engine 250', () => {
    expect(containerCapacity(s21xp)).toBe(240);
    expect(containerCapacity(minerDimensions(miner('s21-xp-hyd')))).toBe(384);
    expect(containerCapacity(minerDimensions(miner('s19')))).toBeGreaterThanOrEqual(250);
  });

  it('leaves a 1.05 m walkway between two walls of S21 XP', () => {
    expect(containerAisle(0.45)).toBeCloseTo(1.05);
    expect(containerAisle(0.9)).toBeLessThan(ALLOWANCE.minAisle);
  });

  it('outlines a shelving bay: 2.4 m of shelf between two posts, as deep as its longest miner needs', () => {
    expect(bayShape(s21xp.length)).toEqual({ length: 2.5, depth: 0.6, height: 2 });
    expect(bayShape(0.9).depth).toBeCloseTo(1.0);
  });

  it('shares its shelf clearances with the engine rack count', () => {
    expect(ALLOWANCE).toMatchObject({ minerSideGap: SHELF.sideGap, shelfGap: SHELF.deckGap, shelfBase: SHELF.base });
  });
});

describe('flow formulas', () => {
  it('uses the same air temperature rise as the engine', () => {
    for (const maxTempC of [20, 35, 42, 48]) {
      const engine = requiredAirflowM3h(100, { maxTempC, avgHumidityPercent: 50 });
      expect((100 * 1000 * 3600) / (1.2 * 1005 * airDeltaT(maxTempC))).toBeCloseTo(engine, 6);
    }
    expect(airDeltaT(35)).toBe(15);
    expect(airDeltaT(48)).toBe(5);
  });

  it('computes disc velocity and coolant temperature rise', () => {
    expect(faceVelocity(38_082, 1.4)).toBeCloseTo(6.87, 2);
    expect(faceVelocity(1000, 0)).toBe(0);
    expect(WATER_KW_PER_M3H_K).toBeCloseTo(1.1576, 3);
    expect(coolantDeltaT(2979.9, 300)).toBeCloseTo(8.58, 2);
    expect(coolantDeltaT(100, 0)).toBe(0);
  });
});
