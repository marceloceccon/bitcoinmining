/**
 * The rack rule: one rack unit is a 2.4 m bay of shelving, and how many miners
 * it holds follows from each model's size. The engine prices this count and
 * the 3D twin draws it (tests/twin.layout.test.ts checks they agree).
 */
import { describe, it, expect } from 'vitest';
import type { FarmConfig, Miner } from '@/types';
import { MINERS } from '@/lib/catalog';
import { defaultConfig } from '@/lib/defaults';
import { RACK_COST_USD, calculateFarmMetrics, calculateInfrastructureCost, calculateLaborCapex, calculateRackUnits } from '@/lib/calculations';
import { minerDimensions } from '@/lib/minerDimensions';
import { BAY_SHELF_HEIGHT, SHELF, SHELVING_BAY, bayFit, planRacks, rackRows, rackUnits, type RackRow } from '@/lib/racking';

const miner = (id: string): Miner => {
  const found = MINERS.find((m) => m.id === id);
  if (!found) throw new Error(`no miner ${id}`);
  return found;
};
const CUSTOM: Miner = { ...miner('s21-xp'), id: 'not-in-the-catalog', name: 'Custom rig' };
const farm = (rows: [Miner | string, number][], infrastructureType: FarmConfig['infrastructureType'] = 'racks'): FarmConfig => ({
  ...defaultConfig,
  infrastructureType,
  miners: rows.map(([m, quantity]) => ({ miner: typeof m === 'string' ? miner(m) : m, quantity })),
});
const fit = (id: string) => bayFit(minerDimensions(miner(id)));
const rows = (list: [string, number][]): RackRow[] => list.map(([id, count]) => ({ dims: minerDimensions(miner(id)), count }));

