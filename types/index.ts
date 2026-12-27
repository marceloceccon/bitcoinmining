// Payout Scheme
export type PayoutScheme = "pps" | "pplns" | "fpps" | "ppsplus";

// Dry Cooler Types
export interface DryCoolerModel {
  model: string;
  kw_capacity_35c: number;
  water_flow_m3h: number;
  pressure_drop_kpa: number;
  air_flow_m3h: number;
  fan_motor_w: number;
  fan_motor_a: number;
  sound_dba: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  inlet_mm: string;
  weight_kg: number;
  estimated_cost_usd: number;
  man_hours_deploy: number;
  plumbing_fluid_cost_usd: number;
}

export interface DryCoolerSelection {
  model: string;
  quantity: number;
}

export interface LocationData {
  lat: number;
  lng: number;
  city: string;
  avgYearlyTempC: number;
  maxTempC: number;
  minTempC: number;
  avgHumidityPercent: number;
}

export interface AirFanModel {
  model: string;
  diameter_mm: number;
  hz: number;
  rpm: number;
  airflow_m3h: number;
  noise_db: number;
  power_w: number;
  height_mm: number;
  width_mm: number;
  cost_usd: number;
  man_hours_deploy: number;
}

export interface AirFanSelection {
  model: string;
  quantity: number;
}

export interface TemperatureConfig {
  location: LocationData | null;
  dryCoolerSelections: DryCoolerSelection[];
  airFanSelections: AirFanSelection[];
}

// Miner Types
export type MinerCooling = "air" | "hydro" | "immersion";
/** current = shipping now · legacy = pre-2023 or superseded · announced = not yet shipping (hidden by default) */
export type MinerStatus = "current" | "legacy" | "announced";
export type MinerSegment = "industrial" | "home";
/** How price_usd was obtained: new (shop/reseller), used (used-market listings), index ($/TH index band × TH/s) */
export type PriceBasis = "new" | "used" | "index";

export interface Miner {
  id: string;
  name: string;
  manufacturer: string;
  algorithm: string;
  hash_rate_ths: number;
  power_watts: number;
  price_usd: number;
  efficiency_jth: number;
  release_year: number;
  /** Derived: cooling !== "air" (kept for API backward compatibility) */
  watercooled: boolean;
  /**
   * @deprecated No calculation reads these three. Every catalog row carries the
   * same unsourced placeholder (2, 5 and 8 % a year); the forecast uses
   * `ForecastParams.asicDegradationPercent` for the whole fleet. They stay in
   * the catalog and the API so existing clients keep working.
   */
  degradation_year1?: number;
  /** @deprecated See `degradation_year1`. */
  degradation_year2?: number;
  /** @deprecated See `degradation_year1`. */
  degradation_year3plus?: number;
  notes?: string;
  // Schema v2 (additive). Always present in data/miners.json; optional on client-sent miners.
  cooling?: MinerCooling;
  status?: MinerStatus;
  segment?: MinerSegment;
  price_basis?: PriceBasis;
  /** ISO date the price was observed */
  price_as_of?: string;
  /** URL, or the index band used */
  price_source?: string;
  /** URL of the manufacturer/spec page */
  spec_source?: string;
}

/** A row of data/miners.json: every schema-v2 field is present. */
export type CatalogMiner = Miner & Required<Pick<Miner,
  "cooling" | "status" | "segment" | "price_basis" | "price_as_of" | "price_source" | "spec_source">>;

// Application Types
export interface FarmMiner {
  miner: Miner;
  quantity: number;
}

export interface ElectricalConfig {
  cableLength: number; // meters
  cableGauge: number; // AWG
  copperPricePerKg: number;
}

export interface CoolingConfig {
  type: "air" | "hydro";
  airCost?: number;
  hydroDryingCost?: number;
}

export interface SolarConfig {
  coveragePercent: number; // 0-100
  installationCostPerKw: number;
  maintenancePercentPerYear: number;
  injectionRatePercent: number; // 0-100, how much of daytime injection is credited (100 = no tax)
  /**
   * When true, the solar farm's build cost is rolled into the mining farm's
   * totalCapex. When false (default), solar is treated as a separate project
   * and only its maintenance OPEX affects monthly costs.
   */
  includeCommissioningInCapex: boolean;
}

export interface LaborConfig {
  manHoursPerMiner: number;        // default 1 — unpack → mount → wire → configure, per unit
  hourlyLaborCostUsd: number;      // default 20
  cablesPerMinerUsd: number;       // default 40 — 6m copper cable + dedicated fuse breaker
  manHoursPerTransformer: number;  // default 8
  manHoursPerRack: number;         // default 4
  manHoursPerContainer: number;    // default 80
}

export interface RegionalConfig {
  region: "BR" | "US" | "CN" | "EU" | "CUSTOM";
  electricityPriceKwh: number;
  taxAdderPercent: number;
  energyInflationPercent: number; // annual energy price inflation, default 3%
}

export interface MaintenanceLaborConfig {
  hourlyMaintenanceCostUsd: number; // default 35
}

