/**
 * Yard props for the twin's detailed look: a few things a working site has
 * lying about, which the calculator neither sizes nor prices. Guard rails
 * beside the pad-mounted transformers, and a stack of pallets with a crate in
 * a corner of the pad.
 *
 * They are set dressing and are kept apart from the engineering: not part of
 * the layout, its bounds, its findings or its labels, and never drawn in the
 * thermal, airflow or power views. The models are third-party work (NVIDIA
 * SimReady assets, CC BY 4.0); data/twinProps.json records where each came
 * from and what was changed.
 */
import rows from '@/data/twinProps.json';
import type { Placed, SiteLayout, V3 } from './types';

export type PropKind = 'pallet' | 'crate' | 'barrier';

export interface PropModel {
  id: PropKind;
  asset: string;
  name: string;
  /** Served path of the model file */
  file: string;
  /** The model's own box, metres: its origin is not always its middle */
  bounds: { min: V3; max: V3 };
  size: V3;
  triangles: number;
  author: string;
  collection: string;
  license: string;
  licenseUrl: string;
  source: string;
  convertedCopy: string;
  changes: string;
  retrieved: string;
}

export const PROP_MODELS: PropModel[] = rows.map((row) => {
  const min = row.bounds_m.min as unknown as V3;
  const max = row.bounds_m.max as unknown as V3;
  return {
    id: row.id as PropKind,
    asset: row.asset,
    name: row.name,
    file: row.file,
    bounds: { min, max },
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    triangles: row.triangles,
    author: row.author,
    collection: row.collection,
    license: row.license,
    licenseUrl: row.license_url,
    source: row.source,
    convertedCopy: row.converted_copy,
    changes: row.changes,
    retrieved: row.retrieved,
  };
});

const modelOf = (kind: PropKind) => PROP_MODELS.find((model) => model.id === kind)!;

export interface YardProp {
  key: string;
  kind: PropKind;
  /** Where the model's origin goes */
  position: V3;
  /** Radians about y */
  yaw: number;
  /** Middle of the prop, and its size before the turn */
  center: V3;
  size: V3;
}

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Room kept between a prop and anything the layout places */
export const PROP_CLEARANCE = 0.4;
/** How far inside the fence props stay */
const FENCE_MARGIN = 0.7;
/** From the side of a transformer to its guard rail: clear of the tank, short of the next thing along */
const GUARD_DISTANCE = 0.9;

/** The ground a box covers once turned by `yaw`. */
function footprint(center: V3, size: V3, yaw: number, grow = 0): Rect {
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  const halfX = (size[0] * cos + size[2] * sin) / 2 + grow;
  const halfZ = (size[0] * sin + size[2] * cos) / 2 + grow;
  return { x0: center[0] - halfX, x1: center[0] + halfX, z0: center[2] - halfZ, z1: center[2] + halfZ };
}

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
const within = (inner: Rect, outer: Rect) => inner.x0 >= outer.x0 && inner.x1 <= outer.x1 && inner.z0 >= outer.z0 && inner.z1 <= outer.z1;

/** Everything on the pad a prop must keep clear of: what stands there, and the cables and pipes that cross it. */
function obstacles(layout: SiteLayout): Rect[] {
  const standing: Placed[] = [...layout.housing, ...layout.fans, ...layout.dryCoolers, ...layout.transformers, ...layout.panels, layout.gridPoles[0], layout.scaleFigure];
  for (const item of [layout.switchboard, layout.building, layout.exhaustWall]) if (item) standing.push(item);
  const taken = standing.filter(Boolean).map((item) => footprint(item.center, item.size, item.yaw, PROP_CLEARANCE));
  for (const run of layout.runs) {
    for (let i = 1; i < run.points.length; i += 1) {
      const from = run.points[i - 1];
      const to = run.points[i];
      taken.push({
        x0: Math.min(from[0], to[0]) - PROP_CLEARANCE,
        x1: Math.max(from[0], to[0]) + PROP_CLEARANCE,
        z0: Math.min(from[2], to[2]) - PROP_CLEARANCE,
        z1: Math.max(from[2], to[2]) + PROP_CLEARANCE,
      });
    }
  }
  return taken;
}

