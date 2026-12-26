import { describe, it, expect } from 'vitest';
import { computeFarmReport } from '@/lib/farmReport';
import { generateForecast } from '@/lib/forecasting';
import { DEFAULT_FORECAST_PARAMS } from '@/lib/forecastStore';
import { FALLBACK_MARKET } from '@/lib/networkData';
import { buildPresetConfig, getPreset } from '@/lib/presets';
import { fitView, padBounds, turnHalf } from '@/lib/twin/camera';
import { heroView } from '@/lib/twin/capability';
import { layoutSite } from '@/lib/twin/layout';
import { daylight, dayOfYear, equationOfTime, midMonthDay, solarClock, solarDeclination, sunDirection, sunPosition } from '@/lib/twin/sun';
import { spreadLabels } from '@/lib/twin/labels';
import { buildTimeline, clockHorizon, horizonThroughHalving } from '@/lib/twin/timeline';
import type { SiteBounds, V3 } from '@/lib/twin/types';

const EQUINOX = 80; // 21 March
const JUNE_SOLSTICE = 172;
const DECEMBER_SOLSTICE = 355;

describe('sun', () => {
  it('tilts 23.44 degrees at the solstices and crosses zero at the equinox', () => {
    expect(solarDeclination(JUNE_SOLSTICE)).toBeCloseTo(23.44, 1);
    expect(solarDeclination(DECEMBER_SOLSTICE)).toBeCloseTo(-23.44, 1);
    expect(Math.abs(solarDeclination(EQUINOX))).toBeLessThan(0.5);
  });

  it('stands at 90 minus the latitude at equinox noon', () => {
    expect(sunPosition(0, EQUINOX, 12).elevation).toBeGreaterThan(89.5);
    expect(sunPosition(40, EQUINOX, 12).elevation).toBeCloseTo(50, 0);
    expect(sunPosition(-23.5, EQUINOX, 12).elevation).toBeCloseTo(66.5, 0);
  });

  it('is due south at noon north of the tropics and due north south of them', () => {
    expect(sunPosition(40, JUNE_SOLSTICE, 12).azimuth).toBeCloseTo(180, 3);
    const south = sunPosition(-30, JUNE_SOLSTICE, 12).azimuth;
    expect(Math.min(south, 360 - south)).toBeCloseTo(0, 3);
    expect(sunDirection(sunPosition(40, EQUINOX, 12))[2]).toBeGreaterThan(0);
    expect(sunDirection(sunPosition(-30, EQUINOX, 12))[2]).toBeLessThan(0);
  });

  it('rises in the east, sets in the west, and is below the horizon at night', () => {
    const morning = sunPosition(40, EQUINOX, 8);
    const evening = sunPosition(40, EQUINOX, 16);
    expect(morning.azimuth).toBeGreaterThan(90);
    expect(morning.azimuth).toBeLessThan(180);
    expect(evening.azimuth).toBeGreaterThan(180);
    expect(evening.azimuth).toBeLessThan(270);
    expect(sunDirection(morning)[0]).toBeGreaterThan(0);
    expect(sunDirection(evening)[0]).toBeLessThan(0);
    expect(sunPosition(40, EQUINOX, 0).elevation).toBeLessThan(-40);
  });

  it('returns a unit vector', () => {
    for (const hour of [3, 9, 12, 17, 22]) {
      const [x, y, z] = sunDirection(sunPosition(-23.5, 200, hour));
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    }
  });

  it('gives twelve hours of daylight at the equinox and none in the polar night', () => {
    const day = daylight(40, EQUINOX)!;
    expect(day.sunrise).toBeCloseTo(6, 0);
    expect(day.sunset).toBeCloseTo(18, 0);
    expect(sunPosition(40, EQUINOX, day.sunrise).elevation).toBeCloseTo(0, 0);
    expect(daylight(80, DECEMBER_SOLSTICE)).toBeNull();
    expect(daylight(40, JUNE_SOLSTICE)!.sunset - daylight(40, JUNE_SOLSTICE)!.sunrise).toBeGreaterThan(14.5);
  });

  it('keeps the equation of time within its known range', () => {
    for (let day = 1; day <= 365; day += 7) expect(Math.abs(equationOfTime(day))).toBeLessThan(17);
    expect(equationOfTime(45)).toBeLessThan(-13); // mid February
    expect(equationOfTime(307)).toBeGreaterThan(15); // early November
  });

  it('reads the solar clock from an instant and a longitude', () => {
    const noonUtc = new Date(Date.UTC(2026, 2, 21, 12, 0, 0));
    expect(dayOfYear(noonUtc)).toBe(EQUINOX);
    expect(solarClock(noonUtc, 0).solarHour).toBeCloseTo(12 + equationOfTime(EQUINOX) / 60, 6);
    expect(solarClock(new Date(Date.UTC(2026, 2, 21, 6, 0, 0)), 90).solarHour).toBeCloseTo(12 + equationOfTime(EQUINOX, 6) / 60, 6);
    // Late evening UTC is already the next solar day far to the east.
    expect(solarClock(new Date(Date.UTC(2026, 2, 21, 23, 0, 0)), 150)).toMatchObject({ dayOfYear: EQUINOX + 1 });
    expect(solarClock(new Date(Date.UTC(2026, 0, 1, 1, 0, 0)), -120)).toMatchObject({ dayOfYear: 365 });
    expect(midMonthDay(0)).toBe(15);
    expect(midMonthDay(11)).toBe(349);
  });
});

