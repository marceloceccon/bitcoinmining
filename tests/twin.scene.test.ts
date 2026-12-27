import { describe, it, expect } from 'vitest';
import { computeFarmReport } from '@/lib/farmReport';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset, type PresetId } from '@/lib/presets';
import { layoutSite } from '@/lib/twin/layout';
import { buildSceneModel, particleShares, type EmitterKind, type SceneModel } from '@/lib/twin/scene';
import { thermalPalette, thermalRange, thermalStreams, thermalColor, DAYLIGHT_PALETTE, THERMAL_NEUTRAL, modePalette } from '@/components/twin/palette';
import { atmosphere } from '@/components/twin/atmosphere';
import { CAMERA_PRESETS, minersBox, padFrame, presetView } from '@/lib/twin/camera';
import { CONTAINER_FLOOR } from '@/lib/twin/physical';
import { sunDirection, sunPosition } from '@/lib/twin/sun';
import { turnHalf } from '@/lib/twin/camera';

const layoutOf = (id: PresetId) => {
  const config = buildPresetConfig(getPreset(id));
  return layoutSite(config, computeFarmReport(config, FALLBACK_MARKET));
};
const sceneOf = (id: PresetId) => buildSceneModel(layoutOf(id));
const kinds = (scene: SceneModel) => [...new Set(scene.emitters.map((emitter) => emitter.kind))].sort();
const count = (scene: SceneModel, kind: EmitterKind) => scene.emitters.filter((emitter) => emitter.kind === kind).length;
const particles = (scene: SceneModel, kind: EmitterKind, budget = 3000) => {
  const shares = particleShares(scene.emitters, budget);
  return scene.emitters.reduce((total, emitter, index) => total + (emitter.kind === kind ? shares[index] : 0), 0);
};

describe('scene model: what the renderer draws', () => {
  it('Small Farm: two wall fans, air in at both ends, air out through the fans, no liquid loop', () => {
    const layout = layoutOf('small-farm');
    const scene = buildSceneModel(layout);
    expect(scene.rotors).toHaveLength(2);
    expect(scene.rotors.every((rotor) => !rotor.flat && !rotor.warn)).toBe(true);
    expect(count(scene, 'intake')).toBe(2);
    expect(count(scene, 'exhaust')).toBe(2);
    expect(kinds(scene)).toEqual(['coin', 'exhaust', 'intake', 'power']);
    expect(scene.boxes.shell).toHaveLength(1);
    expect(scene.labels.map((label) => label.key)).toEqual(['grid', 'transformer', 'housing', 'fans']);
  });

  it('a fan turns in proportion to the air it carries against its rating', () => {
    const layout = layoutOf('small-farm');
    const [fan] = layout.fans;
    const [rotor] = buildSceneModel(layout).rotors;
    expect(rotor.revPerSec).toBeCloseTo(0.5 + 1.5 * (fan.airflowM3h / fan.ratedM3h), 6);
    expect(rotor.diameter).toBe(fan.diameter);
  });

  it('Industrial: every dry-cooler fan is drawn, heat leaves as plumes, and pipes carry pulses both ways', () => {
    const layout = layoutOf('industrial');
    const scene = buildSceneModel(layout);
    expect(scene.rotors).toHaveLength(layout.dryCoolers.reduce((total, cooler) => total + cooler.fanCount, 0));
    expect(scene.rotors.every((rotor) => rotor.flat)).toBe(true);
    expect(count(scene, 'plume')).toBe(layout.dryCoolers.length);
    expect(count(scene, 'exhaust')).toBe(0);
    expect(count(scene, 'supply')).toBe(count(scene, 'return'));
    expect(count(scene, 'supply')).toBeGreaterThan(0);
  });

  it('a fan moving a sliver of its rated air gets a wisp, not a jet', () => {
    const home = sceneOf('home');
    const farm = sceneOf('small-farm');
    const [jet] = home.emitters.filter((emitter) => emitter.kind === 'exhaust');
    expect(jet.density).toBeCloseTo(0.04, 6);
    expect(particles(home, 'exhaust')).toBeLessThan(particles(farm, 'exhaust') * 0.1);
  });

  it('pulses on the incoming line follow the sagging conductor, towards the site', () => {
    const layout = layoutOf('small-farm');
    const scene = buildSceneModel(layout);
    const poleTop = layout.gridPoles[0].size[1] - 0.4;
    const onLine = scene.emitters.filter((emitter) => emitter.kind === 'power' && emitter.origin[0] < layout.gridPoles[0].center[0] - 0.01);
    expect(onLine.length).toBeGreaterThan(10);
    expect(Math.min(...onLine.map((emitter) => emitter.origin[1]))).toBeLessThan(poleTop - 0.5);
    expect(onLine.every((emitter) => emitter.travel[0] > 0)).toBe(true);
  });

  it('the particle budget is shared by kind and roughly kept', () => {
    const scene = sceneOf('small-farm');
    const shares = particleShares(scene.emitters, 3000);
    const total = shares.reduce((sum, share) => sum + share, 0);
    // Both exhaust fans run at 68% of their rating, so the air kinds are thinned to match.
    expect(total).toBeGreaterThan(1800);
    expect(total).toBeLessThan(3100);
    expect(shares.every((share) => share >= 1)).toBe(true);
    expect(particleShares([], 3000)).toEqual([]);
  });

  it('an empty farm draws the pad and the line, and nothing that flows', () => {
    const config = { ...buildPresetConfig(getPreset('home')), miners: [] };
    const layout = layoutSite(config, computeFarmReport(config, FALLBACK_MARKET));
    const scene = buildSceneModel(layout);
    expect(layout.empty).toBe(true);
    expect(scene.rotors).toHaveLength(0);
    expect(scene.emitters.filter((emitter) => emitter.kind !== 'power')).toHaveLength(0);
  });
});

