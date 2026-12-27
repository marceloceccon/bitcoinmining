import { describe, it, expect } from 'vitest';
import type { FarmConfig, InfrastructureType, LocationData } from '@/types';
import { AIR_FANS, DRY_COOLERS, MINERS } from '@/lib/catalog';
import { recommendCoolingSelections, DEFAULT_CLIMATE } from '@/lib/cooling';
import { defaultConfig } from '@/lib/defaults';
import { computeFarmReport } from '@/lib/farmReport';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset, type PresetId } from '@/lib/presets';
import { DRAW_CAP, apportion, dryCoolerFans, layoutSite, minerSlotPosition } from '@/lib/twin/layout';
import { ALLOWANCE, CONTAINER, CONTAINER_FLOOR, RACK_POST } from '@/lib/twin/physical';
import { describeSite } from '@/lib/twin/describe';
import { calculateRackUnits } from '@/lib/calculations';
import { minerDimensions } from '@/lib/minerDimensions';
import { bayFit } from '@/lib/racking';
import type { Placed, SiteLayout } from '@/lib/twin/types';

const HOT: LocationData = { ...DEFAULT_CLIMATE, city: 'Hot site', maxTempC: 45, avgHumidityPercent: 80 };

function farm(miners: [string, number][], infrastructureType: InfrastructureType, location: LocationData | null = null, extra: Partial<FarmConfig> = {}): FarmConfig {
  const config: FarmConfig = {
    ...defaultConfig,
    ...extra,
    infrastructureType,
    miners: miners.map(([id, quantity]) => {
      const miner = MINERS.find((m) => m.id === id);
      if (!miner) throw new Error(`no miner ${id}`);
      return { miner, quantity };
    }),
  };
  const temperature = { location, dryCoolerSelections: [], airFanSelections: [] };
  return { ...config, temperature: { ...temperature, ...recommendCoolingSelections({ ...config, temperature }, DRY_COOLERS, AIR_FANS) } };
}

const lay = (config: FarmConfig) => layoutSite(config, computeFarmReport(config, FALLBACK_MARKET));
const preset = (id: PresetId) => lay(buildPresetConfig(getPreset(id)));
const ids = (layout: SiteLayout) => layout.findings.map((finding) => finding.id);

function footprint(item: Placed) {
  const quarter = Math.abs(Math.sin(item.yaw)) > 0.5;
  const halfX = (quarter ? item.size[2] : item.size[0]) / 2;
  const halfZ = (quarter ? item.size[0] : item.size[2]) / 2;
  return { x0: item.center[0] - halfX, x1: item.center[0] + halfX, z0: item.center[2] - halfZ, z1: item.center[2] + halfZ };
}

function overlapping(a: Placed, b: Placed): boolean {
  const fa = footprint(a);
  const fb = footprint(b);
  return fa.x0 < fb.x1 - 1e-6 && fb.x0 < fa.x1 - 1e-6 && fa.z0 < fb.z1 - 1e-6 && fb.z0 < fa.z1 - 1e-6;
}

function allKeys(layout: SiteLayout): string[] {
  return [
    ...layout.housing.map((unit) => unit.key),
    ...layout.housing.flatMap((unit) => unit.grids.map((grid) => grid.key)),
    ...layout.fans.map((fan) => fan.key),
    ...layout.dryCoolers.map((cooler) => cooler.key),
    ...layout.transformers.map((transformer) => transformer.key),
    ...layout.panels.map((panel) => panel.key),
    ...layout.gridPoles.map((pole) => pole.key),
    ...layout.runs.map((run) => run.key),
  ];
}

function expectSound(layout: SiteLayout) {
  const keys = allKeys(layout);
  expect(new Set(keys).size).toBe(keys.length);
  const solids: Placed[] = [...layout.housing, ...layout.dryCoolers, ...layout.transformers.filter((t) => t.mount === 'pad')];
  if (layout.switchboard) solids.push(layout.switchboard);
  for (let i = 0; i < solids.length; i += 1) {
    for (let j = i + 1; j < solids.length; j += 1) {
      expect(overlapping(solids[i], solids[j]), `${solids[i].key} overlaps ${solids[j].key}`).toBe(false);
    }
  }
  for (const item of [...solids, ...layout.fans, ...layout.panels]) {
    for (const value of [...item.center, ...item.size]) expect(Number.isFinite(value), item.key).toBe(true);
  }
  for (const run of layout.runs) {
    expect(run.points.length, run.key).toBeGreaterThanOrEqual(2);
    for (const point of run.points) for (const value of point) expect(Number.isFinite(value), run.key).toBe(true);
  }
  expect(layout.bounds.max[0]).toBeGreaterThan(layout.bounds.min[0]);
  expect(layout.bounds.max[2]).toBeGreaterThan(layout.bounds.min[2]);
}

