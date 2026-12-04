// Placing a drawn geological cross-section in the terrain. The atlas plates are drawings: nothing
// in them says where they stand (their lettering is drawn as shapes, not text). Two points do: where
// the left and the right end of the section meet the ground. Their positions along the line are
// its two ends, and their heights are the terrain's there.

export interface PlatePoint {
  /** Position on the plate in px of its picture, from the top left. */
  x: number;
  y: number;
}

export interface Placement {
  /** Plate px of the section's left and right end at ground level. */
  left: PlatePoint;
  right: PlatePoint;
  /** The line's first point is the plate's right end. */
  flipped: boolean;
  /** Metres per plate px, along the section and in height. */
  metresAcross: number;
  metresUp: number;
  /** Height in metres of the plate's top row. */
  topHeight: number;
  /** How far apart the two ends put sea level, in metres: large when a point was set badly. */
  mismatch: number;
}

/**
 * The placement from the two ground points, the section's length, the terrain height at the
 * line's first and last point, and the plate's vertical exaggeration. Which end of the line is the
 * plate's left one is not known: the way round in which the two heights agree better is taken.
 */
export function placeSection(a: PlatePoint, b: PlatePoint, length: number, heightFirst: number, heightLast: number, exaggeration = 1): Placement | null {
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  const width = right.x - left.x;
  if (width < 4 || !(length > 0)) return null;
  const metresAcross = length / width;
  const metresUp = metresAcross / (exaggeration > 0 ? exaggeration : 1);
  // Height of the top row as each end has it, for both ways round.
  const top = (point: PlatePoint, height: number) => height + point.y * metresUp;
  const straight = Math.abs(top(left, heightFirst) - top(right, heightLast));
  const turned = Math.abs(top(left, heightLast) - top(right, heightFirst));
  const flipped = turned < straight;
  const [heightLeft, heightRight] = flipped ? [heightLast, heightFirst] : [heightFirst, heightLast];
  return { left, right, flipped, metresAcross, metresUp, topHeight: (top(left, heightLeft) + top(right, heightRight)) / 2, mismatch: Math.min(straight, turned) };
}

/** Height in metres of a plate row. */
export const heightAt = (placement: Placement, y: number): number => placement.topHeight - y * placement.metresUp;

/** The plate's scale as "1:n", from the placement and the plate's px per printed point (1/72 inch). */
export function plateScale(placement: Placement, pxPerPoint: number): number {
  return Math.round((placement.metresAcross * pxPerPoint) / (0.0254 / 72));
}

/**
 * The first row below `from` where the drawing ends: the start of a band of at least `gap` blank
 * rows (the space between the section and the legend printed under it). `blank(y)` says whether
 * a row is empty between the section's ends. Returns `height` if there is no such band.
 */
export function drawingBottom(blank: (y: number) => boolean, from: number, height: number, gap: number): number {
  let run = 0;
  for (let y = Math.max(0, Math.floor(from)); y < height; y++) {
    run = blank(y) ? run + 1 : 0;
    if (run >= gap) return y - run + 1;
  }
  return height;
}
