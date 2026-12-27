/**
 * The steel the miners stand on, for the twin's detailed look: uprights,
 * beams and decks. Pure data, so the fit can be tested.
 *
 * Only the miners' places are the engine's: the pitch along a shelf and the
 * step between shelves come from each model's size and the shelf allowances
 * (lib/racking.ts). The steel around them is a drawing convention with one
 * rule: it never takes room the plan gives to a miner. Uprights stand in the
 * 30 mm gaps between neighbours or outside the clear shelf length, and beams
 * hang in the gap under each deck.
 */
import { SHELVING_BAY } from '@/lib/racking';
import { CONTAINER_FLOOR, RACK_POST } from './physical';
import type { HousingUnit, MinerGrid, SiteLayout, V3 } from './types';

/** A box turned about the vertical axis, as the scene draws them */
interface Bar {
  center: V3;
  size: V3;
  yaw: number;
  pitch?: number;
}

export const SHELF_STEEL = {
  /** Thickness of a deck, and how far its top lies under the miners that stand on it */
  deck: 0.02,
  deckDrop: 0.002,
  /** How far a deck reaches past each end of a miner */
  deckLip: 0.02,
  /** Square section of an upright that stands in the gap between two miners */
  post: 0.025,
  /** Height of the beam under each edge of a deck */
  beam: 0.03,
  /** Longest stretch of a container's shelf wall between two uprights, metres */
  bay: 0.9,
} as const;

export interface Shelving {
  posts: Bar[];
  beams: Bar[];
  decks: Bar[];
}

const rotate = (offset: V3, yaw: number): V3 => [
  offset[0] * Math.cos(yaw) + offset[2] * Math.sin(yaw),
  offset[1],
  -offset[0] * Math.sin(yaw) + offset[2] * Math.cos(yaw),
];

const columnsOf = (grid: MinerGrid) => Math.ceil(grid.count / grid.levels);
const levelsOf = (grid: MinerGrid) => Math.min(grid.levels, grid.count);
const deckY = (grid: MinerGrid, level: number) => grid.origin[1] + level * grid.levelStep[1] - grid.dims.height / 2 - SHELF_STEEL.deckDrop - SHELF_STEEL.deck / 2;

/** The deck under one level of a block of miners: as long as the miners on it, and a lip deeper than they are long. */
export function shelfDeck(grid: MinerGrid, level: number): Bar {
  const columns = columnsOf(grid);
  const pitch = Math.hypot(grid.colStep[0], grid.colStep[2]);
  return {
    center: [grid.origin[0] + ((columns - 1) / 2) * grid.colStep[0], deckY(grid, level), grid.origin[2] + ((columns - 1) / 2) * grid.colStep[2]],
    size: [columns * pitch, SHELF_STEEL.deck, grid.dims.length + 2 * SHELF_STEEL.deckLip],
    yaw: grid.yaw,
  };
}

/** A shelf wall in a container: uprights in the gaps between miners, a beam under each edge of every deck. */
function wallShelving(grid: MinerGrid, floor: number, out: Shelving) {
  const { post, beam, deck, bay } = SHELF_STEEL;
  const columns = columnsOf(grid);
  const levels = levelsOf(grid);
  const pitch = Math.hypot(grid.colStep[0], grid.colStep[2]);
  if (columns === 0 || pitch === 0) return;
  // Just inside each end of the miners, so nothing reaches further into the aisle than a deck does
  const reach = grid.dims.length / 2 - post / 2;
  const ends = [rotate([0, 0, reach], grid.yaw), rotate([0, 0, -reach], grid.yaw)];
  for (let level = 0; level < levels; level += 1) {
    const plate = shelfDeck(grid, level);
    out.decks.push(plate);
    for (const end of ends) {
      out.beams.push({ center: [plate.center[0] + end[0], plate.center[1] - deck / 2 - beam / 2, plate.center[2] + end[2]], size: [plate.size[0], beam, post], yaw: grid.yaw });
    }
  }
  const top = grid.origin[1] + (levels - 1) * grid.levelStep[1] + grid.dims.height / 2;
  const every = Math.max(1, Math.round(bay / pitch));
  for (let column = 0; column <= columns; column += 1) {
    if (column % every !== 0 && column !== columns) continue;
    // The boundary before this column: the middle of a gap, or the end of the block
    const x = grid.origin[0] + (column - 0.5) * grid.colStep[0];
    const z = grid.origin[2] + (column - 0.5) * grid.colStep[2];
    for (const end of ends) out.posts.push({ center: [x + end[0], (floor + top) / 2, z + end[2]], size: [post, top - floor, post], yaw: grid.yaw });
  }
}

/** A free-standing bay: four corner uprights, braced end frames, and a full shelf with its two beams for every level in use. */
function bayShelving(unit: HousingUnit, out: Shelving) {
  const { beam, deck, post } = SHELF_STEEL;
  const [length, height, depth] = unit.size;
  const at = (offset: V3): V3 => {
    const turned = rotate(offset, unit.yaw);
    return [unit.center[0] + turned[0], offset[1], unit.center[2] + turned[2]];
  };
  const frameX = length / 2 - RACK_POST / 2;
  const frameZ = depth / 2 - RACK_POST / 2;
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) out.posts.push({ center: at([end * frameX, height / 2, side * frameZ]), size: [RACK_POST, height, RACK_POST], yaw: unit.yaw });
    // End frame: three rungs, and a diagonal in each panel between them
    const rungs = [0.12, height / 2, height - 0.08];
    for (const y of rungs) out.beams.push({ center: at([end * frameX, y, 0]), size: [RACK_POST * 0.5, 0.03, depth - 2 * RACK_POST], yaw: unit.yaw });
    for (let panel = 0; panel < rungs.length - 1; panel += 1) {
      const rise = rungs[panel + 1] - rungs[panel];
      const run = depth - 2 * RACK_POST;
      out.beams.push({
        center: at([end * frameX, (rungs[panel] + rungs[panel + 1]) / 2, 0]),
        size: [RACK_POST * 0.3, 0.025, Math.hypot(rise, run)],
        yaw: unit.yaw,
        pitch: (panel % 2 === 0 ? -1 : 1) * Math.atan2(rise, run),
      });
    }
  }
  for (const grid of unit.grids) {
    if (grid.overflow) continue;
    for (let level = 0; level < levelsOf(grid); level += 1) {
      const y = deckY(grid, level);
      out.decks.push({ center: at([0, y, 0]), size: [SHELVING_BAY.length, deck, depth - RACK_POST], yaw: unit.yaw });
      for (const side of [-1, 1]) out.beams.push({ center: at([0, y - deck / 2 - beam / 2, side * frameZ]), size: [SHELVING_BAY.length, beam, post], yaw: unit.yaw });
    }
  }
}

/** The shelving of every housing unit the layout draws miners in. */
export function siteShelving(layout: Pick<SiteLayout, 'housing'>): Shelving {
  const out: Shelving = { posts: [], beams: [], decks: [] };
  for (const unit of layout.housing) {
    if (unit.kind === 'rack') {
      bayShelving(unit, out);
      continue;
    }
    for (const grid of unit.grids) if (!grid.overflow) wallShelving(grid, CONTAINER_FLOOR, out);
  }
  return out;
}
