/**
 * The forecast as a sequence the 3D twin can play: one frame per month, with
 * the halving and the payback month marked. Every value is read from the
 * forecast the calculators already show; nothing is recomputed.
 */
import type { ForecastParams, ForecastResult } from '@/types';

export interface TimelineFrame {
  index: number;
  /** Months from today, starting at 1 */
  month: number;
  date: Date;
  /** "Apr 2028" */
  label: string;
  blockReward: number;
  btcPrice: number;
  btcMined: number;
  revenueUsd: number;
  opexUsd: number;
  /** Revenue minus operating cost for the month */
  marginUsd: number;
  /** Running revenue minus operating cost, less the CAPEX: crosses zero at payback */
  netPositionUsd: number;
  /** The month the block subsidy drops */
  halving: boolean;
  paidBack: boolean;
}

export interface Timeline {
  frames: TimelineFrame[];
  /** Frame in which the subsidy halves; null when the horizon ends before it */
  halvingIndex: number | null;
  /** First frame at or after payback; null when the farm never repays within the horizon */
  paybackIndex: number | null;
  totalCapex: number;
  /** Largest absolute monthly margin, for scaling bars */
  marginScale: number;
  /** BTC mined in the first month, for scaling the mined-coin rate */
  firstBtcMined: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function buildTimeline(forecast: ForecastResult): Timeline {
  let running = -forecast.totalCapex;
  let halvingIndex: number | null = null;
  let paybackIndex: number | null = null;
  const frames = forecast.periods.map((period, index): TimelineFrame => {
    const previous = forecast.periods[index - 1];
    const date = new Date(period.date);
    const marginUsd = period.miningRevenueUsd - period.opexUsd;
    running += marginUsd;
    // The forecast averages the subsidy over each month, so the drop can straddle two frames: mark the first.
    const halving = previous !== undefined && period.blockReward < previous.blockReward - 1e-9 && halvingIndex === null;
    if (halving) halvingIndex = index;
    if (paybackIndex === null && running >= 0) paybackIndex = index;
    return {
      index,
      month: period.month,
      date,
      label: `${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`,
      blockReward: period.blockReward,
      btcPrice: period.btcPrice,
      btcMined: period.btcMined,
      revenueUsd: period.miningRevenueUsd,
      opexUsd: period.opexUsd,
      marginUsd,
      netPositionUsd: running,
      halving,
      paidBack: paybackIndex !== null,
    };
  });
  return {
    frames,
    halvingIndex,
    paybackIndex,
    totalCapex: forecast.totalCapex,
    marginScale: frames.reduce((max, frame) => Math.max(max, Math.abs(frame.marginUsd)), 0),
    firstBtcMined: frames[0]?.btcMined ?? 0,
  };
}

const HORIZONS: ForecastParams['months'][] = [12, 24, 36, 48, 72];

/** The shortest forecast horizon that reaches a year past the next halving, so the twin can play through it. */
export function horizonThroughHalving(halvingDate: string, now: Date): ForecastParams['months'] {
  const months = (new Date(halvingDate).getTime() - now.getTime()) / (30.4375 * 86_400_000) + 12;
  return HORIZONS.find((horizon) => horizon >= months) ?? 72;
}

/**
 * The horizon the twin's forecast clock plays: the one set in Projections,
 * made longer only when it would stop short of the next halving, so a month
 * shows the same figures here as it does there. A target-price scenario is
 * left as set: its price path is drawn to the last month, so a longer horizon
 * would change every month before it.
 */
export function clockHorizon(
  params: Pick<ForecastParams, 'months' | 'btcPriceModel'>,
  halvingDate: string | null | undefined,
  now: Date,
): ForecastParams['months'] {
  if (!halvingDate || params.btcPriceModel === 'target') return params.months;
  const reach = horizonThroughHalving(halvingDate, now);
  return reach > params.months ? reach : params.months;
}