/** Every miner the walls have room for stands inside its container's clear interior. */
function expectMinersInside(layout: SiteLayout) {
  for (const unit of layout.housing) {
    if (unit.kind !== 'container') continue;
    for (const grid of unit.grids) {
      if (grid.overflow) continue;
      for (const slot of [0, grid.count - 1]) {
        const [x, y, z] = minerSlotPosition(grid, slot);
        expect(Math.abs(x - unit.center[0]) + grid.dims.width / 2, grid.key).toBeLessThanOrEqual(CONTAINER.innerLength / 2 + 1e-9);
        expect(Math.abs(z - unit.center[2]) + grid.dims.length / 2, grid.key).toBeLessThanOrEqual(CONTAINER.innerWidth / 2 + 1e-9);
        expect(y - grid.dims.height / 2, grid.key).toBeGreaterThanOrEqual(CONTAINER_FLOOR - 1e-9);
        expect(y + grid.dims.height / 2, grid.key).toBeLessThanOrEqual(CONTAINER_FLOOR + CONTAINER.innerHeight + 1e-9);
      }
    }
  }
}

/** Every miner of a shelving bay stands between its end frames, under the top of the frame, clear of the others. */
function expectMinersOnShelves(layout: SiteLayout) {
  for (const unit of layout.housing) {
    if (unit.kind !== 'rack') continue;
    const f = footprint(unit);
    const boxes: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }[] = [];
    for (const grid of unit.grids) {
      expect(grid.overflow, grid.key).toBe(false);
      // Miners stand across the bay: their length runs along x, their width along z.
      for (const slot of [0, grid.count - 1]) {
        const [x, y, z] = minerSlotPosition(grid, slot);
        expect(x - grid.dims.length / 2, grid.key).toBeGreaterThanOrEqual(f.x0 - 1e-9);
        expect(x + grid.dims.length / 2, grid.key).toBeLessThanOrEqual(f.x1 + 1e-9);
        expect(z - grid.dims.width / 2, grid.key).toBeGreaterThanOrEqual(f.z0 + RACK_POST - 1e-9);
        expect(z + grid.dims.width / 2, grid.key).toBeLessThanOrEqual(f.z1 - RACK_POST + 1e-9);
        expect(y - grid.dims.height / 2, grid.key).toBeGreaterThanOrEqual(ALLOWANCE.shelfBase - 1e-9);
        expect(y + grid.dims.height / 2, grid.key).toBeLessThanOrEqual(unit.size[1] + 1e-9);
      }
      const first = minerSlotPosition(grid, 0);
      const last = minerSlotPosition(grid, grid.count - 1);
      boxes.push({
        x0: first[0] - grid.dims.length / 2,
        x1: first[0] + grid.dims.length / 2,
        y0: Math.min(first[1], last[1]) - grid.dims.height / 2,
        y1: Math.max(first[1], last[1]) + grid.dims.height / 2,
        z0: Math.min(first[2], last[2]) - grid.dims.width / 2,
        z1: Math.max(first[2], last[2]) + grid.dims.width / 2,
      });
    }
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const [a, b] = [boxes[i], boxes[j]];
        const apart = a.y1 <= b.y0 + 1e-9 || b.y1 <= a.y0 + 1e-9 || a.z1 <= b.z0 + 1e-9 || b.z1 <= a.z0 + 1e-9;
        expect(apart, `${unit.key}: ${unit.grids[i].key} overlaps ${unit.grids[j].key}`).toBe(true);
      }
    }
  }
}

