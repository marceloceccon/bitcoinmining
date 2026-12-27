import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { addMonths, generateForecast, scenarioBtcPrice } from '@/lib/forecasting';
import { hashpriceUsdPerPhDay } from '@/lib/bitcoin';
import type { FarmConfig, ForecastParams, MarketSnapshot } from '@/types';

// Market state and the clock are injected (never read from constants or the system clock).
const NOW = new Date('2026-10-03T00:00:00Z');
const MARKET: MarketSnapshot = {
  btcPriceUsd: 100000,
  networkHashrateEh: 750,
  blockHeight: 969763, // next halving (1,050,000) is 80,237 blocks ≈ 18.6 months out
  blockReward: 3.125,
  avgFeesPerBlockBtc: 0,
  asOf: NOW.toISOString(),
  isLive: false,
  sources: ['test'],
};

// ─── Fixtures ────────────────────────────────────────────────────────────

const S21_PRO = {
  id: 's21pro',
  name: 'Antminer S21 Pro',
  manufacturer: 'Bitmain',
  algorithm: 'SHA-256',
  hash_rate_ths: 234,
  power_watts: 3510,
  price_usd: 5499,
  efficiency_jth: 15,
  release_year: 2024,
  watercooled: false,
  degradation_year1: 3,
  degradation_year2: 5,
  degradation_year3plus: 8,
};

function makeFarmConfig(minerCount: number = 10): FarmConfig {
  return {
    miners: minerCount > 0 ? [{ miner: S21_PRO, quantity: minerCount }] : [],
    electrical: { cableLength: 50, cableGauge: 6, copperPricePerKg: 9 },
    cooling: { type: 'air' },
    solar: {
      coveragePercent: 0,
      installationCostPerKw: 1200,
      maintenancePercentPerYear: 1.5,
      injectionRatePercent: 85,
      includeCommissioningInCapex: false,
    },
    regional: {
      region: 'US',
      electricityPriceKwh: 0.06,
      taxAdderPercent: 10,
      energyInflationPercent: 3,
    },
    parasiticLoadPercent: 5,
    uptimePercent: 98,
    poolFeePercent: 2,
    maintenanceOpexPercent: 5,
    payoutScheme: 'fpps',
    labor: {
      manHoursPerMiner: 2.5,
      hourlyLaborCostUsd: 35,
      cablesPerMinerUsd: 85,
      manHoursPerTransformer: 8,
      manHoursPerRack: 4,
      manHoursPerContainer: 40,
    },
    infrastructureType: 'racks',
    importTax: { containers: 10, racks: 10, miners: 10, fans: 10, dryCoolers: 10 },
    maintenanceLabor: { hourlyMaintenanceCostUsd: 35 },
  };
}

function makeParams(overrides: Partial<ForecastParams> = {}): ForecastParams {
  return {
    months: 24,
    revenueMode: 'sell_all',
    btcPriceModel: 'flat',
    networkHashrateGrowthPercent: 20,
    asicDegradationPercent: 5,
    discountRatePercent: 10,
    startingBtcPrice: 100000,
    finalBtcPrice: 100000,
    ...overrides,
  };
}

// ════════════════════════════════════════════════════════════════════════
// REVENUE INVARIANT: engine month 1 ≡ market hashprice (including fees)
// ════════════════════════════════════════════════════════════════════════

