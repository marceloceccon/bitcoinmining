import { NextResponse } from 'next/server';
import { computeFarmReport } from '@/lib/farmReport';
import { resolveMarket } from '@/lib/networkData';
import { corsHeaders, handleOptions } from '@/lib/cors';
import {
  validateFarmConfig,
  validateMarketOverride,
  isWithinSizeLimit,
  MAX_REQUEST_BYTES,
} from '@/lib/validateFarmConfig';

// ── Request body type ────────────────────────────────────────────────

/** Complete Bitcoin mining farm configuration used as the POST body. */
type CalculateBody = {
  /** Array of miner selections — at least one entry is required */
  miners: {
    /** The miner hardware specification */
    miner: {
      /** Unique miner identifier (e.g. "antminer-s21-pro") */
      id: string;
      /** Display name (e.g. "Antminer S21 Pro") */
      name: string;
      /** Manufacturer name (e.g. "Bitmain") */
      manufacturer: string;
      /** Mining algorithm (e.g. "SHA-256") */
      algorithm: string;
      /** Hash rate in terahashes per second */
      hash_rate_ths: number;
      /** Wall power consumption in watts */
      power_watts: number;
      /** Purchase price per unit in USD */
      price_usd: number;
      /** Energy efficiency in joules per terahash */
      efficiency_jth: number;
      /** Year the model was released */
      release_year: number;
      /** Whether this miner requires water cooling */
      watercooled: boolean; // Whether this miner requires liquid cooling (hydro or immersion)
      degradation_year1?: number; // Deprecated and ignored: no calculation reads it. Accepted so existing clients keep working.
      degradation_year2?: number; // Deprecated and ignored: no calculation reads it.
      degradation_year3plus?: number; // Deprecated and ignored: no calculation reads it.
      /** Optional notes about the miner model */
      notes?: string;
    };
    /** Number of units of this miner model to deploy */
    quantity: number;
  }[];
  /** Electrical infrastructure configuration */
  electrical: {
    /** Cable run length from transformer to miners (meters) */
    cableLength: number;
    /** Cable gauge (AWG) */
    cableGauge: number;
    /** Copper commodity price used for cable cost estimation (USD/kg) */
    copperPricePerKg: number;
  };
  /** Cooling system configuration */
  cooling: {
    /** Cooling method: "air" for ventilation fans, "hydro" for dry cooler loop */
    type: "air" | "hydro";
    /** Per-miner air cooling infrastructure cost in USD (used when type is "air") */
    airCost?: number;
    /** Per-miner hydro dry-cooler infrastructure cost in USD (used when type is "hydro") */
    hydroDryingCost?: number;
  };
  /** Solar power offset configuration */
  solar: {
    /** Percentage of total farm power offset by solar (0-100) */
    coveragePercent: number;
    /** Solar panel + inverter installation cost per kW (USD) */
    installationCostPerKw: number;
    /** Annual solar maintenance as a percent of solar CAPEX */
    maintenancePercentPerYear: number;
    /** Grid injection credit rate — 100 means full credit, 0 means no credit (0-100) */
    injectionRatePercent: number;
    capacityFactorPercent?: number; // Share of its rated power the solar field delivers averaged over the year, percent (default 20, held to 5-40). Sizes the field: installed kW = covered kW / capacity factor.
    includeCommissioningInCapex?: boolean; // Default true: the solar build is part of totalCapex. Send false only for a solar farm paid for outside this project; its savings still count, so payback, NPV and IRR then leave its cost out.
  };
  /** Regional electricity and tax settings */
  regional: {
    /** Region code for preset defaults */
    region: "BR" | "US" | "CN" | "EU" | "CUSTOM";
    /** Electricity price per kWh in USD */
    electricityPriceKwh: number;
    /** Additional tax on electricity as a percentage */
    taxAdderPercent: number;
    /** Annual energy price inflation percentage (default 3) */
    energyInflationPercent: number;
  };
  /** Parasitic load as a percentage of total miner power (lighting, networking, etc.) — default 5 */
  parasiticLoadPercent: number;
  /** Expected uptime percentage — default 98 */
  uptimePercent: number;
  /** Mining pool fee percentage — default 2.5 */
  poolFeePercent: number;
  /** Monthly maintenance OPEX as a percentage of total CAPEX — default 5 */
  maintenanceOpexPercent: number;
  /** Mining pool payout scheme — default "fpps" */
  payoutScheme: "pps" | "pplns" | "fpps" | "ppsplus";
  /** Labor cost parameters for deployment */
  labor: {
    /** Man-hours to deploy each miner — default 1 */
    manHoursPerMiner: number;
    /** Hourly labor rate in USD — default 20 */
    hourlyLaborCostUsd: number;
    /** Cable + dedicated fuse breaker cost per miner in USD — default 40 */
    cablesPerMinerUsd: number;
    /** Man-hours to install each transformer — default 8 */
    manHoursPerTransformer: number;
    /** Man-hours to assemble each rack — default 4 */
    manHoursPerRack: number;
    /** Man-hours to set up each container — default 80 */
    manHoursPerContainer: number;
  };
  /** Temperature management and cooling hardware selections (optional) */
  temperature?: {
    /** Geographic location for ambient temperature data (null if not set) */
    location: {
      /** Latitude */
      lat: number;
      /** Longitude */
      lng: number;
      /** City name */
      city: string;
      /** Average yearly temperature (°C) */
      avgYearlyTempC: number;
      /** Maximum recorded temperature (°C) */
      maxTempC: number;
      /** Minimum recorded temperature (°C) */
      minTempC: number;
      /** Average relative humidity (%) */
      avgHumidityPercent: number;
    } | null;
    /** Selected dry cooler models and quantities for hydro cooling */
    dryCoolerSelections: {
      /** Dry cooler model name */
      model: string;
      /** Number of units */
      quantity: number;
    }[];
    /** Selected air fan models and quantities for ventilation */
    airFanSelections: {
      /** Air fan model name */
      model: string;
      /** Number of units */
      quantity: number;
    }[];
  };
  /** Infrastructure housing type — "racks" or "containers" */
  infrastructureType: "racks" | "containers";
  /** Import tax percentages applied to hardware CAPEX by category */
  importTax: {
    /** Import tax on shipping containers (%) — default 10 */
    containers: number;
    /** Import tax on racks (%) */
    racks: number;
    /** Import tax on ASIC miners (%) */
    miners: number;
    /** Import tax on ventilation fans (%) */
    fans: number;
    /** Import tax on dry coolers (%) */
    dryCoolers: number;
  };
  /** Ongoing maintenance labor configuration */
  maintenanceLabor: {
    /** Hourly rate for maintenance technicians (USD) — default 35 */
    hourlyMaintenanceCostUsd: number;
  };
  /** Optional market inputs to pin for the revenue figures. Omitted values come from the live snapshot (GET /api/network) */
  market?: {
    /** BTC price in USD */
    btcPriceUsd?: number;
    /** Network hashrate in EH/s */
    networkHashrateEh?: number;
    /** Chain tip height (the block subsidy is derived from it) */
    blockHeight?: number;
    /** Average transaction fees per block in BTC */
    avgFeesPerBlockBtc?: number;
  };
};

