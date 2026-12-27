/**
 * What the twin's detailed shapes are made of. A model names the role of each
 * of its parts; a finish turns a role into a surface.
 *
 * Two finishes exist. Under the full-screen farm's sky the parts are painted
 * steel, bare aluminium, glass: each model brings its own colours and the role
 * only says how the surface takes the light. On the homepage the same shapes
 * are drawn in the page's flat colours, one per role, so they follow the theme
 * and nothing shines.
 */
import { useEffect, useMemo } from "react";
import { MeshStandardMaterial } from "three";
import { DAYLIGHT_PALETTE, type Palette } from "../palette";

export type Role =
  // Container
  | "shell"
  | "lining"
  | "strip"
  // Miners
  | "miner"
  | "minerFace"
  | "minerBlade"
  | "led"
  | "minerLiquid"
  | "minerLiquidFace"
  // Electrical yard
  | "transformer"
  | "fin"
  | "cabinet"
  | "ceramic"
  | "pole"
  // Air and heat rejection
  | "fanFrame"
  | "rotor"
  | "cooler"
  | "coolerCoil"
  // Structure
  | "steel"
  | "shelf"
  | "concrete"
  | "fence"
  | "pv"
  // Openings, seams and gaps
  | "dark"
  // Cables and pipes: coloured per run, as the legend names them
  | "run";

interface Surface {
  roughness: number;
  metalness: number;
  /** A part that gives off light: its base colour and what it emits */
  glow?: { base: string; emissive: string; intensity: number };
  /** Reflects more or less of the sky than a plain surface */
  sky?: number;
  /** The part is coloured per instance (cables and pipes), so it carries no colour of its own */
  plain?: boolean;
}

/** How each role takes the light under the sky */
const SURFACES: Record<Role, Surface> = {
  shell: { roughness: 0.56, metalness: 0.05 },
  lining: { roughness: 0.74, metalness: 0.03 },
  strip: { roughness: 0.6, metalness: 0, glow: { base: "#1a1a1a", emissive: "#fff1d6", intensity: 3 } },
  miner: { roughness: 0.42, metalness: 0.78 },
  minerFace: { roughness: 0.62, metalness: 0.2 },
  minerBlade: { roughness: 0.62, metalness: 0.2 },
  led: { roughness: 0.5, metalness: 0, glow: { base: "#04140a", emissive: "#3dff7c", intensity: 2.4 } },
  minerLiquid: { roughness: 0.46, metalness: 0.7 },
  minerLiquidFace: { roughness: 0.55, metalness: 0.3 },
  transformer: { roughness: 0.5, metalness: 0.1 },
  fin: { roughness: 0.55, metalness: 0.15 },
  cabinet: { roughness: 0.5, metalness: 0.15 },
  ceramic: { roughness: 0.28, metalness: 0 },
  pole: { roughness: 0.92, metalness: 0 },
  fanFrame: { roughness: 0.48, metalness: 0.8 },
  rotor: { roughness: 0.55, metalness: 0.25 },
  cooler: { roughness: 0.5, metalness: 0.35 },
  coolerCoil: { roughness: 0.6, metalness: 0.55 },
  steel: { roughness: 0.45, metalness: 0.85 },
  shelf: { roughness: 0.5, metalness: 0.7 },
  concrete: { roughness: 0.9, metalness: 0 },
  fence: { roughness: 0.5, metalness: 0.8 },
  pv: { roughness: 0.12, metalness: 0.1, sky: 1.3 },
  dark: { roughness: 0.9, metalness: 0.05 },
  run: { roughness: 0.6, metalness: 0.1, plain: true },
};

/** The page colour each role is drawn in on the homepage */
const TOKEN: Record<Role, keyof Palette> = {
  shell: "shell",
  lining: "floor",
  strip: "shell",
  miner: "miner",
  minerFace: "minerFace",
  minerBlade: "miner",
  led: "miner",
  minerLiquid: "minerLiquid",
  minerLiquidFace: "minerLiquidFace",
  transformer: "transformer",
  fin: "fin",
  cabinet: "cabinet",
  ceramic: "concrete",
  pole: "pole",
  fanFrame: "fanFrame",
  rotor: "rotor",
  cooler: "cooler",
  coolerCoil: "coolerCoil",
  steel: "steel",
  shelf: "shelf",
  concrete: "concrete",
  fence: "fence",
  pv: "pv",
  dark: "fin",
  run: "wire",
};

export type FinishKind = "sky" | "page";

export interface Finish {
  kind: FinishKind;
  /** The colours cables and pipes are told apart by */
  palette: Palette;
  /** A material of its own for a role: the caller changes it and disposes of it */
  make(role: Role): MeshStandardMaterial;
  /** The shared materials for a model's groups. Never change these. */
  of(roles: readonly Role[]): MeshStandardMaterial[];
}

function material(kind: FinishKind, role: Role, palette: Palette): MeshStandardMaterial {
  if (kind === "page") {
    // The shell keeps its shading, so corrugation reads without a sky; every other part is one flat colour.
    return new MeshStandardMaterial({ color: role === "run" ? "#ffffff" : (palette[TOKEN[role]] as string), vertexColors: role === "shell", roughness: 0.78, metalness: 0.12 });
  }
  const surface = SURFACES[role];
  if (surface.glow) return new MeshStandardMaterial({ color: surface.glow.base, emissive: surface.glow.emissive, emissiveIntensity: surface.glow.intensity, roughness: surface.roughness });
  const made = new MeshStandardMaterial({ vertexColors: !surface.plain, roughness: surface.roughness, metalness: surface.metalness });
  if (surface.sky !== undefined) made.envMapIntensity = surface.sky;
  return made;
}

/**
 * The finish for a scene. `sky` needs no palette; `page` is given the page's
 * own. Shared materials live as long as the finish does.
 */
export function useFinish(kind: FinishKind, palette: Palette = DAYLIGHT_PALETTE): Finish {
  const finish = useMemo(() => {
    const shared = new Map<Role, MeshStandardMaterial>();
    const get = (role: Role) => {
      let made = shared.get(role);
      if (!made) {
        made = material(kind, role, palette);
        shared.set(role, made);
      }
      return made;
    };
    return {
      finish: { kind, palette, make: (role: Role) => material(kind, role, palette), of: (roles: readonly Role[]) => roles.map(get) } satisfies Finish,
      dispose: () => shared.forEach((made) => made.dispose()),
    };
  }, [kind, palette]);
  useEffect(() => finish.dispose, [finish]);
  return finish.finish;
}
