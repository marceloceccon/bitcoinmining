/**
 * Geometry for the plant around the housing, built in code: transformers,
 * switchgear, fans, dry coolers, the pole of the incoming line, fence posts,
 * solar modules and the liquid-cooled miner.
 *
 * The same rule as for the container and the air-cooled miner: the outline of
 * each object is the envelope the layout places (a maker's outline dimensions
 * where the data has them), and what is drawn inside it follows the form of
 * the real thing as a drawing convention. Counts that the engine or a model
 * name states (a dry cooler's fans, their diameter) are drawn as stated.
 */
import type { BufferGeometry } from "three";
import type { Role } from "./finish";
import { againstZ, alongZ, Builder, type Frame, type MinerDetail, type P3, type Rgb, rgb, shade, spun, turned } from "./models";

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

const GALVANISED = rgb("#b3b9be");
const GALVANISED_DARK = rgb("#8d9399");
const VOID = rgb("#0e1012");
const SEAM = rgb("#1b1e21");
const PLATE = rgb("#d9dcdf");
const WARNING = rgb("#e3b81e");

/** A flat plate in the plane x = `x`, facing +x or -x. */
function plateX(b: Builder, x: number, facing: 1 | -1, z0: number, z1: number, y0: number, y1: number, color: Rgb | [Rgb, Rgb, Rgb, Rgb], material = 0) {
  if (facing === 1) b.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], color, material);
  else b.quad([x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0], color, material);
}

/** A flat plate in the plane z = `z`, facing +z or -z. */
function plateZ(b: Builder, z: number, facing: 1 | -1, x0: number, x1: number, y0: number, y1: number, color: Rgb | [Rgb, Rgb, Rgb, Rgb], material = 0) {
  if (facing === 1) b.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], color, material);
  else b.quad([x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z], color, material);
}

// ---- Pad-mounted transformer

const TANK = rgb("#5d7462");
const TANK_SHADE = rgb("#506656");
const RADIATOR = rgb("#4c5f50");

export const PAD_TRANSFORMER_ROLES: Role[] = ["transformer", "fin", "steel", "dark"];

/**
 * A pad-mounted distribution transformer: an oil tank with a bank of radiator
 * panels on the side the line arrives at, and a terminal compartment with two
 * doors on the other. Stands on y = 0, its depth along x (radiators at -x),
 * its width along z.
 */
export function padTransformerGeometry({ depth, height, width }: { depth: number; height: number; width: number }): BufferGeometry {
  const b = new Builder();
  const hd = depth / 2;
  const hw = width / 2;
  const lip = 0.012;
  const sill = Math.min(0.08, height * 0.06);
  const radiator = Math.min(0.24, depth * 0.17);
  const back = -hd + radiator;
  const front = hd - lip;
  const split = hd - depth * 0.36;
  const lid = Math.min(0.035, height * 0.04);
  const top = height - lid;
  // Sill, tank, terminal compartment, and a lid that overhangs the doors as a drip edge
  b.box([(back + front) / 2, sill / 2, 0], [front - back - 0.03, sill, width - 0.06], VOID, 3);
  b.box([(back + split) / 2, (sill + top) / 2, 0], [split - back, top - sill, width - 2 * lip], TANK);
  b.box([(split + front) / 2, (sill + top) / 2, 0], [front - split, top - sill, width - 2 * lip - 0.01], TANK_SHADE);
  b.box([(back + hd) / 2, top + lid / 2, 0], [hd - back, lid, width], TANK_SHADE);
  // Doors: two leaves in a dark rebate, with handles and hinges
  const y0 = sill + 0.035;
  const y1 = top - 0.035;
  plateX(b, front + 0.001, 1, -hw + lip + 0.03, hw - lip - 0.03, y0, y1, SEAM, 3);
  for (const side of [-1, 1]) {
    const z0 = side === 1 ? 0.006 : -hw + lip + 0.04;
    const z1 = side === 1 ? hw - lip - 0.04 : -0.006;
    plateX(b, front + 0.004, 1, z0, z1, y0 + 0.012, y1 - 0.012, TANK);
    b.box([front + 0.006, (y0 + y1) / 2, side * 0.05], [0.012, Math.min(0.16, height * 0.12), 0.02], GALVANISED, 2);
    for (const level of [0.2, 0.8]) b.box([front + 0.005, y0 + (y1 - y0) * level, side * (hw - lip - 0.045)], [0.01, 0.07, 0.016], GALVANISED_DARK, 2);
  }
  // Nameplate and hazard label
  const label = Math.min(0.16, width * 0.12);
  plateX(b, front + 0.0065, 1, -hw * 0.5 - label / 2, -hw * 0.5 + label / 2, y1 - 0.06 - label * 0.6, y1 - 0.06, PLATE, 2);
  plateX(b, front + 0.0065, 1, hw * 0.5 - label / 2, hw * 0.5 + label / 2, y1 - 0.06 - label, y1 - 0.06, WARNING, 2);
  // Radiator panels, joined by headers top and bottom
  const span = width * 0.84;
  const fins = clamp(Math.round(span / 0.075), 5, 40);
  const finHeight = (top - sill) * 0.78;
  const finMid = sill + (top - sill) * 0.5;
  for (let i = 0; i < fins; i += 1) {
    b.box([-hd + radiator / 2, finMid, -span / 2 + (i * span) / (fins - 1)], [radiator, finHeight, 0.014], RADIATOR, 1);
  }
  for (const level of [-1, 1]) b.box([back - radiator * 0.3, finMid + level * finHeight * 0.42, 0], [radiator * 0.5, 0.05, span + 0.02], shade(RADIATOR, 0.85), 1);
  // Lifting lugs
  for (const sz of [-1, 1]) {
    for (const x of [back + 0.12, split - 0.12]) b.box([x, top - 0.09, sz * (hw - lip / 2)], [0.07, 0.09, lip], GALVANISED_DARK, 2);
  }
  return b.build();
}