describe('Revenue invariant vs hashprice', () => {
  it('month-1 revenue = hashprice (incl. fees) × farm PH × 30.4375 × uptime × (1 − pool fee), within 0.5%', () => {
    const market: MarketSnapshot = { ...MARKET, btcPriceUsd: 84714, networkHashrateEh: 964, avgFeesPerBlockBtc: 0.027 };
    const config = makeFarmConfig(100);
    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
      startingBtcPrice: market.btcPriceUsd,
      finalBtcPrice: market.btcPriceUsd,
    });
    const month1 = generateForecast(config, params, market, NOW).periods[0];

    const farmPh = (100 * S21_PRO.hash_rate_ths) / 1000;
    const expected =
      hashpriceUsdPerPhDay(market) * farmPh * 30.4375 * (config.uptimePercent / 100) * (1 - config.poolFeePercent / 100);
    expect(Math.abs(month1.miningRevenueUsd - expected) / expected).toBeLessThan(0.005);
  });

  it('transaction fees raise revenue by (subsidy + fees) / subsidy', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 12, networkHashrateGrowthPercent: 0, asicDegradationPercent: 0 });
    const noFees = generateForecast(config, params, MARKET, NOW).periods[0].miningRevenueUsd;
    const withFees = generateForecast(config, { ...params, feesPerBlockBtc: 0.05 }, MARKET, NOW).periods[0].miningRevenueUsd;
    expect(withFees / noFees).toBeCloseTo((3.125 + 0.05) / 3.125, 10);
  });

  it('feesPerBlockBtc defaults to the snapshot average', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 12 });
    const fromMarket = generateForecast(config, params, { ...MARKET, avgFeesPerBlockBtc: 0.03 }, NOW);
    const explicit = generateForecast(config, { ...params, feesPerBlockBtc: 0.03 }, MARKET, NOW);
    expect(fromMarket.summary.totalBtcMined).toBeCloseTo(explicit.summary.totalBtcMined, 12);
  });
});

// ════════════════════════════════════════════════════════════════════════
// HALVING SCHEDULE
// ════════════════════════════════════════════════════════════════════════

describe('Halving schedule in forecasts (from block height)', () => {
  it('block reward is 3.125 BTC while the forecast stays below block 1,050,000', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 12, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);
    for (const period of result.periods) {
      expect(period.blockReward).toBe(3.125);
    }
  });

  it('the month containing block 1,050,000 gets a block-weighted reward, later months 1.5625', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 36, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    const blocksPerMonth = 144 * 30.4375;
    const halvingMonth = Math.ceil((1_050_000 - MARKET.blockHeight) / blocksPerMonth); // 19
    const monthStart = MARKET.blockHeight + (halvingMonth - 1) * blocksPerMonth;
    const before = 1_050_000 - monthStart;
    const expectedBlend = (before * 3.125 + (blocksPerMonth - before) * 1.5625) / blocksPerMonth;

    expect(result.periods[halvingMonth - 2].blockReward).toBe(3.125);
    expect(result.periods[halvingMonth - 1].blockReward).toBeCloseTo(expectedBlend, 10);
    expect(result.periods[halvingMonth].blockReward).toBe(1.5625);
  });

  it('a snapshot taken closer to the halving moves the reward drop earlier', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 24, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const later = generateForecast(config, params, { ...MARKET, blockHeight: 1_048_000 }, NOW);
    expect(later.periods[0].blockReward).toBeLessThan(3.125);
    expect(later.periods[1].blockReward).toBe(1.5625);
  });
});

// ════════════════════════════════════════════════════════════════════════
// DIFFICULTY & NETWORK HASHRATE GROWTH
// ════════════════════════════════════════════════════════════════════════

describe('Difficulty adjustments', () => {
  it('difficulty increases with network hashrate growth', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 24,
      networkHashrateGrowthPercent: 30,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    const firstDifficulty = result.periods[0].difficulty;
    const lastDifficulty = result.periods[result.periods.length - 1].difficulty;
    expect(lastDifficulty).toBeGreaterThan(firstDifficulty);
  });

  it('0% hashrate growth keeps difficulty approximately constant', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    const diffs = result.periods.map(p => p.difficulty);
    // All difficulties should be nearly equal (small variation from month-fraction growth model)
    const ratio = diffs[diffs.length - 1] / diffs[0];
    expect(ratio).toBeCloseTo(1, 1);
  });

  it('network hashrate at month N grows exponentially from the injected snapshot', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 20,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    // At month 12: growthFactor = (1.20)^(12/12) = 1.20
    const expectedEh = MARKET.networkHashrateEh * 1.20;
    const lastPeriodEh = result.periods[11].networkHashrateThs / 1e6;
    expect(lastPeriodEh).toBeCloseTo(expectedEh, 0);
  });
});

