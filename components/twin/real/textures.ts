/**
 * Surface textures for the full-screen farm, drawn in code: no image files to
 * download, license or keep in step. Each is a square that repeats without a
 * seam. Built once, on first use, in the browser.
 */
import { CanvasTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from "three";

const SIZE = 512;

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Value noise that wraps at the edges: `cells` lattice cells across the square. */
function noise(cells: number, seed: number): Float32Array {
  const random = mulberry32(seed);
  const lattice = Float32Array.from({ length: cells * cells }, () => random());
  const out = new Float32Array(SIZE * SIZE);
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < SIZE; y += 1) {
    const fy = (y / SIZE) * cells;
    const y0 = Math.floor(fy) % cells;
    const y1 = (y0 + 1) % cells;
    const ty = ease(fy - Math.floor(fy));
    for (let x = 0; x < SIZE; x += 1) {
      const fx = (x / SIZE) * cells;
      const x0 = Math.floor(fx) % cells;
      const x1 = (x0 + 1) % cells;
      const tx = ease(fx - Math.floor(fx));
      const top = lattice[y0 * cells + x0] * (1 - tx) + lattice[y0 * cells + x1] * tx;
      const bottom = lattice[y1 * cells + x0] * (1 - tx) + lattice[y1 * cells + x1] * tx;
      out[y * SIZE + x] = top * (1 - ty) + bottom * ty;
    }
  }
  return out;
}

/** Several octaves of noise added up, scaled to 0–1. */
function layered(octaves: [cells: number, weight: number][], seed: number): Float32Array {
  const out = new Float32Array(SIZE * SIZE);
  let total = 0;
  octaves.forEach(([cells, weight], index) => {
    const layer = noise(cells, seed + index * 101);
    for (let i = 0; i < out.length; i += 1) out[i] += layer[i] * weight;
    total += weight;
  });
  for (let i = 0; i < out.length; i += 1) out[i] /= total;
  return out;
}

/** Scatter round stones over a height field, wrapping at the edges. Returns the stone each pixel belongs to (0 for none). */
function stones(height: Float32Array, count: number, minRadius: number, maxRadius: number, seed: number): Float32Array {
  const random = mulberry32(seed);
  const tone = new Float32Array(SIZE * SIZE);
  for (let n = 0; n < count; n += 1) {
    const cx = random() * SIZE;
    const cy = random() * SIZE;
    const radius = minRadius + random() * (maxRadius - minRadius);
    const lift = 0.35 + random() * 0.65;
    const shade = 0.25 + random() * 0.75;
    const reach = Math.ceil(radius);
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const d = Math.hypot(dx, dy) / radius;
        if (d >= 1) continue;
        const x = (Math.floor(cx) + dx + SIZE) % SIZE;
        const y = (Math.floor(cy) + dy + SIZE) % SIZE;
        const dome = lift * Math.sqrt(1 - d * d);
        if (dome > height[y * SIZE + x]) {
          height[y * SIZE + x] = dome;
          tone[y * SIZE + x] = shade;
        }
      }
    }
  }
  return tone;
}

function toTexture(pixels: Uint8ClampedArray, color: boolean): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (context) {
    const image = context.createImageData(SIZE, SIZE);
    image.data.set(pixels);
    context.putImageData(image, 0, 0);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A tangent-space normal map from a height field that wraps. */
function normalsOf(height: Float32Array, strength: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const left = height[y * SIZE + ((x + SIZE - 1) % SIZE)];
      const right = height[y * SIZE + ((x + 1) % SIZE)];
      const up = height[((y + SIZE - 1) % SIZE) * SIZE + x];
      const down = height[((y + 1) % SIZE) * SIZE + x];
      const nx = (left - right) * strength;
      const ny = (down - up) * strength;
      const length = Math.hypot(nx, ny, 1);
      const i = (y * SIZE + x) * 4;
      pixels[i] = (nx / length) * 127.5 + 127.5;
      pixels[i + 1] = (ny / length) * 127.5 + 127.5;
      pixels[i + 2] = (1 / length) * 127.5 + 127.5;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

type Rgb = [number, number, number];
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function paint(colorAt: (index: number) => Rgb): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let index = 0; index < SIZE * SIZE; index += 1) {
    const [r, g, b] = colorAt(index);
    pixels[index * 4] = r;
    pixels[index * 4 + 1] = g;
    pixels[index * 4 + 2] = b;
    pixels[index * 4 + 3] = 255;
  }
  return pixels;
}

