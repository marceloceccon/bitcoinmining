/**
 * Geometry for the twin's detailed shapes, built in code. The outline of each
 * object is the sourced envelope the layout already uses (container, miner);
 * what is added inside that outline (corrugation, frame members, fans, a power
 * supply) follows the form of the real thing and is a drawing convention, not
 * a measured part.
 *
 * A model is a geometry in material groups, with the role of each group
 * (`finish.ts` turns a role into a surface: painted steel under the sky, or
 * one of the page's flat colours on the homepage).
 */
import { BufferGeometry, Float32BufferAttribute } from "three";
import type { Role } from "./finish";

export type P3 = [number, number, number];
export type Rgb = [number, number, number];

/** A geometry and what each of its material groups is made of */
export interface Model {
  geometry: BufferGeometry;
  roles: Role[];
}

/** Moves a point of a part into the frame of the thing it belongs to. Rotations and shifts only. */
export type Frame = (point: P3) => P3;

/** Turn about the vertical axis, then shift: a part's own +z ends up pointing along (sin, 0, cos). */
export const turned = (yaw: number, at: P3 = [0, 0, 0]): Frame => {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return ([x, y, z]) => [at[0] + x * cos + z * sin, at[1] + y, at[2] - x * sin + z * cos];
};
/** Lays a part built along +y down along +z, -z, +x or -x, then shifts it. */
export const alongZ = (at: P3 = [0, 0, 0]): Frame => ([x, y, z]) => [at[0] + x, at[1] - z, at[2] + y];
export const againstZ = (at: P3 = [0, 0, 0]): Frame => ([x, y, z]) => [at[0] + x, at[1] + z, at[2] - y];
export const alongX = (at: P3 = [0, 0, 0]): Frame => ([x, y, z]) => [at[0] + y, at[1] - x, at[2] + z];
export const againstX = (at: P3 = [0, 0, 0]): Frame => ([x, y, z]) => [at[0] - y, at[1] + x, at[2] + z];
export const moved = (at: P3): Frame => ([x, y, z]) => [at[0] + x, at[1] + y, at[2] + z];
/** Turn about the z axis (a fan blade round its hub), then shift. */
export const spun = (angle: number, at: P3 = [0, 0, 0]): Frame => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return ([x, y, z]) => [at[0] + x * cos - y * sin, at[1] + x * sin + y * cos, at[2] + z];
};

/** sRGB hex to linear RGB, as vertex colours want it */
export function rgb(hex: string): Rgb {
  const value = parseInt(hex.replace("#", ""), 16);
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [linear((value >> 16) & 255), linear((value >> 8) & 255), linear(value & 255)];
}

export const shade = (color: Rgb, factor: number): Rgb => [color[0] * factor, color[1] * factor, color[2] * factor];

/**
 * Collects triangles with a colour per vertex, in material groups. Faces are
 * flat-shaded unless they are given normals of their own (round parts).
 */
export class Builder {
  private groups: { positions: number[]; colors: number[]; normals: (P3 | null)[] }[] = [];
  private frames: Frame[] = [];

  private group(index: number) {
    while (this.groups.length <= index) this.groups.push({ positions: [], colors: [], normals: [] });
    return this.groups[index];
  }

  /** Where a point of the part being drawn goes: through every frame it is inside, innermost first. */
  private place(point: P3): P3 {
    let out = point;
    for (let i = this.frames.length - 1; i >= 0; i -= 1) out = this.frames[i](out);
    return out;
  }

  private direction(normal: P3): P3 {
    const origin = this.place([0, 0, 0]);
    const tip = this.place(normal);
    return [tip[0] - origin[0], tip[1] - origin[1], tip[2] - origin[2]];
  }

  /** Draws a part in a frame of its own: built where it is easy to describe, placed where it belongs. */
  within(frame: Frame, draw: () => void) {
    this.frames.push(frame);
    draw();
    this.frames.pop();
  }

