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
  /** a full charge adds a white core flash */
  full: boolean;
}

/**
 * The click burst: full strength on a link or button, 60% on empty page, both
 * growing with the charge held before release. A tap is charge 0.
 */
export function shockwaveShape(charge: number, strong: boolean): ShockwaveShape {
  const maxR = (10 + 16 * charge) * (strong ? 1 : 0.6);
  return {
    maxR,
    spokes: charge >= 0.99 ? 16 : charge >= 0.5 || strong ? 8 : 4,
    durationMs: 420 + 230 * charge,
    thickness: 2 + charge,
    spokeReach: maxR + 3 + 6 * charge,
    spokeLength: 3.5 + 3 * charge,
    full: charge >= 0.99,
  };
}
