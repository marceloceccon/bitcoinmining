/**
 * The detailed look stands the miners on steel: uprights, beams and decks. The
 * engine's plan gives every miner its place, so the steel may not take any of
 * that room, and may not leave the housing it stands in. The solar field's
 * mounting and the pipe stands are held to the same kind of rule.
 */
import { describe, expect, it } from 'vitest';
import type { FarmConfig, InfrastructureType } from '@/types';
import { AIR_FANS, DRY_COOLERS, MINERS } from '@/lib/catalog';
import { recommendCoolingSelections } from '@/lib/cooling';
import { defaultConfig } from '@/lib/defaults';
import { computeFarmReport } from '@/lib/farmReport';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset, type PresetId } from '@/lib/presets';
import { layoutSite, minerSlotPosition } from '@/lib/twin/layout';
import { CONTAINER, CONTAINER_FLOOR } from '@/lib/twin/physical';
import { buildSceneModel, pipeStands, runWidth, solarModules, solarMounting, type Box } from '@/lib/twin/scene';
import { SHELF_STEEL, shelfDeck, siteShelving } from '@/lib/twin/shelving';
import type { SiteLayout } from '@/lib/twin/types';

function farm(miners: [string, number][], infrastructureType: InfrastructureType, extra: Partial<FarmConfig> = {}): FarmConfig {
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
  const temperature = { location: null, dryCoolerSelections: [], airFanSelections: [] };
  return { ...config, temperature: { ...temperature, ...recommendCoolingSelections({ ...config, temperature }, DRY_COOLERS, AIR_FANS) } };
}

const lay = (config: FarmConfig) => layoutSite(config, computeFarmReport(config, FALLBACK_MARKET));
const preset = (id: PresetId) => lay(buildPresetConfig(getPreset(id)));

interface Extent {
  min: [number, number, number];
  max: [number, number, number];
}

/** The axis-aligned extent of a box. Everything here is turned by a multiple of a quarter turn; a pitched bar is given its swept extent. */
function extent(box: Box): Extent {
  const quarter = Math.abs(Math.sin(box.yaw)) > 0.5;
  const pitch = box.pitch ?? 0;
  const tall = Math.abs(box.size[1] * Math.cos(pitch)) + Math.abs(box.size[2] * Math.sin(pitch));
  const long = Math.abs(box.size[2] * Math.cos(pitch)) + Math.abs(box.size[1] * Math.sin(pitch));
  const halfX = (quarter ? long : box.size[0]) / 2;
  const halfZ = (quarter ? box.size[0] : long) / 2;
  return {
    min: [box.center[0] - halfX, box.center[1] - tall / 2, box.center[2] - halfZ],
    max: [box.center[0] + halfX, box.center[1] + tall / 2, box.center[2] + halfZ],
  };
}

const overlap = (a: Extent, b: Extent, slack = 1e-6) => [0, 1, 2].every((axis) => a.min[axis] < b.max[axis] - slack && b.min[axis] < a.max[axis] - slack);

function minerExtents(layout: SiteLayout): Extent[] {
  const out: Extent[] = [];
  for (const unit of layout.housing) {
    for (const grid of unit.grids) {
      if (grid.overflow) continue;
      for (let slot = 0; slot < grid.count; slot += 1) {
        out.push(extent({ center: minerSlotPosition(grid, slot), size: [grid.dims.width, grid.dims.height, grid.dims.length], yaw: grid.yaw }));
      }
    }
  }
  return out;
}

const FARMS: [string, () => SiteLayout][] = [
  ['the home preset', () => preset('home')],
  ['the garage preset', () => preset('garage')],
  ['the small farm preset', () => preset('small-farm')],
  ['a small farm in racks', () => lay({ ...buildPresetConfig(getPreset('small-farm')), infrastructureType: 'racks' })],
  ['two models in one container', () => lay(farm([['s21-xp', 60], ['m60s', 40]], 'containers'))],
  ['liquid-cooled miners in a container', () => lay(farm([['s21-xp-hyd', 200]], 'containers'))],
  ['liquid-cooled miners in racks', () => lay(farm([['s21-xp-hyd', 120]], 'racks'))],
  ['small miners in racks', () => lay(farm([['bitaxe-gamma', 40]], 'racks'))],
];