  /** A quad a→b→c→d, counter-clockwise seen from its front. `normals` rounds it: one per corner. */
  quad(a: P3, b: P3, c: P3, d: P3, color: Rgb | [Rgb, Rgb, Rgb, Rgb], material = 0, normals?: [P3, P3, P3, P3]) {
    const target = this.group(material);
    const colors = (Array.isArray(color[0]) ? color : [color, color, color, color]) as [Rgb, Rgb, Rgb, Rgb];
    const moving = this.frames.length > 0;
    const corners = moving ? [a, b, c, d].map((point) => this.place(point)) : [a, b, c, d];
    for (const index of [0, 1, 2, 0, 2, 3]) {
      target.positions.push(...corners[index]);
      target.colors.push(...colors[index]);
      target.normals.push(normals ? (moving ? this.direction(normals[index]) : normals[index]) : null);
    }
  }

  tri(a: P3, b: P3, c: P3, color: Rgb, material = 0) {
    const target = this.group(material);
    const moving = this.frames.length > 0;
    for (const point of [a, b, c]) {
      target.positions.push(...(moving ? this.place(point) : point));
      target.colors.push(...color);
      target.normals.push(null);
    }
  }

  /**
   * A round bar standing on `base`, along +y: a pole, a pipe stub, a bushing.
   * `top` and `bottom` close its ends. Its sides are smooth-shaded.
   */
  cyl(base: P3, radius: number, height: number, sides: number, color: Rgb, material = 0, options: { topRadius?: number; top?: boolean; bottom?: boolean; inward?: boolean } = {}) {
    const { topRadius = radius, top = true, bottom = false, inward = false } = options;
    const slope = (radius - topRadius) / Math.max(height, 1e-6);
    const at = (angle: number, r: number, y: number): P3 => [base[0] + Math.cos(angle) * r, base[1] + y, base[2] - Math.sin(angle) * r];
    const sign = inward ? -1 : 1;
    const normal = (angle: number): P3 => {
      const length = Math.hypot(1, slope);
      return [(sign * Math.cos(angle)) / length, (sign * slope) / length, (-sign * Math.sin(angle)) / length];
    };
    for (let i = 0; i < sides; i += 1) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      if (inward) this.quad(at(a1, radius, 0), at(a0, radius, 0), at(a0, topRadius, height), at(a1, topRadius, height), color, material, [normal(a1), normal(a0), normal(a0), normal(a1)]);
      else this.quad(at(a0, radius, 0), at(a1, radius, 0), at(a1, topRadius, height), at(a0, topRadius, height), color, material, [normal(a0), normal(a1), normal(a1), normal(a0)]);
      if (top && topRadius > 0) this.tri([base[0], base[1] + height, base[2]], at(a0, topRadius, height), at(a1, topRadius, height), color, material);
      if (bottom) this.tri([base[0], base[1], base[2]], at(a1, radius, 0), at(a0, radius, 0), shade(color, 0.72), material);
    }
  }

  /** A flat ring facing +y, from `inner` to `outer`. */
  ring(center: P3, inner: number, outer: number, sides: number, color: Rgb, material = 0) {
    const at = (angle: number, r: number): P3 => [center[0] + Math.cos(angle) * r, center[1], center[2] - Math.sin(angle) * r];
    for (let i = 0; i < sides; i += 1) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      if (inner > 0) this.quad(at(a0, inner), at(a0, outer), at(a1, outer), at(a1, inner), color, material);
      else this.tri(center, at(a0, outer), at(a1, outer), color, material);
    }
  }

  /**
   * A box. `turn` maps a point of the unturned box, taken about its centre, to
   * where it goes (a tilted louvre blade); `bottom` shades the lower faces.
   */
  box(center: P3, size: P3, color: Rgb, material = 0, turn?: (point: P3) => P3) {
    const [hx, hy, hz] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const at = (x: number, y: number, z: number): P3 => {
      const local: P3 = turn ? turn([x * hx, y * hy, z * hz]) : [x * hx, y * hy, z * hz];
      return [center[0] + local[0], center[1] + local[1], center[2] + local[2]];
    };
    const under = shade(color, 0.72);
    this.quad(at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), color, material); // +x
    this.quad(at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1), color, material); // -x
    this.quad(at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1), color, material); // +y
    this.quad(at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1), under, material); // -y
    this.quad(at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1), color, material); // +z
    this.quad(at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1), color, material); // -z
  }

  /** A flat disc of `sectors` triangles; `colorOf` picks each sector's colour. */
  disc(center: P3, radius: number, axis: "z+" | "z-", sectors: number, colorOf: (sector: number) => Rgb, material = 0, inner = 0) {
    const sign = axis === "z+" ? 1 : -1;
    for (let i = 0; i < sectors; i += 1) {
      const a0 = (i / sectors) * Math.PI * 2;
      const a1 = ((i + 1) / sectors) * Math.PI * 2;
      const rim = (angle: number, r: number): P3 => [center[0] + Math.cos(angle) * r * sign, center[1] + Math.sin(angle) * r, center[2]];
      if (inner > 0) this.quad(rim(a0, inner), rim(a0, radius), rim(a1, radius), rim(a1, inner), colorOf(i), material);
      else this.tri(center, rim(a0, radius), rim(a1, radius), colorOf(i), material);
    }
  }

  build(): BufferGeometry {
    const positions: number[] = [];
    const colors: number[] = [];
    const given: (P3 | null)[] = [];
    const geometry = new BufferGeometry();
    this.groups.forEach((group, index) => {
      geometry.addGroup(positions.length / 3, group.positions.length / 3, index);
      for (const value of group.positions) positions.push(value);
      for (const value of group.colors) colors.push(value);
      for (const normal of group.normals) given.push(normal);
    });
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    const normals = geometry.getAttribute("normal");
    given.forEach((normal, index) => {
      if (normal) normals.setXYZ(index, normal[0], normal[1], normal[2]);
    });
    geometry.computeBoundingSphere();
    return geometry;
  }
}