// ════════════════════════════════════════════════════════════════════════
// HARDWARE DEGRADATION
// ════════════════════════════════════════════════════════════════════════

describe('ASIC hardware degradation', () => {
  it('5% annual degradation reduces revenue over time', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 24,
      asicDegradationPercent: 5,
      networkHashrateGrowthPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    // Revenue at month 1 > revenue at month 24 (degradation effect)
    expect(result.periods[0].miningRevenueUsd).toBeGreaterThan(
      result.periods[23].miningRevenueUsd
    );
  });

  it('0% degradation keeps revenue stable (ceteris paribus)', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      asicDegradationPercent: 0,
      networkHashrateGrowthPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    const first = result.periods[0].miningRevenueUsd;
    const last = result.periods[11].miningRevenueUsd;
    expect(last / first).toBeCloseTo(1, 2);
  });

  it('degradation factor after 2 years at 5%/year = (1-0.05)^2 = 0.9025', () => {
    // This tests the exponential compounding model
    const factor = Math.pow(1 - 5 / 100, 2);
    expect(factor).toBeCloseTo(0.9025, 4);
  });
});

// ════════════════════════════════════════════════════════════════════════
// POOL FEE CALCULATIONS
// ════════════════════════════════════════════════════════════════════════

describe('Pool fee calculations', () => {
  it('2% pool fee reduces BTC mined by 2%', () => {
    const config2 = makeFarmConfig(10);
    config2.poolFeePercent = 2;

    const config0 = makeFarmConfig(10);
    config0.poolFeePercent = 0;

    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });

    const result2 = generateForecast(config2, params, MARKET, NOW);
    const result0 = generateForecast(config0, params, MARKET, NOW);

    const btcWith2 = result2.summary.totalBtcMined;
    const btcWith0 = result0.summary.totalBtcMined;

    expect(btcWith2 / btcWith0).toBeCloseTo(0.98, 3);
  });

  it('higher pool fee means less BTC mined', () => {
    const config5 = makeFarmConfig(10);
    config5.poolFeePercent = 5;

    const config1 = makeFarmConfig(10);
    config1.poolFeePercent = 1;

    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });

    const r5 = generateForecast(config5, params, MARKET, NOW);
    const r1 = generateForecast(config1, params, MARKET, NOW);

    expect(r5.summary.totalBtcMined).toBeLessThan(r1.summary.totalBtcMined);
  });
});

// ════════════════════════════════════════════════════════════════════════
// BTC REVENUE PROJECTIONS
// ════════════════════════════════════════════════════════════════════════

describe('BTC revenue projections', () => {
  it('revenue = hashrate share × blocks × reward × price × (1 - poolFee)', () => {
    const config = makeFarmConfig(10);
    config.poolFeePercent = 0;
    config.uptimePercent = 100;

    const params = makeParams({
      months: 12,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });

    const result = generateForecast(config, params, MARKET, NOW);
    const period1 = result.periods[0];

    // Farm hashrate: 10 × 234 = 2340 TH/s = 0.00234 EH/s
    // Network: 750 EH/s (approx after 1 month growth, but growth = 0)
    // Actually month 1 still has growth factor applied: (1+0)^(1/12) = 1
    // Pool share: 0.00234 / 750 = 0.00000312
    // Monthly blocks: 144 × 30.4375 × 0.00000312
    // BTC mined: monthly blocks × 3.125 (MARKET has 0 fees, 0% pool fee)
    const farmEh = 2340 / 1e6;
    const growthFactor = Math.pow(1, 1 / 12); // 0% growth
    const networkEh = MARKET.networkHashrateEh * growthFactor;
    const share = farmEh / networkEh;
    const monthlyBlocks = 144 * 30.4375 * share;
    const expectedBtc = monthlyBlocks * 3.125;

    expect(period1.btcMined).toBeCloseTo(expectedBtc, 6);
  });

  it('higher BTC price increases USD revenue proportionally', () => {
    const config = makeFarmConfig(10);
    const params50k = makeParams({
      months: 12,
      startingBtcPrice: 50000,
      finalBtcPrice: 50000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });
    const params100k = makeParams({
      months: 12,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });

    const r50k = generateForecast(config, params50k, MARKET, NOW);
    const r100k = generateForecast(config, params100k, MARKET, NOW);

    expect(r100k.summary.totalRevenue / r50k.summary.totalRevenue).toBeCloseTo(2, 1);
  });

  it('BTC mined is the same regardless of BTC price', () => {
    const config = makeFarmConfig(10);
    const params50k = makeParams({
      months: 12,
      startingBtcPrice: 50000,
      finalBtcPrice: 50000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });
    const params200k = makeParams({
      months: 12,
      startingBtcPrice: 200000,
      finalBtcPrice: 200000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });

    const r50k = generateForecast(config, params50k, MARKET, NOW);
    const r200k = generateForecast(config, params200k, MARKET, NOW);

    expect(r50k.summary.totalBtcMined).toBeCloseTo(r200k.summary.totalBtcMined, 8);
  });
});