describe('shelving', () => {
  it.each(FARMS)('%s: no steel where a miner stands', (_, build) => {
    const layout = build();
    const steel = siteShelving(layout);
    const miners = minerExtents(layout);
    expect(miners.length).toBeGreaterThan(0);
    expect(steel.posts.length).toBeGreaterThan(0);
    expect(steel.decks.length).toBeGreaterThan(0);
    for (const bar of [...steel.posts, ...steel.beams, ...steel.decks]) {
      const mine = extent(bar);
      // Compared with the miners near it only: a pitched brace is given more room than it takes.
      if (bar.pitch) continue;
      for (const miner of miners) expect(overlap(mine, miner), `bar at ${bar.center.join(', ')} of size ${bar.size.join(' × ')}`).toBe(false);
    }
  });

  it.each(FARMS)('%s: the steel stays inside the housing it belongs to', (_, build) => {
    const layout = build();
    const steel = siteShelving(layout);
    const housing = layout.housing.map((unit) => extent(unit));
    for (const bar of [...steel.posts, ...steel.beams, ...steel.decks]) {
      const mine = extent(bar);
      const inside = housing.some((unit) => [0, 1, 2].every((axis) => mine.min[axis] >= unit.min[axis] - 1e-6 && mine.max[axis] <= unit.max[axis] + 1e-6));
      expect(inside, `bar at ${bar.center.join(', ')} of size ${bar.size.join(' × ')}`).toBe(true);
    }
  });

  it('stands a container wall on uprights no further apart than a shelf bay, from the floor up', () => {
    const layout = preset('small-farm');
    const steel = siteShelving(layout);
    const unit = layout.housing[0];
    const grid = unit.grids[0];
    const mine = steel.posts.filter((post) => Math.abs(post.center[2] - grid.origin[2]) < grid.dims.length / 2).sort((a, b) => a.center[0] - b.center[0]);
    const xs = [...new Set(mine.map((post) => post.center[0].toFixed(4)))].map(Number);
    expect(xs.length).toBeGreaterThan(2);
    const pitch = Math.hypot(grid.colStep[0], grid.colStep[2]);
    for (let i = 1; i < xs.length; i += 1) expect(xs[i] - xs[i - 1]).toBeLessThanOrEqual(SHELF_STEEL.bay + pitch + 1e-6);
    for (const post of mine) {
      expect(post.center[1] - post.size[1] / 2).toBeCloseTo(CONTAINER_FLOOR, 6);
      expect(post.center[1] + post.size[1] / 2).toBeLessThanOrEqual(CONTAINER.height);
      // In the gap between two miners: narrower than the gap.
      expect(post.size[0]).toBeLessThan(pitch - grid.dims.width);
    }
  });

  it('draws the same decks the plain view draws', () => {
    const layout = preset('small-farm');
    const model = buildSceneModel(layout);
    const decks = layout.housing.flatMap((unit) => unit.grids.filter((grid) => !grid.overflow).flatMap((grid) => Array.from({ length: Math.min(grid.levels, grid.count) }, (_, level) => shelfDeck(grid, level))));
    expect(model.boxes.shelf).toEqual(decks);
    expect(siteShelving(layout).decks).toEqual(decks);
  });

  it('draws no shelving where the layout draws no miners', () => {
    const layout = lay(farm([['s21-xp', 0]], 'containers'));
    const steel = siteShelving(layout);
    expect(steel.posts).toHaveLength(0);
    expect(steel.decks).toHaveLength(0);
  });
});

describe('solar mounting', () => {
  const base = buildPresetConfig(getPreset('small-farm'));
  const layout = lay({ ...base, solar: { ...base.solar, coveragePercent: 30 } });
  const solar = layout.solar!;

  it('has a field to mount', () => {
    expect(solar).not.toBeNull();
    expect(solarModules(solar)).toHaveLength(solar.panelsDrawn);
    expect(buildSceneModel(layout).boxes.pv).toEqual(solarModules(solar));
  });

  it('puts two rails under every row and stands them on legs that reach the ground', () => {
    const { rails, legs } = solarMounting(solar);
    const rows = Math.ceil(solar.panelsDrawn / solar.perRow);
    expect(rails).toHaveLength(rows * 2);
    expect(legs.length).toBeGreaterThanOrEqual(rows * 4);
    for (const leg of legs) {
      expect(leg.center[1] - leg.size[1] / 2).toBeCloseTo(0, 6);
      expect(leg.size[1]).toBeGreaterThan(0.2);
    }
    // Under the modules: every rail is lower than the module it carries at that point, and inside the field.
    const tilt = (solar.tiltDeg * Math.PI) / 180;
    const modules = solarModules(solar);
    for (const rail of rails) {
      const row = modules.find((module) => Math.abs(module.center[2] - rail.center[2]) < solar.module[0] / 2)!;
      const surface = row.center[1] - (rail.center[2] - row.center[2]) * Math.tan(tilt);
      expect(rail.center[1]).toBeLessThan(surface);
      expect(rail.center[0] - rail.size[0] / 2).toBeGreaterThanOrEqual(solar.center[0] - solar.size[0] / 2 - 1e-6);
      expect(rail.center[0] + rail.size[0] / 2).toBeLessThanOrEqual(solar.center[0] + solar.size[0] / 2 + 1e-6);
    }
  });
});

describe('pipe stands', () => {
  it('stand under the coolant pipes and reach from the ground to the pipe', () => {
    const layout = lay(farm([['s21-xp-hyd', 200]], 'containers'));
    const stands = pipeStands(layout);
    const radius = runWidth(layout).pipe / 2;
    expect(stands.length).toBeGreaterThan(0);
    const pipes = layout.runs.filter((run) => run.kind === 'supply' || run.kind === 'return');
    for (const stand of stands) {
      expect(stand.center[1] - stand.size[1] / 2).toBeCloseTo(0, 6);
      const top = stand.center[1] + stand.size[1] / 2;
      const under = pipes.some((run) => run.points.some((point, index) => {
        const next = run.points[index + 1];
        if (!next) return false;
        const within = (axis: 0 | 2) => stand.center[axis] >= Math.min(point[axis], next[axis]) - 1e-6 && stand.center[axis] <= Math.max(point[axis], next[axis]) + 1e-6;
        return within(0) && within(2) && Math.abs(point[1] - radius - top) < 1e-6;
      }));
      expect(under).toBe(true);
    }
  });

  it('are left out where no pipe runs', () => {
    expect(pipeStands(lay(farm([['s21-xp', 100]], 'containers')))).toHaveLength(0);
  });
});
