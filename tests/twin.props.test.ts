/**
 * Yard props are set dressing from a third-party model set. These checks keep
 * them honest: each file is what its source row says, self-contained and
 * licensed for this use, and no prop is ever placed where the layout puts
 * something, or outside the fence.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FarmConfig, InfrastructureType } from '@/types';
import { AIR_FANS, DRY_COOLERS, MINERS } from '@/lib/catalog';
import { recommendCoolingSelections } from '@/lib/cooling';
import { defaultConfig } from '@/lib/defaults';
import { computeFarmReport } from '@/lib/farmReport';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset, type PresetId } from '@/lib/presets';
import { layoutSite } from '@/lib/twin/layout';
import { PROP_CLEARANCE, PROP_MODELS, yardProps, type YardProp } from '@/lib/twin/props';
import type { Placed, SiteLayout } from '@/lib/twin/types';

function farm(miners: [string, number][], infrastructureType: InfrastructureType): FarmConfig {
  const config: FarmConfig = {
    ...defaultConfig,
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

const FARMS: [string, () => SiteLayout][] = [
  ['the home preset', () => preset('home')],
  ['the garage preset', () => preset('garage')],
  ['the small farm preset', () => preset('small-farm')],
  ['the industrial preset', () => preset('industrial')],
  ['a small farm in racks', () => lay({ ...buildPresetConfig(getPreset('small-farm')), infrastructureType: 'racks' })],
  ['liquid-cooled miners in containers', () => lay(farm([['s21-xp-hyd', 600]], 'containers'))],
  ['a large air-cooled farm', () => lay(farm([['s21-xp', 3000]], 'containers'))],
];

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

function rectOf(center: readonly number[], size: readonly number[], yaw: number, grow = 0): Rect {
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  const halfX = (size[0] * cos + size[2] * sin) / 2 + grow;
  const halfZ = (size[0] * sin + size[2] * cos) / 2 + grow;
  return { x0: center[0] - halfX, x1: center[0] + halfX, z0: center[2] - halfZ, z1: center[2] + halfZ };
}
const overlap = (a: Rect, b: Rect) => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.z0 < b.z1 - 1e-6 && b.z0 < a.z1 - 1e-6;
const propRect = (prop: YardProp) => rectOf(prop.center, prop.size, prop.yaw);

function placed(layout: SiteLayout): Placed[] {
  const all: Placed[] = [...layout.housing, ...layout.fans, ...layout.dryCoolers, ...layout.transformers, ...layout.panels, layout.gridPoles[0], layout.scaleFigure];
  for (const item of [layout.switchboard, layout.building, layout.exhaustWall]) if (item) all.push(item);
  return all;
}

describe('prop files', () => {
  it('lists three models, each with its author, licence, source and what was changed', () => {
    expect(PROP_MODELS.map((model) => model.id)).toEqual(['pallet', 'crate', 'barrier']);
    for (const model of PROP_MODELS) {
      expect(model.author).toBe('NVIDIA');
      expect(model.license).toBe('CC BY 4.0');
      expect(model.licenseUrl).toBe('https://creativecommons.org/licenses/by/4.0/');
      expect(model.source).toMatch(new RegExp(`^https://huggingface\\.co/datasets/nvidia/simready-assets/tree/main/${model.asset}$`));
      expect(model.convertedCopy).toContain(model.asset);
      expect(model.changes.length).toBeGreaterThan(40);
      expect(model.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it.each(PROP_MODELS.map((model) => [model.asset, model] as const))('%s is one self-contained file of the stated size', (_, model) => {
    const data = readFileSync(join(process.cwd(), 'public', model.file));
    expect(data.toString('latin1', 0, 4)).toBe('glTF');
    expect(data.readUInt32LE(4)).toBe(2);
    expect(data.readUInt32LE(8)).toBe(data.length);
    // Small enough to fetch on demand
    expect(data.length).toBeLessThan(350_000);
    const jsonLength = data.readUInt32LE(12);
    expect(data.toString('latin1', 16, 20)).toBe('JSON');
    const doc = JSON.parse(data.toString('utf8', 20, 20 + jsonLength));
    // Nothing the page would have to fetch or decode with extra code: no required extension, no outside file.
    expect(doc.extensionsRequired ?? []).toEqual([]);
    expect(doc.extensionsUsed ?? []).toEqual([]);
    for (const buffer of doc.buffers) expect(buffer.uri).toBeUndefined();
    for (const image of doc.images) {
      expect(image.uri).toBeUndefined();
      expect(image.mimeType).toBe('image/jpeg');
    }
    expect(doc.animations ?? []).toEqual([]);
    // One mesh under a scaled node: its box in metres is the one the source row gives.
    const node = doc.nodes.find((entry: { mesh?: number }) => entry.mesh !== undefined);
    const mesh = doc.meshes[node.mesh];
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let triangles = 0;
    for (const primitive of mesh.primitives) {
      const position = doc.accessors[primitive.attributes.POSITION];
      triangles += doc.accessors[primitive.indices].count / 3;
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], position.min[axis] * node.scale[axis] + (node.translation?.[axis] ?? 0));
        max[axis] = Math.max(max[axis], position.max[axis] * node.scale[axis] + (node.translation?.[axis] ?? 0));
      }
    }
    expect(triangles).toBe(model.triangles);
    for (let axis = 0; axis < 3; axis += 1) {
      expect(min[axis]).toBeCloseTo(model.bounds.min[axis], 2);
      expect(max[axis]).toBeCloseTo(model.bounds.max[axis], 2);
    }
  });
});

describe('yardProps', () => {
  it.each(FARMS)('%s: every prop is inside the fence and clear of what the layout places', (_, build) => {
    const layout = build();
    const props = yardProps(layout);
    const fence = rectOf(layout.fence.center, layout.fence.size, 0);
    const things = placed(layout);
    for (const prop of props) {
      const mine = propRect(prop);
      expect(mine.x0).toBeGreaterThan(fence.x0 + 0.5);
      expect(mine.x1).toBeLessThan(fence.x1 - 0.5);
      expect(mine.z0).toBeGreaterThan(fence.z0 + 0.5);
      expect(mine.z1).toBeLessThan(fence.z1 - 0.5);
      for (const thing of things) {
        // A guard rail stands nearer to its own transformer than to anything else.
        const guarded = prop.kind === 'barrier' && prop.key.startsWith(`${thing.key}/`);
        const room = guarded ? 0.5 : PROP_CLEARANCE - 0.05;
        expect(overlap(mine, rectOf(thing.center, thing.size, thing.yaw, room)), `${prop.key} against ${thing.key}`).toBe(false);
      }
      // Not across a cable or a pipe
      for (const run of layout.runs) {
        for (let i = 1; i < run.points.length; i += 1) {
          const [a, b] = [run.points[i - 1], run.points[i]];
          const line = { x0: Math.min(a[0], b[0]) - 0.15, x1: Math.max(a[0], b[0]) + 0.15, z0: Math.min(a[2], b[2]) - 0.15, z1: Math.max(a[2], b[2]) + 0.15 };
          expect(overlap(mine, line), `${prop.key} across ${run.key}`).toBe(false);
        }
      }
    }
  });

  it.each(FARMS)('%s: props stand on the ground or on one another, and never in one another', (_, build) => {
    const props = yardProps(build());
    for (const prop of props) {
      const base = prop.center[1] - prop.size[1] / 2;
      const rests = Math.abs(base) < 1e-6 || props.some((other) => other !== prop && Math.abs(other.center[1] + other.size[1] / 2 - base) < 1e-6 && overlap(propRect(prop), propRect(other)));
      expect(rests, prop.key).toBe(true);
    }
    for (let a = 0; a < props.length; a += 1) {
      for (let b = a + 1; b < props.length; b += 1) {
        const stacked = Math.abs(props[a].center[1] - props[b].center[1]) >= (props[a].size[1] + props[b].size[1]) / 2 - 1e-6;
        const apart = !overlap(rectOf(props[a].center, props[a].size, props[a].yaw, -0.02), rectOf(props[b].center, props[b].size, props[b].yaw, -0.02));
        expect(stacked || apart, `${props[a].key} and ${props[b].key}`).toBe(true);
      }
    }
  });

  it('dresses the default farm: guard rails by the transformer, pallets and a crate in a corner', () => {
    const props = yardProps(preset('small-farm'));
    expect(props.filter((prop) => prop.kind === 'barrier').length).toBeGreaterThanOrEqual(2);
    expect(props.filter((prop) => prop.kind === 'pallet')).toHaveLength(3);
    expect(props.filter((prop) => prop.kind === 'crate')).toHaveLength(1);
    expect(new Set(props.map((prop) => prop.key)).size).toBe(props.length);
  });

  it('leaves the layout as it found it, and an empty site bare', () => {
    const layout = preset('small-farm');
    const before = JSON.stringify(layout);
    yardProps(layout);
    expect(JSON.stringify(layout)).toBe(before);
    expect(yardProps(lay(farm([['s21-xp', 0]], 'containers')))).toEqual([]);
  });

  it('puts the origin of an off-centre model where its middle belongs', () => {
    const rail = yardProps(preset('small-farm')).find((prop) => prop.kind === 'barrier')!;
    const model = PROP_MODELS.find((entry) => entry.id === 'barrier')!;
    // The guard rail's origin is at one of its posts: its middle is half a rail along.
    expect(rail.center[0] - rail.position[0]).toBeCloseTo((model.bounds.min[0] + model.bounds.max[0]) / 2, 6);
    expect(rail.position[1]).toBeCloseTo(0, 6);
  });
});