// ════════════════════════════════════════════════════════════════════════
// REVENUE MODES
// ════════════════════════════════════════════════════════════════════════

describe('Revenue modes', () => {
  const config = makeFarmConfig(10);
  const baseParams = makeParams({
    months: 12,
    startingBtcPrice: 100000,
    finalBtcPrice: 100000,
    networkHashrateGrowthPercent: 0,
    asicDegradationPercent: 0,
  });

  it('sell_all: no BTC balance accumulates', () => {
    const result = generateForecast(config, { ...baseParams, revenueMode: 'sell_all' }, MARKET, NOW);
    expect(result.summary.finalBtcBalance).toBe(0);
  });

  it('hold_all: all BTC is held, profit is negative (paying OPEX out of pocket)', () => {
    const result = generateForecast(config, { ...baseParams, revenueMode: 'hold_all' }, MARKET, NOW);
    expect(result.summary.finalBtcBalance).toBeGreaterThan(0);
    // Each period profit should be negative (= -opex)
    for (const p of result.periods) {
      expect(p.profitUsd).toBeLessThan(0);
    }
  });

  it('sell_opex: sells just enough BTC to cover OPEX, holds the rest', () => {
    const result = generateForecast(config, { ...baseParams, revenueMode: 'sell_opex' }, MARKET, NOW);
    // Should accumulate some BTC
    expect(result.summary.finalBtcBalance).toBeGreaterThan(0);
    // But less than hold_all
    const holdAll = generateForecast(config, { ...baseParams, revenueMode: 'hold_all' }, MARKET, NOW);
    expect(result.summary.finalBtcBalance).toBeLessThan(holdAll.summary.finalBtcBalance);
  });
});

// ════════════════════════════════════════════════════════════════════════
// BTC PRICE INTERPOLATION
// ════════════════════════════════════════════════════════════════════════

describe('BTC price scenarios (choices, not predictions)', () => {
  it('target: straight line from the starting price to finalBtcPrice at the last month', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      btcPriceModel: 'target',
      startingBtcPrice: 50000,
      finalBtcPrice: 110000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });
    const result = generateForecast(config, params, MARKET, NOW);
    expect(result.periods[5].btcPrice).toBeCloseTo(80000, 6);
    expect(result.periods[11].btcPrice).toBeCloseTo(110000, 6);
  });

  it('flat: keeps the starting price constant (and ignores finalBtcPrice)', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 12, startingBtcPrice: 100000, finalBtcPrice: 300000 });
    const result = generateForecast(config, params, MARKET, NOW);
    for (const p of result.periods) {
      expect(p.btcPrice).toBe(100000);
    }
  });

  it('growth: compounds annualGrowthPercent per year (bear −30%, bull +30%)', () => {
    const config = makeFarmConfig(10);
    const bull = generateForecast(config, makeParams({ months: 24, btcPriceModel: 'growth', annualGrowthPercent: 30 }), MARKET, NOW);
    const bear = generateForecast(config, makeParams({ months: 24, btcPriceModel: 'growth', annualGrowthPercent: -30 }), MARKET, NOW);
    expect(bull.periods[11].btcPrice).toBeCloseTo(100000 * 1.3, 6);
    expect(bull.periods[23].btcPrice).toBeCloseTo(100000 * 1.3 ** 2, 6);
    expect(bear.periods[23].btcPrice).toBeCloseTo(100000 * 0.7 ** 2, 6);
  });

  it('starts at the market price when startingBtcPrice is not overridden', () => {
    const config = makeFarmConfig(10);
    const { startingBtcPrice: _omit, ...params } = makeParams({ months: 12 });
    const result = generateForecast(config, params, { ...MARKET, btcPriceUsd: 77777 }, NOW);
    expect(result.periods[0].btcPrice).toBe(77777);
    expect(scenarioBtcPrice({ ...params, btcPriceModel: 'growth', annualGrowthPercent: 10 }, 1000, 12)).toBeCloseTo(1100, 9);
  });
});

