/**
 * Camera framing for the 3D twin, as plain math so it can be tested: where to
 * stand, at a given compass direction and height, so a box fills the view.
 */
import { CONTAINER_FLOOR } from './physical';
import type { HousingUnit, Placed, SiteBounds, SiteLayout, V3 } from './types';

export interface CameraView {
  position: V3;
  target: V3;
}

export interface ViewAngle {
  /** Degrees around the vertical axis, from the front (+z) towards +x */
  azimuth: number;
  /** Degrees above the horizon */
  elevation: number;
}

/** Stand at `angle` far enough back that every corner of `bounds` is inside a `fov`-degree vertical field of view. */
export function fitView(bounds: SiteBounds, aspect: number, fov: number, angle: ViewAngle, margin = 1.08): CameraView {
  const az = (angle.azimuth * Math.PI) / 180;
  const el = (angle.elevation * Math.PI) / 180;
  // Unit vector from the target back to the camera.
  const back: V3 = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
  const right: V3 = [Math.cos(az), 0, -Math.sin(az)];
  const up: V3 = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)];
  const target: V3 = [(bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2];
  const tanV = Math.tan((fov * Math.PI) / 360);
  const tanH = tanV * Math.max(0.1, aspect);
  let distance = 0.1;
  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const d: V3 = [x - target[0], y - target[1], z - target[2]];
        const across = Math.abs(d[0] * right[0] + d[1] * right[1] + d[2] * right[2]);
        const upward = Math.abs(d[0] * up[0] + d[1] * up[1] + d[2] * up[2]);
        // How far the corner sits towards the camera: nearer corners need more distance.
        const towards = d[0] * back[0] + d[1] * back[1] + d[2] * back[2];
        distance = Math.max(distance, across / tanH + towards, upward / tanV + towards);
      }
    }
  }
  distance *= margin;
  return { position: [target[0] + back[0] * distance, target[1] + back[1] * distance, target[2] + back[2] * distance], target };
}

/** Grow a box by a margin on the ground plane. */
export function padBounds(bounds: SiteBounds, margin: number): SiteBounds {
  return {
    min: [bounds.min[0] - margin, bounds.min[1], bounds.min[2] - margin],
    max: [bounds.max[0] + margin, bounds.max[1], bounds.max[2] + margin],
  };
}

/** Half a turn about the vertical axis: how the scene presents a site south of the equator. */
export function turnHalf(point: V3): V3 {
  return [-point[0], point[1], -point[2]];
}

export type CameraPreset = 'overview' | 'plan' | 'inside' | 'power' | 'heat';

export const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'inside', label: 'Inside' },
  { id: 'power', label: 'Power' },
  { id: 'heat', label: 'Heat' },
  { id: 'plan', label: 'Plan' },
];

/** The box around a set of placed items. A turned item is taken at its widest. */
export function boundsOf(items: Placed[]): SiteBounds | null {
  if (items.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const item of items) {
    const turned = Math.abs(Math.sin(item.yaw)) > 0.5;
    const half: V3 = [(turned ? item.size[2] : item.size[0]) / 2, item.size[1] / 2, (turned ? item.size[0] : item.size[2]) / 2];
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], item.center[axis] - half[axis]);
      max[axis] = Math.max(max[axis], item.center[axis] + half[axis]);
    }
  }
  return { min, max };
}

/**
 * The box around the miners that actually stand in a housing unit. A bay
 * holding ten of its fifty is mostly air, so its own box is the wrong thing to
 * look at. Slots fill a column level by level, then the next column.
 */