// ---- Pole-mounted transformer

const CERAMIC = rgb("#6d4430");
const CERAMIC_LIGHT = rgb("#85553c");

export const POLE_TRANSFORMER_ROLES: Role[] = ["transformer", "steel", "ceramic"];

/**
 * A single-phase overhead transformer: a round tank with a domed cover, two
 * bushings on top and the bands of its hanger. Centred on the origin; the pole
 * is at -x. Everything stays inside a cylinder of the given radius and height.
 */
export function poleTransformerGeometry({ radius, height }: { radius: number; height: number }): BufferGeometry {
  const b = new Builder();
  const bottom = -height / 2;
  const tank = height * 0.72;
  const r = radius * 0.93;
  b.cyl([0, bottom, 0], r, tank, 18, TANK, 0, { top: false, bottom: true });
  // Cover: a shallow dome
  b.cyl([0, bottom + tank, 0], r * 1.03, height * 0.02, 18, TANK_SHADE, 0, { top: false, bottom: true });
  b.cyl([0, bottom + tank + height * 0.02, 0], r * 1.03, height * 0.07, 18, TANK_SHADE, 0, { topRadius: r * 0.55 });
  // Hanger bands, and the bracket towards the pole
  for (const level of [0.2, 0.62]) b.cyl([0, bottom + tank * level, 0], radius * 0.985, 0.03, 18, GALVANISED_DARK, 1, { top: false });
  b.box([-radius * 0.9, bottom + tank * 0.42, 0], [radius * 0.2, tank * 0.5, radius * 0.5], GALVANISED_DARK, 1);
  // High-voltage bushings: a stem with sheds
  const stem = height * 0.19;
  for (const side of [-1, 1]) {
    const at: P3 = [0, bottom + tank + height * 0.075, side * r * 0.42];
    b.cyl(at, r * 0.1, stem, 8, CERAMIC, 2, { top: false });
    for (const level of [0.2, 0.5, 0.8]) b.cyl([at[0], at[1] + stem * level, at[2]], r * 0.19, stem * 0.11, 10, CERAMIC_LIGHT, 2, { topRadius: r * 0.11, bottom: true });
    b.cyl([at[0], at[1] + stem, at[2]], r * 0.05, height / 2 - (at[1] + stem), 6, GALVANISED, 1);
  }
  // Low-voltage terminals: three studs on the side away from the pole, inside the envelope
  for (const z of [-0.3, 0, 0.3]) b.box([r * 0.9, bottom + tank * 0.82, z * r], [radius * 0.16, 0.03, 0.03], GALVANISED, 1);
  return b.build();
}

// ---- Cabinets: switchboard, distribution panel, service panel

const CABINET = rgb("#9da6ab");
const CABINET_DOOR = rgb("#b3bbbf");