describe('the shelving bay', () => {
  it('is a standard long-span bay: 2.4 m long, 2.0 m high, 0.6 m deep', () => {
    expect(SHELVING_BAY).toMatchObject({ length: 2.4, height: 2, depth: 0.6 });
    expect(SHELVING_BAY.source).toMatch(/^https:\/\//);
    expect(BAY_SHELF_HEIGHT).toBeCloseTo(2 - SHELF.base);
  });

  it('holds 50 of the common 195 mm air-cooled chassis: ten across, five shelves', () => {
    for (const id of ['s21', 's19j-pro', 's19-pro', 'a1466', 'sealminer-a3-pro-air']) {
      expect(fit(id), id).toMatchObject({ perShelf: 10, shelves: 5, capacity: 50 });
    }
  });

  it('holds fewer of a wider or taller unit and more of a smaller one', () => {
    expect(fit('s21-xp')).toMatchObject({ perShelf: 9, shelves: 5, capacity: 45 });
    expect(fit('s23')).toMatchObject({ capacity: 45 });
    expect(fit('s23-imm')).toMatchObject({ perShelf: 9, shelves: 4, capacity: 36 });
    expect(fit('avalon-q')).toMatchObject({ perShelf: 14, shelves: 3, capacity: 42 });
    expect(fit('s21-xp-hyd')).toMatchObject({ perShelf: 11, shelves: 6, capacity: 66 });
    expect(fit('m70s')).toMatchObject({ perShelf: 12, shelves: 6, capacity: 72 });
    expect(fit('s9')).toMatchObject({ perShelf: 14, shelves: 8, capacity: 112 });
    expect(fit('bitaxe-gamma').capacity).toBe(432);
  });

  it('stands the 19-inch hydro chassis four across', () => {
    expect(fit('m73')).toMatchObject({ perShelf: 4, shelves: 12, capacity: 48 });
    expect(fit('s23e-hyd-2u')).toMatchObject({ perShelf: 4, shelves: 12, capacity: 48 });
    expect(fit('s23-hyd-3u')).toMatchObject({ perShelf: 4, shelves: 9, capacity: 36 });
  });

  it('gives every catalog miner a capacity of at least one, within the frame', () => {
    for (const m of MINERS) {
      const dims = minerDimensions(m);
      const { perShelf, shelves, capacity, pitch, step } = bayFit(dims);
      expect(capacity, m.id).toBeGreaterThanOrEqual(1);
      expect(perShelf * pitch, m.id).toBeLessThanOrEqual(SHELVING_BAY.length + 1e-9);
      expect(SHELF.base + shelves * step, m.id).toBeLessThanOrEqual(SHELVING_BAY.height + 1e-9);
    }
  });

  it('counts a unit larger than the bay as one per shelf, one shelf per bay', () => {
    expect(bayFit({ width: 3, height: 2.5 })).toMatchObject({ perShelf: 1, shelves: 1, capacity: 1 });
  });
});

describe('rackUnits: one model', () => {
  it('needs no bay for no miners', () => {
    expect(rackUnits([])).toBe(0);
    expect(calculateRackUnits(farm([['s21', 0]]))).toBe(0);
  });

  it.each([
    ['s21', 1, 1],
    ['s21', 50, 1],
    ['s21', 51, 2],
    ['s21', 100, 2],
    ['s21-xp', 45, 1],
    ['s21-xp', 46, 2],
    ['s21-xp', 100, 3],
    ['s23', 100, 3],
    ['m73', 100, 3],
    ['s23-hyd-3u', 100, 3],
    ['s21-xp-hyd', 500, 8],
    ['s9', 500, 5],
    ['bitaxe-gamma', 432, 1],
    ['bitaxe-gamma', 433, 2],
  ] as const)('%s × %i → %i', (id, quantity, bays) => {
    expect(calculateRackUnits(farm([[id, quantity]]))).toBe(bays);
  });

  it('is ceil(quantity / capacity) for every catalog miner', () => {
    for (const m of MINERS) {
      const { capacity } = bayFit(minerDimensions(m));
      for (const quantity of [1, capacity, capacity + 1, 137, 1000, 12_345]) {
        expect(calculateRackUnits(farm([[m, quantity]])), `${m.id} × ${quantity}`).toBe(Math.ceil(quantity / capacity));
      }
    }
  });

  it('counts a miner outside the catalog as the reference chassis of its cooling class', () => {
    expect(calculateRackUnits(farm([[CUSTOM, 50]]))).toBe(1);
    expect(calculateRackUnits(farm([[CUSTOM, 51]]))).toBe(2);
    expect(calculateRackUnits(farm([[{ ...CUSTOM, watercooled: true }, 66]]))).toBe(1);
    expect(calculateRackUnits(farm([[{ ...CUSTOM, watercooled: true }, 67]]))).toBe(2);
  });
});

describe('rackUnits: mixed farms', () => {
  it('puts three single hobby miners on three shelves of one bay', () => {
    expect(calculateRackUnits(farm([['avalon-q', 1], ['s9', 1], ['bitaxe-gamma', 1]]))).toBe(1);
  });

  it('starts the next model on the next shelf while the bay has the height', () => {
    // Forty S21 take four of five shelves; ten S9 take the 0.45 m left above them.
    const plan = planRacks(rows([['s21', 40], ['s9', 10]]));
    expect(plan.bays).toBe(1);
    expect(plan.drawn[0].map(({ row, shelves, count }) => ({ row, shelves, count }))).toEqual([
      { row: 0, shelves: 4, count: 40 },
      { row: 1, shelves: 1, count: 10 },
    ]);
    expect(plan.drawn[0][1].bottom).toBeCloseTo(4 * (0.29 + SHELF.deckGap));
  });

  it('starts a new bay when the next model has no shelf left', () => {
    // Forty-one S21 need a fifth shelf, which fills the bay's height.
    expect(planRacks(rows([['s21', 41], ['s9', 1]])).bays).toBe(2);
    // A part-used shelf is not shared with another model.
    expect(planRacks(rows([['s21', 49], ['s21-xp', 1]])).bays).toBe(2);
  });

  it('never needs fewer bays than the shelves the models need, nor more than a bay per model extra', () => {
    const mixes: [string, number][][] = [
      [['s21-xp', 100], ['s21-xp-hyd', 100]],
      [['s21', 7], ['s23-imm', 3], ['m73', 9], ['bitaxe-gt', 20]],
      [['s9', 300], ['avalon-q', 2], ['s23-hyd-3u', 40], ['m70s', 80]],
      [['avalon-nano-3', 1], ['s21', 250], ['avalon-nano-3', 1]],
    ];
    for (const mix of mixes) {
      const { bays } = planRacks(rows(mix));
      const fractional = mix.reduce((sum, [id, count]) => sum + count / fit(id).capacity, 0);
      const separate = mix.reduce((sum, [id, count]) => sum + Math.ceil(count / fit(id).capacity), 0);
      expect(bays).toBeGreaterThanOrEqual(Math.ceil(fractional - 1e-9));
      expect(bays).toBeLessThanOrEqual(separate);
    }
  });

  it('accounts for every miner, on shelves that fit the frame', () => {
    const mix: [string, number][] = [['s21', 133], ['s23-imm', 40], ['m73', 9], ['bitaxe-gt', 500], ['s21-xp-hyd', 77]];
    const plan = planRacks(rows(mix));
    expect(plan.drawn).toHaveLength(plan.bays);
    const placed = mix.map(() => 0);
    for (const fills of plan.drawn) {
      let top = 0;
      for (const fill of fills) {
        expect(fill.bottom).toBeGreaterThanOrEqual(top - 1e-9);
        expect(fill.count).toBeGreaterThan(0);
        expect(fill.count).toBeLessThanOrEqual(fill.shelves * fill.fit.perShelf);
        expect(fill.count).toBeGreaterThan((fill.shelves - 1) * fill.fit.perShelf);
        top = fill.bottom + fill.shelves * fill.fit.step;
        placed[fill.row] += fill.count;
      }
      expect(top).toBeLessThanOrEqual(BAY_SHELF_HEIGHT + 1e-9);
    }
    expect(placed).toEqual(mix.map(([, count]) => count));
  });

  it('counts the same whether or not the bays are listed', () => {
    const mix: [string, number][] = [['s21', 1333], ['s23-imm', 407], ['m73', 9], ['s21-xp-hyd', 7777]];
    const full = planRacks(rows(mix));
    for (const limit of [0, 1, 7, 40, full.bays, full.bays + 5]) {
      const part = planRacks(rows(mix), limit);
      expect(part.bays, `limit ${limit}`).toBe(full.bays);
      expect(part.drawn).toEqual(full.drawn.slice(0, limit));
    }
  });

  it('ignores rows with no miners', () => {
    expect(planRacks(rows([['s21', 0], ['s21', 50], ['s9', 0]])).bays).toBe(1);
    expect(planRacks([{ dims: { width: 0.2, height: 0.3 }, count: Number.NaN }]).bays).toBe(0);
  });
});

describe('what the rack count drives', () => {
  it('prices $700 a bay, with or without containers', () => {
    expect(calculateInfrastructureCost(farm([['s21-xp', 100]]))).toEqual({ rack: 3 * RACK_COST_USD, container: 0 });
    expect(calculateInfrastructureCost(farm([['s21-xp', 100]], 'containers')).rack).toBe(3 * RACK_COST_USD);
    expect(calculateInfrastructureCost(farm([['s21-xp-hyd', 500]], 'containers')).rack).toBe(8 * RACK_COST_USD);
  });

  it('charges the labor of each bay', () => {
    const config = farm([['s21-xp', 100]]);
    const more = farm([['s21-xp', 136]]);
    const perBay = config.labor.manHoursPerRack * config.labor.hourlyLaborCostUsd;
    const perMiner = config.labor.manHoursPerMiner * config.labor.hourlyLaborCostUsd;
    // 136 S21 XP need a fourth bay.
    expect(calculateLaborCapex(more).laborCost - calculateLaborCapex(config).laborCost).toBeCloseTo(perBay + 36 * perMiner, 6);
  });

  it('reports the count next to the cost', () => {
    const metrics = calculateFarmMetrics(farm([['s21-xp', 100]]));
    expect(metrics.rackUnits).toBe(3);
    expect(metrics.rackCost).toBe(metrics.rackUnits * RACK_COST_USD);
    expect(rackUnits(farm([['s21-xp', 100]]).miners)).toBe(3);
    expect(planRacks(rackRows(farm([['s21-xp', 100]]).miners)).bays).toBe(3);
  });
});