export function minersBox(unit: HousingUnit): SiteBounds | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const grid of unit.grids) {
    if (grid.count <= 0 || grid.overflow) continue;
    const reach = Math.max(grid.dims.length, grid.dims.width, grid.dims.height) / 2;
    const lastColumn = Math.ceil(grid.count / grid.levels) - 1;
    const lastLevel = Math.min(grid.levels, grid.count) - 1;
    for (const column of [0, lastColumn]) {
      for (const level of [0, lastLevel]) {
        for (let axis = 0; axis < 3; axis += 1) {
          const at = grid.origin[axis] + grid.colStep[axis] * column + grid.levelStep[axis] * level;
          min[axis] = Math.min(min[axis], at - reach);
          max[axis] = Math.max(max[axis], at + reach);
        }
      }
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/** The fenced pad up to a little over the tallest equipment (the utility pole is left to run out of the frame). */
export function padFrame(layout: SiteLayout, headroom = 2.2): SiteBounds {
  const { center, size } = layout.fence;
  const equipment = [...layout.housing, ...layout.dryCoolers, ...layout.transformers.filter((unit) => unit.mount === 'pad'), ...layout.fans];
  const top = equipment.reduce((height, item) => Math.max(height, item.center[1] + item.size[1] / 2), 2.2);
  return {
    min: [center[0] - size[0] / 2, 0, center[2] - size[2] / 2],
    max: [center[0] + size[0] / 2, Math.min(layout.bounds.max[1], top + headroom), center[2] + size[2] / 2],
  };
}

/** Screen area that panels cover, as fractions of the view: the scene is framed in what is left. */
export interface ViewInset {
  /** Of the width, split evenly between the two sides */
  sides: number;
  /** Of the height, at the bottom */
  bottom: number;
}

/** Move a view so its subject sits in the part of the screen the panels leave free. */
function clearOf(view: CameraView, fov: number, inset: ViewInset): CameraView {
  if (inset.bottom <= 0) return view;
  const distance = Math.hypot(view.position[0] - view.target[0], view.position[1] - view.target[1], view.position[2] - view.target[2]);
  // Lowering camera and target together lifts the subject on screen by half the covered band.
  const drop = distance * Math.tan((fov * Math.PI) / 360) * inset.bottom;
  return { position: [view.position[0], Math.max(0.6, view.position[1] - drop), view.position[2]], target: [view.target[0], view.target[1] - drop, view.target[2]] };
}

/** Where the full-screen view stands for each of its named camera positions. */
export function presetView(layout: SiteLayout, preset: CameraPreset, aspect: number, fov: number, inset: ViewInset = { sides: 0, bottom: 0 }): CameraView {
  const widen = 1 / Math.max(0.3, 1 - inset.sides);
  const frame = (bounds: SiteBounds, angle: ViewAngle, margin: number) => clearOf(fitView(bounds, aspect, fov, angle, margin * widen), fov, inset);
  const overview = () => frame(padFrame(layout), { azimuth: 32, elevation: 15 }, 1.02);
  if (preset === 'plan') return fitView(padFrame(layout, 0), aspect, fov, { azimuth: 0, elevation: 89.5 }, 1.06 * widen);
  if (preset === 'inside') {
    const unit = layout.housing[0];
    if (!unit) return overview();
    if (unit.kind === 'container') {
      // Standing in the service aisle at one end with the back shelf wall at one's shoulder, looking at the
      // miners on the front one: they fill the middle of the picture, where no panel of the page covers them.
      const eye = CONTAINER_FLOOR + 1.6;
      const aisle = Math.max(0, unit.aisle ?? 0);
      const aside = Math.max(0, Math.min(0.4, aisle / 2 - 0.12));
      const from = unit.center[0] - unit.size[0] / 2 + 0.35;
      // A container that is part full has its miners at this end: look at the middle of those that are there.
      const front = minersBox({ ...unit, grids: unit.grids.filter((grid) => Math.cos(grid.yaw) > 0.5) });
      const ahead = front ? (front.min[0] + front.max[0]) / 2 : unit.center[0];
      return {
        position: [from, eye, unit.center[2] - aside],
        target: [Math.max(from + 1.2, ahead), eye - 0.5, unit.center[2] + aisle / 2],
      };
    }
    // Racks: from the cold side, a little to one side, close enough that the miners standing in the first bay fill the view.
    const box = minersBox(unit);
    if (!box) return overview();
    const [ex, ez] = unit.exhaust;
    const towardsIntake = (Math.atan2(-ex, -ez) * 180) / Math.PI;
    return frame(box, { azimuth: towardsIntake - 28, elevation: 12 }, 1.35);
  }
  if (preset === 'power') {
    const yard: Placed[] = [...layout.transformers.filter((unit) => unit.mount === 'pad'), ...layout.panels];
    if (layout.switchboard) yard.push(layout.switchboard);
    const pole = layout.gridPoles[0];
    if (pole) yard.push({ ...pole, center: [pole.center[0], 2, pole.center[2]], size: [pole.size[0], 4, pole.size[2]] });
    const box = boundsOf(yard);
    return box ? frame(padBounds(box, 1.5), { azimuth: -38, elevation: 14 }, 1.1) : overview();
  }
  if (preset === 'heat') {
    const box = boundsOf(layout.dryCoolers.length > 0 ? layout.dryCoolers : [...layout.fans, ...layout.housing]);
    return box ? frame(padBounds({ min: box.min, max: [box.max[0], box.max[1] + 3, box.max[2]] }, 2), { azimuth: 58, elevation: 14 }, 1.1) : overview();
  }
  return overview();
}