export const CABINET_ROLES: Role[] = ["cabinet", "dark", "steel"];

export interface CabinetShape {
  /** Envelope: [x, y, z] */
  size: readonly [number, number, number];
  /** The side its doors are on */
  face: "+x" | "-x" | "+z" | "-z";
  /** Door leaves side by side */
  sections: number;
  /** Height of the dark base it stands on; 0 for a cabinet hung on a wall or a post */
  plinth: number;
  /** A meter window in the first door */
  meter?: boolean;
}

/**
 * A steel enclosure with doors: seams, handles, vents and a rain roof. Centred
 * on the origin, inside its envelope.
 */
export function cabinetGeometry({ size, face, sections, plinth, meter = false }: CabinetShape): BufferGeometry {
  const b = new Builder();
  const sideways = face === "+x" || face === "-x";
  const across = sideways ? size[2] : size[0];
  const deep = sideways ? size[0] : size[2];
  const tall = size[1];
  const yaw = face === "+z" ? 0 : face === "-z" ? Math.PI : face === "+x" ? Math.PI / 2 : -Math.PI / 2;
  // Built with the doors facing +z, then turned to the side they are on.
  b.within(turned(yaw), () => {
    const hw = across / 2;
    const hd = deep / 2;
    const bottom = -tall / 2;
    const top = tall / 2;
    const roof = Math.min(0.025, tall * 0.03);
    const front = hd - 0.012;
    if (plinth > 0) b.box([0, bottom + plinth / 2, -0.006], [across - 0.04, plinth, deep - 0.05], VOID, 1);
    b.box([0, (bottom + plinth + top - roof) / 2, (front - hd + 0.004) / 2], [across - 0.008, tall - plinth - roof, front + hd - 0.004], CABINET);
    b.box([0, top - roof / 2, 0], [across, roof, deep], shade(CABINET, 0.9));
    const y0 = bottom + plinth + 0.03;
    const y1 = top - roof - 0.03;
    const leaf = (across - 0.03) / sections;
    plateZ(b, front + 0.001, 1, -hw + 0.012, hw - 0.012, y0 - 0.006, y1 + 0.006, SEAM, 1);
    for (let i = 0; i < sections; i += 1) {
      const x0 = -hw + 0.015 + i * leaf + 0.006;
      const x1 = x0 + leaf - 0.012;
      plateZ(b, front + 0.004, 1, x0, x1, y0, y1, CABINET_DOOR);
      // Handle on the closing edge, vents low down, a label up top
      const handle = Math.min(0.14, tall * 0.1);
      b.box([x1 - Math.min(0.05, leaf * 0.12), (y0 + y1) / 2, front + 0.008], [0.022, handle, 0.008], GALVANISED_DARK, 2);
      if (tall > 1) {
        const ventWidth = (x1 - x0) * 0.6;
        for (let slot = 0; slot < 4; slot += 1) {
          const y = y0 + 0.08 + slot * 0.035;
          plateZ(b, front + 0.0055, 1, (x0 + x1) / 2 - ventWidth / 2, (x0 + x1) / 2 + ventWidth / 2, y, y + 0.014, VOID, 1);
        }
      }
      const tag = Math.min(0.12, (x1 - x0) * 0.4);
      plateZ(b, front + 0.0055, 1, (x0 + x1) / 2 - tag / 2, (x0 + x1) / 2 + tag / 2, y1 - 0.05 - tag * 0.3, y1 - 0.05, PLATE, 2);
      if (meter && i === 0) {
        const window = Math.min(0.2, (x1 - x0) * 0.55, (y1 - y0) * 0.3);
        const mid = y0 + (y1 - y0) * 0.62;
        plateZ(b, front + 0.0055, 1, (x0 + x1) / 2 - window / 2 - 0.012, (x0 + x1) / 2 + window / 2 + 0.012, mid - window / 2 - 0.012, mid + window / 2 + 0.012, GALVANISED_DARK, 2);
        plateZ(b, front + 0.007, 1, (x0 + x1) / 2 - window / 2, (x0 + x1) / 2 + window / 2, mid - window / 2, mid + window / 2, VOID, 1);
      }
    }
    // Back: a bolted cover per section
    for (let i = 0; i < sections; i += 1) {
      const x0 = -hw + 0.03 + i * leaf;
      plateZ(b, -hd + 0.001, -1, x0, x0 + leaf - 0.03, y0 + 0.04, y1 - 0.04, shade(CABINET, 0.93));
    }
  });
  return b.build();
}