export interface ImportTaxConfig {
  containers: number; // percent, default 10
  racks: number;
  miners: number;
  fans: number;
  dryCoolers: number;
}

export type InfrastructureType = "racks" | "containers";

export interface FarmConfig {
  miners: FarmMiner[];
  electrical: ElectricalConfig;
  cooling: CoolingConfig;
  solar: SolarConfig;
  regional: RegionalConfig;
  parasiticLoadPercent: number; // default 5%
  uptimePercent: number; // default 98%
  poolFeePercent: number; // default 1-2%
  maintenanceOpexPercent: number; // default 5%
  payoutScheme: PayoutScheme; // default "fpps"
  labor: LaborConfig;
  temperature?: TemperatureConfig;
  infrastructureType: InfrastructureType; // default "racks"
  importTax: ImportTaxConfig;
  maintenanceLabor: MaintenanceLaborConfig;
}

// Calculation Results
export interface FarmMetrics {
  totalHashRateThs: number;
  totalPowerKw: number;
  monthlyKwh: number;
  heatOutputBtuPerHour: number;
  /** The whole load as one 220 V single-phase circuit. On three phases this is the sum of the line currents. */
  electricalCurrentAmps: number;
  /** 3 when the selected transformer is three-phase (75 kVA and up), otherwise 1 */
  electricalPhases: 1 | 3;
  /** Amps in each line conductor, at 220 V line to neutral (380 V between lines on three phases) */
  lineCurrentAmps: number;
  transformerKva: number;
  transformerCost: number;
  cableCost: number;
  rackCost: number;
  containerCost: number;
  coolingCost: number;
  solarCapex: number;
  laborCost: number;
  cablesAndBreakers: number;
  dryCoolerCapex: number;
  airFanCapex: number;
  airFanPowerKw: number;
  minerCost: number;
  importTaxCapex: number;
  totalCapex: number;
  monthlyOpex: number;
  monthlySolarMaintenance: number;
  maintenanceLaborOpex: number;
}

// Market state — an input to the engine, never a constant.
// One snapshot flows from lib/networkData.ts into the UI, the REST API, MCP and tests.
export interface MarketSnapshot {
  btcPriceUsd: number;
  networkHashrateEh: number;
  /** Chain tip height the snapshot was taken at */
  blockHeight: number;
  /** Block subsidy at `blockHeight`, BTC (derived: 50 / 2^floor(height / 210,000)) */
  blockReward: number;
  /** Average transaction fees per block over the last ~144 blocks, BTC */
  avgFeesPerBlockBtc: number;
  /** ISO 8601 time the snapshot was taken */
  asOf: string;
  /** false = offline estimate (fallback values), not live data */
  isLive: boolean;
  /** Where each value came from, human-readable */
  sources: string[];
}

// Forecasting Types
export type BtcPriceModel = "flat" | "growth" | "target";

export interface ForecastParams {
  months: 12 | 24 | 36 | 48 | 72;
  revenueMode: "sell_all" | "hold_all" | "sell_opex";
  /** Price scenario (a choice, not a prediction): flat, compound annual growth, or straight line to a target */
  btcPriceModel: BtcPriceModel;
  annualGrowthPercent?: number; // "growth": e.g. 30 = +30%/yr, -30 = -30%/yr
  finalBtcPrice?: number | null; // "target": price at the last month
  startingBtcPrice?: number; // override; defaults to the market snapshot price
  networkHashrateGrowthPercent: number; // annual
  asicDegradationPercent: number; // annual, 5-10%
  discountRatePercent: number; // annual, for NPV/IRR (default 10)
  feesPerBlockBtc?: number; // transaction fees per block, BTC; defaults to the market snapshot's average
}

export interface ForecastPeriod {
  month: number;
  date: Date;
  btcPrice: number;
  networkHashrateThs: number;
  difficulty: number;
  blockReward: number;
  miningRevenueUsd: number;
  electricityCostUsd: number;
  opexUsd: number;
  profitUsd: number;
  btcMined: number;
  btcSold: number;
  btcBalance: number;
  cumulativeProfitUsd: number;
  roi: number;
}

/** Exactly what a forecast assumed, echoed so API/MCP consumers can see it. */
export interface ForecastAssumptions {
  market: MarketSnapshot;
  startingBtcPrice: number;
  feesPerBlockBtc: number;
  priceScenario: string;
  daysPerMonth: number;
  avgBlockMinutes: number;
  nextHalving: { height: number; estimatedDate: string };
}

export interface ForecastResult {
  periods: ForecastPeriod[];
  totalCapex: number;
  assumptions: ForecastAssumptions;
  summary: {
    totalRevenue: number;
    totalCosts: number;
    totalProfit: number;
    finalBtcBalance: number;
    roiPercent: number;
    paybackMonths: number | null;
    irr: number | null; // annual %, null when no rate repays the CAPEX
    npv: number;
    breakEvenBtcPrice: number;
    breakEvenBtcPriceWithCapex: number;
    avgHashpriceUsd: number;
    totalBtcMined: number;
  };
}