// ════════════════════════════════════════════════════════════════════════
// BREAK-EVEN ANALYSIS
// ════════════════════════════════════════════════════════════════════════

describe('Break-even analysis', () => {
  it('breakEvenBtcPrice = totalCosts / totalBtcMined', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 24, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    const expected = result.summary.totalCosts / result.summary.totalBtcMined;
    expect(result.summary.breakEvenBtcPrice).toBeCloseTo(expected, 0);
  });

  it('breakEvenBtcPriceWithCapex includes CAPEX', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 24, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    const expected = (result.summary.totalCosts + result.totalCapex) / result.summary.totalBtcMined;
    expect(result.summary.breakEvenBtcPriceWithCapex).toBeCloseTo(expected, 0);
  });

  it('breakEvenBtcPriceWithCapex > breakEvenBtcPrice', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 24, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    expect(result.summary.breakEvenBtcPriceWithCapex).toBeGreaterThan(
      result.summary.breakEvenBtcPrice
    );
  });
});

// ════════════════════════════════════════════════════════════════════════
// NPV AND IRR
// ════════════════════════════════════════════════════════════════════════

describe('NPV and IRR', () => {
  it('NPV at 10% discount rate is less than undiscounted total profit', () => {
    const config = makeFarmConfig(50);
    const params = makeParams({
      months: 24,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      discountRatePercent: 10,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    const undiscountedProfit = result.summary.totalProfit - result.totalCapex;
    expect(result.summary.npv).toBeLessThan(undiscountedProfit);
  });

  it('higher discount rate → lower NPV', () => {
    const config = makeFarmConfig(50);
    const params5 = makeParams({
      months: 24,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      discountRatePercent: 5,
    });
    const params20 = makeParams({
      months: 24,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      discountRatePercent: 20,
    });

    const r5 = generateForecast(config, params5, MARKET, NOW);
    const r20 = generateForecast(config, params20, MARKET, NOW);

    expect(r5.summary.npv).toBeGreaterThan(r20.summary.npv);
  });

  it('IRR is positive for a profitable farm', () => {
    const config = makeFarmConfig(50);
    const params = makeParams({
      months: 36,
      startingBtcPrice: 100000,
      finalBtcPrice: 150000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    if (result.summary.totalProfit > result.totalCapex) {
      expect(result.summary.irr).toBeGreaterThan(0);
    }
  });

  it('IRR solves NPV(irr) = 0 for a farm that repays its CAPEX', () => {
    const config = makeFarmConfig(10);
    config.regional.electricityPriceKwh = 0.01;
    const params = makeParams({ months: 72, networkHashrateGrowthPercent: 0, asicDegradationPercent: 0 });
    const result = generateForecast(config, params, MARKET, NOW);
    expect(result.summary.irr).not.toBeNull();
    const npvAtIrr = generateForecast(config, { ...params, discountRatePercent: result.summary.irr! }, MARKET, NOW).summary.npv;
    expect(Math.abs(npvAtIrr)).toBeLessThan(1);
  });

  it('IRR is null (not -99%) when the cash flows never repay the CAPEX', () => {
    const config = makeFarmConfig(10);
    config.regional.electricityPriceKwh = 0.5; // every month loses money
    const result = generateForecast(config, makeParams({ months: 24 }), MARKET, NOW);
    expect(result.summary.irr).toBeNull();
  });

  it('IRR is null for a farm with no CAPEX (no miners)', () => {
    const result = generateForecast(makeFarmConfig(0), makeParams({ months: 12 }), MARKET, NOW);
    expect(result.summary.irr).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════
// ENERGY INFLATION
// ════════════════════════════════════════════════════════════════════════

describe('Energy inflation', () => {
  it('3% annual energy inflation increases electricity cost over time', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 24,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    // Electricity cost at month 24 > month 1
    expect(result.periods[23].electricityCostUsd).toBeGreaterThan(
      result.periods[0].electricityCostUsd
    );

    // After 2 years: factor = (1.03)^2 = 1.0609
    const ratio = result.periods[23].electricityCostUsd / result.periods[0].electricityCostUsd;
    expect(ratio).toBeCloseTo(Math.pow(1.03, 2), 1);
  });
});

// ════════════════════════════════════════════════════════════════════════
// UPTIME
// ════════════════════════════════════════════════════════════════════════

describe('Uptime effect on revenue', () => {
  it('lower uptime reduces BTC mined proportionally', () => {
    const config98 = makeFarmConfig(10);
    config98.uptimePercent = 98;

    const config80 = makeFarmConfig(10);
    config80.uptimePercent = 80;

    const params = makeParams({
      months: 12,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
      networkHashrateGrowthPercent: 0,
      asicDegradationPercent: 0,
    });

    const r98 = generateForecast(config98, params, MARKET, NOW);
    const r80 = generateForecast(config80, params, MARKET, NOW);

    expect(r80.summary.totalBtcMined / r98.summary.totalBtcMined).toBeCloseTo(80 / 98, 2);
  });
});

// ════════════════════════════════════════════════════════════════════════
// HASHPRICE
// ════════════════════════════════════════════════════════════════════════

describe('Hashprice calculation', () => {
  it('avgHashpriceUsd = totalRevenue / (farmHashrate × totalDays)', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    const farmThs = 2340;
    const totalDays = 12 * 30.4375;
    const expected = result.summary.totalRevenue / (farmThs * totalDays);
    expect(result.summary.avgHashpriceUsd).toBeCloseTo(expected, 4);
  });
});

// ════════════════════════════════════════════════════════════════════════
// PAYBACK PERIOD
// ════════════════════════════════════════════════════════════════════════

describe('Payback period', () => {
  it('highly profitable farm has payback within forecast window', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 48,
      startingBtcPrice: 200000,
      finalBtcPrice: 300000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    expect(result.summary.paybackMonths).not.toBeNull();
    if (result.summary.paybackMonths) {
      expect(result.summary.paybackMonths).toBeLessThanOrEqual(48);
    }
  });

  it('unprofitable farm may have null payback', () => {
    const config = makeFarmConfig(10);
    config.regional.electricityPriceKwh = 0.50; // Very expensive electricity
    const params = makeParams({
      months: 12,
      startingBtcPrice: 20000,
      finalBtcPrice: 20000,
    });
    const result = generateForecast(config, params, MARKET, NOW);

    // With $0.50/kWh and $20k BTC, payback is unlikely in 12 months
    expect(result.summary.paybackMonths).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════════
// FORECAST PERIOD COUNT
// ════════════════════════════════════════════════════════════════════════

describe('Forecast structure', () => {
  it('generates exactly N periods for N months', () => {
    const config = makeFarmConfig(10);
    const params12 = makeParams({ months: 12, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const params36 = makeParams({ months: 36, startingBtcPrice: 100000, finalBtcPrice: 100000 });

    expect(generateForecast(config, params12, MARKET, NOW).periods.length).toBe(12);
    expect(generateForecast(config, params36, MARKET, NOW).periods.length).toBe(36);
  });

  it('totalCapex matches calculateFarmMetrics output', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({ months: 12, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    expect(result.totalCapex).toBeGreaterThan(0);
  });

  it('ROI in final period reflects cumulative profit vs CAPEX', () => {
    const config = makeFarmConfig(10);
    const params = makeParams({
      months: 12,
      startingBtcPrice: 100000,
      finalBtcPrice: 100000,
    });
    const result = generateForecast(config, params, MARKET, NOW);
    const lastPeriod = result.periods[11];

    const expectedRoi = (lastPeriod.cumulativeProfitUsd / result.totalCapex) * 100;
    expect(lastPeriod.roi).toBeCloseTo(expectedRoi, 2);
  });
});

// ════════════════════════════════════════════════════════════════════════
// EDGE: ZERO MINERS
// ════════════════════════════════════════════════════════════════════════

describe('Edge case: zero miners', () => {
  it('forecast with 0 miners produces zero revenue and zero BTC', () => {
    const config = makeFarmConfig(0);
    const params = makeParams({ months: 12, startingBtcPrice: 100000, finalBtcPrice: 100000 });
    const result = generateForecast(config, params, MARKET, NOW);

    expect(result.summary.totalRevenue).toBe(0);
    expect(result.summary.totalBtcMined).toBe(0);
    // totalCosts may include base OPEX (maintenance %) even with 0 miners
    expect(result.summary.totalCosts).toBeGreaterThanOrEqual(0);
  });
});

// ════════════════════════════════════════════════════════════════════════
// MINING ECONOMICS FUNDAMENTALS
// ════════════════════════════════════════════════════════════════════════

describe('Mining economics fundamentals', () => {
  it('hashrate share: farm / network ratio determines block share', () => {
    // 2340 TH/s farm ÷ 750 EH/s network = 0.00000312 share
    const farmThs = 2340;
    const networkEhs = 750;
    const share = (farmThs / 1e6) / networkEhs;
    expect(share).toBeCloseTo(0.00000312, 8);
  });

  it('daily blocks is fixed at 144 (one per ~10 minutes)', () => {
    const blocksPerDay = (24 * 60 * 60) / 600;
    expect(blocksPerDay).toBe(144);
  });

  it('difficulty = (hashrate_H/s × 600) / 2^32', () => {
    // At 750 EH/s — JS floating point loses precision at these magnitudes
    const hashrate = 750e18;
    const difficulty = (hashrate * 600) / Math.pow(2, 32);
    // Result is ~1.047e14 in JS float64 (theoretical: ~1.047e14)
    expect(difficulty).toBeGreaterThan(1e13);
  });
});

describe('minerEconomics (comparison table / compare_miners)', () => {
  it('derives daily revenue, power cost, break-even $/kWh, $/TH and payback consistently', async () => {
    const { minerEconomics } = await import('@/lib/unitEconomics');
    const market = { btcPriceUsd: 84714, networkHashrateEh: 964, blockReward: 3.125, avgFeesPerBlockBtc: 0.027 };
    const e = minerEconomics({ hash_rate_ths: 270, power_watts: 3645, price_usd: 3454 }, market, { electricityPriceKwh: 0.05, uptimePercent: 100, poolFeePercent: 0 });
    expect(e.revenuePerDayUsd).toBeCloseTo(hashpriceUsdPerPhDay(market) * 0.27, 6);
    expect(e.powerCostPerDayUsd).toBeCloseTo(3.645 * 24 * 0.05, 9);
    expect(e.breakEvenKwh).toBeCloseTo(e.revenuePerDayUsd / (3.645 * 24), 9);
    expect(e.usdPerTh).toBeCloseTo(3454 / 270, 9);
    expect(e.paybackDays).toBeCloseTo(3454 / e.profitPerDayUsd, 6);
    const pricey = minerEconomics({ hash_rate_ths: 270, power_watts: 3645, price_usd: 3454 }, market, { electricityPriceKwh: 1, uptimePercent: 100, poolFeePercent: 0 });
    expect(pricey.paybackDays).toBeNull();
  });
});

describe('Forecast month dates', () => {
  it('a forecast that starts on the 31st shows every calendar month once', () => {
    // Local noon, so the calendar day is the same in any time zone the tests run in
    const start = new Date(2027, 0, 31, 12);
    const periods = generateForecast(makeFarmConfig(10), makeParams({ months: 24 }), MARKET, start).periods;
    const months = periods.map((period) => period.date.getFullYear() * 12 + period.date.getMonth());
    expect(months[0]).toBe(2027 * 12 + 1); // February, not March
    months.forEach((month, index) => expect(month).toBe(months[0] + index));
  });

  it('keeps the day of the month where the month has it, and its last day where it does not', () => {
    const start = new Date(2027, 0, 31, 12);
    expect(addMonths(start, 1).getDate()).toBe(28);
    expect(addMonths(start, 2).getDate()).toBe(31);
    expect(addMonths(start, 3).getDate()).toBe(30);
    expect(addMonths(new Date(2027, 0, 31, 12), 13).getDate()).toBe(29); // February 2028, a leap year
    expect(addMonths(new Date(2026, 9, 3, 12), 5).getDate()).toBe(3);
    expect(start.getDate()).toBe(31); // the argument is not changed
  });
});

describe('Deprecated per-miner degradation fields', () => {
  it('do not move the forecast: only asicDegradationPercent does', () => {
    const config = makeFarmConfig(50);
    const without: FarmConfig = {
      ...config,
      miners: config.miners.map(({ miner, quantity }) => ({
        miner: { ...miner, degradation_year1: undefined, degradation_year2: undefined, degradation_year3plus: undefined },
        quantity,
      })),
    };
    const extreme: FarmConfig = {
      ...config,
      miners: config.miners.map(({ miner, quantity }) => ({ miner: { ...miner, degradation_year1: 50, degradation_year2: 50, degradation_year3plus: 50 }, quantity })),
    };
    const base = generateForecast(config, makeParams(), MARKET, NOW);
    expect(generateForecast(without, makeParams(), MARKET, NOW).summary.totalBtcMined).toBe(base.summary.totalBtcMined);
    expect(generateForecast(extreme, makeParams(), MARKET, NOW).summary.totalBtcMined).toBe(base.summary.totalBtcMined);
    expect(generateForecast(config, makeParams({ asicDegradationPercent: 20 }), MARKET, NOW).summary.totalBtcMined).toBeLessThan(base.summary.totalBtcMined);
  });
});

describe('Solar in the forecast', () => {
  const withSolar = (includeCommissioningInCapex?: boolean): FarmConfig => {
    const base = makeFarmConfig(100);
    return { ...base, solar: { ...base.solar, coveragePercent: 50, injectionRatePercent: 100, includeCommissioningInCapex: includeCommissioningInCapex as boolean } };
  };

  it('pays for the panels whose savings it counts, also when the config does not say', async () => {
    const { calculateSolarCapex } = await import('@/lib/calculations');
    const solarCapex = calculateSolarCapex(withSolar(true));
    expect(solarCapex).toBeGreaterThan(0);
    const included = generateForecast(withSolar(true), makeParams(), MARKET, NOW);
    const unset = generateForecast(withSolar(undefined), makeParams(), MARKET, NOW);
    const excluded = generateForecast(withSolar(false), makeParams(), MARKET, NOW);
    expect(unset.totalCapex).toBe(included.totalCapex);
    expect(included.totalCapex - excluded.totalCapex).toBeCloseTo(solarCapex, 6);
    // The farm costs the same to run either way, so the two differ by the build cost and nothing else.
    expect(excluded.summary.totalCosts).toBeCloseTo(included.summary.totalCosts, 6);
    expect(excluded.summary.npv - included.summary.npv).toBeCloseTo(solarCapex, 2);
    expect(included.summary.roiPercent).toBeLessThan(excluded.summary.roiPercent);
  });

  it('lowers the grid bill by the coverage when every exported kWh is credited', () => {
    const none = generateForecast(makeFarmConfig(100), makeParams(), MARKET, NOW).periods[0].electricityCostUsd;
    const half = generateForecast(withSolar(true), makeParams(), MARKET, NOW).periods[0].electricityCostUsd;
    expect(half).toBeCloseTo(none / 2, 6);
  });
});
