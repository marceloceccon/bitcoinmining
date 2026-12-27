"use client";

import { useMemo } from "react";
import { Zap, Flame, Gauge, DollarSign, TrendingUp, Factory, Volume2, CircuitBoard } from "lucide-react";
import Card from "./ui/Card";
import Tooltip from "./ui/Tooltip";
import { useFarmStore } from "@/lib/store";
import { useCalculation, useMarket } from "@/lib/apiClient";
import { dailyBtcMined, monthlyBtcMined } from "@/lib/unitEconomics";
import { LINE_VOLTAGE, PHASE_VOLTAGE } from "@/lib/calculations";
import { autoSelectTransformer, NO_TRANSFORMER_THRESHOLD_KVA } from "@/lib/transformerData";
import {
  formatHashRate,
  formatPower,
  formatUsd,
  formatNumber,
  formatBtc,
} from "@/lib/utils";

export default function MetricsDashboard() {
  const config = useFarmStore((state) => state.config);
  const market = useMarket();
  const { data: calcData, loading: calcLoading } = useCalculation(config);
  const dryCoolers = useFarmStore((s) => s.dryCoolerCatalog);
  const airFans = useFarmStore((s) => s.airFanCatalog);

  const { networkHashrateEh, blockReward, btcPriceUsd, hashpriceUsdPhDay: marketHashprice } = market;

  const metrics = calcData?.metrics ?? null;

  if (!metrics) {
    return (
      <Card>
        <div className="text-center py-12">
          <div className="text-4xl mb-4 text-faint">--</div>
          <h3 className="text-lg font-semibold text-fg mb-2">
            No Metrics Yet
          </h3>
          <p className="text-muted">
            Add miners to see farm calculations
          </p>
        </div>
      </Card>
    );
  }

  const metricItems = [
    {
      icon: Zap,
      label: "Total Hash Rate",
      value: formatHashRate(metrics.totalHashRateThs),
      color: "text-fg",
    },
    {
      icon: Gauge,
      label: "Power Draw",
      value: formatPower(metrics.totalPowerKw),
      color: "text-warn",
    },
    {
      icon: Zap,
      label: "Monthly kWh",
      value: formatNumber(metrics.monthlyKwh),
      color: "text-cool",
    },
    {
      icon: Flame,
      label: "Heat Output",
      value: `${formatNumber(metrics.heatOutputBtuPerHour)} BTU/h`,
      color: "text-bad",
    },
    {
      icon: Gauge,
      label: "Electrical Current",
      value:
        metrics.electricalPhases === 3
          ? `${metrics.lineCurrentAmps.toFixed(1)} A per line · 3-phase ${LINE_VOLTAGE}/${PHASE_VOLTAGE} V`
          : `${metrics.lineCurrentAmps.toFixed(1)} A · ${PHASE_VOLTAGE} V single-phase`,
      color: "text-muted",
    },
    {
      icon: Factory,
      label: "Transformer",
      value: metrics.transformerKva < NO_TRANSFORMER_THRESHOLD_KVA
        ? `${metrics.transformerKva.toFixed(0)} kVA (not needed)`
        : `${metrics.transformerKva.toFixed(0)} kVA`,
      color: "text-good",
    },
  ];

  const farmHashrateThs = calcData?.totalHashRateThs ?? 0;
  const monthlyBtc = monthlyBtcMined(farmHashrateThs, market, config);
  const costPerBtc = monthlyBtc > 0 ? metrics.monthlyOpex / monthlyBtc : 0;

  const farmPh = farmHashrateThs / 1e3;
  const farmDailyBtc = dailyBtcMined(farmHashrateThs, market, config);
  const farmHashprice = farmPh > 0 && btcPriceUsd > 0 ? (farmDailyBtc * btcPriceUsd) / farmPh : 0;

  const isContainerSetup = config.infrastructureType === "containers";
  const transformerInfo = autoSelectTransformer(metrics.transformerKva);

  const costBreakdown = [
    { label: "Miners (hardware)", value: metrics.minerCost },
    { label: transformerInfo
        ? `Transformer: ${transformerInfo.model.kva_rating} kVA ${transformerInfo.model.phase === 3 ? '3-Ph' : '1-Ph'}${transformerInfo.quantity > 1 ? ` x${transformerInfo.quantity}` : ''}`
        : "Transformer (not needed)", value: metrics.transformerCost },
    { label: "Cables & Wiring", value: metrics.cableCost },
    { label: isContainerSetup ? "Steel Racks (inside containers)" : "Steel Racks", value: metrics.rackCost },
    ...(metrics.containerCost > 0 ? [{ label: "Container Shells", value: metrics.containerCost }] : []),
    ...(metrics.coolingCost > 0 ? [{ label: "Cooling", value: metrics.coolingCost }] : []),
    ...(metrics.solarCapex > 0
      ? [metrics.solarCapexInTotal > 0
          ? { label: "Solar Farm", value: metrics.solarCapexInTotal }
          : { label: `Solar Farm (${formatUsd(metrics.solarCapex)}, paid for outside this project)`, value: 0 }]
      : []),
    { label: "Deployment Labor", value: metrics.laborCost },
    { label: "Cables & Breakers", value: metrics.cablesAndBreakers },
    ...(metrics.dryCoolerCapex > 0 ? [{ label: "Dry Coolers", value: metrics.dryCoolerCapex }] : []),
    ...(metrics.airFanCapex > 0 ? [{ label: "Air Cooling Fans", value: metrics.airFanCapex }] : []),
    ...(metrics.importTaxCapex > 0 ? [{ label: "Import Taxes", value: metrics.importTaxCapex }] : []),
  ];


  const isProfitable = btcPriceUsd > 0 && costPerBtc > 0 && costPerBtc < btcPriceUsd;
  const isMarginal = btcPriceUsd > 0 && costPerBtc > 0 && costPerBtc >= btcPriceUsd * 0.8 && costPerBtc < btcPriceUsd;
  const isUnprofitable = btcPriceUsd > 0 && costPerBtc > 0 && costPerBtc >= btcPriceUsd;

  const networkLabel = market.isLive
    ? `Live: ${formatNumber(networkHashrateEh, 1)} EH/s`
    : `Offline estimate: ${formatNumber(networkHashrateEh, 0)} EH/s`;

  return (
    <div className="space-y-6">
      {/* Metrics Grid */}
      <Card>
        <h2 className="text-lg font-bold text-fg mb-4">Live Metrics</h2>
        <div className="space-y-2">
          {metricItems.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="flex items-center justify-between p-3 inset"
              >
                <div className="flex items-center gap-3">
                  <Icon className={`h-4 w-4 ${item.color}`} />
                  <span className="text-sm text-muted">{item.label}</span>
                </div>
                <span className="font-mono font-semibold text-fg text-sm tabular-nums">{item.value}</span>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Cost Breakdown */}
      <Card>
        <h2 className="text-lg font-bold text-fg mb-4">Cost Breakdown</h2>
        <div className="space-y-1">
          {costBreakdown.map((item) => {
            const share = metrics.totalCapex > 0 ? item.value / metrics.totalCapex : 0;
            return (
              <div key={item.label} className="relative overflow-hidden rounded px-2 py-1.5 text-sm">
                {/* share of CAPEX as a hairline bar behind the row */}
                <span aria-hidden className="absolute inset-y-0 left-0 bg-fg/[0.07]" style={{ width: `${share * 100}%` }} />
                <span className="relative flex justify-between gap-3">
                  <span className="text-muted">{item.label}</span>
                  <span className="font-mono font-medium tabular-nums text-fg-2">
                    {formatUsd(item.value)}
                    <span className="ml-2 inline-block w-9 text-right text-xs text-faint">{share >= 0.005 ? `${Math.round(share * 100)}%` : ""}</span>
                  </span>
                </span>
              </div>
            );
          })}

          <div className="pt-3 mt-3 border-t border-line flex justify-between font-semibold">
            <span className="text-fg">Total CAPEX</span>
            <span className="text-fg font-mono text-lg tabular-nums">
              {formatUsd(metrics.totalCapex)}
            </span>
          </div>
        </div>
      </Card>

      {/* Bitcoin Mined */}
      <Card>
        <h2 className="text-lg font-bold text-fg mb-4 flex items-center gap-1">
          Price of Bitcoin Mined
          <Tooltip content={`Estimated monthly BTC at current network conditions (${networkLabel}, ${blockReward} BTC subsidy + ${market.avgFeesPerBlockBtc.toFixed(3)} BTC fees per block). Does not account for future difficulty growth or ASIC degradation.`} />
        </h2>
        <div className="text-center py-3 mb-3 inset">
          <div className="text-2xl font-bold text-warn font-mono tabular-nums">
            {formatBtc(monthlyBtc, 6)}
          </div>
          <div className="text-sm text-muted mt-1">BTC / month</div>
        </div>
        <div className="space-y-1 mb-3">
          <div className="flex justify-between text-sm px-2 py-1.5 rounded row-hover">
            <span className="text-muted">Yearly BTC Mined</span>
            <span className="font-mono font-medium text-warn tabular-nums">{formatBtc(monthlyBtc * 12, 6)}</span>
          </div>
          {marketHashprice > 0 && (
            <>
              <div className="flex justify-between text-sm px-2 py-1.5 rounded row-hover">
                <span className="text-muted flex items-center gap-1">
                  Market Hashprice
                  <Tooltip content="Daily revenue per PH/s at current network conditions. This is the industry benchmark miners use to evaluate profitability." />
                </span>
                <span className="font-mono font-medium text-fg-2 tabular-nums">${marketHashprice.toFixed(2)}/PH/day</span>
              </div>
              {farmHashprice > 0 && (
                <div className="flex justify-between text-sm px-2 py-1.5 rounded row-hover">
                  <span className="text-muted flex items-center gap-1">
                    Your Hashprice
                    <Tooltip content="Your farm's effective daily revenue per PH/s, accounting for pool fees and uptime." />
                  </span>
                  <span className="font-mono font-medium text-fg tabular-nums">${farmHashprice.toFixed(2)}/PH/day</span>
                </div>
              )}
            </>
          )}
        </div>
        <div className="pt-3 border-t border-line">
          <div className="flex justify-between font-semibold">
            <span className="text-fg">Cost per BTC</span>
            <span className="text-fg font-mono text-lg tabular-nums">
              {formatUsd(costPerBtc)}
            </span>
          </div>
          {btcPriceUsd > 0 && costPerBtc > 0 && (
            <div className={`mt-2 text-center text-sm font-semibold py-2 rounded ${
              isUnprofitable
                ? "note-bad text-bad"
                : isMarginal
                  ? "note-warn text-warn"
                  : "note-good text-good"
            }`}>
              {isUnprofitable
                ? `Unprofitable at ${formatUsd(btcPriceUsd)}/BTC`
                : isMarginal
                  ? `Marginal at ${formatUsd(btcPriceUsd)}/BTC (${((1 - costPerBtc / btcPriceUsd) * 100).toFixed(0)}% margin)`
                  : `Profitable at ${formatUsd(btcPriceUsd)}/BTC (${((1 - costPerBtc / btcPriceUsd) * 100).toFixed(0)}% margin)`
              }
            </div>
          )}
        </div>
      </Card>

      {/* OPEX */}
      <Card>
        <h2 className="text-lg font-bold text-fg mb-4">Monthly OPEX</h2>
        {(metrics.monthlySolarMaintenance > 0 || metrics.maintenanceLaborOpex > 0) && (
          <div className="space-y-1 mb-3">
            {metrics.monthlySolarMaintenance > 0 && (
              <div className="flex justify-between text-sm px-2 py-1.5 rounded row-hover">
                <span className="text-muted">Solar Maintenance</span>
                <span className="font-mono font-medium text-fg-2 tabular-nums">{formatUsd(metrics.monthlySolarMaintenance)}</span>
              </div>
            )}
            {metrics.maintenanceLaborOpex > 0 && (
              <div className="flex justify-between text-sm px-2 py-1.5 rounded row-hover">
                <span className="text-muted">Maintenance Labor</span>
                <span className="font-mono font-medium text-fg-2 tabular-nums">{formatUsd(metrics.maintenanceLaborOpex)}</span>
              </div>
            )}
          </div>
        )}
        <div className="text-center py-4">
          <div className="text-3xl font-bold text-fg font-mono tabular-nums">
            {formatUsd(metrics.monthlyOpex)}
          </div>
          <div className="text-sm text-muted mt-2 font-mono tabular-nums">
            = {formatUsd(metrics.monthlyOpex * 12)}/year
          </div>
        </div>
      </Card>

      {/* Noise Level */}
      <NoiseCard config={config} dryCoolers={dryCoolers} airFans={airFans} />

      {/* Electrical Panel */}
      <BreakerCard totalPowerKw={metrics.totalPowerKw} totalAmps={metrics.electricalCurrentAmps} lineAmps={metrics.lineCurrentAmps} phases={metrics.electricalPhases} />
    </div>
  );
}

