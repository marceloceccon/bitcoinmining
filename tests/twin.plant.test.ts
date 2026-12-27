/**
 * The plant's models (transformers, cabinets, fans, dry coolers, the pole, the
 * fence, solar modules, liquid-cooled miners) draw detail inside outlines the
 * layout places. These checks hold every one of them to its outline, for every
 * size in the catalogues, and hold what a model name states (a dry cooler's
 * fans) to what is drawn.
 */
import { describe, expect, it } from 'vitest';
import { Box3, type BufferGeometry } from 'three';
import siteEquipment from '@/data/siteEquipment.json';
import {
  CABINET_ROLES,
  cabinetGeometry,
  type CabinetShape,
  CONDUCTOR_OFFSETS,
  DRY_COOLER_ROLES,
  dryCoolerDeck,
  dryCoolerGeometry,
  fanRotorGeometry,
  FENCE_ROLES,
  fencePostGeometry,
  fenceRailsGeometry,
  LIQUID_MINER_ROLES,
  liquidMinerGeometry,
  PAD_TRANSFORMER_ROLES,
  padTransformerGeometry,
  POLE_ROLES,
  POLE_TRANSFORMER_ROLES,
  poleGeometry,
  poleTransformerGeometry,
  PV_ROLES,
  pvModuleGeometry,
  ROTOR_ROLES,
  WALL_FAN_ROLES,
  WALL_FAN_ROTOR_OFFSET,
  wallFanGeometry,
} from '@/components/twin/shapes/plant';
import { blockGeometry } from '@/components/twin/shapes/models';
import { AIR_FANS, DRY_COOLERS } from '@/lib/catalog';
import { MINER_DIMENSION_ROWS } from '@/lib/minerDimensions';
import { dryCoolerFans } from '@/lib/twin/layout';
import { PV_MODULE } from '@/lib/twin/physical';
import { coolerLegs, dryCoolerFanSpots } from '@/lib/twin/scene';

const EPS = 1e-6;

function boxOf(geometry: BufferGeometry): Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

/** Every triangle belongs to a material group, and no group asks for a material the model does not list. */
function expectGroups(geometry: BufferGeometry, roles: readonly unknown[]) {
  expect(geometry.groups.reduce((total, group) => total + group.count, 0)).toBe(geometry.getAttribute('position').count);
  for (const group of geometry.groups) expect(group.materialIndex).toBeLessThan(roles.length);
}

function expectInside(geometry: BufferGeometry, min: [number, number, number], max: [number, number, number]) {
  const box = boxOf(geometry);
  expect(box.min.x).toBeGreaterThanOrEqual(min[0] - EPS);
  expect(box.min.y).toBeGreaterThanOrEqual(min[1] - EPS);
  expect(box.min.z).toBeGreaterThanOrEqual(min[2] - EPS);
  expect(box.max.x).toBeLessThanOrEqual(max[0] + EPS);
  expect(box.max.y).toBeLessThanOrEqual(max[1] + EPS);
  expect(box.max.z).toBeLessThanOrEqual(max[2] + EPS);
}

const triangles = (geometry: BufferGeometry) => geometry.getAttribute('position').count / 3;