// ── Response type ────────────────────────────────────────────────────

/** Comprehensive farm metrics returned by the calculation engine. */
type FarmMetricsResponse = {
  /** Total hash rate across all miners (TH/s) */
  totalHashRateThs: number;
  /** Total wall power draw of all miners (kW) */
  totalPowerKw: number;
  /** Estimated monthly energy consumption (kWh) */
  monthlyKwh: number;
  /** Total heat output (BTU/h) */
  heatOutputBtuPerHour: number;
  /** Total electrical current draw (A) */
  electricalCurrentAmps: number; // The whole load as one 220 V single-phase circuit (A). On a three-phase supply this is the sum of the three line currents; size conductors from lineCurrentAmps.
  electricalPhases: number; // Phases of the supply: 3 when the selected transformer is three-phase (75 kVA and up), otherwise 1
  lineCurrentAmps: number; // Current in each line conductor (A), at 220 V line to neutral (380 V between lines on three phases), balanced load, unity power factor
  /** Required transformer capacity (kVA) */
  transformerKva: number;
  /** Transformer purchase cost (USD) */
  transformerCost: number;
  /** Total copper cable cost (USD) */
  cableCost: number;
  rackUnits: number; // Rack units priced: 2.4 m bays of steel shelving, counted from each miner model's dimensions (50 of the common air-cooled chassis per bay). Containers are fitted with the same shelving.
  rackCost: number; // Shelving cost (USD): rackUnits × $700, charged for open racks and for the shelving inside containers
  /** Container hardware cost (USD, 0 if using racks) */
  containerCost: number;
  /** Cooling infrastructure cost (USD) */
  coolingCost: number;
  /** Solar panel system CAPEX (USD) */
  solarCapex: number; // Solar farm build cost (USD): installed kW x cost per kW. Reported whether or not it is inside totalCapex.
  solarCapexInTotal: number; // The part of solarCapex inside totalCapex (USD): all of it, or 0 when solar.includeCommissioningInCapex is false
  /** Total deployment labor cost (USD) */
  laborCost: number;
  /** Total cables and breakers cost (USD) */
  cablesAndBreakers: number;
  /** Dry cooler equipment CAPEX (USD) */
  dryCoolerCapex: number;
  /** Air fan equipment CAPEX (USD) */
  airFanCapex: number;
  /** Total power consumed by air fans (kW) */
  airFanPowerKw: number;
  /** Total miner hardware cost (USD) */
  minerCost: number;
  /** Total import tax on all hardware (USD) */
  importTaxCapex: number;
  /** Grand total capital expenditure (USD) */
  totalCapex: number;
  /** Total monthly operating expenditure (USD) */
  monthlyOpex: number;
  /** Monthly solar maintenance cost (USD) */
  monthlySolarMaintenance: number;
  /** Monthly maintenance labor cost (USD) */
  maintenanceLaborOpex: number;
};

