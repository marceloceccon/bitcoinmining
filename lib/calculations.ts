import type { FarmConfig, FarmMetrics, LocationData } from '@/types';
import { DRY_COOLERS, AIR_FANS } from '@/lib/catalog';
import {
  DEFAULT_CLIMATE,
  airFanUnitCostUsd,
  coolingHeatLoadKw,
  dryCoolerDeratingFactor,
  dryCoolerUnitCostUsd,
  requiredAirflowM3h,
} from '@/lib/cooling';
import { autoSelectTransformer } from '@/lib/transformerData';
import { rackUnits } from '@/lib/racking';

// Constants
/** Average Gregorian month (365.25 / 12). Revenue and electricity use the same month. */
export const DAYS_PER_MONTH = 30.4375;
const HOURS_PER_MONTH = DAYS_PER_MONTH * 24; // 730.5
const WATTS_TO_BTU = 3.412; // BTU/h per Watt
/** Volts between a line and neutral: what a miner's power supply is fed */
export const PHASE_VOLTAGE = 220;
/** Volts between two lines of the three-phase supply that gives 220 V to neutral (220 × √3 = 381, sold as 380) */
export const LINE_VOLTAGE = 380;
const SOLAR_PANEL_WATTS = 400;
/**
 * Share of its rated power a solar field delivers averaged over the year, when
 * the config does not say. Between the 17.4 % IRENA reports for utility-scale
 * plants commissioned worldwide in 2024 and the 24 % of the United States
 * fleet (LBNL, Utility-Scale Solar). Sources in ARCHITECTURE.md section 5.
 */
export const DEFAULT_SOLAR_CAPACITY_FACTOR_PERCENT = 20;
const SOLAR_CAPACITY_FACTOR_RANGE = [5, 40] as const;
const SQM_PER_KW_INSTALLED = 10; // ground-mounted solar with inter-row spacing
const SQM_TO_SQFT = 10.7639;

/**
 * Returns the user-selected location or a temperate fallback.
 */
export function getEffectiveClimate(config: FarmConfig): LocationData {
  return config.temperature?.location ?? DEFAULT_CLIMATE;
}

// Infrastructure constants
/** Cost of one rack unit: a 2.4 m bay of long-span steel shelving. How many miners it holds depends on their size (lib/racking.ts). */
export const RACK_COST_USD = 700;
export const CONTAINER_BASE_COST_USD = 6000; // bare 20ft container + steel flooring + foam insulation + basic electrical + ultra-white paint + averaged transport
export const CONTAINER_MINERS_CAPACITY = 250; // max miners per 20ft container

/**
 * Calculate total hash rate in TH/s
 */
export function calculateTotalHashRate(config: FarmConfig): number {
  return config.miners.reduce((total, { miner, quantity }) => {
    return total + (miner.hash_rate_ths * quantity);
  }, 0);
}

/**
 * Calculate total power consumption in kW
 */
export function calculateTotalPower(config: FarmConfig): number {
  const minerPower = config.miners.reduce((total, { miner, quantity }) => {
    return total + (miner.power_watts * quantity);
  }, 0);
  
  // Add parasitic load (cooling, networking, etc.)
  const totalWithParasitic = minerPower * (1 + config.parasiticLoadPercent / 100);
  
  return totalWithParasitic / 1000; // Convert to kW
}

/**
 * Calculate monthly energy consumption in kWh
 */
export function calculateMonthlyKwh(config: FarmConfig): number {
  const powerKw = calculateTotalPower(config);
  return powerKw * HOURS_PER_MONTH;
}

/**
 * Calculate heat output in BTU/h
 */
export function calculateHeatOutput(config: FarmConfig): number {
  const powerWatts = calculateTotalPower(config) * 1000;
  return powerWatts * WATTS_TO_BTU;
}

/**
 * The farm's whole load as one 220 V single-phase circuit, in amps. On a
 * three-phase supply this is the sum of the three line currents, not what any
 * one conductor carries: see `calculateSupply` for that.
 */
