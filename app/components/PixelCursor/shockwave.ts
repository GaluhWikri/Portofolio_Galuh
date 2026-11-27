// Shape of the click shockwave, kept free of DOM access so the numbers can be
// checked without a browser. The drawing lives in PixelClick.tsx.

/** px per cell of the click feedback grid: chunkier than the header field, so it reads as its own layer. */
export const FEEDBACK_CELL = 4;

/** Heat level index, clamped to the palette. */
export const clampLevel = (n: number): number => Math.max(0, Math.min(5, Math.round(n)));

export interface ShockwaveShape {
  /** ring radius in feedback cells */
  maxR: number;
  /** spokes shot out of the ring */
  spokes: number;
  durationMs: number;
  /** ring thickness in cells at the start */
  thickness: number;
  /** how far the spokes' heads travel, in cells */
  spokeReach: number;
  /** length of each spoke, in cells */
  spokeLength: number;
}

/**
 * Full strength on a link or button, 60% on empty page. The ring is sized in
 * cells of the same 4px grid the canvas snaps to, so the burst lands on the
 * page's pixel grid instead of half a cell off it.
 */
export function shockwaveShape(strong: boolean): ShockwaveShape {
  const maxR = 10 * (strong ? 1 : 0.6);
  return {
    maxR,
    spokes: strong ? 8 : 4,
    durationMs: 420,
    thickness: 2,
    spokeReach: maxR + 3,
    spokeLength: 3.5,
  };
}