/** A prop whose middle stands at `center`, turned by `yaw`. */
function place(key: string, kind: PropKind, center: V3, yaw: number): YardProp {
  const model = modelOf(kind);
  // The model's own middle, as an offset from its origin
  const mid: V3 = [(model.bounds.min[0] + model.bounds.max[0]) / 2, model.bounds.min[1], (model.bounds.min[2] + model.bounds.max[2]) / 2];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return {
    key,
    kind,
    position: [center[0] - (mid[0] * cos + mid[2] * sin), center[1] - mid[1], center[2] - (-mid[0] * sin + mid[2] * cos)],
    yaw,
    center: [center[0], center[1] + model.size[1] / 2, center[2]],
    size: model.size,
  };
}

/**
 * The props of a site, where they do no harm: inside the fence, and clear of
 * every object, cable and pipe the layout places. A site with no room for one
 * goes without it.
 */
export function yardProps(layout: SiteLayout): YardProp[] {
  if (layout.empty || layout.housing.length === 0) return [];
  const props: YardProp[] = [];
  const { fence } = layout;
  const yard = footprint(fence.center, fence.size, 0, -FENCE_MARGIN);
  const taken = obstacles(layout);
  const free = (rect: Rect) => within(rect, yard) && !taken.some((other) => overlaps(rect, other));
  const claim = (rect: Rect) => taken.push({ x0: rect.x0 - 0.1, x1: rect.x1 + 0.1, z0: rect.z0 - 0.1, z1: rect.z1 + 0.1 });

  // Guard rails along one side of each pad-mounted transformer: the front if there is room, else the back.
  const rail = modelOf('barrier');
  for (const transformer of layout.transformers) {
    if (transformer.mount !== 'pad') continue;
    const [depth, , width] = transformer.size;
    // Enough rails to reach past both ends of the tank
    const count = Math.max(1, Math.ceil((depth + 0.3) / rail.size[0]));
    for (const side of [1, -1]) {
      const z = transformer.center[2] + side * (width / 2 + GUARD_DISTANCE);
      const line = footprint([transformer.center[0], 0, z], [count * rail.size[0], rail.size[1], rail.size[2]], 0);
      // The transformer itself is an obstacle at the general clearance; the rail is meant to stand nearer to it than that.
      const others = taken.filter((other) => !overlaps(other, footprint(transformer.center, transformer.size, 0)));
      if (!within(line, yard) || others.some((other) => overlaps(line, other))) continue;
      for (let i = 0; i < count; i += 1) {
        props.push(place(`${transformer.key}/guard-${i}`, 'barrier', [transformer.center[0] + (i - (count - 1) / 2) * rail.size[0], 0, z], 0));
      }
      claim(line);
      break;
    }
  }

  // A laydown corner: three pallets stacked, and a crate beside them.
  const pallet = modelOf('pallet');
  const crate = modelOf('crate');
  const gap = 0.25;
  const spot: V3 = [pallet.size[0] + gap + crate.size[0] + 0.3, 0, Math.max(pallet.size[2], crate.size[2]) + 0.3];
  const halfX = fence.size[0] / 2 - FENCE_MARGIN - spot[0] / 2 - 0.2;
  const halfZ = fence.size[2] / 2 - FENCE_MARGIN - spot[2] / 2 - 0.2;
  for (const [sx, sz] of [[-1, 1], [-1, -1], [1, -1], [1, 1]]) {
    const center: V3 = [fence.center[0] + sx * halfX, 0, fence.center[2] + sz * halfZ];
    const rect = footprint(center, spot, 0);
    if (halfX < 0 || halfZ < 0 || !free(rect)) continue;
    const stackX = center[0] - spot[0] / 2 + 0.15 + pallet.size[0] / 2;
    [0, 0.07, -0.05].forEach((turn, level) => props.push(place(`laydown/pallet-${level}`, 'pallet', [stackX, level * pallet.size[1], center[2]], turn)));
    props.push(place('laydown/crate', 'crate', [stackX + pallet.size[0] / 2 + gap + crate.size[0] / 2, 0, center[2]], 0.1));
    claim(rect);
    break;
  }
  return props;
}