// ─── Noise Calculator ─────────────────────────────────────────────────────────

const NOISE_REFS = [
  { db: 30, label: "Quiet library" },
  { db: 50, label: "Normal conversation" },
  { db: 60, label: "Busy office" },
  { db: 70, label: "Vacuum cleaner" },
  { db: 75, label: "Busy traffic" },
  { db: 80, label: "Factory floor" },
  { db: 85, label: "OSHA 8h limit" },
  { db: 90, label: "Lawn mower" },
  { db: 100, label: "Chainsaw" },
  { db: 110, label: "Rock concert" },
];

import type { FarmConfig, DryCoolerModel, AirFanModel } from "@/types";

function NoiseCard({ config, dryCoolers, airFans }: { config: FarmConfig; dryCoolers: DryCoolerModel[]; airFans: AirFanModel[] }) {
  const MINER_DB = 75;
  const totalMiners = config.miners.reduce((sum, { quantity }) => sum + quantity, 0);
  if (totalMiners === 0) return null;

  const temperature = config.temperature ?? { location: null, dryCoolerSelections: [], airFanSelections: [] };

  const minerNoise = totalMiners > 0 ? MINER_DB + 10 * Math.log10(totalMiners) : 0;

  let maxFanDb = 0;
  let totalFans = 0;
  for (const sel of temperature.airFanSelections) {
    const model = airFans.find((m) => m.model === sel.model);
    if (model) {
      maxFanDb = Math.max(maxFanDb, model.noise_db);
      totalFans += sel.quantity;
    }
  }
  const fanNoise = totalFans > 0 && maxFanDb > 0 ? maxFanDb + 10 * Math.log10(totalFans) : 0;

  let maxCoolerDb = 0;
  let totalCoolers = 0;
  for (const sel of temperature.dryCoolerSelections) {
    const model = dryCoolers.find((m) => m.model === sel.model);
    if (model) {
      maxCoolerDb = Math.max(maxCoolerDb, model.sound_dba);
      totalCoolers += sel.quantity;
    }
  }
  const coolerNoise = totalCoolers > 0 && maxCoolerDb > 0 ? maxCoolerDb + 10 * Math.log10(totalCoolers) : 0;

  const sources = [minerNoise, fanNoise, coolerNoise].filter((n) => n > 0);
  const totalNoise = sources.length > 0
    ? 10 * Math.log10(sources.reduce((sum, db) => sum + Math.pow(10, db / 10), 0))
    : 0;

  const closestRef = NOISE_REFS.reduce((prev, curr) =>
    Math.abs(curr.db - totalNoise) < Math.abs(prev.db - totalNoise) ? curr : prev
  );

  const noiseColor = totalNoise >= 85 ? "text-bad" : totalNoise >= 75 ? "text-warn" : "text-good";

  return (
    <Card>
      <h2 className="text-lg font-bold text-fg mb-4 flex items-center gap-2">
        <Volume2 className="h-4 w-4 text-fg-2" />
        Noise Level
        <Tooltip content="Estimated combined noise from all miners (~75 dB each), fans, and dry coolers using logarithmic dB addition. Actual levels depend on enclosure and distance." />
      </h2>
      <div className="text-center py-2 mb-3">
        <div className={`text-3xl font-bold font-mono tabular-nums ${noiseColor}`}>
          {totalNoise.toFixed(0)} dB
        </div>
        <div className="text-sm text-muted mt-1">
          Similar to: {closestRef.label} ({closestRef.db} dB)
        </div>
      </div>
      <div className="space-y-1 text-sm">
        {minerNoise > 0 && (
          <div className="flex justify-between px-2 py-1 rounded row-hover">
            <span className="text-muted">Miners ({totalMiners} units)</span>
            <span className="font-mono text-fg-2 tabular-nums">{minerNoise.toFixed(0)} dB</span>
          </div>
        )}
        {fanNoise > 0 && (
          <div className="flex justify-between px-2 py-1 rounded row-hover">
            <span className="text-muted">Air Fans ({totalFans} units)</span>
            <span className="font-mono text-fg-2 tabular-nums">{fanNoise.toFixed(0)} dB</span>
          </div>
        )}
        {coolerNoise > 0 && (
          <div className="flex justify-between px-2 py-1 rounded row-hover">
            <span className="text-muted">Dry Coolers ({totalCoolers} units)</span>
            <span className="font-mono text-fg-2 tabular-nums">{coolerNoise.toFixed(0)} dB</span>
          </div>
        )}
      </div>
      {totalNoise >= 85 && (
        <div className="mt-3 p-2 note-bad rounded text-xs text-bad">
          Above OSHA 85 dB 8-hour limit. Hearing protection required.
        </div>
      )}
    </Card>
  );
}

