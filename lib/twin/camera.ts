/**
 * Camera framing for the 3D twin, as plain math so it can be tested: where to
 * stand, at a given compass direction and height, so a box fills the view.
 */
import type { SiteBounds, V3 } from './types';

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