export function calculateCurrent(config: FarmConfig): number {
  const powerKw = calculateTotalPower(config);
  const powerWatts = powerKw * 1000;
  return powerWatts / PHASE_VOLTAGE;
}

export interface ElectricalSupply {
  /** 3 when the selected transformer is three-phase (75 kVA and up), otherwise 1 */
  phases: 1 | 3;
  /** Amps in each line conductor: what cables and the main breaker are sized for */
  lineCurrentAmps: number;
}

/**
 * How the farm is fed, and the current each line carries.
 *
 * The phase count follows the transformer the engine selects: farms under
 * 15 kVA run on the existing single-phase service, the table is single-phase
 * up to 50 kVA and three-phase from 75 kVA. Miners sit between a line and
 * neutral at 220 V either way, so a balanced three-phase farm at unity power
 * factor draws P / (3 × 220 V) per line, a third of the single-phase figure.
 */
export function calculateSupply(config: FarmConfig): ElectricalSupply {
  const singlePhaseAmps = calculateCurrent(config);
  const transformer = autoSelectTransformer(calculateTransformerKva(config));
  const phases = transformer?.model.phase === 3 ? 3 : 1;
  return { phases, lineCurrentAmps: singlePhaseAmps / phases };
}

/**
 * Calculate transformer kVA requirement
 */
export function calculateTransformerKva(config: FarmConfig): number {
  const powerKw = calculateTotalPower(config);
  // Add 20% overhead for power factor and surge protection
  return powerKw * 1.2;
}

/**
 * Calculate transformer cost from the lookup table.
 * Farms under 15 kVA don't need a dedicated transformer ($0).
 */
export function calculateTransformerCost(kva: number): number {
  const selection = autoSelectTransformer(kva);
  if (!selection) return 0;
  return selection.model.estimated_cost_usd * selection.quantity;
}

/**
 * Calculate copper cable cost
 */
export function calculateCableCost(config: FarmConfig): number {
  const { cableLength, cableGauge, copperPricePerKg } = config.electrical;
  
  // Cable weight calculation (simplified)
  // AWG 6 = ~4kg/100m, scales with cross-sectional area
  const gaugeMultiplier = Math.pow(2, (6 - cableGauge) / 3);
  const weightKg = (cableLength / 100) * 4 * gaugeMultiplier;
  
  // Add installation cost (labor + materials)
  const materialCost = weightKg * copperPricePerKg;
  const installationCost = cableLength * 15; // $15/meter installation
  
  return materialCost + installationCost;
}

/**
 * Rack units the farm's miners need: bays of shelving, counted from each
 * model's own size. Fifty of the common air-cooled chassis fill one bay; the
 * rule and its allowances are in lib/racking.ts. Containers are fitted with
 * the same shelving, so both housing types count it the same way.
 */
export function calculateRackUnits(config: FarmConfig): number {
  return rackUnits(config.miners);
}

/**
 * Calculate rack/container costs based on selected infrastructure type.
 *
 * Racks:      $700 per rack unit (one shelving bay)
 * Containers: $6,000 per 20ft container (shell) + $700 per rack unit of shelving inside
 *             Each container holds up to 250 miners.
 */
export function calculateInfrastructureCost(config: FarmConfig): { rack: number; container: number } {
  const totalMiners = config.miners.reduce((sum, { quantity }) => sum + quantity, 0);
  const rackCost = calculateRackUnits(config) * RACK_COST_USD;

  if (config.infrastructureType === "containers") {
    const containersNeeded = Math.ceil(totalMiners / CONTAINER_MINERS_CAPACITY);
    const containerCost = containersNeeded * CONTAINER_BASE_COST_USD;
    return { rack: rackCost, container: containerCost };
  }

  return { rack: rackCost, container: 0 };
}

/**
 * Returns true if any miner in the farm is water-cooled
 */
export function hasWatercooledMiners(config: FarmConfig): boolean {
  return config.miners.some(({ miner }) => miner.watercooled);
}

export function hasAircooledMiners(config: FarmConfig): boolean {
  return config.miners.some(({ miner }) => !miner.watercooled);
}

