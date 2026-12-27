/**
 * The 3D twin's site model: every object the scene draws, in metres. Pure
 * data, no three.js.
 *
 * Layout frame: x runs along the site from the grid connection to the heat
 * rejection, y is up, and +z is the front: the side that faces the equator
 * (south in the northern hemisphere), where the sun and the default camera
 * are. The site is never turned: for a southern site the scene turns the sun's
 * compass direction half round instead, which is the same geometry.
 */

export type V3 = readonly [number, number, number];

/** A box turned about the vertical axis. `size` is [x, y, z] before the turn. */
export interface Placed {
  key: string;
  center: V3;
  size: V3;
  /** Radians about y; 0 leaves the box's local +z pointing to the front */
  yaw: number;
}

/** How a dimension was obtained */
export type DimensionBasis =
  /** The maker's own manual, datasheet or product page for this model */
  | 'spec'
  /** A third-party listing for this exact model */
  | 'reseller'
  /** The maker's document for a sibling in the same series */
  | 'family'
  /** Nothing published: borrowed from the reference model of its class */
  | 'estimate';

export interface MinerDimensions {
  /** Front to back, along the airflow, metres */
  length: number;
  width: number;
  height: number;
  basis: DimensionBasis;
  source: string;
  /** The model the figures were borrowed from, for `family` and `estimate` */
  borrowedFrom?: string;
  /** Coolant flow per unit the maker asks for, litres per minute [min, max] */
  coolantLpm?: readonly [number, number];
}

/** How the engine cools a miner: `watercooled` units get dry coolers, the rest get fans */
export type CoolingClass = 'air' | 'liquid';

/**
 * A block of identical miners on one shelf wall. The renderer instances them:
 * slot s sits at origin + floor(s / levels) · colStep + (s % levels) · levelStep.
 */
export interface MinerGrid {
  key: string;
  housingKey: string;
  minerId: string;
  minerName: string;
  cooling: CoolingClass;
  dims: MinerDimensions;
  /** Centre of slot 0 */
  origin: V3;
  colStep: V3;
  levelStep: V3;
  levels: number;
  count: number;
  /** Direction the exhaust leaves, radians about y (0 = towards the front) */
  yaw: number;
  /** Drawn where it would have to go, but the wall has no room for it */
  overflow: boolean;
}

export type HousingKind = 'container' | 'rack';

export interface HousingUnit extends Placed {
  kind: HousingKind;
  index: number;
  cooling: CoolingClass | 'mixed';
  miners: number;
  /** The engine's capacity constant for this kind of unit */
  engineCapacity: number;
  /** How many of its first miner model the shelf walls hold at the twin's clearances */
  physicalCapacity: number;
  /** Miners the walls have no room for */
  overflow: number;
  /** Miner power plus its parasitic share, kW */
  powerKw: number;
  airHeatKw: number;
  liquidHeatKw: number;
  /** Walkway left between the two shelf walls, metres (containers only) */
  aisle: number | null;
  /** Unit vector the first shelf wall exhausts towards, on the ground plane [x, z] */
  exhaust: readonly [number, number];
  grids: MinerGrid[];
}

export interface FanUnit extends Placed {
  model: string;
  /** Blade diameter, metres */
  diameter: number;
  rpm: number;
  ratedM3h: number;
  /** Its share of the airflow the farm needs, m³/h */
  airflowM3h: number;
  /** Air speed through the blade disc at that share, m/s */
  faceVelocity: number;
  powerW: number;
  /** The housing unit whose wall carries it; null on the rack room's exhaust wall */
  housingKey: string | null;
  /** false = the wall it belongs to has no room for it */
  fits: boolean;
}

export interface DryCoolerUnit extends Placed {
  model: string;
  fanCount: number;
  /** Fan diameter, metres (0 when the model name does not state it) */
  fanDiameter: number;
  ratedKw: number;
  /** Rated capacity after the site's derating, kW */
  capacityKw: number;
  /** Its share of the heat the liquid-cooled miners reject, kW */
  heatKw: number;
  airflowM3h: number;
  waterFlowM3h: number;
}

export interface TransformerUnit extends Placed {
  kva: number;
  phase: 1 | 3;
  mount: 'pad' | 'pole';
  model: string;
  basis: DimensionBasis;
  source: string;
}