// ---- Exhaust fan in its wall housing

export const WALL_FAN_ROLES: Role[] = ["fanFrame", "dark", "steel"];

/** How far in front of a wall fan's centre its rotor turns, as a share of the housing's depth */
export const WALL_FAN_ROTOR_OFFSET = 0.24;

/**
 * The housing of a box exhaust fan: a square galvanised frame, an orifice
 * plate with a bell mouth for the rotor, the motor on its struts behind it and
 * a wire guard on the outlet. The rotor is a part of its own, so it can turn.
 * Centred on the origin; the air leaves towards +z.
 */
export function wallFanGeometry({ width, height, depth, diameter }: { width: number; height: number; depth: number; diameter: number }): BufferGeometry {
  const b = new Builder();
  const hw = width / 2;
  const hh = height / 2;
  const hd = depth / 2;
  const bar = clamp((Math.min(width, height) - diameter) * 0.3, 0.025, 0.08);
  const reach = Math.min(hw, hh) - bar;
  const opening = Math.min((diameter / 2) * 1.03, reach - 0.01);
  // Frame
  for (const side of [-1, 1]) {
    b.box([0, side * (hh - bar / 2), 0], [width, bar, depth], GALVANISED);
    b.box([side * (hw - bar / 2), 0, 0], [bar, height - 2 * bar, depth], GALVANISED);
  }
  // Orifice plate: a sheet across the frame with a round opening
  const plane = hd - depth * 0.42;
  const sides = 32;
  const rim = (angle: number): [number, number] => [Math.cos(angle) * opening, Math.sin(angle) * opening];
  const edge = (angle: number): [number, number] => {
    const scale = 1 / Math.max(Math.abs(Math.cos(angle)) / (hw - bar), Math.abs(Math.sin(angle)) / (hh - bar));
    return [Math.cos(angle) * scale, Math.sin(angle) * scale];
  };
  for (let i = 0; i < sides; i += 1) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const [i0, i1, o0, o1] = [rim(a0), rim(a1), edge(a0), edge(a1)];
    b.quad([i0[0], i0[1], plane], [o0[0], o0[1], plane], [o1[0], o1[1], plane], [i1[0], i1[1], plane], GALVANISED_DARK);
    b.quad([i1[0], i1[1], plane - 0.004], [o1[0], o1[1], plane - 0.004], [o0[0], o0[1], plane - 0.004], [i0[0], i0[1], plane - 0.004], shade(GALVANISED_DARK, 0.7));
  }
  // Bell mouth from the plate to the outlet
  const mouth = Math.min(opening * 1.07, reach);
  b.within(alongZ([0, 0, plane]), () => b.cyl([0, 0, 0], opening, hd - 0.006 - plane, sides, GALVANISED, 0, { topRadius: mouth, top: false, inward: true }));
  // Motor behind the rotor, on three struts
  const motor = opening * 0.2;
  b.within(alongZ([0, 0, -hd + 0.015]), () => b.cyl([0, 0, 0], motor, plane + hd - 0.015, 14, GALVANISED_DARK, 2, { bottom: true }));
  for (let k = 0; k < 3; k += 1) {
    b.within(spun(Math.PI / 2 + (k * Math.PI * 2) / 3, [0, 0, -hd + depth * 0.18]), () => b.box([(motor + reach) / 2, 0, 0], [reach - motor, 0.022, 0.022], GALVANISED_DARK, 2));
  }
  // Guard: rings and spokes of wire on the outlet
  const wire = Math.max(0.006, opening * 0.016);
  b.within(alongZ([0, 0, hd - 0.003]), () => {
    for (let k = 1; k <= 4; k += 1) b.ring([0, 0, 0], (mouth * k) / 4 - wire, (mouth * k) / 4, 28, GALVANISED, 2);
  });
  for (let k = 0; k < 8; k += 1) {
    b.within(spun((k * Math.PI) / 4 + Math.PI / 8, [0, 0, hd - 0.005]), () => b.box([mouth * 0.56, 0, 0], [mouth * 0.88, wire, 0.004], GALVANISED, 2));
  }
  return b.build();
}

const BLADE = rgb("#2b3035");
const BLADE_BACK = rgb("#1c2024");
const HUB = rgb("#8d9399");