describe('thermal view: only engine temperatures are on the ramp', () => {
  it('air-cooled miners sit between the design ambient and the exhaust temperature', () => {
    const { flows } = layoutOf('small-farm');
    const streams = thermalStreams(flows);
    expect(streams.intake).toBe(flows.ambientC);
    expect(streams.exhaust).toBe(flows.ambientC + flows.airDeltaT);
    expect(streams.airMiner).toBe(flows.ambientC + flows.airDeltaT / 2);
  });

  it('liquid-cooled miners are coloured by their coolant, not by an air temperature', () => {
    const { flows } = layoutOf('industrial');
    const streams = thermalStreams(flows);
    const rise = flows.coolantDeltaT?.[1] ?? 0;
    expect(rise).toBeGreaterThan(5);
    expect(streams.ret - streams.supply).toBeCloseTo(rise, 6);
    expect(streams.liquidMiner).toBeCloseTo(flows.ambientC + rise / 2, 6);
    const palette = thermalPalette(flows, DAYLIGHT_PALETTE);
    const { min, max } = thermalRange(flows);
    expect(palette.minerLiquidFace).toBe(thermalColor((streams.ret - min) / (max - min)));
    expect(palette.minerLiquid).not.toBe(palette.miner);
  });

  it('parts the model gives no temperature are grey, off the ramp', () => {
    const palette = thermalPalette(layoutOf('small-farm').flows, DAYLIGHT_PALETTE);
    const grey: string[] = Object.values(THERMAL_NEUTRAL);
    for (const part of ['pad', 'shell', 'floor', 'transformer', 'cabinet', 'concrete', 'steel', 'pv', 'figure', 'fence', 'pole'] as const) {
      expect(grey, part).toContain(palette[part]);
    }
  });

  it('the other views keep the base colours for their subject', () => {
    const { flows } = layoutOf('small-farm');
    expect(modePalette('site', DAYLIGHT_PALETTE, flows)).toBe(DAYLIGHT_PALETTE);
    expect(modePalette('power', DAYLIGHT_PALETTE, flows).transformer).toBe(DAYLIGHT_PALETTE.transformer);
    expect(modePalette('airflow', DAYLIGHT_PALETTE, flows).transformer).not.toBe(DAYLIGHT_PALETTE.transformer);
    expect(modePalette('airflow', DAYLIGHT_PALETTE, flows).particleOpacity).toBe(1);
  });
});