/**
 * Cooling CAPEX comes from explicit user configuration only:
 * - Hydro: dry cooler selections in the Temperature tab (calculateDryCoolerCapex)
 * - Air: future fan/HVAC config (not yet implemented)
 * Returning 0 here prevents an automatic per-kW estimate from appearing
 * whenever a miner is added.
 */
export function calculateCoolingCost(_config: FarmConfig): number {
  return 0;
}

/**
 * The capacity factor the solar field is sized with, as a fraction. A config
 * without one (older saved farms, API clients) takes the default, and a value
 * outside what a real plant reaches is held to the nearest bound.
 */
export function solarCapacityFactor(config: FarmConfig): number {
  const given = config.solar.capacityFactorPercent;
  const percent = typeof given === 'number' && Number.isFinite(given) ? given : DEFAULT_SOLAR_CAPACITY_FACTOR_PERCENT;
  const [min, max] = SOLAR_CAPACITY_FACTOR_RANGE;
  return Math.min(max, Math.max(min, percent)) / 100;
}

/**
 * Installed solar capacity in kW (rated, before the injection rate).
 *
 * Coverage is a share of the farm's energy over the year, so the field has to
 * deliver `power × coverage` on average. A field delivers its rating times its
 * capacity factor on average, hence the division.
 */
export function calculateSolarInstalledKw(config: FarmConfig): number {
  if (config.solar.coveragePercent === 0) return 0;
  const powerKw = calculateTotalPower(config);
  const averageSolarKw = powerKw * (config.solar.coveragePercent / 100);
  return averageSolarKw / solarCapacityFactor(config);
}

/**
 * Number of 400W panels needed
 */
export function calculateSolarPanelCount(config: FarmConfig): number {
  const installedKw = calculateSolarInstalledKw(config);
  return Math.ceil((installedKw * 1000) / SOLAR_PANEL_WATTS);
}

/**
 * Solar farm area in square meters (includes inter-row spacing)
 */
export function calculateSolarAreaSqm(config: FarmConfig): number {
  const installedKw = calculateSolarInstalledKw(config);
  return installedKw * SQM_PER_KW_INSTALLED;
}

/**
 * Solar farm area in square feet
 */
export function calculateSolarAreaSqft(config: FarmConfig): number {
  return calculateSolarAreaSqm(config) * SQM_TO_SQFT;
}

export interface SolarSplit {
  /** Share of the farm's energy that solar feeds straight into the miners, percent */
  directPercent: number;
  /** Share of the farm's energy generated above the farm's own draw and sent to the grid, percent */
  exportedPercent: number;
}

/**
 * How much of the covered energy the farm uses as it is generated, and how
 * much it has to export.
 *
 * A farm draws the same power day and night; a solar field does not. The mean
 * day is modelled as a half sine over 12 hours (the mean day length over a
 * year at any latitude) whose area is the covered energy, so its midday peak
 * is π × coverage × the farm's draw. While that curve is under the farm's draw
 * everything is used directly; what rises above it is exported. Up to 31.8 %
 * coverage (1/π) nothing is exported, and direct use can never pass half of
 * the farm's energy, because half of the day is dark.
 */
export function calculateSolarSplit(config: FarmConfig): SolarSplit {
  const coverage = Math.min(1, Math.max(0, config.solar.coveragePercent / 100));
  if (coverage === 0) return { directPercent: 0, exportedPercent: 0 };
  const peak = Math.PI * coverage; // midday output of the mean day, in units of the farm's draw
  if (peak <= 1) return { directPercent: coverage * 100, exportedPercent: 0 };
  const direct = 0.5 - Math.asin(1 / peak) / Math.PI + (peak / Math.PI) * (1 - Math.sqrt(1 - 1 / (peak * peak)));
  return { directPercent: direct * 100, exportedPercent: (coverage - direct) * 100 };
}

/**
 * Share of the farm's grid bill that solar removes, percent. Energy used
 * directly counts in full; exported energy counts at the injection rate, which
 * is the credit the utility gives for it.
 */