describe('layoutSite: presets', () => {
  it('is deterministic', () => {
    expect(preset('small-farm')).toEqual(preset('small-farm'));
  });

  it('draws the Small Farm: 100 miners on two walls of one container, two fans, a 500 kVA pad-mount', () => {
    const layout = preset('small-farm');
    expectSound(layout);
    expectMinersInside(layout);
    expect(layout.housing).toHaveLength(1);
    const [container] = layout.housing;
    expect(container).toMatchObject({ kind: 'container', miners: 100, engineCapacity: 250, physicalCapacity: 240, overflow: 0, cooling: 'air' });
    expect(container.size).toEqual([6.058, 2.591, 2.438]);
    expect(container.aisle).toBeCloseTo(1.05);
    expect(container.grids.map((grid) => [grid.count, grid.levels, grid.overflow])).toEqual([[50, 6, false], [50, 6, false]]);
    expect(layout.fans.map((fan) => [fan.fits, fan.housingKey])).toEqual([[true, 'container-0'], [true, 'container-0']]);
    // One fan on each long wall, facing out.
    expect(layout.fans[0].center[2]).toBeGreaterThan(container.center[2] + CONTAINER.width / 2);
    expect(layout.fans[1].center[2]).toBeLessThan(container.center[2] - CONTAINER.width / 2);
    expect(layout.fans[0].faceVelocity).toBeCloseTo(6.87, 1);
    expect(layout.transformers).toHaveLength(1);
    expect(layout.transformers[0]).toMatchObject({ kva: 500, phase: 3, mount: 'pad', basis: 'spec' });
    expect(layout.dryCoolers).toHaveLength(0);
    expect(layout.runs.some((run) => run.kind === 'supply' || run.kind === 'return')).toBe(false);
    expect(layout.solar).toBeNull();
    expect(layout.flows).toMatchObject({ ambientC: 35, airDeltaT: 15, exhaustC: 50 });
    expect(layout.flows.ampsPerLine).toBeCloseTo(layout.flows.ampsSinglePhase / 3);
    expect(ids(layout)).toEqual([]);
    expect(layout.totals).toMatchObject({ miners: 100, minersDrawn: 100, housingUnits: 1, racks: 3, fans: 2, transformers: 1 });
  });

  it('draws the Industrial farm: two full hydro containers piped to four dry coolers, two 2500 kVA', () => {
    const layout = preset('industrial');
    expectSound(layout);
    expectMinersInside(layout);
    expect(layout.housing.map((unit) => [unit.miners, unit.overflow, unit.cooling])).toEqual([[250, 0, 'liquid'], [250, 0, 'liquid']]);
    expect(layout.housing[0].physicalCapacity).toBe(384);
    expect(layout.fans).toHaveLength(0);
    expect(layout.dryCoolers).toHaveLength(4);
    expect(layout.dryCoolers[0]).toMatchObject({ model: 'D4-792-16X800', fanCount: 16, fanDiameter: 0.8 });
    expect(layout.dryCoolers[0].size).toEqual([2.52, 2, 9.87]);
    expect(layout.dryCoolers.reduce((total, cooler) => total + cooler.heatKw, 0)).toBeCloseTo(layout.flows.liquidHeatKw, 6);
    expect(layout.transformers.map((t) => t.kva)).toEqual([2500, 2500]);
    expect(layout.flows.coolantM3h).toEqual([240, 300]);
    expect(layout.flows.coolantDeltaT?.[0]).toBeCloseTo(8.58, 1);
    expect(layout.flows.coolantDeltaT?.[1]).toBeCloseTo(10.73, 1);
    const returns = layout.runs.filter((run) => run.kind === 'return');
    expect(returns.map((run) => run.key)).toEqual(expect.arrayContaining(['return-container-0', 'return-container-1', 'return-manifold']));
    expect(layout.runs.filter((run) => run.kind === 'supply')).toHaveLength(returns.length);
    expect(ids(layout)).toEqual([]);
  });

  it('draws the Garage: one shelving bay in a room outline, a fan on the exhaust wall, a single-phase pad-mount', () => {
    const layout = preset('garage');
    expectSound(layout);
    expectMinersOnShelves(layout);
    expect(layout.housing).toHaveLength(1);
    // Ten S21 XP: nine fill the lowest shelf and the tenth starts the next
    expect(layout.housing[0]).toMatchObject({ kind: 'rack', miners: 10, engineCapacity: 45, physicalCapacity: 45, overflow: 0, aisle: null });
    expect(layout.housing[0].size).toEqual([2.5, 2, 0.6]);
    expect(layout.housing[0].grids.map((grid) => ({ count: grid.count, levels: grid.levels }))).toEqual([{ count: 9, levels: 1 }, { count: 1, levels: 1 }]);
    expect(layout.building).not.toBeNull();
    expect(layout.exhaustWall).not.toBeNull();
    expect(layout.fans).toHaveLength(1);
    expect(layout.fans[0]).toMatchObject({ housingKey: null, fits: true });
    expect(layout.transformers[0]).toMatchObject({ kva: 50, phase: 1, mount: 'pad' });
    expect(layout.flows.ampsPerLine).toBeNull();
    expect(ids(layout)).toEqual(['fan-oversize']);
  });

  it('draws the Home miner: one unit on a bay, a service panel and no transformer', () => {
    const layout = preset('home');
    expectSound(layout);
    expect(layout.housing[0]).toMatchObject({ kind: 'rack', miners: 1 });
    expect(layout.transformers).toHaveLength(0);
    expect(layout.switchboard?.key).toBe('service-panel');
    expect(layout.runs.map((run) => run.key)).toContain('service-drop');
    expect(layout.flows.transformerLoad).toBeNull();
    expect(ids(layout)).toEqual(['fan-oversize']);
    expect(layout.findings[0].title).toMatch(/160× the air needed/);
  });

  it('needs more fans at a hot, humid site and still mounts them', () => {
    const layout = lay(farm([['s21-xp', 100]], 'containers', HOT));
    expect(layout.fans).toHaveLength(5);
    expect(layout.fans.every((fan) => fan.fits)).toBe(true);
    expect(layout.fans.filter((fan) => fan.yaw === 0)).toHaveLength(3);
    expect(layout.flows).toMatchObject({ ambientC: 45, airDeltaT: 5, exhaustC: 50 });
    expectSound(layout);
  });
});