export const ROTOR_ROLES: Role[] = ["rotor", "steel"];

/** A fan rotor one unit across, facing +z: broad blades with twist, on a hub. Scaled to the fan's diameter and turned about z. */
export function fanRotorGeometry(blades = 6): BufferGeometry {
  const b = new Builder();
  b.within(alongZ([0, 0, -0.03]), () => b.cyl([0, 0, 0], 0.105, 0.06, 14, HUB, 1, { bottom: true }));
  const root = { r: 0.09, chord: 0.17, pitch: (38 * Math.PI) / 180 };
  const tip = { r: 0.485, chord: 0.25, pitch: (20 * Math.PI) / 180 };
  const corner = (end: typeof root, side: 1 | -1): P3 => [end.r, (side * end.chord * Math.cos(end.pitch)) / 2, (side * end.chord * Math.sin(end.pitch)) / 2];
  for (let k = 0; k < blades; k += 1) {
    b.within(spun((k / blades) * Math.PI * 2), () => {
      const [a, d, c, e] = [corner(root, -1), corner(tip, -1), corner(tip, 1), corner(root, 1)];
      b.quad(a, d, c, e, BLADE);
      b.quad(e, c, d, a, BLADE_BACK);
    });
  }
  return b.build();
}

// ---- Dry cooler

const CASING = rgb("#cdd2d6");
const CASING_SHADE = rgb("#b4babf");
const COIL = rgb("#6c757d");
const COIL_SHADE = rgb("#565e65");

export const DRY_COOLER_ROLES: Role[] = ["cooler", "coolerCoil", "steel", "dark"];

export interface DryCoolerShape {
  width: number;
  height: number;
  length: number;
  /** Height of the legs it stands on */
  legs: number;
  /** Fan diameter, and where each fan sits on the deck, as offsets [x, z] from the centre */
  diameter: number;
  spots: readonly (readonly [number, number])[];
  /** Fan rows along the length: the casing is divided into one bay for each */
  bays: number;
}

/** How high over the ground a dry cooler's fan deck is, and how tall the rings around its fans are */
export function dryCoolerDeck(height: number, legs: number): { deck: number; ring: number } {
  const ring = Math.min(0.14, (height - legs) * 0.12);
  return { deck: height - ring, ring };
}

/**
 * A flat-bed dry cooler: a coil block on legs, drawing air up through the
 * coil faces on both long sides and blowing it out through a row of fans on
 * the deck. Fan count and diameter are the ones its model name states. Stands
 * on y = 0, centred on the origin, its length along z, headers at the -z end.
 */