describe('transformers', () => {
  const rows = siteEquipment.transformers.map((row) => ({ kva: row.kva, mount: row.mount, width: row.width_mm / 1000, height: row.height_mm / 1000, depth: row.depth_mm / 1000 }));

  it.each(rows.filter((row) => row.mount === 'pad').map((row) => [row.kva, row] as const))('pad-mounted %s kVA fills its outline and stays inside it', (_, row) => {
    const geometry = padTransformerGeometry(row);
    expectInside(geometry, [-row.depth / 2, 0, -row.width / 2], [row.depth / 2, row.height, row.width / 2]);
    const box = boxOf(geometry);
    // Radiators to the back, doors to the front, lid on top, lid across: the outline is used in full.
    expect(box.min.x).toBeCloseTo(-row.depth / 2, 6);
    expect(box.max.x).toBeCloseTo(row.depth / 2, 3);
    expect(box.max.y).toBeCloseTo(row.height, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(row.width, 6);
    expectGroups(geometry, PAD_TRANSFORMER_ROLES);
  });

  it.each(rows.filter((row) => row.mount === 'pole').map((row) => [row.kva, row] as const))('pole-mounted %s kVA stays inside its outline', (_, row) => {
    const radius = Math.min(row.depth, row.width) / 2;
    const geometry = poleTransformerGeometry({ radius, height: row.height });
    expectInside(geometry, [-radius, -row.height / 2, -radius], [radius, row.height / 2, radius]);
    const box = boxOf(geometry);
    expect(box.min.y).toBeCloseTo(-row.height / 2, 6);
    expect(box.max.y).toBeCloseTo(row.height / 2, 6);
    expectGroups(geometry, POLE_TRANSFORMER_ROLES);
  });
});

describe('cabinets', () => {
  const shapes: [string, CabinetShape][] = [
    ['switchboard', { size: [0.6, 2, 2.4], face: '+x', sections: 3, plinth: 0.1 }],
    ['wide switchboard', { size: [0.6, 2, 6], face: '+x', sections: 8, plinth: 0.1 }],
    ['service panel', { size: [0.25, 0.7, 0.5], face: '+x', sections: 1, plinth: 0, meter: true }],
    ['container panel', { size: [0.24, 1.5, 0.9], face: '-x', sections: 1, plinth: 0 }],
    ['rack panel', { size: [0.8, 1.6, 0.25], face: '-z', sections: 2, plinth: 0.06 }],
    ['front-facing panel', { size: [0.8, 1.6, 0.25], face: '+z', sections: 2, plinth: 0.06 }],
  ];

  it.each(shapes)('%s stays inside its outline whichever way its doors face', (_, shape) => {
    const geometry = cabinetGeometry(shape);
    const [x, y, z] = shape.size;
    expectInside(geometry, [-x / 2, -y / 2, -z / 2], [x / 2, y / 2, z / 2]);
    const box = boxOf(geometry);
    // The roof covers the whole outline in plan.
    expect(box.max.x - box.min.x).toBeCloseTo(x, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(z, 6);
    expect(box.max.y).toBeCloseTo(y / 2, 6);
    expectGroups(geometry, CABINET_ROLES);
  });
});

describe('exhaust fans', () => {
  // The layout gives every wall fan a housing 0.4 m deep.
  const DEPTH = 0.4;

  it.each(AIR_FANS.map((fan) => [fan.model, fan] as const))('%s: housing inside its frame size, opening as wide as its blades', (_, fan) => {
    const shape = { width: fan.width_mm / 1000, height: fan.height_mm / 1000, depth: DEPTH, diameter: fan.diameter_mm / 1000 };
    const geometry = wallFanGeometry(shape);
    expectInside(geometry, [-shape.width / 2, -shape.height / 2, -DEPTH / 2], [shape.width / 2, shape.height / 2, DEPTH / 2]);
    const box = boxOf(geometry);
    expect(box.max.x - box.min.x).toBeCloseTo(shape.width, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(shape.height, 6);
    expectGroups(geometry, WALL_FAN_ROLES);
    // The rotor turns inside the housing: between the orifice plate and the guard.
    const rotor = boxOf(fanRotorGeometry());
    const at = DEPTH * WALL_FAN_ROTOR_OFFSET;
    expect(at + rotor.max.z * shape.diameter).toBeLessThan(DEPTH / 2);
    expect(at + rotor.min.z * shape.diameter).toBeGreaterThan(-DEPTH / 2);
  });

  it('draws a rotor one unit across, so scaling it by a fan diameter gives that diameter', () => {
    const geometry = fanRotorGeometry();
    const position = geometry.getAttribute('position');
    let reach = 0;
    for (let i = 0; i < position.count; i += 1) reach = Math.max(reach, Math.hypot(position.getX(i), position.getY(i)));
    expect(reach).toBeLessThanOrEqual(0.5);
    expect(reach).toBeGreaterThan(0.47);
    expectGroups(geometry, ROTOR_ROLES);
  });
});

describe('dry coolers', () => {
  it.each(DRY_COOLERS.map((cooler) => [cooler.model, cooler] as const))('%s: inside its catalogue size, with the fans its name states', (_, cooler) => {
    const size: [number, number, number] = [cooler.width_mm / 1000, cooler.height_mm / 1000, cooler.length_mm / 1000];
    const [width, height, length] = size;
    const stated = dryCoolerFans(cooler.model);
    const { diameter, spots, rows } = dryCoolerFanSpots({ model: cooler.model, size });
    expect(spots).toHaveLength(stated.count);
    expect(diameter).toBe(stated.diameter);
    const legs = coolerLegs(height);
    const geometry = dryCoolerGeometry({ width, height, length, legs, diameter, spots, bays: Math.max(1, rows) });
    expectInside(geometry, [-width / 2, 0, -length / 2], [width / 2, height, length / 2]);
    const box = boxOf(geometry);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeGreaterThan(height - 0.01);
    expect(box.max.x - box.min.x).toBeCloseTo(width, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(length, 2);
    expectGroups(geometry, DRY_COOLER_ROLES);
    // Every fan sits on the deck with room for its ring, and no two rings overlap.
    const ring = diameter / 2 + 0.018;
    for (const [x, z] of spots) {
      expect(Math.abs(x) + ring).toBeLessThanOrEqual(width / 2 + EPS);
      expect(Math.abs(z) + ring).toBeLessThanOrEqual(length / 2 + EPS);
    }
    for (let a = 0; a < spots.length; a += 1) {
      for (let b = a + 1; b < spots.length; b += 1) expect(Math.hypot(spots[a][0] - spots[b][0], spots[a][1] - spots[b][1])).toBeGreaterThanOrEqual(diameter);
    }
    // The rotors turn below the top of the rings.
    const deck = dryCoolerDeck(height, legs);
    expect(deck.deck + deck.ring).toBeCloseTo(height, 6);
    expect(deck.deck).toBeGreaterThan(legs);
  });

  it('stays light enough for a yard of them', () => {
    const largest = DRY_COOLERS.reduce((most, cooler) => (dryCoolerFans(cooler.model).count > dryCoolerFans(most.model).count ? cooler : most));
    const size: [number, number, number] = [largest.width_mm / 1000, largest.height_mm / 1000, largest.length_mm / 1000];
    const { diameter, spots, rows } = dryCoolerFanSpots({ model: largest.model, size });
    const geometry = dryCoolerGeometry({ width: size[0], height: size[1], length: size[2], legs: coolerLegs(size[1]), diameter, spots, bays: rows });
    // 96 drawn at most: under a million triangles for the whole yard.
    expect(triangles(geometry) * 96).toBeLessThan(1_000_000);
  });
});

describe('pole, fence and solar module', () => {
  it('carries the conductors where the scene strings them', () => {
    const height = 9;
    const geometry = poleGeometry({ height });
    const box = boxOf(geometry);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(height, 6);
    // The cross-arm is as long as the plain view draws it, and the outer conductors sit on it.
    expect(box.max.z).toBeCloseTo(1.1, 6);
    expect(box.min.z).toBeCloseTo(-1.1, 6);
    expect(Math.max(...CONDUCTOR_OFFSETS.map(Math.abs))).toBeLessThan(1.1);
    expect(CONDUCTOR_OFFSETS).toEqual([-0.95, 0, 0.95]);
    expectGroups(geometry, POLE_ROLES);
  });

  it('stands fence posts and rails as high as the fence', () => {
    const post = boxOf(fencePostGeometry(1.8));
    expect(post.min.y).toBeCloseTo(0, 6);
    expect(post.max.y).toBeCloseTo(1.8, 6);
    expectGroups(fencePostGeometry(1.8), FENCE_ROLES);
    const rails = boxOf(fenceRailsGeometry({ width: 20, depth: 10, height: 1.8 }));
    expect(rails.max.y).toBeLessThanOrEqual(1.8);
    expect(rails.max.x - rails.min.x).toBeCloseTo(20.04, 5);
  });

  it('draws a solar module at its sourced size, glass up', () => {
    const shape = { length: PV_MODULE.length, width: PV_MODULE.width, thickness: PV_MODULE.thickness };
    for (const lean of [false, true]) {
      const geometry = pvModuleGeometry(shape, lean);
      const box = boxOf(geometry);
      expect(box.max.x - box.min.x).toBeCloseTo(shape.width, 6);
      expect(box.max.z - box.min.z).toBeCloseTo(shape.length, 6);
      expect(box.max.y).toBeCloseTo(shape.thickness / 2, 6);
      expect(box.min.y).toBeGreaterThanOrEqual(-shape.thickness / 2 - EPS);
      expectGroups(geometry, PV_ROLES);
    }
    expect(triangles(pvModuleGeometry(shape, true))).toBeLessThan(triangles(pvModuleGeometry(shape)) / 2);
    // 12,000 are drawn at most, as the lean one.
    expect(triangles(pvModuleGeometry(shape, true)) * 12_000).toBeLessThan(400_000);
  });

  it('paints a plain block the colour it is given', () => {
    const geometry = blockGeometry('#ff0000');
    const color = geometry.getAttribute('color');
    expect(color.getX(0)).toBeCloseTo(1, 6);
    expect(color.getY(0)).toBeCloseTo(0, 6);
    const box = boxOf(geometry);
    expect(box.max.x - box.min.x).toBeCloseTo(1, 6);
  });
});

describe('liquidMinerGeometry', () => {
  const rows = MINER_DIMENSION_ROWS.map((row) => ({ id: row.id, width: row.width_mm / 1000, height: row.height_mm / 1000, length: row.length_mm / 1000 }));
  const sizes = [...new Map(rows.map((row) => [`${row.width}|${row.height}|${row.length}`, row] as const)).values()];

  it.each(sizes.map((row) => [row.id, row] as const))('%s stays inside its published width, height and length', (_, row) => {
    const geometry = liquidMinerGeometry(row);
    expectInside(geometry, [-row.width / 2, -row.height / 2, -row.length / 2], [row.width / 2, row.height / 2, row.length / 2]);
    const box = boxOf(geometry);
    // The case is as wide and as high as published; the couplings and the handle carry the length.
    expect(box.max.x - box.min.x).toBeCloseTo(row.width, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(row.height, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(row.length, 6);
    expectGroups(geometry, LIQUID_MINER_ROLES);
  });

  it('stays light enough to draw by the thousand', () => {
    expect(triangles(liquidMinerGeometry(sizes[0]))).toBeLessThan(260);
  });

  // Overlapping collars lie in one plane, and the two colours flicker through each other.
  it.each(sizes.flatMap((row) => (['full', 'lean'] as const).map((detail) => [row.id, detail, row] as const)))('%s (%s): the cold and the warm coupling do not touch', (_, detail, row) => {
    const geometry = liquidMinerGeometry(row, detail);
    const position = geometry.getAttribute('position');
    const color = geometry.getAttribute('color');
    const group = geometry.groups.find((candidate) => LIQUID_MINER_ROLES[candidate.materialIndex!] === 'steel')!;
    const cold: number[] = [];
    const warm: number[] = [];
    for (let i = group.start; i < group.start + group.count; i += 1) {
      const lean = color.getX(i) - color.getZ(i);
      // The steel of the nipple and the handle is grey: neither side.
      if (lean < -0.2) cold.push(position.getX(i));
      if (lean > 0.2) warm.push(position.getX(i));
    }
    expect(cold.length).toBeGreaterThan(0);
    expect(warm.length).toBeGreaterThan(0);
    expect(Math.max(...cold)).toBeLessThan(Math.min(...warm));
  });

  it.each(sizes.map((row) => [row.id, row] as const))('the cheaper %s keeps its published size', (_, row) => {
    const geometry = liquidMinerGeometry(row, 'lean');
    expectInside(geometry, [-row.width / 2, -row.height / 2, -row.length / 2], [row.width / 2, row.height / 2, row.length / 2]);
    const box = boxOf(geometry);
    expect(box.max.x - box.min.x).toBeCloseTo(row.width, 6);
    expect(box.max.y - box.min.y).toBeCloseTo(row.height, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(row.length, 6);
    expectGroups(geometry, LIQUID_MINER_ROLES);
    expect(triangles(geometry)).toBeLessThan(triangles(liquidMinerGeometry(row)) / 4);
  });
});