describe('layoutSite: what does not fit is drawn and flagged', () => {
  it('stands the ten S21 XP a full container has no room for above the roof line', () => {
    const layout = lay(farm([['s21-xp', 250]], 'containers'));
    const [container] = layout.housing;
    expect(container).toMatchObject({ miners: 250, physicalCapacity: 240, overflow: 10 });
    expect(container.grids.reduce((total, grid) => total + grid.count, 0)).toBe(250);
    const over = container.grids.filter((grid) => grid.overflow);
    expect(over.map((grid) => grid.count)).toEqual([5, 5]);
    for (const grid of over) expect(grid.origin[1] - grid.dims.height / 2).toBeGreaterThanOrEqual(CONTAINER_FLOOR + CONTAINER.innerHeight - 1e-9);
    expectMinersInside(layout);
    expect(layout.bounds.max[1]).toBeGreaterThan(CONTAINER.height);
    expect(ids(layout)).toContain('container-capacity');
    expect(layout.findings[0]).toMatchObject({ id: 'container-capacity', severity: 'warn', keys: ['container-0'] });
    expect(layout.findings[0].title).toBe('10 miners do not fit their containers');
  });

  it('flags a walkway too narrow to service when the miners are deep', () => {
    const layout = lay(farm([['s23-hyd-3u', 40]], 'containers'));
    expect(layout.housing[0].aisle).toBeCloseTo(0.15);
    const finding = layout.findings.find((f) => f.id === 'aisle-width');
    expect(finding?.title).toBe('Only 15 cm of walkway inside the containers');
  });

  it('draws fans a wall has no room for above it, and says how many', () => {
    const config = farm([['s21-xp', 100]], 'containers');
    const crowded = { ...config, temperature: { ...config.temperature!, airFanSelections: [{ model: 'JMD-1530 (56")', quantity: 9 }] } };
    const layout = lay(crowded);
    expect(layout.fans).toHaveLength(9);
    const unmounted = layout.fans.filter((fan) => !fan.fits);
    expect(unmounted).toHaveLength(3);
    for (const fan of unmounted) expect(fan.center[1] - fan.size[1] / 2).toBeGreaterThanOrEqual(CONTAINER.height);
    expect(layout.findings.find((f) => f.id === 'fan-fit')?.title).toBe('3 of 9 exhaust fans have no wall to mount on');
  });

  it('reports cooling the user has removed', () => {
    const air = farm([['s21-xp', 100]], 'containers');
    const noFans = lay({ ...air, temperature: { ...air.temperature!, airFanSelections: [] } });
    expect(noFans.findings[0]).toMatchObject({ id: 'airflow-short', severity: 'warn', title: 'No exhaust fans for the air-cooled miners' });
    const hydro = farm([['s21-xp-hyd', 500]], 'containers');
    const oneCooler = lay({ ...hydro, temperature: { ...hydro.temperature!, dryCoolerSelections: [{ model: 'D4-792-16X800', quantity: 1 }] } });
    expect(oneCooler.findings[0]).toMatchObject({ id: 'dry-cooler-short', title: 'Dry coolers cover 27% of the heat' });
  });

  it('notes immersion miners, borrowed dimensions and the solar field', () => {
    const immersion = lay(farm([['s23-imm', 20]], 'containers'));
    expect(ids(immersion)).toEqual(expect.arrayContaining(['immersion-tanks', 'dimensions-borrowed']));
    const solar = lay(farm([['s21-xp', 100]], 'containers', null, { solar: { ...defaultConfig.solar, coveragePercent: 50 } }));
    // 382.725 kW × 50% ÷ 20% capacity factor = 956.8 kW of panels: 2,393 modules on 9,568 m²
    expect(solar.solar).toMatchObject({ panels: 2393, perRow: 120, rows: 20 });
    expect(solar.solar!.areaM2).toBeCloseTo(9568.125, 1);
    expect(solar.solar!.rowPitch * solar.solar!.colPitch * 2393).toBeCloseTo(9568.125, 1);
    // Behind the pad, clear of it.
    expect(solar.solar!.center[2] + solar.solar!.size[2] / 2).toBeLessThan(solar.bounds.min[2]);
    expect(solar.findings.find((f) => f.id === 'solar-area')?.title).toMatch(/× the size of the farm itself$/);
  });
});