export function dryCoolerGeometry({ width, height, length, legs, diameter, spots, bays }: DryCoolerShape): BufferGeometry {
  const b = new Builder();
  const hw = width / 2;
  const hl = length / 2;
  const { deck, ring } = dryCoolerDeck(height, legs);
  const header = Math.min(0.2, length * 0.04);
  const z0 = -hl + header;
  const z1 = hl - 0.02;
  // Casing and coil faces
  b.box([0, (legs + deck) / 2, (z0 + z1) / 2], [width - 0.03, deck - legs, z1 - z0], CASING);
  const bay = (z1 - z0) / Math.max(1, bays);
  for (const side of [-1, 1] as const) {
    for (let j = 0; j < Math.max(1, bays); j += 1) {
      const from = z0 + j * bay + 0.04;
      const to = z0 + (j + 1) * bay - 0.04;
      // Darker towards the ground, where the fins are in each other's shade
      plateX(b, side * (hw - 0.004), side, from, to, legs + 0.07, deck - 0.09, [COIL_SHADE, COIL_SHADE, COIL, COIL], 1);
    }
    // Top and bottom rails, and a post between bays
    b.box([side * (hw - 0.008), deck - 0.04, (z0 + z1) / 2], [0.016, 0.08, z1 - z0], CASING_SHADE);
    b.box([side * (hw - 0.008), legs + 0.03, (z0 + z1) / 2], [0.016, 0.06, z1 - z0], CASING_SHADE);
    for (let j = 0; j <= Math.max(1, bays); j += 1) b.box([side * (hw - 0.008), (legs + deck) / 2, clamp(z0 + j * bay, z0 + 0.03, z1 - 0.03)], [0.016, deck - legs, 0.06], CASING_SHADE);
  }
  // Legs with feet
  const pairs = Math.max(2, Math.round(length / 2.4) + 1);
  for (let j = 0; j < pairs; j += 1) {
    const z = z0 + 0.08 + (j * (z1 - z0 - 0.16)) / (pairs - 1);
    for (const side of [-1, 1]) {
      b.box([side * (hw - 0.07), legs / 2, z], [0.09, legs, 0.09], GALVANISED_DARK, 2);
      b.box([side * (hw - 0.07), 0.006, z], [0.14, 0.012, 0.16], GALVANISED_DARK, 2);
    }
    if (legs > 0.25) b.box([0, legs * 0.55, z], [width - 0.14, 0.04, 0.04], GALVANISED_DARK, 2);
  }
  // Fan deck: for each fan a dark well, a ring round it and a wire guard on top
  const radius = diameter > 0 ? diameter / 2 : Math.min(width, bay) * 0.4;
  const wire = Math.max(0.006, radius * 0.016);
  for (const [x, z] of spots) {
    b.ring([x, deck + 0.002, z], 0, radius * 0.99, 24, VOID, 3);
    b.cyl([x, deck, z], radius + 0.018, ring - 0.004, 24, CASING_SHADE, 0, { top: false });
    b.cyl([x, deck, z], radius, ring - 0.004, 24, CASING_SHADE, 0, { top: false, inward: true });
    b.ring([x, deck + ring - 0.004, z], radius, radius + 0.018, 24, CASING_SHADE);
    for (let k = 1; k <= 3; k += 1) b.ring([x, deck + ring - 0.002, z], (radius * k) / 3 - wire, (radius * k) / 3, 20, GALVANISED, 2);
    for (let k = 0; k < 6; k += 1) {
      b.within(turned((k * Math.PI) / 3, [x, deck + ring - 0.004, z]), () => b.box([0, 0, radius * 0.56], [wire, 0.004, radius * 0.88], GALVANISED, 2));
    }
  }
  // Headers at the -z end: the coolant goes in low and comes out high
  for (const side of [-1, 1]) {
    const x = side * Math.min(hw * 0.45, 0.4);
    const pipe = Math.min(0.06, header * 0.32);
    b.cyl([x, legs + 0.12, -hl + header / 2], pipe, deck - legs - 0.24, 10, GALVANISED, 2, { bottom: true });
    b.cyl([x, legs + 0.16, -hl + header / 2], pipe * 1.5, 0.03, 10, GALVANISED_DARK, 2, { bottom: true });
    b.within(againstZ([x, legs + 0.3 + (side === 1 ? (deck - legs) * 0.5 : 0), -hl + header / 2]), () => b.cyl([0, 0, 0], pipe * 0.8, header / 2, 8, GALVANISED, 2));
  }
  // Control box on the far end
  b.box([hw * 0.4, legs + (deck - legs) * 0.55, hl - 0.01], [Math.min(0.4, width * 0.3), Math.min(0.5, (deck - legs) * 0.5), 0.02], CASING_SHADE);
  return b.build();
}

// ---- Pole of the incoming line

const WOOD = rgb("#6d5c49");
const WOOD_DARK = rgb("#57493a");

export const POLE_ROLES: Role[] = ["pole", "steel", "ceramic"];

/** Where the conductors of the incoming line sit on the cross-arm, across the line, metres */
export const CONDUCTOR_OFFSETS = [-0.95, 0, 0.95] as const;

/**
 * A wooden distribution pole: a tapered shaft, a cross-arm with its braces and
 * three pin insulators that carry the conductors 0.4 m under the top. Stands
 * on y = 0; the line runs along x.
 */