// ─── Electrical Panel / Breaker Planner ───────────────────────────────────────

const BREAKER_SIZES = [20, 30, 40, 50, 60, 100, 200] as const;

/**
 * `totalAmps` is the whole load as one 220 V circuit; it counts the 220 V
 * branch circuits. `lineAmps` is what each line conductor carries, which is
 * what the main breaker sees: a third of the total on three phases.
 */
function BreakerCard({ totalPowerKw, totalAmps, lineAmps, phases }: { totalPowerKw: number; totalAmps: number; lineAmps: number; phases: 1 | 3 }) {
  if (totalPowerKw <= 0) return null;

  const mainBreakerAmps = lineAmps / 0.8;
  const mainBreakerSize = BREAKER_SIZES.find((s) => s >= mainBreakerAmps) ?? Math.ceil(mainBreakerAmps / 100) * 100;

  const branchBreakerAmps = 30;
  const usableAmpsPerCircuit = branchBreakerAmps * 0.8;
  const circuitsNeeded = Math.ceil(totalAmps / usableAmpsPerCircuit);

  const panelSlots = Math.ceil(circuitsNeeded / 2) * 2;
  const panelSize = panelSlots <= 20 ? 20 : panelSlots <= 30 ? 30 : panelSlots <= 42 ? 42 : Math.ceil(panelSlots / 42) * 42;
  const panelCount = Math.ceil(panelSlots / 42);

  return (
    <Card>
      <h2 className="text-lg font-bold text-fg mb-4 flex items-center gap-2">
        <CircuitBoard className="h-4 w-4 text-fg-2" />
        Electrical Panel
        <Tooltip content={`Estimated panel sizing based on the NEC 80% continuous load rule. Miners run at ${PHASE_VOLTAGE} V between line and neutral on 30 A branch breakers. From 75 kVA the transformer is three-phase (${LINE_VOLTAGE}/${PHASE_VOLTAGE} V), and each line carries a third of the load. Balanced load and unity power factor assumed. Verify with a licensed electrician.`} />
      </h2>
      <div className="space-y-1 text-sm">
        <div className="flex justify-between px-2 py-1.5 rounded row-hover">
          <span className="text-muted">Total Load</span>
          <span className="font-mono font-medium text-fg-2 tabular-nums">
            {phases === 3 ? `${lineAmps.toFixed(0)} A per line` : `${lineAmps.toFixed(0)} A @ ${PHASE_VOLTAGE} V`}
          </span>
        </div>
        <div className="flex justify-between px-2 py-1.5 rounded row-hover">
          <span className="text-muted flex items-center gap-1">
            Main Breaker
            <Tooltip content={phases === 3 ? "Minimum three-pole main breaker per the NEC 80% rule: current per line / 0.8, rounded up to the nearest standard size." : "Minimum main breaker size per NEC 80% rule: continuous load / 0.8. Round up to nearest standard size."} />
          </span>
          <span className="font-mono font-medium text-fg-2 tabular-nums">{mainBreakerSize} A</span>
        </div>
        <div className="flex justify-between px-2 py-1.5 rounded row-hover">
          <span className="text-muted flex items-center gap-1">
            Branch Circuits (30A)
            <Tooltip content={`Number of 30A branch circuits needed. Each circuit supports 24A continuous (80% of 30A) at ${PHASE_VOLTAGE} V = 5.28 kW per circuit.${phases === 3 ? " On three phases they are spread evenly over the three lines." : ""}`} />
          </span>
          <span className="font-mono font-medium text-fg-2 tabular-nums">{circuitsNeeded} circuits</span>
        </div>
        <div className="flex justify-between px-2 py-1.5 rounded row-hover">
          <span className="text-muted">Panel Size</span>
          <span className="font-mono font-medium text-fg-2 tabular-nums">
            {panelCount > 1 ? `${panelCount}x ` : ""}{panelSize}-slot
          </span>
        </div>
        <div className="flex justify-between px-2 py-1.5 rounded row-hover">
          <span className="text-muted">Supply</span>
          <span className="font-mono font-medium text-fg-2 tabular-nums">
            {phases === 3 ? `3-phase ${LINE_VOLTAGE}/${PHASE_VOLTAGE} V` : `Single-phase ${PHASE_VOLTAGE} V`}
          </span>
        </div>
      </div>
    </Card>
  );
}
