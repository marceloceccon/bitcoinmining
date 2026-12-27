/**
 * The detailed look's models add corrugation, frames, fans and a power supply
 * to shapes the layout already places. These checks hold them to the sourced
 * envelopes: a detail may not make a container or a miner larger than its
 * published size, or the scene would stop being to scale.
 */
import { describe, expect, it } from 'vitest';
import { Box3, type BufferGeometry } from 'three';
import { airMinerGeometry, containerGeometry, FAR_MINERS_FROM, LEAN_MINERS_FROM, type MinerDetail, minerDetail } from '@/components/twin/shapes/models';
import { liquidMinerGeometry } from '@/components/twin/shapes/plant';
import { DRAW_CAP } from '@/lib/twin/layout';
import { skylight } from '@/components/twin/atmosphere';
import { MINER_DIMENSION_ROWS } from '@/lib/minerDimensions';
import { CONTAINER, CONTAINER_FLOOR } from '@/lib/twin/physical';

const boxOf = (...geometries: BufferGeometry[]) => {
  const box = new Box3();
  for (const geometry of geometries) {
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox!);
  }
  return box;
};

/** Every triangle of a geometry belongs to exactly one material group. */
const groupsCover = (geometry: BufferGeometry) => geometry.groups.reduce((total, group) => total + group.count, 0) === geometry.getAttribute('position').count;

describe('containerGeometry', () => {
  const shape = { length: CONTAINER.length, width: CONTAINER.width, height: CONTAINER.height, floor: CONTAINER_FLOOR };
  const { body, lid } = containerGeometry(shape);

  it('fills the ISO envelope exactly: the corner castings carry it', () => {
    const box = boxOf(body, lid);
    expect(box.min.x).toBeCloseTo(-CONTAINER.length / 2, 6);
    expect(box.max.x).toBeCloseTo(CONTAINER.length / 2, 6);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(CONTAINER.height, 6);
    expect(box.min.z).toBeCloseTo(-CONTAINER.width / 2, 6);
    expect(box.max.z).toBeCloseTo(CONTAINER.width / 2, 6);
  });

  it('keeps the part a cutaway opens to the front wall and the roof', () => {
    const box = boxOf(lid);
    // Nothing of the lid reaches the back wall or the ground: opening it leaves the frame, floor and far wall standing.
    expect(box.min.z).toBeGreaterThan(-CONTAINER.width / 2 + 0.05);
    expect(box.min.y).toBeGreaterThan(0.1);
    expect(box.max.y).toBeLessThanOrEqual(CONTAINER.height);
  });

  it('puts every triangle in a material group', () => {
    expect(body.groups.map((group) => group.materialIndex)).toEqual([0, 1, 2]);
    expect(lid.groups.map((group) => group.materialIndex)).toEqual([0, 1]);
    expect(groupsCover(body)).toBe(true);
    expect(groupsCover(lid)).toBe(true);
  });

  it('lays the floor at the height the layout stands the shelves on', () => {
    const position = body.getAttribute('position');
    const lining = body.groups.find((group) => group.materialIndex === 2)!;
    let top = -Infinity;
    // The floor is the lowest part of what faces the inside; its top is the highest point below knee height.
    for (let i = lining.start; i < lining.start + lining.count; i += 1) if (position.getY(i) < 0.4) top = Math.max(top, position.getY(i));
    expect(top).toBeCloseTo(CONTAINER_FLOOR, 6);
  });
});