export function calculateEffectiveSolarCoverage(config: FarmConfig): number {
  const { directPercent, exportedPercent } = calculateSolarSplit(config);
  return directPercent + exportedPercent * (config.solar.injectionRatePercent / 100);
}

/**
 * Calculate solar farm Capex
 */
export function calculateSolarCapex(config: FarmConfig): number {
  if (config.solar.coveragePercent === 0) return 0;
  const solarInstallKw = calculateSolarInstalledKw(config);
  return solarInstallKw * config.solar.installationCostPerKw;
}

/**
 * The part of the solar build that is inside the farm's total CAPEX: all of
 * it, unless the config says the solar farm is paid for outside this project
 * (`includeCommissioningInCapex: false`). A config that does not say is
 * included, so that a farm cannot take the solar savings without the cost by
 * leaving a field out.
 */
export function calculateSolarCapexInTotal(config: FarmConfig): number {
  return config.solar.includeCommissioningInCapex === false ? 0 : calculateSolarCapex(config);
}

/**
 * Calculate deployment labor and per-miner cable/breaker costs.
 * Rack and container counts are the ones calculateInfrastructureCost prices.
 * Container labor is only included when infrastructureType === "containers".
 */
export function calculateLaborCapex(config: FarmConfig): { laborCost: number; cablesAndBreakers: number } {
  const totalMiners = config.miners.reduce((sum, { quantity }) => sum + quantity, 0);
  if (totalMiners === 0) return { laborCost: 0, cablesAndBreakers: 0 };

  const racks = calculateRackUnits(config);
  const {
    manHoursPerMiner,
    hourlyLaborCostUsd,
    cablesPerMinerUsd,
    manHoursPerTransformer,
    manHoursPerRack,
    manHoursPerContainer,
  } = config.labor;

  const kva = calculateTransformerKva(config);
  const needsTransformer = autoSelectTransformer(kva) !== null;

  let totalLaborHours =
    totalMiners * manHoursPerMiner +
    (needsTransformer ? manHoursPerTransformer : 0) +
    racks * manHoursPerRack;

  if (config.infrastructureType === "containers") {
    const containersNeeded = Math.ceil(totalMiners / CONTAINER_MINERS_CAPACITY);
    totalLaborHours += containersNeeded * manHoursPerContainer;
  }

  const laborCost = totalLaborHours * hourlyLaborCostUsd;
  const cablesAndBreakers = totalMiners * cablesPerMinerUsd;

  return { laborCost, cablesAndBreakers };
}

/**
 * Ventilation airflow needed for the farm's **air-cooled** heat load at the site
 * climate (formula and climate adjustments in `requiredAirflowM3h`, lib/cooling.ts).
 * Water-cooled miners reject their heat through dry coolers, so a hydro-only farm needs 0.
 */
export function calculateVentilation(config: FarmConfig): { m3h: number; cfm: number } {
  const m3h = requiredAirflowM3h(coolingHeatLoadKw(config, 'air'), getEffectiveClimate(config));
  return { m3h, cfm: m3h * 0.5886 };
}

/**
 * Dry cooler derating factor at the site's max temperature (see
 * `dryCoolerDeratingFactor`, lib/cooling.ts): 1.0 at 35°C, 0.7 at 45°C, 1.1 at 30°C.
 */
export function getDryCoolerDeratingFactor(config: FarmConfig): number {
  return dryCoolerDeratingFactor(getEffectiveClimate(config).maxTempC);
}

/**
 * Effective total dry cooler capacity in kW after climate derating.
 */
export function calculateEffectiveDryCoolerCapacityKw(config: FarmConfig): number {
  const selections = config.temperature?.dryCoolerSelections;
  if (!selections?.length) return 0;
  const derating = getDryCoolerDeratingFactor(config);
  return selections.reduce((total, sel) => {
    const model = DRY_COOLERS.find((m) => m.model === sel.model);
    if (!model || sel.quantity <= 0) return total;
    return total + model.kw_capacity_35c * sel.quantity * derating;
  }, 0);
}