// ---- Corrugated sheet

interface SheetOptions {
  /** Corner of the sheet where its run starts, on the plane the ribs stand out from */
  origin: P3;
  /** Unit vector along the run (across the ribs) */
  along: P3;
  /** Unit vector along the ribs */
  up: P3;
  /** Unit vector the ribs stand out along */
  out: P3;
  length: number;
  height: number;
  pitch: number;
  depth: number;
  color: Rgb;
}

/**
 * A trapezoidal corrugated sheet. Valleys are a shade darker, as they are on a
 * real wall under open sky. `inside` adds the sheet's other face as its own
 * material group, so the inside of a closed box can be lit differently from
 * its outside.
 */
function corrugated(builder: Builder, { origin, along, up, out, length, height, pitch, depth, color }: SheetOptions, material = 0, inside?: { color: Rgb; material: number }) {
  // One period: a crest, a slope down, a valley, a slope up.
  const period: [number, number][] = [[0, 1], [0.25, 1], [0.5, 0], [0.75, 0], [1, 1]];
  const count = Math.max(1, Math.round(length / pitch));
  const step = length / count;
  const at = (run: number, level: number, rise: number): P3 => [
    origin[0] + along[0] * run + out[0] * level * depth + up[0] * rise,
    origin[1] + along[1] * run + out[1] * level * depth + up[1] * rise,
    origin[2] + along[2] * run + out[2] * level * depth + up[2] * rise,
  ];
  const tone = (level: number) => shade(color, 0.8 + 0.2 * level);
  for (let i = 0; i < count; i += 1) {
    for (let k = 1; k < period.length; k += 1) {
      const [u0, d0] = period[k - 1];
      const [u1, d1] = period[k];
      const r0 = (i + u0) * step;
      const r1 = (i + u1) * step;
      builder.quad(at(r0, d0, 0), at(r1, d1, 0), at(r1, d1, height), at(r0, d0, height), [tone(d0), tone(d1), tone(d1), tone(d0)], material);
      if (inside) {
        // Seen from inside, the outside's valleys are the ribs that stand towards the viewer.
        const within = (level: number) => shade(inside.color, 1 - 0.16 * level);
        builder.quad(at(r0, d0, height), at(r1, d1, height), at(r1, d1, 0), at(r0, d0, 0), [within(d0), within(d1), within(d1), within(d0)], inside.material);
      }
    }
  }
}