describe('layoutSite: the bays drawn are the bays priced', () => {
  const sizes = [...new Map(MINERS.map((m) => {
    const { width, height, length } = minerDimensions(m);
    return [`${length}x${width}x${height}`, m.id] as const;
  })).values()];

  it('covers every distinct miner size in the catalog', () => {
    expect(sizes.length).toBeGreaterThanOrEqual(38);
  });

  it('draws one bay per rack unit of the engine for each size, with every miner on a shelf', () => {
    for (const id of sizes) {
      const { capacity } = bayFit(minerDimensions(MINERS.find((m) => m.id === id)!));
      for (const quantity of [1, capacity, capacity + 1, Math.min(3 * capacity + 7, 400)]) {
        const config = farm([[id, quantity]], 'racks');
        const report = computeFarmReport(config, FALLBACK_MARKET);
        const layout = layoutSite(config, report);
        const label = `${id} × ${quantity}`;
        expect(layout.housing, label).toHaveLength(report.metrics.rackUnits);
        expect(layout.totals.racks, label).toBe(calculateRackUnits(config));
        expect(layout.housing.reduce((sum, unit) => sum + unit.miners, 0), label).toBe(quantity);
        expect(layout.housing.every((unit) => unit.overflow === 0 && unit.physicalCapacity >= 1), label).toBe(true);
        expect(layout.totals.minersDrawn, label).toBe(quantity);
        expectMinersOnShelves(layout);
        expect(ids(layout), label).not.toContain('container-capacity');
      }
    }
  });

  it('does the same for farms that mix sizes', () => {
    const mixes: [string, number][][] = [
      [['avalon-q', 1], ['s9', 1], ['bitaxe-gamma', 1]],
      [['s21', 40], ['s9', 10]],
      [['s21', 41], ['s9', 1]],
      [['s21-xp', 100], ['s21-xp-hyd', 100]],
      [['s21', 7], ['s23-imm', 3], ['m73', 9], ['bitaxe-gt', 20]],
      [['s9', 300], ['avalon-q', 2], ['s23-hyd-3u', 40], ['m70s', 80]],
    ];
    for (const mix of mixes) {
      const config = farm(mix, 'racks');
      const report = computeFarmReport(config, FALLBACK_MARKET);
      const layout = layoutSite(config, report);
      const label = JSON.stringify(mix);
      expectSound(layout);
      expectMinersOnShelves(layout);
      expect(layout.housing, label).toHaveLength(report.metrics.rackUnits);
      expect(layout.housing.reduce((sum, unit) => sum + unit.miners, 0), label).toBe(mix.reduce((sum, [, count]) => sum + count, 0));
      expect(layout.housing.every((unit) => unit.overflow === 0), label).toBe(true);
      expect(layout.housing.reduce((sum, unit) => sum + unit.powerKw, 0), label).toBeCloseTo(layout.flows.powerKw, 6);
    }
  });

  it('counts the same shelving inside containers', () => {
    const config = farm([['s21-xp', 100]], 'containers');
    const layout = lay(config);
    expect(layout.housing).toHaveLength(1);
    expect(layout.totals.racks).toBe(calculateRackUnits(config));
    expect(layout.totals.racks).toBe(3);
  });

  it('counts the bays it does not draw', () => {
    const config = farm([['s23-imm', 20_000]], 'racks');
    const layout = lay(config);
    expect(layout.totals.housingUnits).toBe(Math.ceil(20_000 / 36));
    expect(layout.totals.housingUnits).toBe(calculateRackUnits(config));
    expect(layout.housing).toHaveLength(DRAW_CAP.housing);
    expect(ids(layout)).toContain('draw-cap');
  });
});