export interface PanelUnit extends Placed {
  /** Power it distributes, kW */
  powerKw: number;
  /** Keys of the housing units it feeds */
  feeds: string[];
}

export type RunKind = 'grid' | 'power' | 'supply' | 'return';

/** A cable or pipe route as a polyline */
export interface Run {
  key: string;
  kind: RunKind;
  points: V3[];
  /** Power carried, kW (grid and power runs) */
  powerKw: number;
  /** Heat carried, kW (supply and return runs) */
  heatKw: number;
}

export interface SolarField extends Placed {
  panels: number;
  /** Panels the scene draws (capped for very large fields) */
  panelsDrawn: number;
  rows: number;
  perRow: number;
  /** [length, width, thickness] of one module, metres */
  module: V3;
  /** Distance between rows, front to back, metres */
  rowPitch: number;
  /** Distance between modules along a row, metres */
  colPitch: number;
  tiltDeg: number;
  installedKw: number;
  /** The engine's figure for the land the field takes, m² */
  areaM2: number;
}

export type FindingSeverity = 'warn' | 'info';

/** Something the to-scale model shows that the engine's numbers alone do not. */
export interface Finding {
  id: string;
  severity: FindingSeverity;
  title: string;
  detail: string;
  /** Keys of the objects it concerns, for highlighting */
  keys: string[];
}

/** Engineering quantities behind the scene's motion and colour. All come from the engine's numbers. */
export interface SiteFlows {
  /** The site's design maximum ambient, °C */
  ambientC: number;
  /** Air temperature rise the engine sizes airflow for, K */
  airDeltaT: number;
  exhaustC: number;
  airHeatKw: number;
  airRequiredM3h: number;
  airCapacityM3h: number;
  /** Required over installed airflow; null without fans */
  airUtilisation: number | null;
  /** Mean air speed through the fans' blade discs, m/s; null without fans */
  fanFaceVelocity: number | null;
  liquidHeatKw: number;
  liquidCapacityKw: number;
  liquidUtilisation: number | null;
  derating: number;
  /** Coolant the liquid-cooled miners ask for in total, m³/h [min, max]; null when a model's flow is unpublished */
  coolantM3h: readonly [number, number] | null;
  /** Coolant temperature rise at those flows, K [at max flow, at min flow] */
  coolantDeltaT: readonly [number, number] | null;
  /** Water temperature range the selected dry coolers are rated at, K; null without dry coolers */
  ratedCoolantDeltaT: number | null;
  /** Rise of the air through the dry coolers at their catalog airflow, K; null without dry coolers */
  coolerAirDeltaT: number | null;
  powerKw: number;
  kva: number;
  /** Required over installed kVA; null without a transformer */
  transformerLoad: number | null;
  /** The whole load as one 220 V single-phase circuit (the engine's `electricalCurrentAmps`) */
  ampsSinglePhase: number;
  /** The engine's current in each line of a 380/220 V three-phase supply; null on single-phase */
  ampsPerLine: number | null;
}

export interface SiteBounds {
  min: V3;
  max: V3;
}

export interface SiteLayout {
  empty: boolean;
  infrastructure: 'containers' | 'racks';
  housing: HousingUnit[];
  /** Floor of the room the racks stand in. The engine prices no building, so it is drawn as an outline. */
  building: Placed | null;
  /** The frame on the room's front edge that carries the exhaust fans (racks only) */
  exhaustWall: Placed | null;
  fans: FanUnit[];
  dryCoolers: DryCoolerUnit[];
  transformers: TransformerUnit[];
  /** Low-voltage switchboard, or the service panel of a farm that needs no transformer */
  switchboard: Placed | null;
  panels: PanelUnit[];
  /** Utility poles, the site's own first */
  gridPoles: Placed[];
  runs: Run[];
  solar: SolarField | null;
  /** A 1.75 m figure, for scale */
  scaleFigure: Placed;
  fence: Placed;
  /** Everything on the pad: excludes the solar field and the poles of the incoming line */
  bounds: SiteBounds;
  footprint: { width: number; depth: number; areaM2: number };
  totals: {
    miners: number;
    minersDrawn: number;
    housingUnits: number;
    housingDrawn: number;
    racks: number;
    fans: number;
    fansDrawn: number;
    dryCoolers: number;
    dryCoolersDrawn: number;
    transformers: number;
  };
  flows: SiteFlows;
  findings: Finding[];
}