// ---- 20 ft container

export interface ContainerShape {
  length: number;
  width: number;
  height: number;
  /** Top of the floor above the ground */
  floor: number;
}

export interface ContainerGeometry {
  /** Frame, floor, back wall and both louvred ends. Material groups: 0 painted steel, 1 light strip, 2 what faces the inside */
  body: BufferGeometry;
  /** Front wall and roof: the part a cutaway opens. Material groups: 0 painted steel, 1 what faces the inside */
  lid: BufferGeometry;
}

export const CONTAINER_BODY_ROLES: Role[] = ["shell", "strip", "lining"];
export const CONTAINER_LID_ROLES: Role[] = ["shell", "lining"];

const PAINT = rgb("#eef0ee");
const PAINT_SHADE = rgb("#dfe2e0");
const LINING = rgb("#d3d6d4");
const LOUVRE = rgb("#c3c8ca");
const FLOOR = rgb("#5b5148");
const POCKET = rgb("#1c1e20");
const STRIP = rgb("#fff4dc");

const POST = 0.15;
const BOTTOM_RAIL = 0.16;
const TOP_RAIL = 0.08;

/**
 * A mining container on the ISO envelope: corner posts and castings, rails,
 * corrugated long walls and roof, and a louvre bank at each end where the air
 * comes in. Origin at the middle of its footprint, on the ground; its length
 * runs along x and its front wall faces +z.
 */
