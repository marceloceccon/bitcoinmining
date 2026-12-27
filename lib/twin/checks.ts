/**
 * What the to-scale model shows that the engine's numbers alone do not: where
 * equipment does not fit, where the selected cooling falls short, and where a
 * figure the calculators report rests on a simplification. Findings never
 * change a calculator output; they sit next to it.
 */
import type { FarmConfig } from '@/types';
import { formatNumber } from '@/lib/utils';
import { ALLOWANCE, CONTAINER, RACK_42U, minerDimensions, rack42uCapacity, rackBayShape } from './physical';
import type { Finding, SiteLayout } from './types';

const cm = (metres: number) => `${formatNumber(Math.abs(metres) * 100)} cm`;
const mm = (metres: number) => `${formatNumber(metres * 1000)} mm`;
const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** Ratio above which the installed airflow counts as far more than the farm needs */
export const FAN_OVERSIZE_RATIO = 5;

export function siteFindings(config: FarmConfig, layout: Omit<SiteLayout, 'findings'>): Finding[] {
  const findings: Finding[] = [];
  const { flows, totals, housing } = layout;
  const farm = config.miners.filter(({ quantity }) => quantity > 0);
  if (farm.length === 0) return findings;

  // ---- What does not fit
  const overflowing = housing.filter((unit) => unit.overflow > 0);
  if (overflowing.length > 0) {
    const overflow = overflowing.reduce((total, unit) => total + unit.overflow, 0);
    const first = overflowing[0];
    const name = first.grids.find((grid) => grid.overflow)?.minerName ?? farm[0].miner.name;
    findings.push(
      first.kind === 'container'
        ? {
            id: 'container-capacity',
            severity: 'warn',
            title: `${formatNumber(overflow)} miners do not fit their containers`,
            detail: `A 20 ft container holds ${formatNumber(first.physicalCapacity)} × ${name} on two shelf walls with ${mm(ALLOWANCE.minerSideGap)} between units and ${mm(ALLOWANCE.shelfGap)} per shelf. The calculator fills each container with up to ${first.engineCapacity}; the rest are drawn above the roof line.`,
            keys: overflowing.map((unit) => unit.key),
          }
        : {
            id: 'rack-overflow',
            severity: 'warn',
            title: `${formatNumber(overflow)} miners do not fit their rack bays`,
            detail: `A bay is sized for ${first.engineCapacity} of its first model. A bay that mixes models of different sizes runs out of shelf; the rest are drawn above it.`,
            keys: overflowing.map((unit) => unit.key),
          },
    );
  }
  const narrow = housing.filter((unit) => unit.aisle !== null && unit.aisle < ALLOWANCE.minAisle);
  if (narrow.length > 0) {
    const aisle = Math.min(...narrow.map((unit) => unit.aisle ?? 0));
    const longest = narrow[0].grids.reduce((best, grid) => (grid.dims.length > best.dims.length ? grid : best), narrow[0].grids[0]);
    const depth = longest ? `${longest.minerName} is ${mm(longest.dims.length)} deep` : 'The miners are deep';
    findings.push({
      id: 'aisle-width',
      severity: 'warn',
      title: aisle < 0 ? `The two shelf walls overlap by ${cm(aisle)}` : `Only ${cm(aisle)} of walkway inside the containers`,
      detail: `${depth}. Two walls of them in a container ${formatNumber(CONTAINER.innerWidth, 2)} m wide inside leave ${aisle < 0 ? 'no walkway' : `a ${cm(aisle)} walkway`}; the twin treats under ${cm(ALLOWANCE.minAisle)} as unserviceable.`,
      keys: narrow.map((unit) => unit.key),
    });
  }
  const unmounted = layout.fans.filter((fan) => !fan.fits);
  if (unmounted.length > 0) {
    findings.push({
      id: 'fan-fit',
      severity: 'warn',
      title: `${formatNumber(unmounted.length)} of ${formatNumber(totals.fans)} exhaust fans have no wall to mount on`,
      detail: `Each ${unmounted[0].model} frame is ${formatNumber(unmounted[0].size[0], 2)} m square. The walls they exhaust through are full, so the rest are drawn above them.`,
      keys: unmounted.map((fan) => fan.key),
    });
  }

  // ---- Where the selected cooling falls short, or far exceeds the need
  if (flows.airHeatKw > 0 && flows.airCapacityM3h < flows.airRequiredM3h - 0.5) {
    findings.push({
      id: 'airflow-short',
      severity: 'warn',
      title: totals.fans === 0 ? 'No exhaust fans for the air-cooled miners' : `Exhaust fans cover ${formatNumber((flows.airCapacityM3h / flows.airRequiredM3h) * 100)}% of the airflow needed`,
      detail: `The air-cooled miners need ${formatNumber(flows.airRequiredM3h)} m³/h at ${formatNumber(flows.ambientC)} °C; the selected fans move ${formatNumber(flows.airCapacityM3h)} m³/h.`,
      keys: layout.fans.map((fan) => fan.key),
    });
  }
  if (flows.airUtilisation !== null && flows.airRequiredM3h > 0 && flows.airCapacityM3h >= flows.airRequiredM3h * FAN_OVERSIZE_RATIO) {
    findings.push({
      id: 'fan-oversize',
      severity: 'info',
      title: `The exhaust fans move ${formatNumber(flows.airCapacityM3h / flows.airRequiredM3h)}× the air needed`,
      detail: `${formatNumber(totals.fans)} × ${layout.fans[0]?.model ?? 'fan'} is rated ${formatNumber(flows.airCapacityM3h)} m³/h; the farm needs ${formatNumber(flows.airRequiredM3h)} m³/h. The calculator always picks its highest-airflow fan model.`,
      keys: layout.fans.map((fan) => fan.key),
    });
  }
  if (flows.liquidHeatKw > 0 && flows.liquidCapacityKw < flows.liquidHeatKw - 0.05) {
    findings.push({
      id: 'dry-cooler-short',
      severity: 'warn',
      title: totals.dryCoolers === 0 ? 'No dry coolers for the liquid-cooled miners' : `Dry coolers cover ${formatNumber((flows.liquidCapacityKw / flows.liquidHeatKw) * 100)}% of the heat`,
      detail: `The liquid-cooled miners reject ${formatNumber(flows.liquidHeatKw, 1)} kW; the selected dry coolers take ${formatNumber(flows.liquidCapacityKw, 1)} kW at ${formatNumber(flows.ambientC)} °C.`,
      keys: layout.dryCoolers.map((cooler) => cooler.key),
    });
  }

  // ---- Where a reported figure rests on a simplification
  if (layout.infrastructure === 'racks') {
    const first = farm[0].miner;
    const dims = minerDimensions(first);
    const capacity = rack42uCapacity(dims);
    if (capacity < housing[0]?.engineCapacity) {
      const bay = rackBayShape(dims);
      findings.push({
        id: 'rack-42u',
        severity: 'info',
        title: `A 42U rack holds ${formatNumber(capacity)} of these, not ${housing[0].engineCapacity}`,
        detail: `The calculator prices one rack per ${housing[0].engineCapacity} miners. On shelves in a 42U frame (${formatNumber(RACK_42U.usableHeight, 2)} m of rail, ${mm(RACK_42U.opening)} between rails) ${first.name} fits ${formatNumber(capacity)}. The twin draws shelving bays ${formatNumber(bay.length, 1)} m long and ${formatNumber(bay.height, 1)} m high, which do hold ${housing[0].engineCapacity}.`,
        keys: housing.map((unit) => unit.key),
      });
    }
  }
  if (flows.ampsPerLine !== null && layout.transformers.length > 0) {
    findings.push({
      id: 'three-phase-current',
      severity: 'info',
      title: `${formatNumber(flows.ampsPerLine)} A per line on three phases`,
      detail: `The calculator's ${formatNumber(flows.ampsSinglePhase)} A puts the whole farm on one 220 V single-phase circuit. Its ${layout.transformers.length > 1 ? `${layout.transformers.length} × ` : ''}${formatNumber(layout.transformers[0].kva, Number.isInteger(layout.transformers[0].kva) ? 0 : 1)} kVA transformer is three-phase: on a 380/220 V supply each line carries a third of that.`,
      keys: layout.transformers.map((transformer) => transformer.key),
    });
  }
  const immersion = farm.filter(({ miner }) => miner.cooling === 'immersion').map(({ miner }) => miner.name);
  if (immersion.length > 0) {
    findings.push({
      id: 'immersion-tanks',
      severity: 'info',
      title: 'Immersion miners are drawn on shelves',
      detail: `${list(immersion)} run submerged in dielectric fluid. The calculator cools them with dry coolers like hydro units and prices no tanks, so the twin has none to draw.`,
      keys: [],
    });
  }
  const borrowed = farm.filter(({ miner }) => minerDimensions(miner).basis !== 'spec');
  if (borrowed.length > 0) {
    findings.push({
      id: 'dimensions-borrowed',
      severity: 'info',
      title: `${list(borrowed.map(({ miner }) => miner.name))} drawn with borrowed dimensions`,
      detail: borrowed
        .map(({ miner }) => {
          const dims = minerDimensions(miner);
          const from = dims.borrowedFrom ? ` (${dims.borrowedFrom})` : '';
          if (dims.basis === 'reseller') return `${miner.name}: from a third-party listing, not the maker.`;
          if (dims.basis === 'family') return `${miner.name}: from the maker's sheet for a sibling model${from}.`;
          return `${miner.name}: no published size found; uses a reference chassis${from}.`;
        })
        .join(' '),
      keys: [],
    });
  }
  if (layout.solar) {
    const ratio = layout.solar.areaM2 / layout.footprint.areaM2;
    findings.push({
      id: 'solar-area',
      severity: 'info',
      title: ratio >= 1.5 ? `The solar field is ${formatNumber(ratio, 1)}× the size of the farm itself` : `The solar field takes ${formatNumber(layout.solar.areaM2)} m²`,
      detail: `${formatNumber(layout.solar.panels)} panels of 400 W for ${formatNumber(config.solar.coveragePercent)}% coverage, on ${formatNumber(layout.solar.areaM2)} m² at the calculator's 10 m² per kW. The fenced pad is ${formatNumber(layout.footprint.areaM2)} m².`,
      keys: ['solar'],
    });
  }
  const capped: string[] = [];
  if (totals.housingDrawn < totals.housingUnits) capped.push(`${formatNumber(totals.housingDrawn)} of ${formatNumber(totals.housingUnits)} ${layout.infrastructure === 'containers' ? 'containers' : 'rack bays'}`);
  if (totals.minersDrawn < Math.min(totals.miners, housing.reduce((total, unit) => total + unit.miners, 0))) capped.push(`${formatNumber(totals.minersDrawn)} miners in detail`);
  if (totals.fansDrawn < totals.fans) capped.push(`${formatNumber(totals.fansDrawn)} of ${formatNumber(totals.fans)} fans`);
  if (totals.dryCoolersDrawn < totals.dryCoolers) capped.push(`${formatNumber(totals.dryCoolersDrawn)} of ${formatNumber(totals.dryCoolers)} dry coolers`);
  if (layout.solar && layout.solar.panelsDrawn < layout.solar.panels) capped.push(`${formatNumber(layout.solar.panelsDrawn)} of ${formatNumber(layout.solar.panels)} solar panels`);
  if (capped.length > 0) {
    findings.push({
      id: 'draw-cap',
      severity: 'info',
      title: 'A farm this large is drawn in part',
      detail: `The scene shows ${list(capped)}. Every figure still counts the whole farm.`,
      keys: [],
    });
  }
  return [...findings.filter((finding) => finding.severity === 'warn'), ...findings.filter((finding) => finding.severity === 'info')];
}