describe('layoutSite: mixes, racks and scale', () => {
  it('puts air and hydro miners in one container, with fans and pipes', () => {
    const layout = lay(farm([['s21-xp', 100], ['s21-xp-hyd', 100]], 'containers'));
    expectSound(layout);
    expectMinersInside(layout);
    expect(layout.housing).toHaveLength(1);
    expect(layout.housing[0]).toMatchObject({ miners: 200, cooling: 'mixed', overflow: 0 });
    expect(layout.housing[0].grids).toHaveLength(4);
    expect(layout.fans.length).toBeGreaterThan(0);
    expect(layout.dryCoolers.length).toBeGreaterThan(0);
    expect(layout.runs.map((run) => run.key)).toContain('return-container-0');
    expect(layout.housing[0].airHeatKw + layout.housing[0].liquidHeatKw).toBeCloseTo(layout.flows.powerKw, 6);
  });

  it('lines rack bays up in alternating hot and cold aisles inside the room outline', () => {
    const layout = lay(farm([['s21-xp', 500]], 'racks'));
    expectSound(layout);
    expectMinersOnShelves(layout);
    // 45 S21 XP to a bay
    expect(layout.housing).toHaveLength(12);
    expect(new Set(layout.housing.map((unit) => unit.exhaust[0]))).toEqual(new Set([1, -1]));
    const room = layout.building!;
    for (const unit of layout.housing) {
      const f = footprint(unit);
      expect(f.x0).toBeGreaterThanOrEqual(room.center[0] - room.size[0] / 2);
      expect(f.x1).toBeLessThanOrEqual(room.center[0] + room.size[0] / 2);
      expect(f.z0).toBeGreaterThanOrEqual(room.center[2] - room.size[2] / 2);
      expect(f.z1).toBeLessThanOrEqual(room.center[2] + room.size[2] / 2);
    }
    expect(layout.panels.length).toBe(new Set(layout.housing.map((unit) => unit.center[0])).size);
    expect(layout.fans.every((fan) => fan.fits)).toBe(true);
  });

  it('pipes liquid-cooled rack lines to the dry coolers', () => {
    const layout = lay(farm([['s21-xp-hyd', 120]], 'racks'));
    expectSound(layout);
    expect(layout.runs.some((run) => run.key.startsWith('return-rack-line-'))).toBe(true);
  });

  it('keeps the keys of what stays when the farm grows', () => {
    const small = lay(farm([['s21-xp', 100]], 'containers'));
    const large = lay(farm([['s21-xp', 600]], 'containers'));
    const largeKeys = new Set(allKeys(large));
    for (const key of [...small.housing.map((unit) => unit.key), ...small.housing.flatMap((unit) => unit.grids.map((grid) => grid.key)), ...small.fans.map((fan) => fan.key)]) {
      expect(largeKeys.has(key), key).toBe(true);
    }
  });

  it('lays out 10,000 miners: 40 containers, every miner drawn', () => {
    const layout = lay(farm([['s21-xp', 10_000]], 'containers'));
    expectSound(layout);
    expect(layout.housing).toHaveLength(40);
    expect(layout.totals).toMatchObject({ miners: 10_000, minersDrawn: 10_000, housingUnits: 40, housingDrawn: 40, racks: 223 });
    expect(layout.fans.every((fan) => fan.fits)).toBe(true);
    expect(layout.fans).toHaveLength(layout.totals.fans);
    expect(layout.transformers.length).toBeGreaterThan(6);
    expect(ids(layout)).not.toContain('draw-cap');
  });

  it('draws a farm of 100,000 in part and says so', () => {
    const layout = lay(farm([['s21-xp', 100_000]], 'containers'));
    expect(layout.totals.housingUnits).toBe(400);
    expect(layout.housing).toHaveLength(DRAW_CAP.housing);
    expect(layout.totals.minersDrawn).toBeLessThanOrEqual(DRAW_CAP.miners + 250);
    expect(layout.totals.miners).toBe(100_000);
    expect(layout.fans.length).toBeLessThanOrEqual(DRAW_CAP.fans);
    expect(ids(layout)).toContain('draw-cap');
  });

  it('draws an empty pad for an empty farm', () => {
    const layout = lay({ ...defaultConfig, miners: [] });
    expect(layout).toMatchObject({ empty: true, housing: [], fans: [], transformers: [], switchboard: null, findings: [] });
    expect(layout.gridPoles).toHaveLength(3);
    expectSound(layout);
    const zeroQuantity = lay(farm([['s21-xp', 0]], 'containers'));
    expect(zeroQuantity.empty).toBe(true);
  });
});