export function containerGeometry({ length, width, height, floor }: ContainerShape): ContainerGeometry {
  const body = new Builder();
  const lid = new Builder();
  const hl = length / 2;
  const hw = width / 2;

  // Corner posts and their castings
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // The castings carry the envelope; the posts stand a few millimetres inside it.
      body.box([sx * (hl - POST / 2 - 0.006), height / 2, sz * (hw - POST / 2 - 0.006)], [POST, height - 0.01, POST], PAINT_SHADE);
      for (const y of [0.059, height - 0.059]) body.box([sx * (hl - 0.089), y, sz * (hw - 0.081)], [0.178, 0.118, 0.162], PAINT);
    }
  }
  // Rails: bottom and top, along both long sides and across both ends
  for (const sz of [-1, 1]) {
    body.box([0, BOTTOM_RAIL / 2, sz * (hw - 0.034)], [length - 2 * POST, BOTTOM_RAIL, 0.06], PAINT_SHADE);
    body.box([0, height - TOP_RAIL / 2, sz * (hw - 0.034)], [length - 2 * POST, TOP_RAIL, 0.06], PAINT_SHADE);
    // Fork-lift pockets, drawn as dark plates flush with the envelope
    for (const sx of [-1, 1]) body.box([sx * 1.04, BOTTOM_RAIL / 2 - 0.01, sz * (hw - 0.033)], [0.36, 0.105, 0.066], POCKET);
  }
  for (const sx of [-1, 1]) {
    body.box([sx * (hl - 0.03), BOTTOM_RAIL / 2, 0], [0.06, BOTTOM_RAIL, width - 2 * POST], PAINT_SHADE);
    body.box([sx * (hl - 0.03), height - TOP_RAIL / 2, 0], [0.06, TOP_RAIL, width - 2 * POST], PAINT_SHADE);
  }
  // Floor
  body.box([0, floor / 2 + 0.02, 0], [length - 0.1, floor - 0.04, width - 0.1], FLOOR, 2);

  // Long walls: the back one stays, the front one opens with the roof
  const wallHeight = height - BOTTOM_RAIL - TOP_RAIL;
  const wallLength = length - 2 * POST;
  corrugated(body, { origin: [hl - POST, BOTTOM_RAIL, -(hw - 0.045)], along: [-1, 0, 0], up: [0, 1, 0], out: [0, 0, -1], length: wallLength, height: wallHeight, pitch: 0.276, depth: 0.036, color: PAINT }, 0, { color: LINING, material: 2 });
  corrugated(lid, { origin: [-(hl - POST), BOTTOM_RAIL, hw - 0.045], along: [1, 0, 0], up: [0, 1, 0], out: [0, 0, 1], length: wallLength, height: wallHeight, pitch: 0.276, depth: 0.036, color: PAINT }, 0, { color: LINING, material: 1 });
  // Roof, ribbed across the width
  corrugated(lid, { origin: [-(hl - 0.06), height - 0.028, hw - 0.06], along: [1, 0, 0], up: [0, 0, -1], out: [0, 1, 0], length: length - 0.12, height: width - 0.12, pitch: 0.21, depth: 0.022, color: PAINT }, 0, { color: LINING, material: 1 });

  // Ends: a louvre bank in a frame. Blades slope down and out, so rain runs off and the view in is closed.
  const openHeight = wallHeight - 0.16;
  const openWidth = width - 2 * POST - 0.16;
  const blades = Math.max(4, Math.floor(openHeight / 0.105));
  const pitch = openHeight / blades;
  for (const sx of [-1, 1]) {
    const x = sx * (hl - 0.06);
    // Frame around the opening
    body.box([x, BOTTOM_RAIL + 0.04, 0], [0.07, 0.08, width - 2 * POST], PAINT);
    body.box([x, height - TOP_RAIL - 0.04, 0], [0.07, 0.08, width - 2 * POST], PAINT);
    for (const sz of [-1, 1]) body.box([x, BOTTOM_RAIL + wallHeight / 2, sz * (hw - POST - 0.04)], [0.07, wallHeight, 0.08], PAINT);
    // A centre mullion, as on a pair of doors
    body.box([x, BOTTOM_RAIL + wallHeight / 2, 0], [0.075, wallHeight - 0.16, 0.06], PAINT);
    const tilt = sx * 0.7;
    const turn = ([px, py, pz]: P3): P3 => [px * Math.cos(tilt) + py * Math.sin(tilt), -px * Math.sin(tilt) + py * Math.cos(tilt), pz];
    for (let i = 0; i < blades; i += 1) {
      body.box([sx * (hl - 0.085), BOTTOM_RAIL + 0.08 + (i + 0.5) * pitch, 0], [0.17, 0.012, openWidth], LOUVRE, 0, turn);
    }
  }

  // Light strip under the roof, down the middle of the aisle
  body.box([0, height - TOP_RAIL - 0.07, 0], [length - 1.2, 0.035, 0.09], STRIP, 1);

  return { body: body.build(), lid: lid.build() };
}

// ---- Air-cooled miner

export interface MinerShape {
  width: number;
  height: number;
  length: number;
}

const ALUMINIUM = rgb("#c3c8cd");
const ALUMINIUM_RIB = rgb("#9aa0a6");
const PSU = rgb("#34383d");
const PSU_PLATE = rgb("#23262a");
const FAN_FRAME = rgb("#141618");
const BLADE = rgb("#3a3f45");
const BLADE_DARK = rgb("#0c0d0f");
const HUB = rgb("#1d2023");
const STICKER = rgb("#8a9097");
const SOCKET = rgb("#08090a");
const LED = rgb("#52ff8a");

export const AIR_MINER_ROLES: Role[] = ["miner", "minerFace", "led", "minerBlade"];

/** How much of a miner is drawn: all of it, what shows from a few metres, or what shows from across a large site */
export type MinerDetail = "full" | "lean" | "far";