export function poleGeometry({ height }: { height: number }): BufferGeometry {
  const b = new Builder();
  b.cyl([0, 0, 0], 0.14, height, 12, WOOD, 0, { topRadius: 0.1 });
  b.cyl([0, 0, 0], 0.155, 0.5, 12, WOOD_DARK, 0, { topRadius: 0.142, top: false });
  const arm = height - 0.5;
  b.box([0, arm, 0], [0.1, 0.1, 2.2], WOOD_DARK);
  for (const side of [-1, 1]) {
    // A flat-bar brace from the shaft up to the arm, at 45 degrees
    const lean = (side * Math.PI) / 4;
    const frame: Frame = ([x, y, z]) => [x + 0.07, arm - 0.4 + y * Math.cos(lean) - z * Math.sin(lean), side * 0.35 + y * Math.sin(lean) + z * Math.cos(lean)];
    b.within(frame, () => b.box([0, 0, 0], [0.012, 0.99, 0.04], GALVANISED_DARK, 1));
  }
  for (const z of CONDUCTOR_OFFSETS) {
    b.cyl([0, arm + 0.05, z], 0.012, 0.03, 6, GALVANISED_DARK, 1);
    b.cyl([0, arm + 0.065, z], 0.055, 0.03, 10, CERAMIC_LIGHT, 2, { topRadius: 0.03, bottom: true });
    b.cyl([0, arm + 0.095, z], 0.04, 0.025, 10, CERAMIC, 2, { topRadius: 0.022, bottom: true });
  }
  return b.build();
}

// ---- Fence post

export const FENCE_ROLES: Role[] = ["fence"];

/** A galvanised tube post with a cap. Stands on y = 0. */
export function fencePostGeometry(height: number): BufferGeometry {
  const b = new Builder();
  b.cyl([0, 0, 0], 0.03, height - 0.02, 8, GALVANISED, 0, { top: false });
  b.cyl([0, height - 0.02, 0], 0.036, 0.02, 8, GALVANISED_DARK, 0, { topRadius: 0.012, bottom: true });
  return b.build();
}

/** The rails of a chain-link fence: a tube along the top of each side and a tension wire near the ground. Centred on the origin, on y = 0. */
export function fenceRailsGeometry({ width, depth, height }: { width: number; depth: number; height: number }): BufferGeometry {
  const b = new Builder();
  for (const side of [-1, 1]) {
    b.box([0, height - 0.03, (side * depth) / 2], [width, 0.04, 0.04], GALVANISED);
    b.box([(side * width) / 2, height - 0.03, 0], [0.04, 0.04, depth], GALVANISED);
    b.box([0, 0.06, (side * depth) / 2], [width, 0.015, 0.015], GALVANISED_DARK);
    b.box([(side * width) / 2, 0.06, 0], [0.015, 0.015, depth], GALVANISED_DARK);
  }
  return b.build();
}

// ---- Solar module

const CELL = rgb("#12233f");
const CELL_LINE = rgb("#3a5078");
const FRAME = rgb("#b9bec3");

export const PV_ROLES: Role[] = ["pv", "steel"];

/**
 * A framed photovoltaic module: glass over a grid of cells, in an aluminium
 * frame. Centred on the origin, the glass facing +y, its length along z. The
 * lean one leaves out the lines between cells.
 */
export function pvModuleGeometry({ length, width, thickness }: { length: number; width: number; thickness: number }, lean = false): BufferGeometry {
  const b = new Builder();
  const hw = width / 2;
  const hl = length / 2;
  const top = thickness / 2;
  const frame = 0.03;
  b.box([0, -0.001, 0], [width, thickness - 0.002, length], FRAME, 1);
  // Frame rim on the envelope, glass a hair under it
  b.quad([-hw, top, hl], [hw, top, hl], [hw, top, hl - frame], [-hw, top, hl - frame], FRAME, 1);
  b.quad([-hw, top, -hl + frame], [hw, top, -hl + frame], [hw, top, -hl], [-hw, top, -hl], FRAME, 1);
  b.quad([-hw, top, hl - frame], [-hw + frame, top, hl - frame], [-hw + frame, top, -hl + frame], [-hw, top, -hl + frame], FRAME, 1);
  b.quad([hw - frame, top, hl - frame], [hw, top, hl - frame], [hw, top, -hl + frame], [hw - frame, top, -hl + frame], FRAME, 1);
  const glass = top - 0.0006;
  b.quad([-hw + frame, glass, hl - frame], [hw - frame, glass, hl - frame], [hw - frame, glass, -hl + frame], [-hw + frame, glass, -hl + frame], CELL);
  if (lean) return b.build();
  // The gaps between cells: six across, and one row for every 17 cm or so of length
  const line = 0.004;
  const lines = top - 0.0003;
  for (let i = 1; i < 6; i += 1) {
    const x = -hw + frame + (i * (width - 2 * frame)) / 6;
    b.quad([x - line / 2, lines, hl - frame], [x + line / 2, lines, hl - frame], [x + line / 2, lines, -hl + frame], [x - line / 2, lines, -hl + frame], CELL_LINE);
  }
  const rows = Math.max(2, Math.round((length - 2 * frame) / 0.175));
  for (let j = 1; j < rows; j += 1) {
    const z = -hl + frame + (j * (length - 2 * frame)) / rows;
    b.quad([-hw + frame, lines, z + line / 2], [hw - frame, lines, z + line / 2], [hw - frame, lines, z - line / 2], [-hw + frame, lines, z - line / 2], CELL_LINE);
  }
  return b.build();
}