describe('airMinerGeometry', () => {
  // Every distinct chassis in the catalog, liquid-cooled ones included: the shape must hold for any size it is given.
  const rows = MINER_DIMENSION_ROWS.map((row) => ({ id: row.id, width: row.width_mm / 1000, height: row.height_mm / 1000, length: row.length_mm / 1000 }));
  const sizes = [...new Map(rows.map((row) => [`${row.width}|${row.height}|${row.length}`, row] as const)).values()];

  it('has a catalog to check against', () => {
    expect(sizes.length).toBeGreaterThan(10);
  });

  it.each(sizes.map((row) => [row.id, row] as const))('%s stays inside its published width, height and length', (_, row) => {
    const geometry = airMinerGeometry(row);
    const box = boxOf(geometry);
    const slack = 1e-6;
    expect(box.max.x).toBeLessThanOrEqual(row.width / 2 + slack);
    expect(box.min.x).toBeGreaterThanOrEqual(-row.width / 2 - slack);
    expect(box.max.y).toBeLessThanOrEqual(row.height / 2 + slack);
    expect(box.min.y).toBeGreaterThanOrEqual(-row.height / 2 - slack);
    expect(box.max.z).toBeLessThanOrEqual(row.length / 2 + slack);
    expect(box.min.z).toBeGreaterThanOrEqual(-row.length / 2 - slack);
    // And it fills that size: the drawn miner is as long, wide and tall as the sourced one.
    expect(box.max.x - box.min.x).toBeCloseTo(row.width, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(row.height, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(row.length, 6);
    expect(groupsCover(geometry)).toBe(true);
  });

  it('stays light enough to draw by the hundred', () => {
    const geometry = airMinerGeometry({ width: 0.219, height: 0.293, length: 0.43 });
    expect(geometry.getAttribute('position').count / 3).toBeLessThan(400);
  });

  // The cheaper miners leave out detail, never size: the same envelope, the same four materials.
  it.each((['lean', 'far'] as const).flatMap((detail) => sizes.map((row) => [detail, row.id, row] as const)))('the %s %s keeps its published size', (detail, _, row) => {
    const geometry = airMinerGeometry(row, detail);
    const box = boxOf(geometry);
    const slack = 1e-6;
    expect(box.max.x).toBeLessThanOrEqual(row.width / 2 + slack);
    expect(box.min.x).toBeGreaterThanOrEqual(-row.width / 2 - slack);
    expect(box.max.y).toBeLessThanOrEqual(row.height / 2 + slack);
    expect(box.min.y).toBeGreaterThanOrEqual(-row.height / 2 - slack);
    expect(box.max.z).toBeLessThanOrEqual(row.length / 2 + slack);
    expect(box.min.z).toBeGreaterThanOrEqual(-row.length / 2 - slack);
    expect(box.max.x - box.min.x).toBeCloseTo(row.width, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(row.height, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(row.length, 6);
    expect(groupsCover(geometry)).toBe(true);
    expect(geometry.groups.map((group) => group.materialIndex)).toEqual([0, 1, 2, 3]);
  });
});

describe('minerDetail', () => {
  const rows = MINER_DIMENSION_ROWS.map((row) => ({ id: row.id, width: row.width_mm / 1000, height: row.height_mm / 1000, length: row.length_mm / 1000 }));
  const sizes = [...new Map(rows.map((row) => [`${row.width}|${row.height}|${row.length}`, row] as const)).values()];
  const triangles = (geometry: BufferGeometry) => geometry.getAttribute('position').count / 3;

  it('steps down as a site grows', () => {
    expect([1, LEAN_MINERS_FROM, LEAN_MINERS_FROM + 1, FAR_MINERS_FROM, FAR_MINERS_FROM + 1, DRAW_CAP.miners].map(minerDetail)).toEqual<MinerDetail[]>(['full', 'full', 'lean', 'lean', 'far', 'far']);
  });

  // The budget the steps exist for. A frame draws every miner once, and once more when the shadows are redrawn.
  it('keeps the miners of any site under 650,000 triangles, whatever the model and the cooling', () => {
    const counts = [LEAN_MINERS_FROM, FAR_MINERS_FROM, DRAW_CAP.miners];
    let most = 0;
    for (const row of sizes) {
      for (const count of counts) {
        const detail = minerDetail(count);
        most = Math.max(most, count * triangles(airMinerGeometry(row, detail)), count * triangles(liquidMinerGeometry(row, detail)));
      }
    }
    expect(most).toBeLessThanOrEqual(650_000);
    // And the steps are worth having: without them the largest site would cost several times as much.
    expect(most).toBeLessThan((DRAW_CAP.miners * triangles(airMinerGeometry(sizes[0]))) / 3);
  });
});

describe('skylight', () => {
  const elevations = [-40, -10, -6, -2, 0, 2, 5, 10, 20, 35, 60, 90];

  it('gives usable numbers at every height of the sun', () => {
    for (const elevation of elevations) {
      const sky = skylight(elevation);
      for (const level of [sky.zenithLevel, sky.horizonLevel, sky.bounceLevel, sky.glowLevel, sky.sunIntensity, sky.moonIntensity]) {
        expect(Number.isFinite(level)).toBe(true);
        expect(level).toBeGreaterThanOrEqual(0);
      }
      expect(sky.exposure).toBeGreaterThan(0.5);
      expect(sky.exposure).toBeLessThan(1.3);
      for (const colour of [sky.zenith, sky.horizon, sky.bounce, sky.glow]) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('has no sun at night and no moon by day', () => {
    expect(skylight(-20).sunIntensity).toBe(0);
    expect(skylight(-20).glowLevel).toBe(0);
    expect(skylight(-20).moonIntensity).toBeGreaterThan(0);
    expect(skylight(30).moonIntensity).toBe(0);
  });

  it('brightens from night to noon without a step', () => {
    let previous = skylight(-12);
    for (let elevation = -11.5; elevation <= 60; elevation += 0.5) {
      const sky = skylight(elevation);
      expect(sky.horizonLevel).toBeGreaterThanOrEqual(previous.horizonLevel - 1e-9);
      expect(Math.abs(sky.sunIntensity - previous.sunIntensity)).toBeLessThan(0.6);
      expect(Math.abs(sky.exposure - previous.exposure)).toBeLessThan(0.05);
      previous = sky;
    }
  });

  it('opens the exposure as the sun sinks', () => {
    expect(skylight(5).exposure).toBeGreaterThan(skylight(40).exposure);
  });
});