/** Past this many miners the scene draws the lean one */
export const LEAN_MINERS_FROM = 1500;
/** Past this many, the far one */
export const FAR_MINERS_FROM = 4000;

/**
 * The miner a site of `drawn` miners gets. The steps keep the miners of any
 * site, up to the most the layout draws, under about 650,000 triangles a
 * frame: detail is spent where there are few enough miners to look at one.
 */
export const minerDetail = (drawn: number): MinerDetail => (drawn > FAR_MINERS_FROM ? "far" : drawn > LEAN_MINERS_FROM ? "lean" : "full");

/**
 * An air-cooled miner on its sourced envelope: an aluminium case for the hash
 * boards with a pair of axial fans at each end, and the power supply and
 * control board in a slab on top. Material groups: 0 bare aluminium, 1 dark
 * parts (fan frames, power supply), 2 the status light, 3 fan blades and
 * hub stickers. Centred on the origin, x across, y up; air leaves at +z.
 *
 * `lean` keeps the outline and the fan ends and drops what only shows close
 * up: under half the triangles. `far` is what a miner is from across a large
 * site: case, supply, and a six-sided fan on each end, a sixth of the
 * triangles. `minerDetail` says which a farm gets.
 */
export function airMinerGeometry({ width, height, length }: MinerShape, detail: MinerDetail = "full"): BufferGeometry {
  const b = new Builder();
  const lean = detail !== "full";
  const hw = width / 2;
  const bottom = -height / 2;
  // Tall units carry two fans above each other and the supply on top; squat ones have one fan and a thinner supply.
  const stacked = height / width >= 1.25;
  const supply = Math.min(height * (stacked ? 0.17 : 0.22), 0.07);
  const caseHeight = height - supply;
  const fanDepth = Math.min(0.038, length * 0.09);
  const caseLength = length - 2 * fanDepth;
  const fans = stacked ? 2 : 1;
  const frame = Math.min(width * 0.94, caseHeight / fans);
  const caseMid = bottom + caseHeight / 2;

  // Printed-on detail stands a hair proud of the face it is on, inside the envelope: small units get a smaller step.
  const step = Math.min(0.002, width * 0.01);

  if (detail === "far") {
    const supplyMid = bottom + caseHeight + supply / 2;
    b.box([0, caseMid, 0], [width, caseHeight, length - 4 * step], ALUMINIUM);
    b.box([0, supplyMid, 0], [width * 0.98, supply, length * 0.96], PSU, 1);
    b.quad([width * 0.31, supplyMid - supply * 0.09, -length * 0.48 - step], [width * 0.26, supplyMid - supply * 0.09, -length * 0.48 - step], [width * 0.26, supplyMid + supply * 0.09, -length * 0.48 - step], [width * 0.31, supplyMid + supply * 0.09, -length * 0.48 - step], LED, 2);
    for (const end of [-1, 1] as const) {
      // The fan frames as one dark plate over the end, and each fan a hexagon of blade and gap, on the envelope.
      const z = end * (length / 2 - step);
      const [left, right] = end === 1 ? [-frame / 2, frame / 2] : [frame / 2, -frame / 2];
      b.quad([left, caseMid - (frame * fans) / 2, z], [right, caseMid - (frame * fans) / 2, z], [right, caseMid + (frame * fans) / 2, z], [left, caseMid + (frame * fans) / 2, z], FAN_FRAME, 1);
      for (let i = 0; i < fans; i += 1) {
        b.disc([0, caseMid + (i - (fans - 1) / 2) * frame, end * (length / 2)], frame * 0.46, end === 1 ? "z+" : "z-", 6, (sector) => (sector % 2 === 0 ? BLADE : BLADE_DARK), 3);
      }
    }
    return b.build();
  }

  // Case, with a recessed band along each side where the boards' heat sinks sit. The band stands a hair proud and
  // carries the published width; the lean miner has no band, so its case does.
  b.box([0, caseMid, 0], [lean ? width : width - 2 * step, caseHeight, caseLength], ALUMINIUM);
  for (const side of lean ? [] : [-1, 1]) {
    b.quad(
      [side * hw, bottom + caseHeight * 0.14, side * (caseLength * 0.44)],
      [side * hw, bottom + caseHeight * 0.14, -side * (caseLength * 0.44)],
      [side * hw, bottom + caseHeight * 0.86, -side * (caseLength * 0.44)],
      [side * hw, bottom + caseHeight * 0.86, side * (caseLength * 0.44)],
      ALUMINIUM_RIB,
    );
  }

  // Power supply and control board
  const supplyMid = bottom + caseHeight + supply / 2;
  b.box([0, supplyMid, 0], [width * 0.98, supply, length * 0.96], PSU, 1);
  const front = -length * 0.48 - step;
  const plate = (x0: number, x1: number, y0: number, y1: number, color: Rgb, material: number, z = front) =>
    b.quad([x1, supplyMid + y0, z], [x0, supplyMid + y0, z], [x0, supplyMid + y1, z], [x1, supplyMid + y1, z], color, material);
  if (!lean) {
    plate(-width * 0.44, width * 0.44, -supply * 0.38, supply * 0.38, PSU_PLATE, 1);
    plate(-width * 0.36, -width * 0.14, -supply * 0.22, supply * 0.22, SOCKET, 1, front - step);
    plate(width * 0.02, width * 0.16, -supply * 0.16, supply * 0.16, SOCKET, 1, front - step);
  }
  plate(width * 0.26, width * 0.31, -supply * 0.09, supply * 0.09, LED, 2, front - step);

  // Fans: a square frame, a ring of swept blades, a hub. The hub's sticker is the outermost face, on the envelope.
  const radius = frame * 0.46;
  for (const end of [-1, 1] as const) {
    const z = end * (caseLength / 2 + fanDepth / 2 - 4 * step);
    const face = end * (length / 2 - 3 * step);
    for (let i = 0; i < fans; i += 1) {
      const y = bottom + caseHeight / 2 + (i - (fans - 1) / 2) * frame;
      const axis = end === 1 ? "z+" : "z-";
      if (lean) {
        // One frame for the whole end, and a disc whose sectors alternate between blade and gap.
        if (i === 0) b.box([0, caseMid, z], [frame, frame * fans, fanDepth], FAN_FRAME, 1);
        b.disc([0, y, face + end * step], radius, axis, 14, (sector) => (sector % 2 === 0 ? BLADE : BLADE_DARK), 3);
        b.disc([0, y, face + end * 3 * step], radius * 0.2, axis, 6, () => STICKER, 3);
        continue;
      }
      b.box([0, y, z], [frame, frame, fanDepth], FAN_FRAME, 1);
      b.disc([0, y, face], radius, axis, 18, () => BLADE_DARK, 1);
      const blade = (Math.PI * 2) / 7;
      const at = (angle: number, r: number): P3 => [Math.cos(angle) * r * end, y + Math.sin(angle) * r, face + end * step];
      for (let k = 0; k < 7; k += 1) {
        const a = k * blade;
        b.quad(at(a, radius * 0.34), at(a + blade * 0.34, radius * 0.96), at(a + blade * 1.02, radius * 0.96), at(a + blade * 0.62, radius * 0.34), BLADE, 3);
      }
      b.disc([0, y, face + end * 2 * step], radius * 0.36, axis, 12, () => HUB, 1);
      b.disc([0, y, face + end * 3 * step], radius * 0.2, axis, 10, () => STICKER, 3);
    }
  }
  return b.build();
}

/** A unit cube in one colour, scaled per instance into bars, plates and slabs. */
export function blockGeometry(color: string): BufferGeometry {
  const b = new Builder();
  b.box([0, 0, 0], [1, 1, 1], rgb(color));
  return b.build();
}