// ---- Liquid-cooled miner

const HYDRO = rgb("#3a4a57");
const HYDRO_RIB = rgb("#2c3944");
const HYDRO_PLATE = rgb("#1b2a35");
const COLD = rgb("#4cc9f0");
const WARM = rgb("#ff6b35");
const SOCKET = rgb("#08090a");
const STATUS = rgb("#52ff8a");

export const LIQUID_MINER_ROLES: Role[] = ["minerLiquid", "minerLiquidFace", "steel", "led"];

/**
 * A liquid-cooled miner on its sourced envelope: a closed case with no fans,
 * and on the end that faces the aisle two coolant couplings (cold in, warm
 * out), the power sockets and a status light. Centred on the origin, x across,
 * y up; the couplings are at -z.
 *
 * Past the first step of `minerDetail` it is the case with the two couplings
 * as flat hexagons, the sockets and the light: a seventh of the triangles.
 */
export function liquidMinerGeometry({ width, height, length }: { width: number; height: number; length: number }, detail: MinerDetail = "full"): BufferGeometry {
  const b = new Builder();
  const hw = width / 2;
  const hh = height / 2;
  const step = Math.min(0.002, width * 0.01);
  // Couplings, cold in and warm out, side by side: a collar takes less than half the distance between them.
  const spots: [number, Rgb][] = [[-width * 0.3, COLD], [-width * 0.06, WARM]];
  const collar = Math.min(Math.min(width, height) * 0.1755, width * 0.11);
  if (detail !== "full") {
    // The case from the aisle face to the far end; the couplings stand on the envelope.
    b.box([0, 0, step / 2], [width, height, length - step], HYDRO);
    for (const [x, colour] of spots) b.disc([x, 0, -length / 2], collar, "z-", 6, () => colour, 2);
    plateZ(b, -length / 2, -1, width * 0.12, width * 0.42, -hh * 0.3, hh * 0.3, SOCKET, 1);
    plateZ(b, -length / 2, -1, width * 0.12, width * 0.18, hh * 0.55, hh * 0.72, STATUS, 3);
    return b.build();
  }
  const plate = Math.min(0.014, length * 0.04);
  const caseLength = length - 2 * plate;
  b.box([0, 0, 0], [width - 2 * step, height, caseLength], HYDRO);
  for (const side of [-1, 1] as const) plateX(b, side * hw, side, -caseLength * 0.44, caseLength * 0.44, -hh * 0.72, hh * 0.72, HYDRO_RIB);
  // End plates
  for (const end of [-1, 1]) b.box([0, 0, end * (caseLength / 2 + plate / 2 - step)], [width * 0.98, height * 0.97, plate - 2 * step], HYDRO_PLATE, 1);
  // The outer face of the plate at the aisle end; what is printed on it stands a hair proud
  const face = -(length / 2 - 2 * step);
  // A collar in the colour of what flows through it, round a steel nipple that ends on the envelope
  for (const [x, colour] of spots) {
    b.within(againstZ([x, 0, face]), () => {
      b.cyl([0, 0, 0], collar, step, 12, colour, 2);
      b.cyl([0, 0, 0], collar / 1.35, 2 * step, 10, GALVANISED, 2);
    });
  }
  // Power sockets and the status light
  plateZ(b, face - step / 2, -1, width * 0.12, width * 0.3, -hh * 0.3, hh * 0.3, SOCKET, 1);
  plateZ(b, face - step / 2, -1, width * 0.33, width * 0.42, -hh * 0.3, hh * 0.3, SOCKET, 1);
  plateZ(b, face - step / 2, -1, width * 0.12, width * 0.18, hh * 0.55, hh * 0.72, STATUS, 3);
  // A handle on the far end
  b.box([0, 0, length / 2 - step], [width * 0.4, Math.min(0.012, height * 0.08), 2 * step], GALVANISED_DARK, 2);
  return b.build();
}
