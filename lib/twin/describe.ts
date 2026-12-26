/**
 * The 3D scene in words, for people who cannot see it: the same facts the
 * canvas draws, read from the same layout.
 */
import { formatHashRate, formatNumber, formatPower } from '@/lib/utils';
import type { FarmConfig } from '@/types';
import type { FarmReport } from '@/lib/farmReport';
import type { SiteLayout } from './types';

const plural = (count: number, one: string, many = `${one}s`) => `${formatNumber(count)} ${count === 1 ? one : many}`;
const rating = (kva: number) => formatNumber(kva, Number.isInteger(kva) ? 0 : 1);

export function describeSite(config: FarmConfig, report: FarmReport, layout: SiteLayout): string {
  if (layout.empty) return 'Farm in 3D, to scale: an empty pad with the grid connection. Add miners to build the farm.';
  const { totals, flows } = layout;
  const models = config.miners.filter(({ quantity }) => quantity > 0).map(({ miner, quantity }) => `${formatNumber(quantity)} × ${miner.name}`);
  const housing = layout.infrastructure === 'containers'
    ? `${formatNumber(totals.housingUnits)} × 20 ft container${totals.housingUnits === 1 ? '' : 's'}`
    : `${plural(totals.housingUnits, 'rack bay')} in a room outline`;
  const parts = [
    `Farm in 3D, to scale: ${models.join(', ')} in ${housing}, drawing ${formatPower(report.totalPowerKw)} for ${formatHashRate(report.totalHashRateThs)}.`,
  ];
  const transformer = layout.transformers[0];
  parts.push(
    transformer
      ? `Power comes from the grid line through ${totals.transformers > 1 ? `${totals.transformers} × ` : 'a '}${rating(transformer.kva)} kVA ${transformer.phase === 3 ? 'three-phase' : 'single-phase'} ${transformer.mount}-mount transformer.`
      : 'Power comes straight from the grid line to a service panel; a farm this small needs no transformer.',
  );
  const cooling: string[] = [];
  if (totals.fans > 0) cooling.push(`${plural(totals.fans, 'exhaust fan')} moving ${formatNumber(flows.airRequiredM3h)} m³/h of air that leaves at about ${formatNumber(flows.exhaustC)} °C`);
  if (totals.dryCoolers > 0) cooling.push(`${plural(totals.dryCoolers, 'dry cooler')} rejecting ${formatPower(flows.liquidHeatKw)} of heat from the liquid loop`);
  if (cooling.length > 0) parts.push(`Cooling: ${cooling.join('; ')}.`);
  if (layout.solar) parts.push(`A solar field of ${plural(layout.solar.panels, 'panel')} covers ${formatNumber(layout.solar.areaM2)} m² behind the pad.`);
  parts.push(`The fenced pad is about ${formatNumber(layout.footprint.width)} by ${formatNumber(layout.footprint.depth)} m.`);
  if (layout.findings.length > 0) {
    parts.push(`${plural(layout.findings.length, 'note')} from the to-scale model: ${layout.findings.map((finding) => finding.title).join('; ')}.`);
  }
  return parts.join(' ');
}