describe('helpers', () => {
  it('apportions by largest remainder', () => {
    expect(apportion(5, [1, 1])).toEqual([3, 2]);
    expect(apportion(7, [250, 250, 100])).toEqual([3, 3, 1]);
    expect(apportion(3, [0, 0])).toEqual([3, 0]);
    expect(apportion(4, [])).toEqual([]);
    expect(apportion(137, Array(40).fill(1)).reduce((a, b) => a + b, 0)).toBe(137);
  });

  it('reads fan count and diameter from a dry cooler model name', () => {
    expect(dryCoolerFans('D4-792-16X800')).toEqual({ count: 16, diameter: 0.8 });
    expect(dryCoolerFans('D1-005-1x350')).toEqual({ count: 1, diameter: 0.35 });
    expect(dryCoolerFans('Custom cooler')).toEqual({ count: 0, diameter: 0 });
  });
});

describe('describeSite', () => {
  it('puts the scene in words', () => {
    const config = buildPresetConfig(getPreset('small-farm'));
    const report = computeFarmReport(config, FALLBACK_MARKET);
    const text = describeSite(config, report, layoutSite(config, report));
    expect(text).toMatch(/^Farm in 3D, to scale: 100 × Antminer S21 XP in 1 × 20 ft container, drawing/);
    expect(text).toContain('a 500 kVA three-phase pad-mount transformer');
    expect(text).toContain('2 exhaust fans moving 76,164 m³/h');
    expect(text).not.toContain('from the to-scale model');
    const solar = { ...config, solar: { ...config.solar, coveragePercent: 30 } };
    const solarReport = computeFarmReport(solar, FALLBACK_MARKET);
    expect(describeSite(solar, solarReport, layoutSite(solar, solarReport))).toContain('1 note from the to-scale model');
  });

  it('describes an empty pad and a farm without a transformer', () => {
    const empty = { ...defaultConfig, miners: [] };
    const emptyReport = computeFarmReport(empty, FALLBACK_MARKET);
    expect(describeSite(empty, emptyReport, layoutSite(empty, emptyReport))).toMatch(/empty pad/);
    const home = buildPresetConfig(getPreset('home'));
    const homeReport = computeFarmReport(home, FALLBACK_MARKET);
    expect(describeSite(home, homeReport, layoutSite(home, homeReport))).toContain('needs no transformer');
  });
});