/** Full response from the calculate endpoint. */
type CalculateResponse = {
  /** Detailed farm financial and operational metrics */
  metrics: FarmMetricsResponse;
  /** Required ventilation airflow */
  ventilation: {
    /** Airflow in cubic meters per hour */
    m3h: number;
    /** Airflow in cubic feet per minute */
    cfm: number;
  };
  /** Combined hash rate of all miners (TH/s) */
  totalHashRateThs: number;
  /** Combined wall power of all miners (kW) */
  totalPowerKw: number;
  /** Total power consumed by air cooling fans (kW) */
  airFanPowerKw: number;
  /** Site climate used for cooling (the selected location, or a temperate default) */
  climate: {
    /** Location name */
    city: string;
    /** Hottest temperature (°C), drives derating and airflow */
    maxTempC: number;
    /** Average humidity (%) */
    avgHumidityPercent: number;
  };
  /** Dry cooler capacity multiplier at the site's max temperature (1.0 at 35 °C) */
  dryCoolerDeratingFactor: number;
  /** Selected dry coolers' total capacity after derating (kW) */
  effectiveDryCoolerCapacityKw: number;
  /** Revenue and profit per month at today's market (no growth, degradation or halvings) */
  revenue: {
    /** BTC mined per day (after uptime and pool fee) */
    dailyBtc: number;
    /** BTC mined per 30.4375-day month */
    monthlyBtc: number;
    /** Monthly mining revenue (USD) */
    monthlyRevenueUsd: number;
    /** Monthly OPEX (USD), same as metrics.monthlyOpex */
    monthlyOpexUsd: number;
    /** Monthly revenue minus OPEX (USD) */
    monthlyProfitUsd: number;
    /** Monthly OPEX per BTC mined (USD); null when nothing is mined */
    costPerBtcUsd: number | null;
    /** Network hashprice including fees ($/PH/day) */
    hashpriceUsdPhDay: number;
  };
  /** The inputs the revenue figures assumed */
  assumptions: {
    /** Market snapshot used (live unless overridden) */
    market: {
      /** BTC price in USD */
      btcPriceUsd: number;
      /** Network hashrate in EH/s */
      networkHashrateEh: number;
      /** Chain tip height */
      blockHeight: number;
      /** Block subsidy at blockHeight (BTC) */
      blockReward: number;
      /** Average transaction fees per block (BTC) */
      avgFeesPerBlockBtc: number;
      /** ISO 8601 time of the snapshot */
      asOf: string;
      /** false = offline estimate or request overrides */
      isLive: boolean;
      /** Where each value came from */
      sources: string[];
    };
  };
};

export async function OPTIONS(request: Request) {
  return handleOptions(request);
}

/**
 * Calculate farm metrics
 * @description Calculates comprehensive CAPEX, OPEX, and operational metrics for a Bitcoin mining farm configuration. Accepts a complete FarmConfig and returns all derived values including total hash rate, power draw, heat output, transformer sizing, cooling, infrastructure costs, monthly operating expenses, and monthly revenue/profit at the live market snapshot (pin market inputs with the optional `market` field). The response echoes the market assumptions used.
 * @body CalculateBody
 * @response CalculateResponse
 * @openapi
 */
export async function POST(request: Request) {
  const headers = corsHeaders(request);

  if (!isWithinSizeLimit(request.headers.get('content-length'))) {
    return NextResponse.json(
      { error: `Request body exceeds ${MAX_REQUEST_BYTES} bytes` },
      { status: 413, headers }
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers }
    );
  }

  // The body is a FarmConfig plus an optional `market` override.
  const { market: rawMarket, ...rawConfig } = (parsed ?? {}) as Record<string, unknown>;
  const validation = validateFarmConfig(parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) ? parsed : rawConfig);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.error, field: validation.field },
      { status: 400, headers }
    );
  }
  const config = validation.value;
  const marketResult = validateMarketOverride(rawMarket);
  if (!marketResult.ok) {
    return NextResponse.json({ error: marketResult.error, field: marketResult.field }, { status: 400, headers });
  }

  try {
    const market = await resolveMarket(marketResult.value);
    return NextResponse.json(computeFarmReport(config, market), { headers });
  } catch (err) {
    return NextResponse.json(
      { error: 'Calculation failed', detail: String(err) },
      { status: 500, headers }
    );
  }
}