/**
 * Calculate dry cooler CAPEX for hydro-cooled farms.
 * Cost per unit = hardware + (man_hours × hourlyRate) + plumbing/fluid
 */
export function calculateDryCoolerCapex(config: FarmConfig): number {
  const selections = config.temperature?.dryCoolerSelections;
  if (!selections?.length) return 0;
  const hourlyRate = config.labor.hourlyLaborCostUsd;
  return selections.reduce((total, sel) => {
    const model = DRY_COOLERS.find((m) => m.model === sel.model);
    if (!model || sel.quantity <= 0) return total;
    return total + sel.quantity * dryCoolerUnitCostUsd(model, hourlyRate);
  }, 0);
}

/**
 * Total electrical power drawn by selected air fans in kW.
 * Reported only: fan draw is covered by the farm's parasitic load percentage
 * (cooling, networking), so it is not added to total power a second time.
 */
export function calculateAirFanPowerKw(config: FarmConfig): number {
  const selections = config.temperature?.airFanSelections;
  if (!selections?.length) return 0;
  return selections.reduce((total, sel) => {
    const model = AIR_FANS.find((m) => m.model === sel.model);
    return total + (model ? model.power_w * sel.quantity / 1000 : 0);
  }, 0);
}

/**
 * CAPEX for air cooling fans: hardware + deployment labor.
 */
export function calculateAirFanCapex(config: FarmConfig): number {
  const selections = config.temperature?.airFanSelections;
  if (!selections?.length) return 0;
  const hourlyRate = config.labor.hourlyLaborCostUsd;
  return selections.reduce((total, sel) => {
    const model = AIR_FANS.find((m) => m.model === sel.model);
    if (!model || sel.quantity <= 0) return total;
    return total + sel.quantity * airFanUnitCostUsd(model, hourlyRate);
  }, 0);
}

/**
 * Calculate monthly solar maintenance cost
 */
export function calculateMonthlySolarMaintenance(config: FarmConfig): number {
  const solarCapex = calculateSolarCapex(config);
  if (solarCapex <= 0) return 0;
  return (solarCapex * (config.solar.maintenancePercentPerYear / 100)) / 12;
}

/**
 * Calculate monthly maintenance labor cost.
 * Farms ≤ 20 miners: 8 man-hours/month.
 * Farms > 20 miners: 30 + (miners × 0.2) hours/month + (air fan units × 1 hour/month).
 */
export function calculateMaintenanceLaborOpex(config: FarmConfig): number {
  const totalMiners = config.miners.reduce((sum, { quantity }) => sum + quantity, 0);
  if (totalMiners === 0) return 0;

  const totalFans = (config.temperature?.airFanSelections ?? [])
    .reduce((sum, sel) => sum + sel.quantity, 0);

  let hours: number;
  if (totalMiners <= 20) {
    hours = 8;
  } else {
    hours = 30 + totalMiners * 0.2 + totalFans * 1;
  }

  return hours * config.maintenanceLabor.hourlyMaintenanceCostUsd;
}

export interface MonthlyOpexBreakdown {
  /** Grid electricity after solar offset, including the tax adder */
  electricity: number;
  /** Equipment maintenance: maintenanceOpexPercent of CAPEX (without the solar farm, which has its own rate) per year, monthly */
  maintenance: number;
  solarMaintenance: number;
  maintenanceLabor: number;
  total: number;
}

/**
 * Monthly OPEX, itemized. The dashboard and the forecast both use this, so
 * month 1 of a forecast (before energy inflation) matches `monthlyOpex`.
 */
