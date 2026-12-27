/**
 * Engineering quantities the twin animates and colours by. Every figure is the
 * engine's own or follows from one by a named formula; nothing here changes
 * what the calculators report.
 */
import type { AirFanModel, DryCoolerModel, FarmConfig } from '@/types';
import type { FarmReport } from '@/lib/farmReport';
import { coolingHeatLoadKw } from '@/lib/cooling';
import { autoSelectTransformer } from '@/lib/transformerData';
import { coolingClass, minerDimensions } from './physical';
import type { SiteFlows } from './types';

/** The engine's single-phase voltage (lib/calculations.ts) */
export const ENGINE_VOLTAGE = 220;

/** Heat one m³/h of water carries per kelvin, kW: 997 kg/m³ × 4.18 kJ/kg·K ÷ 3600 s */
export const WATER_KW_PER_M3H_K = (997 * 4.18) / 3600;

/** Air temperature rise the engine sizes airflow for (lib/cooling.ts): 15 K at 35 °C, never under 5 K. */
export function airDeltaT(maxTempC: number): number {
  return Math.max(5, 50 - maxTempC);
}

/** Heat one m³/h of air carries per kelvin, kW, at the engine's air density and heat capacity (lib/cooling.ts) */
export const AIR_KW_PER_M3H_K = (1.2 * 1.005) / 3600;

/** Mean air speed through a fan's blade disc, m/s. */
export function faceVelocity(airflowM3h: number, diameterM: number): number {
  if (diameterM <= 0) return 0;
  return airflowM3h / 3600 / (Math.PI * (diameterM / 2) ** 2);
}

/** Temperature rise of water carrying `heatKw` at `flowM3h`, K. */
export function coolantDeltaT(heatKw: number, flowM3h: number): number {
  return flowM3h > 0 ? heatKw / (WATER_KW_PER_M3H_K * flowM3h) : 0;
}

/** Coolant the farm's liquid-cooled miners ask for, m³/h [min, max]; null when any model's flow is unpublished. */
export function coolantDemandM3h(config: Pick<FarmConfig, 'miners'>): readonly [number, number] | null {
  let min = 0;
  let max = 0;
  let any = false;
  for (const { miner, quantity } of config.miners) {
    if (quantity <= 0 || coolingClass(miner) !== 'liquid') continue;
    const flow = minerDimensions(miner).coolantLpm;
    if (!flow) return null;
    any = true;
    min += (flow[0] * quantity * 60) / 1000;
    max += (flow[1] * quantity * 60) / 1000;
  }
  return any ? [min, max] : null;
}

export interface CoolingHardware {
  fans: AirFanModel[];
  dryCoolers: DryCoolerModel[];
}

export function siteFlows(config: FarmConfig, report: FarmReport, hardware: CoolingHardware): SiteFlows {
  const ambientC = report.climate.maxTempC;
  const deltaT = airDeltaT(ambientC);
  const airHeatKw = coolingHeatLoadKw(config, 'air');
  const liquidHeatKw = coolingHeatLoadKw(config, 'hydro');
  const airCapacityM3h = hardware.fans.reduce((total, fan) => total + fan.airflow_m3h, 0);
  const airRequiredM3h = report.ventilation.m3h;
  const perFan = hardware.fans.length > 0 ? airRequiredM3h / hardware.fans.length : 0;
  const meanDiameter = hardware.fans.length > 0
    ? hardware.fans.reduce((total, fan) => total + fan.diameter_mm, 0) / hardware.fans.length / 1000
    : 0;
  const liquidCapacityKw = report.effectiveDryCoolerCapacityKw;
  const coolant = liquidHeatKw > 0 ? coolantDemandM3h(config) : null;
  const coolerAirM3h = hardware.dryCoolers.reduce((total, cooler) => total + cooler.air_flow_m3h, 0);
  const transformer = autoSelectTransformer(report.metrics.transformerKva);
  const amps = report.metrics.electricalCurrentAmps;
  return {
    ambientC,
    airDeltaT: deltaT,
    exhaustC: ambientC + deltaT,
    airHeatKw,
    airRequiredM3h,
    airCapacityM3h,
    airUtilisation: airCapacityM3h > 0 ? airRequiredM3h / airCapacityM3h : null,
    fanFaceVelocity: hardware.fans.length > 0 ? faceVelocity(perFan, meanDiameter) : null,
    liquidHeatKw,
    liquidCapacityKw,
    liquidUtilisation: liquidCapacityKw > 0 ? liquidHeatKw / liquidCapacityKw : null,
    derating: report.dryCoolerDeratingFactor,
    coolantM3h: coolant,
    coolantDeltaT: coolant ? [coolantDeltaT(liquidHeatKw, coolant[1]), coolantDeltaT(liquidHeatKw, coolant[0])] : null,
    ratedCoolantDeltaT: hardware.dryCoolers.length > 0 ? coolantDeltaT(hardware.dryCoolers[0].kw_capacity_35c, hardware.dryCoolers[0].water_flow_m3h) : null,
    coolerAirDeltaT: coolerAirM3h > 0 ? liquidHeatKw / (AIR_KW_PER_M3H_K * coolerAirM3h) : null,
    powerKw: report.totalPowerKw,
    kva: report.metrics.transformerKva,
    transformerLoad: transformer ? report.metrics.transformerKva / (transformer.model.kva_rating * transformer.quantity) : null,
    ampsSinglePhase: amps,
    ampsPerLine: report.metrics.electricalPhases === 3 ? report.metrics.lineCurrentAmps : null,
  };
}