describe('named camera positions', () => {
  const distance = (view: { position: readonly number[]; target: readonly number[] }) => Math.hypot(view.position[0] - view.target[0], view.position[1] - view.target[1], view.position[2] - view.target[2]);

  it('every position stands above ground and looks at the site', () => {
    for (const id of ['small-farm', 'industrial', 'garage', 'home'] as const) {
      const layout = layoutOf(id);
      const frame = padFrame(layout);
      for (const { id: preset } of CAMERA_PRESETS) {
        const view = presetView(layout, preset, 16 / 9, 32);
        expect(view.position[1], `${id} ${preset}`).toBeGreaterThan(0.5);
        expect(view.target[0], `${id} ${preset}`).toBeGreaterThan(frame.min[0] - 1);
        expect(view.target[0], `${id} ${preset}`).toBeLessThan(frame.max[0] + 1);
        expect(Number.isFinite(distance(view))).toBe(true);
      }
    }
  });

  it('stands back and lifts the site when panels cover part of the screen', () => {
    const layout = layoutOf('small-farm');
    const open = presetView(layout, 'overview', 16 / 9, 32);
    const covered = presetView(layout, 'overview', 16 / 9, 32, { sides: 0.36, bottom: 0.2 });
    expect(distance(covered)).toBeCloseTo(distance(open) / (1 - 0.36), 3);
    expect(covered.target[1]).toBeLessThan(open.target[1]);
  });

  it('"inside" stands in the service aisle of the first container at eye height', () => {
    const layout = layoutOf('small-farm');
    const [unit] = layout.housing;
    const view = presetView(layout, 'inside', 16 / 9, 32);
    expect(Math.abs(view.position[0] - unit.center[0])).toBeLessThan(unit.size[0] / 2);
    expect(view.position[1]).toBeCloseTo(CONTAINER_FLOOR + 1.6, 6);
    // In the walkway, clear of both shelf walls, looking at the front one
    expect(unit.aisle).toBeGreaterThan(0.6);
    expect(Math.abs(view.position[2] - unit.center[2])).toBeLessThan(unit.aisle! / 2 - 0.1);
    expect(view.target[2]).toBeCloseTo(unit.center[2] + unit.aisle! / 2, 6);
    expect(Math.abs(view.target[0] - unit.center[0])).toBeLessThan(unit.size[0] / 2);
  });

  it('"inside" on a rack farm looks at the miners that are there, from the cold side', () => {
    for (const id of ['home', 'garage'] as const) {
      const layout = layoutOf(id);
      const [unit] = layout.housing;
      const box = minersBox(unit)!;
      const view = presetView(layout, 'inside', 16 / 9, 32, { sides: 0.36, bottom: 0.2 });
      // A bay holds dozens, so its few miners sit at one end of the lowest shelf: the view is centred on them, not on the bay
      for (const axis of [0, 2]) {
        expect(view.target[axis]).toBeGreaterThanOrEqual(box.min[axis]);
        expect(view.target[axis]).toBeLessThanOrEqual(box.max[axis]);
      }
      const back = [view.position[0] - view.target[0], view.position[2] - view.target[2]];
      expect(back[0] * unit.exhaust[0] + back[1] * unit.exhaust[1]).toBeLessThan(0);
      expect(view.position[1]).toBeGreaterThan(0.5);
    }
    // One miner is framed closer than ten
    const reach = (id: 'home' | 'garage') => {
      const view = presetView(layoutOf(id), 'inside', 16 / 9, 32);
      return Math.hypot(view.position[0] - view.target[0], view.position[1] - view.target[1], view.position[2] - view.target[2]);
    };
    expect(reach('home')).toBeLessThan(reach('garage'));
  });

  it('"heat" frames the dry coolers when there are any', () => {
    const layout = layoutOf('industrial');
    const view = presetView(layout, 'heat', 16 / 9, 32);
    const xs = layout.dryCoolers.map((cooler) => cooler.center[0]);
    expect(view.target[0]).toBeGreaterThan(Math.min(...xs) - 2);
    expect(view.target[0]).toBeLessThan(Math.max(...xs) + 2);
  });
});

describe('sun over the site', () => {
  it('stands in front of the site at noon in both hemispheres (its front faces the equator)', () => {
    // Day 80 is the March equinox. Compass z points south; the scene turns a southern site half round.
    const north = sunDirection(sunPosition(40, 80, 12));
    const south = turnHalf(sunDirection(sunPosition(-35, 80, 12)));
    expect(north[2]).toBeGreaterThan(0.6);
    expect(south[2]).toBeGreaterThan(0.5);
    expect(north[1]).toBeGreaterThan(0.7);
    expect(south[1]).toBeGreaterThan(0.7);
  });

  it('lights day, dusk and night differently', () => {
    const noon = atmosphere(60);
    const dusk = atmosphere(2);
    const night = atmosphere(-20);
    expect(noon.day).toBe(1);
    expect(night.day).toBe(0);
    expect(dusk.day).toBeGreaterThan(0);
    expect(dusk.day).toBeLessThan(1);
    expect(noon.sunIntensity).toBeGreaterThan(dusk.sunIntensity);
    expect(night.sunIntensity).toBe(0);
    expect(night.moonIntensity).toBeGreaterThan(0);
    expect(noon.moonIntensity).toBe(0);
    expect(dusk.sunColor).not.toBe(noon.sunColor);
  });
});