export function calculateMonthlyOpexBreakdown(config: FarmConfig, totalCapex: number): MonthlyOpexBreakdown {
  const monthlyKwh = calculateMonthlyKwh(config);
  const { electricityPriceKwh, taxAdderPercent } = config.regional;

  // Electricity cost: solar used directly counts in full, exported solar at the injection rate
  const effectiveSolarCoverage = calculateEffectiveSolarCoverage(config) / 100;
  const gridKwh = monthlyKwh * (1 - effectiveSolarCoverage);
  const electricity = gridKwh * electricityPriceKwh * (1 + taxAdderPercent / 100);

  // The solar farm has its own maintenance rate, so it is left out of the general one.
  const maintainedCapex = Math.max(0, totalCapex - calculateSolarCapexInTotal(config));
  const maintenance = (maintainedCapex * (config.maintenanceOpexPercent / 100)) / 12;
  const solarMaintenance = calculateMonthlySolarMaintenance(config);
  const maintenanceLabor = calculateMaintenanceLaborOpex(config);

  return {
    electricity,
    maintenance,
    solarMaintenance,
    maintenanceLabor,
    total: electricity + maintenance + solarMaintenance + maintenanceLabor,
  };
}

/**
 * Calculate monthly OPEX
 */
export function calculateMonthlyOpex(config: FarmConfig, totalCapex: number): number {
  return calculateMonthlyOpexBreakdown(config, totalCapex).total;
}

/**
 * Calculate complete farm metrics
 */
export function calculateFarmMetrics(config: FarmConfig): FarmMetrics {
  const totalHashRateThs = calculateTotalHashRate(config);
  const totalPowerKw = calculateTotalPower(config);
  const monthlyKwh = calculateMonthlyKwh(config);
  const heatOutputBtuPerHour = calculateHeatOutput(config);
  const electricalCurrentAmps = calculateCurrent(config);
  const supply = calculateSupply(config);
  const transformerKva = calculateTransformerKva(config);
  const transformerCost = calculateTransformerCost(transformerKva);
  const cableCost = calculateCableCost(config);
  const { rack: rackCost, container: containerCost } = calculateInfrastructureCost(config);
  const coolingCost = calculateCoolingCost(config);
  const solarCapex = calculateSolarCapex(config);
  const { laborCost, cablesAndBreakers } = calculateLaborCapex(config);
  const dryCoolerCapex = calculateDryCoolerCapex(config);
  const airFanCapex = calculateAirFanCapex(config);
  const airFanPowerKw = calculateAirFanPowerKw(config);

  // Total hardware cost
  const minerCost = config.miners.reduce((total, { miner, quantity }) => {
    return total + (miner.price_usd * quantity);
  }, 0);

  // Solar CAPEX is part of totalCapex unless the config says the solar farm is
  // paid for outside this project. `solarCapex` is reported either way.
  const solarCapexInTotal = calculateSolarCapexInTotal(config);

  // Import taxes on hardware components
  const tax = config.importTax;
  const importTaxCapex =
    minerCost * (tax.miners / 100) +
    rackCost * (tax.racks / 100) +
    containerCost * (tax.containers / 100) +
    airFanCapex * (tax.fans / 100) +
    dryCoolerCapex * (tax.dryCoolers / 100);

  const totalCapex = minerCost + transformerCost + cableCost + rackCost +
                     containerCost + coolingCost + solarCapexInTotal + laborCost + cablesAndBreakers + dryCoolerCapex + airFanCapex + importTaxCapex;

  const monthlyOpex = calculateMonthlyOpex(config, totalCapex);
  const monthlySolarMaintenance = calculateMonthlySolarMaintenance(config);
  const maintenanceLaborOpex = calculateMaintenanceLaborOpex(config);

  return {
    totalHashRateThs,
    totalPowerKw,
    monthlyKwh,
    heatOutputBtuPerHour,
    electricalCurrentAmps,
    electricalPhases: supply.phases,
    lineCurrentAmps: supply.lineCurrentAmps,
    transformerKva,
    transformerCost,
    cableCost,
    rackUnits: calculateRackUnits(config),
    rackCost,
    containerCost,
    coolingCost,
    solarCapex,
    laborCost,
    cablesAndBreakers,
    dryCoolerCapex,
    airFanCapex,
    airFanPowerKw,
    minerCost,
    importTaxCapex,
    solarCapexInTotal,
    totalCapex,
    monthlyOpex,
    monthlySolarMaintenance,
    maintenanceLaborOpex,
  };
}
