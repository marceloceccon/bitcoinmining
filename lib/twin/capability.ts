/**
 * Decides whether a visitor gets the 3D twin or the SVG schematic in the hero.
 * No three.js import: the homepage bundle uses this before any 3D code loads.
 */

/** hardware = GPU-backed WebGL2 · software = WebGL2 on the CPU (slow) · none = no WebGL2 */
export type WebglSupport = 'hardware' | 'software' | 'none';

/** An explicit choice by the visitor; null = let the page decide. */
export type HeroChoice = '3d' | 'schematic' | null;

export interface HeroViewInputs {
  support: WebglSupport;
  reducedMotion: boolean;
  /** Desktop-width layout (the hero's two-column breakpoint) */
  wideViewport: boolean;
  /** The browser asked for reduced data use */
  saveData: boolean;
  choice: HeroChoice;
}

export interface HeroView {
  /** Render the 3D twin instead of the schematic */
  show3d: boolean;
  /** Offer the schematic / 3D switch at all */
  canSwitch: boolean;
  /** The 3D twin holds still: no flows, no camera moves */
  still: boolean;
}

/**
 * The hero's view. Pure. The schematic stays unless the 3D twin can run well:
 * a real GPU, a desktop-width hero, and no request for reduced motion or data.
 * An explicit choice wins, except that nothing can show 3D without WebGL2.
 */
export function heroView({ support, reducedMotion, wideViewport, saveData, choice }: HeroViewInputs): HeroView {
  if (support === 'none') return { show3d: false, canSwitch: false, still: reducedMotion };
  const auto = support === 'hardware' && wideViewport && !saveData && !reducedMotion;
  const show3d = choice === '3d' || (choice === null && auto);
  return { show3d, canSwitch: true, still: reducedMotion };
}

const SOFTWARE_RENDERERS = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i;

/** Probe WebGL2 once, without keeping a context alive. Browser only. */
export function detectWebgl(): WebglSupport {
  if (typeof document === 'undefined') return 'none';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) as WebGL2RenderingContext | null;
    if (!gl) return 'none';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return SOFTWARE_RENDERERS.test(renderer) ? 'software' : 'hardware';
  } catch {
    return 'none';
  }
}

export const HERO_VIEW_STORAGE_KEY = 'mf-hero-view';

/** The visitor's saved choice. `?view=3d` or `?view=schematic` overrides it for one visit. */
export function readHeroChoice(search: string): HeroChoice {
  const fromUrl = new URLSearchParams(search).get('view');
  if (fromUrl === '3d' || fromUrl === 'schematic') return fromUrl;
  try {
    const saved = localStorage.getItem(HERO_VIEW_STORAGE_KEY);
    return saved === '3d' || saved === 'schematic' ? saved : null;
  } catch {
    return null;
  }
}

export function saveHeroChoice(choice: Exclude<HeroChoice, null>): void {
  try {
    localStorage.setItem(HERO_VIEW_STORAGE_KEY, choice);
  } catch {
    // Storage unavailable: the choice lasts for this page view.
  }
}
