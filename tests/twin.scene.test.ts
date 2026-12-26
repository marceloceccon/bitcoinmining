import { describe, it, expect } from 'vitest';
import { computeFarmReport } from '@/lib/farmReport';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset, type PresetId } from '@/lib/presets';
import { layoutSite } from '@/lib/twin/layout';
import { buildSceneModel, particleShares, type EmitterKind, type SceneModel } from '@/lib/twin/scene';
import { thermalPalette, thermalRange, thermalStreams, thermalColor, DAYLIGHT_PALETTE, THERMAL_NEUTRAL, modePalette } from '@/components/twin/palette';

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
