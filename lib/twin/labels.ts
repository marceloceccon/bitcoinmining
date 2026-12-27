/**
 * Keeps the scene's labels from covering each other on screen.
 *
 * Pure geometry in screen pixels: the scene projects each label's 3D point,
 * this decides how far to slide it up or down, and a leader line then joins
 * the label to the thing it names.
 */

/** A label on screen: its centre and size in pixels. Hidden ones take no room. */
export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

/** Clear space kept between two labels, px */
export const LABEL_GAP = 4;

/**
 * How far each label must move vertically so that none overlaps an earlier
 * one. Labels keep the order they are given in: the first stays where it is,
 * later ones give way, moving the shorter way out (up when level).
 */
export function spreadLabels(boxes: readonly LabelBox[], gap = LABEL_GAP): number[] {
  const offsets = boxes.map(() => 0);
  const placed: { x: number; y: number; width: number; height: number }[] = [];
  boxes.forEach((box, index) => {
    if (!box.visible) return;
    let y = box.y;
    // Each pass clears the nearest clash; moving can meet another label, so a few passes
    for (let pass = 0; pass < 8; pass += 1) {
      let push = 0;
      for (const other of placed) {
        if (Math.abs(box.x - other.x) >= (box.width + other.width) / 2 + gap) continue;
        const reach = (box.height + other.height) / 2 + gap;
        const apart = y - other.y;
        if (Math.abs(apart) >= reach) continue;
        // Keep going the way this label already moved, so two neighbours cannot trap it
        const up = y !== box.y ? y < box.y : apart <= 0;
        push = up ? other.y - reach - y : other.y + reach - y;
        break;
      }
      if (push === 0) break;
      y += push;
    }
    offsets[index] = y - box.y;
    placed.push({ x: box.x, y, width: box.width, height: box.height });
  });
  return offsets;
}