describe('camera', () => {
  const bounds: SiteBounds = { min: [-12, 0, -5], max: [14, 9, 6] };

  function project(point: V3, view: { position: V3; target: V3 }) {
    const forward = [view.target[0] - view.position[0], view.target[1] - view.position[1], view.target[2] - view.position[2]];
    const length = Math.hypot(forward[0], forward[1], forward[2]);
    const f = forward.map((v) => v / length);
    const rightRaw = [f[2] * 0 - f[1] * 0 + -f[2], 0, f[0]]; // forward × up(0,1,0), written out
    const rl = Math.hypot(rightRaw[0], rightRaw[2]);
    const r = [rightRaw[0] / rl, 0, rightRaw[2] / rl];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const d = [point[0] - view.position[0], point[1] - view.position[1], point[2] - view.position[2]];
    const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    return { x: (d[0] * r[0] + d[2] * r[2]) / depth, y: (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / depth, depth };
  }

  it.each([
    [{ azimuth: 35, elevation: 28 }, 2],
    [{ azimuth: -60, elevation: 12 }, 1.2],
    [{ azimuth: 0, elevation: 89 }, 0.6],
    [{ azimuth: 150, elevation: 40 }, 3.2],
  ])('frames every corner of the box at %o, aspect %d', (angle, aspect) => {
    const fov = 32;
    const view = fitView(bounds, aspect, fov, angle, 1);
    const tanV = Math.tan((fov * Math.PI) / 360);
    let widest = 0;
    for (const x of [bounds.min[0], bounds.max[0]]) {
      for (const y of [bounds.min[1], bounds.max[1]]) {
        for (const z of [bounds.min[2], bounds.max[2]]) {
          const p = project([x, y, z], view);
          expect(p.depth).toBeGreaterThan(0);
          expect(Math.abs(p.y)).toBeLessThanOrEqual(tanV + 1e-6);
          expect(Math.abs(p.x)).toBeLessThanOrEqual(tanV * aspect + 1e-6);
          widest = Math.max(widest, Math.abs(p.y) / tanV, Math.abs(p.x) / (tanV * aspect));
        }
      }
    }
    // Tight: some corner touches the edge of the view.
    expect(widest).toBeGreaterThan(0.98);
  });

  it('looks at the middle of the box and stands on the side asked for', () => {
    const view = fitView(bounds, 2, 32, { azimuth: 0, elevation: 30 });
    expect(view.target).toEqual([1, 4.5, 0.5]);
    expect(view.position[2]).toBeGreaterThan(bounds.max[2]);
    expect(view.position[0]).toBeCloseTo(1, 9);
    expect(fitView(bounds, 2, 32, { azimuth: 90, elevation: 30 }).position[0]).toBeGreaterThan(bounds.max[0]);
  });

  it('pads and turns', () => {
    expect(padBounds(bounds, 2)).toEqual({ min: [-14, 0, -7], max: [16, 9, 8] });
    expect(turnHalf([1, 2, 3])).toEqual([-1, 2, -3]);
  });
});

describe('timeline', () => {
  const config = buildPresetConfig(getPreset('small-farm'));
  const now = new Date(Date.UTC(2026, 11, 26));
  const report = computeFarmReport(config, FALLBACK_MARKET);
  const halving = generateForecast(config, DEFAULT_FORECAST_PARAMS, FALLBACK_MARKET, now).assumptions.nextHalving;
  const months = horizonThroughHalving(halving.estimatedDate, now);
  const forecast = generateForecast(config, { ...DEFAULT_FORECAST_PARAMS, months }, FALLBACK_MARKET, now);
  const timeline = buildTimeline(forecast);

  it('has one frame per forecast month, in order, with readable labels', () => {
    expect(timeline.frames).toHaveLength(months);
    expect(timeline.frames.map((frame) => frame.month)).toEqual(forecast.periods.map((period) => period.month));
    expect(timeline.frames[0].label).toMatch(/^[A-Z][a-z]{2} 20\d\d$/);
    expect(timeline.totalCapex).toBe(report.metrics.totalCapex);
  });

  it('marks the one month the subsidy drops, inside a horizon chosen to reach it', () => {
    expect(timeline.halvingIndex).not.toBeNull();
    const index = timeline.halvingIndex!;
    expect(timeline.frames.filter((frame) => frame.halving)).toHaveLength(1);
    expect(timeline.frames[index].blockReward).toBeLessThan(timeline.frames[index - 1].blockReward);
    expect(timeline.frames[timeline.frames.length - 1].blockReward).toBeCloseTo(timeline.frames[0].blockReward / 2, 6);
    expect(new Date(halving.estimatedDate).getTime()).toBeLessThan(timeline.frames[timeline.frames.length - 1].date.getTime());
  });

  it('agrees with the forecast on payback and on the running position', () => {
    const last = timeline.frames[timeline.frames.length - 1];
    const margin = forecast.periods.reduce((total, period) => total + period.miningRevenueUsd - period.opexUsd, 0);
    expect(last.netPositionUsd).toBeCloseTo(margin - forecast.totalCapex, 4);
    if (forecast.summary.paybackMonths === null) expect(timeline.paybackIndex).toBeNull();
    else expect(timeline.frames[timeline.paybackIndex!].month).toBe(forecast.summary.paybackMonths);
    expect(timeline.marginScale).toBeGreaterThan(0);
    expect(timeline.firstBtcMined).toBe(forecast.periods[0].btcMined);
  });

  it('picks the shortest horizon that runs a year past the halving', () => {
    const from = new Date(Date.UTC(2026, 0, 1));
    expect(horizonThroughHalving('2026-06-01T00:00:00Z', from)).toBe(24);
    expect(horizonThroughHalving('2028-04-15T00:00:00Z', from)).toBe(48);
    expect(horizonThroughHalving('2040-01-01T00:00:00Z', from)).toBe(72);
  });

  it('plays the horizon set in Projections, lengthened only to reach the halving', () => {
    const from = new Date(Date.UTC(2026, 0, 1));
    const date = '2028-04-15T00:00:00Z';
    expect(clockHorizon({ months: 12, btcPriceModel: 'flat' }, date, from)).toBe(48);
    expect(clockHorizon({ months: 72, btcPriceModel: 'growth' }, date, from)).toBe(72);
    expect(clockHorizon({ months: 12, btcPriceModel: 'target' }, date, from)).toBe(12);
    expect(clockHorizon({ months: 24, btcPriceModel: 'flat' }, undefined, from)).toBe(24);
  });

  it('a longer horizon leaves the earlier months as they were, except with a target price', () => {
    const run = (model: 'flat' | 'growth' | 'target', span: 12 | 48) =>
      generateForecast(config, { ...DEFAULT_FORECAST_PARAMS, btcPriceModel: model, annualGrowthPercent: 20, finalBtcPrice: 250_000, months: span }, FALLBACK_MARKET, now).periods;
    for (const model of ['flat', 'growth'] as const) expect(run(model, 48).slice(0, 12)).toEqual(run(model, 12));
    expect(run('target', 48)[11].btcPrice).not.toBeCloseTo(run('target', 12)[11].btcPrice, 0);
  });

  it('handles an empty forecast', () => {
    expect(buildTimeline({ ...forecast, periods: [] })).toMatchObject({ frames: [], halvingIndex: null, paybackIndex: null, firstBtcMined: 0 });
  });
});

describe('heroView', () => {
  const base = { support: 'hardware' as const, reducedMotion: false, wideViewport: true, saveData: false, choice: null };

  it('upgrades to 3D on its own only on a real GPU, a wide screen, with motion and data allowed', () => {
    expect(heroView(base)).toEqual({ show3d: true, canSwitch: true, still: false });
    expect(heroView({ ...base, support: 'software' }).show3d).toBe(false);
    expect(heroView({ ...base, wideViewport: false }).show3d).toBe(false);
    expect(heroView({ ...base, saveData: true }).show3d).toBe(false);
    expect(heroView({ ...base, reducedMotion: true })).toEqual({ show3d: false, canSwitch: true, still: true });
  });

  it('follows an explicit choice either way, and offers none without WebGL', () => {
    expect(heroView({ ...base, support: 'software', choice: '3d' }).show3d).toBe(true);
    expect(heroView({ ...base, choice: 'schematic' }).show3d).toBe(false);
    expect(heroView({ ...base, reducedMotion: true, choice: '3d' })).toEqual({ show3d: true, canSwitch: true, still: true });
    expect(heroView({ ...base, support: 'none', choice: '3d' })).toEqual({ show3d: false, canSwitch: false, still: false });
  });
});

describe('labels', () => {
  const box = (x: number, y: number, visible = true) => ({ x, y, width: 100, height: 20, visible });
  const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 100 && Math.abs(a.y - b.y) < 20;

  it('leaves labels that are clear of each other where they are', () => {
    expect(spreadLabels([box(0, 0), box(200, 0), box(0, 40)])).toEqual([0, 0, 0]);
  });

  it('slides a later label the short way out and keeps the first in place', () => {
    expect(spreadLabels([box(0, 0), box(30, 6)], 4)).toEqual([0, 18]);
    expect(spreadLabels([box(0, 0), box(30, -6)], 4)).toEqual([0, -18]);
  });

  it('ends with no two visible labels overlapping, even in a pile', () => {
    const boxes = [box(0, 0), box(10, 4), box(20, -3), box(-15, 9), box(5, 1), box(300, 0)];
    const offsets = spreadLabels(boxes);
    const placed = boxes.map((item, index) => ({ x: item.x, y: item.y + offsets[index] }));
    for (let a = 0; a < placed.length; a += 1) for (let b = a + 1; b < placed.length; b += 1) expect(overlaps(placed[a], placed[b])).toBe(false);
    expect(offsets[5]).toBe(0);
  });

  it('gives hidden labels no room', () => {
    expect(spreadLabels([box(0, 0, false), box(0, 0)])).toEqual([0, 0]);
  });
});