export interface Surface {
  map: Texture;
  normalMap: Texture;
}

let gravel: Surface | null = null;
let earth: Surface | null = null;
let concrete: Surface | null = null;

/** Crushed stone, as laid on an equipment yard. One tile covers about 1.5 m. */
export function gravelSurface(): Surface {
  if (gravel) return gravel;
  const height = layered([[32, 1], [96, 0.6]], 11);
  for (let i = 0; i < height.length; i += 1) height[i] *= 0.3;
  const tone = stones(height, 5200, 2.2, 7.5, 12);
  const dust = layered([[6, 1], [20, 0.5]], 13);
  const map = paint((i) => {
    const stone = blend([132, 128, 120], [178, 174, 165], tone[i]);
    const bed: Rgb = [118, 113, 104];
    const base = tone[i] > 0 ? stone : bed;
    return blend(base, [150, 143, 128], dust[i] * 0.34);
  });
  gravel = { map: toTexture(map, true), normalMap: toTexture(normalsOf(height, 3), false) };
  return gravel;
}

/**
 * Dry open ground. One tile covers about 10 m and holds only fine detail, so
 * its repeats do not show; the ground mesh adds the patches tens of metres
 * across.
 */
export function earthSurface(): Surface {
  if (earth) return earth;
  const height = layered([[26, 1], [70, 0.7], [180, 0.4]], 21);
  const tufts = layered([[40, 1], [110, 0.6]], 22);
  const grit = layered([[220, 1]], 23);
  const map = paint((i) => {
    const soil = blend([146, 132, 106], [176, 162, 132], height[i]);
    const scrub = blend(soil, [128, 126, 92], Math.max(0, tufts[i] - 0.56) * 1.5);
    return blend(scrub, [112, 100, 80], Math.max(0, grit[i] - 0.66) * 1.1);
  });
  earth = { map: toTexture(map, true), normalMap: toTexture(normalsOf(height, 1.1), false) };
  return earth;
}

/** Cast concrete with a broom finish. One tile covers about 2 m. */
export function concreteSurface(): Surface {
  if (concrete) return concrete;
  const height = layered([[10, 1], [60, 0.5], [220, 0.35]], 31);
  const stains = layered([[5, 1], [14, 0.6]], 32);
  const map = paint((i) => {
    const base = blend([164, 162, 154], [190, 188, 180], height[i]);
    return blend(base, [132, 130, 122], Math.max(0, stains[i] - 0.5) * 0.9);
  });
  concrete = { map: toTexture(map, true), normalMap: toTexture(normalsOf(height, 1.4), false) };
  return concrete;
}

let blob: CanvasTexture | null = null;

/** A soft dark patch: the shade that gathers on the ground under a box that stands on it. */
export function contactShade(): CanvasTexture {
  if (blob) return blob;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        // Distance to the edge of the square, 0 at the edge and 1 a fifth of the way in
        const edge = Math.min(x, y, size - 1 - x, size - 1 - y) / (size * 0.2);
        const t = Math.min(1, Math.max(0, edge));
        const i = (y * size + x) * 4;
        image.data[i + 3] = 255 * t * t * (3 - 2 * t);
      }
    }
    context.putImageData(image, 0, 0);
  }
  blob = new CanvasTexture(canvas);
  return blob;
}

let mesh: CanvasTexture | null = null;

/** Chain-link mesh: wires on the diagonals of a square tile, clear between them. From far off it thins to a veil. */
export function chainLink(): CanvasTexture {
  if (mesh) return mesh;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const image = context.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        // Distance to the nearest of the two diagonal wires through this tile, in pixels
        const rising = Math.abs(((x - y + size * 1.5) % size) - size / 2) / Math.SQRT2;
        const falling = Math.abs(((x + y + size / 2) % size) - size / 2) / Math.SQRT2;
        const wire = Math.max(0, 1 - Math.min(rising, falling) / 2.2);
        const i = (y * size + x) * 4;
        image.data[i] = 205;
        image.data[i + 1] = 210;
        image.data[i + 2] = 214;
        image.data[i + 3] = 255 * Math.min(1, wire * 1.6);
      }
    }
    context.putImageData(image, 0, 0);
  }
  mesh = new CanvasTexture(canvas);
  mesh.colorSpace = SRGBColorSpace;
  mesh.wrapS = RepeatWrapping;
  mesh.wrapT = RepeatWrapping;
  mesh.anisotropy = 8;
  return mesh;
}
