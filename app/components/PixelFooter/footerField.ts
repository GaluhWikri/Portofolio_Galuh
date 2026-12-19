// Footer night-beach pixel field. Nothing here touches the DOM: a field in, palette indexes
// out, so the component only has to paint them.
//
// The strip is a shoreline at night: a dither-blended night sky on top where the GALUH
// wordmark, a crescent moon, twinkling stars and the odd meteor live; a rolling sea beneath it
// with wave crests, moon glints and foam washing over a sandy beach at the bottom. Every layer
// animates: sky bands drift, stars twinkle, meteors cross, waves roll shoreward, the tide
// washes in and out and sand glints sparkle. The sky palette has no white: stars are gold/cyan,
// foam is aqua and grid lines are dark navy. The GALUH wordmark carries the white-on-sunset
// fill of the site's pixel name art, drawn in the same cells so it stays part of the sheet.

import { hash, noise } from '../PixelHeader/pixelField';

export type FooterGlyph = 'mail' | 'phone' | 'github' | 'linkedin' | 'instagram';

/** palette slots used by the field; FooterLava maps them to RGB */
export const TONE = {
  SKY_DEEP: 0,
  SKY_MID: 1,
  SKY_HIGH: 2,
  SKY_DUSK: 3,
  SKY_HORIZON: 4,
  SEA_FAR: 5,
  SEA_MID: 6,
  SEA_NEAR: 7,
  WAVE_LIGHT: 8,
  FOAM: 9,
  SAND_DARK: 10,
  SAND: 11,
  SAND_LIGHT: 12,
  SAND_GLINT: 13,
  STAR_DIM: 14,
  STAR_GOLD: 15,
  STAR_CYAN: 16,
  MOON: 17,
  MOON_GLOW: 18,
  WORD_WHITE: 19,
  METEOR: 20,
  WORD_ACCENT: 21,
} as const;

/** where a block of lit cells stands, in cells */
export interface Block {
  cells: Array<[number, number]>;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FooterField {
  columns: number;
  rows: number;
  cellSize: number;
  /** the row the calm sea horizon sits at (sky above, sea below) */
  horizonRow: number;
  /** the calm shoreline row (sea above, sand below) */
  shoreRow: number;
  /** palette index per cell; every cell is painted, no gaps */
  bucket: Int8Array;
  /** animated shoreline row per column, fractional, as of the last step */
  shore: Float32Array;
  /** scratch for the shoreline smoothing pass, kept so a frame allocates nothing */
  smoothed: Float32Array;
  /** sky boundary rows per column: deep|mid, mid|high, high|dusk, dusk|horizon */
  bounds: Float32Array[];
  /** crescent moon placement, or null when the strip is too narrow */
  moon: { x: number; y: number; radius: number } | null;
}

/** the wordmark, on a 5×7 pixel font: the footer's name standing in the night sky */
const WORD = 'GALUH';
const WORD_FONT: Record<string, readonly string[]> = {
  G: ['.###.', '##.##', '##...', '##...', '##.##', '##.##', '##.##', '##.##', '.###.'],
  A: ['.###.', '##.##', '##.##', '##.##', '#####', '##.##', '##.##', '##.##', '##.##'],
  L: ['##...', '##...', '##...', '##...', '##...', '##...', '##...', '##...', '#####'],
  U: ['##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '##.##', '.###.'],
  H: ['##.##', '##.##', '##.##', '##.##', '#####', '##.##', '##.##', '##.##', '##.##'],
};
/** the font's cell size: five columns and one column of letter spacing */
const LETTER = 6;
const WORD_COLUMNS = WORD.length * LETTER - 1;
const WORD_ROWS = 9;
/** largest cells per font pixel of the name: whole cells keep the word crisp pixel art */
const NAME_SCALE_MAX = 2;
/** clear columns between the name and the emblem lane */
const NAME_LANE_GAP = 2;

/** share of the strip where the calm sea horizon sits (sky above, sea below) */
const HORIZON_SHARE = 0.54;
/** share of the strip where the calm shoreline sits (sea above, sand below) */
const SHORE_SHARE = 0.84;
/** calm row fractions of the sky where each band boundary sits */
const SKY_BOUND_SHARES = [0.2, 0.42, 0.64, 0.83] as const;
/** how far each sky boundary wave swings, as a share of the strip */
const SKY_WAVE_SHARE = 0.016;
/** share of the strip rows over which each sky boundary blends through the dither matrix */
const SKY_SOFT_SHARE = 0.045;
/** share of sky cells that carry a twinkling star */
const STAR_DENSITY = 0.02;

/** how far the sea surface shoreline washes in and out, in rows */
const TIDE_ROWS = 1.4;
/** how far a pointer or hover wake pushes the wash up the beach, as a share of strip height */
const WAKE_SHORE_SHARE = 0.055;

/** the emblem's height as a share of the strip, big enough that its negative space survives */
const ICON_SHARE = 0.36;
/** the widest glyph's aspect (mail, at 30×22): the lane holds it at full height */
const ICON_LANE = 1.4;

/**
 * 2×2 Bayer ordered-dither thresholds, normalised into (0, 1): (1,0) lights first, then (0,1),
 * then (0,0), then (1,1), matching the reference sheet's stipple order.
 */
const BAYER2 = [2, 0, 1, 3].map((v) => (v + 0.5) / 4);

/** the normalised threshold of the 2×2 ordered dither matrix at one cell, in (0, 1) */
export function cellThreshold(x: number, y: number): number {
  return BAYER2[((y & 1) << 1) | (x & 1)];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** three travelling sine terms, bounded to about ±1: the shared wave of the sky boundaries */
function skyWave(x: number, time: number, columns: number, phase: number): number {
  const u = x / Math.max(1, columns);
  return (
    Math.sin(u * Math.PI * 2 * 1.15 + time * 0.45 + phase) * 0.55 +
    Math.sin(u * Math.PI * 2 * 2.7 - time * 0.7 + phase * 1.6) * 0.28 +
    Math.sin(u * Math.PI * 2 * 0.55 + time * 0.25 + phase * 0.7) * 0.22
  );
}

interface Layout {
  inset: number;
  marginY: number;
  /** cells per font pixel of the name */
  scale: number;
  wordTop: number;
  /** row the calm sea horizon sits at */
  horizon: number;
  /** row the calm shoreline sits at */
  shore: number;
  /** calm rows of the four sky band boundaries */
  skyBounds: number[];
  /** the emblem's height in cells */
  icon: number;
  iconTop: number;
  /** the lane's left edge and width: every glyph is centred in it, so switching never moves it */
  laneLeft: number;
  lane: number;
  moon: { x: number; y: number; radius: number } | null;
}

function bandLayout(columns: number, rows: number): Layout {
  const inset = Math.max(2, Math.round(columns * 0.03));
  const marginY = Math.max(1, Math.round(rows * 0.03));
  const horizon = clamp(Math.round(rows * HORIZON_SHARE), 8, rows - 6);
  const shore = clamp(Math.round(rows * SHORE_SHARE), horizon + 4, rows - 4);

  // the provisional icon lane sizes the word; the final icon is capped by the sky height
  const provisionalIcon = Math.max(4, Math.round(rows * ICON_SHARE));
  const provisionalLane = Math.max(provisionalIcon, Math.round(provisionalIcon * ICON_LANE));
  const provisionalLaneLeft = Math.max(inset, columns - inset - provisionalLane);
  const wordRoomW = Math.max(0, provisionalLaneLeft - inset - NAME_LANE_GAP);
  const scale = Math.max(
    1,
    Math.min(
      NAME_SCALE_MAX,
      Math.floor(wordRoomW / WORD_COLUMNS),
      Math.floor((horizon * 0.6 - marginY) / WORD_ROWS),
    ),
  );
  const wordH = WORD_ROWS * scale;
  const wordDrop = Math.max(2, Math.round(rows * 0.12));
  const wordTop = Math.min(
    horizon - wordH - 1,
    marginY + Math.max(0, Math.floor((horizon * 0.6 - marginY - wordH) / 2)) + wordDrop,
  );
  const icon = Math.max(4, Math.min(provisionalIcon, horizon - 6, rows - 4));
  const lane = Math.max(icon, Math.round(icon * ICON_LANE));
  const laneLeft = Math.max(inset, columns - inset - lane);
  const iconTop = Math.max(1, Math.min(Math.round((horizon - icon) * 0.42), horizon - icon - 1));

  // crescent moon in the gap between the wordmark and the emblem lane, clear of both
  const wordRight = inset + WORD_COLUMNS * scale - 1;
  const gapLeft = wordRight + 2;
  const gapRight = laneLeft - 2;
  const radius = clamp(Math.round(rows * 0.07), 2, 5);
  let moon: { x: number; y: number; radius: number } | null = null;
  if (gapRight - gapLeft >= radius * 2 + 2) {
    const x = Math.round((gapLeft + gapRight) / 2);
    const y = clamp(Math.round(horizon * 0.34), radius + 2, Math.max(radius + 2, horizon - radius - 2));
    moon = { x, y, radius };
  }

  return {
    inset,
    marginY,
    scale,
    wordTop,
    horizon,
    shore,
    skyBounds: SKY_BOUND_SHARES.map((share) => share * horizon),
    icon,
    iconTop,
    laneLeft,
    lane,
    moon,
  };
}

export function createFooterField(width: number, height: number): FooterField {
  // aim for ~70 rows so the sky, sea and beach keep a chunky pixel rhythm at any strip size;
  // cells stay square, so columns follow the strip's aspect
  const cellSize = clamp(Math.round(Math.min(height / 70, width / 140)), 4, 9);
  const columns = Math.max(1, Math.floor(width / cellSize));
  const rows = Math.max(1, Math.floor(height / cellSize));
  const layout = bandLayout(columns, rows);
  return {
    columns,
    rows,
    cellSize,
    horizonRow: layout.horizon,
    shoreRow: layout.shore,
    bucket: new Int8Array(columns * rows).fill(TONE.SKY_DEEP),
    shore: new Float32Array(columns).fill(layout.shore),
    smoothed: new Float32Array(columns),
    bounds: Array.from({ length: 4 }, () => new Float32Array(columns)),
    moon: layout.moon,
  };
}

/** the lit bounds of a bitmap, so an icon is scaled and anchored by what it actually draws */
function cropBitmap(rows: readonly string[]): { rows: string[]; width: number; height: number } {
  let top = rows.length;
  let bottom = -1;
  let left = Infinity;
  let right = -1;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== '#') continue;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (x < left) left = x;
      if (x > right) right = x;
    }
  });
  if (bottom < 0) return { rows: ['#'], width: 1, height: 1 };
  return {
    rows: rows.slice(top, bottom + 1).map((row) => row.slice(left, right + 1)),
    width: right - left + 1,
    height: bottom - top + 1,
  };
}

/**
 * Nearest-cell resample. Coverage sampling would close the thin negative space (the mail's V,
 * the cat's face) into a solid block, while picking the source cell each target cell lands on
 * keeps the drawing readable when the bitmap is scaled down.
 */
function sampleBitmap(rows: readonly string[], targetW: number, targetH: number): boolean[] {
  const sourceH = rows.length;
  const sourceW = Math.max(...rows.map((row) => row.length));
  const lit = new Array<boolean>(targetW * targetH).fill(false);
  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(sourceH - 1, Math.floor(((y + 0.5) * sourceH) / targetH));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(sourceW - 1, Math.floor(((x + 0.5) * sourceW) / targetW));
      lit[y * targetW + x] = rows[sy]?.[sx] === '#';
    }
  }
  return lit;
}

/**
 * The hovered link's emblem, floating in the night sky on the right of the strip. The bitmap is
 * cropped to its lit cells and drawn at the same height as every other glyph, so switching
 * links never moves the spot it burns into. A one-cell dark halo hugging the shape's outline
 * keeps it legible over the sky bands without any white cutout.
 */
export function placeGlyph(
  field: FooterField,
  name: FooterGlyph,
  rows: readonly string[],
): Block & { name: FooterGlyph; halo: Array<[number, number]> } {
  const { columns, rows: fieldRows } = field;
  const layout = bandLayout(columns, fieldRows);
  const crop = cropBitmap(rows);
  const h = layout.icon;
  const w = Math.max(2, Math.min(layout.lane, Math.round((crop.width * h) / crop.height)));
  const lit = sampleBitmap(crop.rows, w, h);
  const left = clamp(layout.laneLeft + Math.floor((layout.lane - w) / 2), 1, Math.max(1, columns - w - 1));
  const top = layout.iconTop;
  const cells: Array<[number, number]> = [];
  const cellKeys = new Set<number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!lit[y * w + x]) continue;
      const cx = left + x;
      const cy = top + y;
      cells.push([cx, cy]);
      cellKeys.add(cy * columns + cx);
    }
  }
  // a one-cell dark border hugging the shape's outline, so the emblem stays legible wherever
  // it crosses the sky bands without cutting a hole out of the night sky
  const halo: Array<[number, number]> = [];
  const haloKeys = new Set<number>();
  for (const [cx, cy] of cells) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= columns || y < 0 || y >= fieldRows) continue;
        const key = y * columns + x;
        if (cellKeys.has(key) || haloKeys.has(key)) continue;
        haloKeys.add(key);
        halo.push([x, y]);
      }
    }
  }
  return {
    name,
    cells,
    halo,
    left,
    right: left + w - 1,
    top,
    bottom: top + h - 1,
  };
}

/**
 * The name, standing in the night sky on the left of the strip: whole cells per font pixel,
 * sized by the sky height and by the room the emblem lane needs on the right.
 */
export function placeWordmark(field: FooterField): Block {
  const layout = bandLayout(field.columns, field.rows);
  const { scale, inset, wordTop } = layout;
  const cells: Array<[number, number]> = [];
  WORD.split('').forEach((letter, i) => {
    WORD_FONT[letter].forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] !== '#') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            cells.push([inset + i * LETTER * scale + x * scale + dx, wordTop + y * scale + dy]);
          }
        }
      }
    });
  });
  return {
    cells,
    left: inset,
    right: inset + WORD_COLUMNS * scale - 1,
    top: wordTop,
    bottom: wordTop + WORD_ROWS * scale - 1,
  };
}

/** Paint the crescent moon and its dithered glow inside the sky band. */
function paintMoon(
  bucket: Int8Array,
  columns: number,
  horizonRow: number,
  moon: { x: number; y: number; radius: number },
  time: number,
): void {
  const { x: cx, y: cy, radius: r } = moon;
  const span = r + 2;
  const w = span * 2 + 1;
  const mask = new Uint8Array(w * w);
  const cutX = r * 0.55;
  const cutY = -r * 0.15;
  const cutR = r * 0.85;
  for (let ly = 0; ly < w; ly++) {
    const dy = ly - span;
    for (let lx = 0; lx < w; lx++) {
      const dx = lx - span;
      const inDisc = dx * dx + dy * dy <= r * r;
      const inCut = (dx - cutX) * (dx - cutX) + (dy - cutY) * (dy - cutY) <= cutR * cutR;
      if (inDisc && !inCut) mask[ly * w + lx] = 1;
    }
  }
  for (let ly = 0; ly < w; ly++) {
    const y = cy - span + ly;
    if (y < 0 || y >= horizonRow) continue;
    for (let lx = 0; lx < w; lx++) {
      const x = cx - span + lx;
      if (x < 0 || x >= columns) continue;
      const idx = y * columns + x;
      if (mask[ly * w + lx]) {
        bucket[idx] = TONE.MOON;
        continue;
      }
      // a one-cell glow ring around the crescent, pulsing through the dither matrix
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = lx + dx;
          const ny = ly + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= w) continue;
          if (mask[ny * w + nx]) {
            near = true;
            break;
          }
        }
      }
      if (!near) continue;
      const d = BAYER2[((y & 1) << 1) | (x & 1)];
      const glow = 0.5 + 0.22 * Math.sin(time * 1.1 + (x + y) * 0.08);
      if (d < glow) bucket[idx] = TONE.MOON_GLOW;
    }
  }
}

/**
 * One frame of the field, `time` in seconds.
 *
 * Sky: five night tones blended through 2×2 ordered dither, with sparse twinkling stars, a
 * pulsing crescent moon, the occasional meteor and the GALUH wordmark.
 *
 * Sea and beach: rolling waves travel toward an animated shoreline, foam washes over wet sand
 * and the tide breathes in and out. `wake[x]` is local pointer energy: it pushes the wash up
 * the beach and brightens wave crests under the pointer. The moon leaves a shimmering path of
 * glints on the water.
 */
export function stepFooterField(
  field: FooterField,
  time: number,
  seed: number,
  wake: Float32Array | null = null,
  word: Block | null = null,
): void {
  const { columns, rows, horizonRow, bucket } = field;
  const layout = bandLayout(columns, rows);
  const skySoft = Math.max(1, rows * SKY_SOFT_SHARE);
  const halfSky = skySoft / 2;
  const skyAmp = Math.max(0.4, rows * SKY_WAVE_SHARE);

  // ── sky boundaries ──────────────────────────────────────────────────────────
  for (let x = 0; x < columns; x++) {
    const push = wake ? wake[x] * rows * 0.004 : 0;
    let prev = 0.5;
    for (let k = 0; k < 4; k++) {
      const calm = layout.skyBounds[k];
      const w = skyWave(x, time, columns, seed + k * 1.7);
      const v = clamp(calm + w * skyAmp + push, prev + 1, horizonRow - 0.5);
      field.bounds[k][x] = v;
      prev = v;
    }
  }

  // ── sky fill: five night tones blending through 2×2 ordered dither ──────────
  bucket.fill(-1);
  for (let x = 0; x < columns; x++) {
    const b0 = field.bounds[0][x];
    const b1 = field.bounds[1][x];
    const b2 = field.bounds[2][x];
    const b3 = field.bounds[3][x];
    const bx = x & 1;
    for (let y = 0; y < horizonRow; y++) {
      const yy = y + 0.5;
      const d = BAYER2[((y & 1) << 1) | bx];
      let level: number;
      if (yy < b0 - halfSky) level = TONE.SKY_DEEP;
      else if (yy < b0 + halfSky) {
        const p = (yy - (b0 - halfSky)) / skySoft;
        level = d < p ? TONE.SKY_MID : TONE.SKY_DEEP;
      } else if (yy < b1 - halfSky) level = TONE.SKY_MID;
      else if (yy < b1 + halfSky) {
        const p = (yy - (b1 - halfSky)) / skySoft;
        level = d < p ? TONE.SKY_HIGH : TONE.SKY_MID;
      } else if (yy < b2 - halfSky) level = TONE.SKY_HIGH;
      else if (yy < b2 + halfSky) {
        const p = (yy - (b2 - halfSky)) / skySoft;
        level = d < p ? TONE.SKY_DUSK : TONE.SKY_HIGH;
      } else if (yy < b3 - halfSky) level = TONE.SKY_DUSK;
      else if (yy < b3 + halfSky) {
        const p = (yy - (b3 - halfSky)) / skySoft;
        level = d < p ? TONE.SKY_HORIZON : TONE.SKY_DUSK;
      } else level = TONE.SKY_HORIZON;
      bucket[y * columns + x] = level;
    }
  }

  // ── twinkling stars ─────────────────────────────────────────────────────────
  const skyHeight = Math.max(1, horizonRow);
  for (let y = 0; y < horizonRow; y++) {
    const fade = 1 - 0.35 * ((y + 0.5) / skyHeight);
    for (let x = 0; x < columns; x++) {
      const h = hash(x * 1.37 + 7.1, y * 1.91 + 3.3);
      if (h >= STAR_DENSITY * fade) continue;
      const phase = hash(x + 13.7, y + 4.1) * Math.PI * 2;
      const speed = 0.7 + hash(x + 2.3, y + 9.9) * 1.8;
      const tw = Math.sin(time * speed + phase);
      const kind = hash(x + 31.1, y + 17.3);
      let tone: number;
      if (tw > 0.18) tone = kind < 0.4 ? TONE.STAR_CYAN : TONE.STAR_GOLD;
      else if (tw > -0.55) tone = TONE.STAR_DIM;
      else continue;
      bucket[y * columns + x] = tone;
      // a few bright stars sparkle with a four-point cross
      if (tw > 0.82 && kind > 0.9) {
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= columns || ny < 0 || ny >= horizonRow) continue;
          bucket[ny * columns + nx] = tone;
        }
      }
    }
  }

  // ── crescent moon and its glow ──────────────────────────────────────────────
  if (layout.moon) paintMoon(bucket, columns, horizonRow, layout.moon, time);

  // ── occasional meteor crossing the night sky ────────────────────────────────
  const meteorPeriod = 7.5;
  const meteorLocal = (((time + 3.1) % meteorPeriod) + meteorPeriod) % meteorPeriod;
  if (meteorLocal < 1.05 && horizonRow > 4) {
    const cycle = Math.floor((time + 3.1) / meteorPeriod);
    const p = meteorLocal / 1.05;
    const startX = hash(cycle * 3.17 + 11.3, 2.7) * columns * 0.7;
    const startY = hash(cycle * 1.91 + 5.3, 8.3) * horizonRow * 0.32;
    const dirX = columns * 0.42;
    const dirY = horizonRow * 0.42;
    for (let k = 9; k >= 0; k--) {
      const q = p - k * 0.022;
      if (q < 0) continue;
      const x = Math.round(startX + q * dirX);
      const y = Math.round(startY + q * dirY);
      if (x < 0 || x >= columns || y < 0 || y >= horizonRow) continue;
      const idx = y * columns + x;
      if (k === 0) bucket[idx] = TONE.METEOR;
      else if (k < 3) bucket[idx] = TONE.STAR_GOLD;
      else if (k < 6) bucket[idx] = TONE.STAR_CYAN;
      else bucket[idx] = TONE.STAR_DIM;
    }
  }

  // ── animated shoreline: tide breathing in and out, wash swelling under pointer ──
  const shore = field.shore;
  const tide =
    Math.sin(time * 0.42 + seed) * TIDE_ROWS * 0.65 +
    Math.sin(time * 0.21 + seed * 1.7) * TIDE_ROWS * 0.35;
  for (let x = 0; x < columns; x++) {
    const swell =
      Math.sin(x * 0.05 + time * 0.55 + seed) * 0.9 +
      Math.sin(x * 0.12 - time * 0.8 + seed * 1.4) * 0.55;
    const wash = noise(x * 0.07 + time * 0.32, seed * 1.9 + 4.1) * 1.4 - 0.5;
    const push = wake ? wake[x] * rows * WAKE_SHORE_SHARE : 0;
    shore[x] = clamp(layout.shore + tide + swell + wash - push, horizonRow + 4, rows - 3);
  }
  const smoothed = field.smoothed;
  for (let pass = 0; pass < 2; pass++) {
    for (let x = 0; x < columns; x++) {
      const left = shore[x > 0 ? x - 1 : 0];
      const right = shore[x < columns - 1 ? x + 1 : columns - 1];
      smoothed[x] = shore[x] * 0.5 + (left + right) * 0.25;
    }
    shore.set(smoothed);
    for (let x = 0; x < columns; x++) {
      if (shore[x] < horizonRow + 4) shore[x] = horizonRow + 4;
      else if (shore[x] > rows - 3) shore[x] = rows - 3;
    }
  }

  // ── sea and beach fill ──────────────────────────────────────────────────────
  for (let x = 0; x < columns; x++) {
    const edge = shore[x];
    const bx = x & 1;
    const wakeBoost = wake ? wake[x] : 0;
    for (let y = horizonRow; y < rows; y++) {
      const yy = y + 0.5;
      const dither = BAYER2[((y & 1) << 1) | bx];
      const idx = y * columns + x;
      if (yy < edge) {
        // sea: far reflection near the horizon, deep middle, shallow teal near the wash
        const depth = clamp((yy - horizonRow) / Math.max(1, edge - horizonRow), 0, 1);
        let tone: number;
        if (depth < 0.34) {
          const p = depth / 0.34;
          tone = dither < p * 0.7 ? TONE.SEA_MID : TONE.SEA_FAR;
        } else if (depth < 0.72) {
          const p = (depth - 0.34) / 0.38;
          tone = dither < p * 0.6 ? TONE.SEA_NEAR : TONE.SEA_MID;
        } else {
          const p = (depth - 0.72) / 0.28;
          tone = dither < p * 0.8 ? TONE.WAVE_LIGHT : TONE.SEA_NEAR;
        }
        // shimmering horizon line: fixed glint positions, pulsing smoothly in time
        if (y === horizonRow) {
          const gh = hash(x * 1.7 + 3.1, 2.1);
          if (gh < 0.26 && Math.sin(time * 1.3 + x * 0.45) > 0.15) tone = TONE.WAVE_LIGHT;
        }
        // rolling wave crests travelling shoreward, broken into moving dashes
        const curl =
          Math.sin(x * 0.08 + time * 0.5) * 1.7 + (noise(x * 0.035, time * 0.18 + 5.2) - 0.5) * 2.2;
        const breakup = (noise(x * 0.17 + time * 0.85, y * 0.35 + 3.7) - 0.5) * 0.6;
        const wave =
          Math.sin(y * 0.68 - time * 1.25 + curl) + (dither - 0.5) * 0.22 + breakup + wakeBoost * 0.45;
        if (wave > 0.84 && depth > 0.08) tone = TONE.WAVE_LIGHT;
        if (wave > 1.02 && depth > 0.18) tone = TONE.FOAM;
        // moon path: short broken glint dashes down the water column, widening toward shore
        if (layout.moon) {
          const row = y;
          const depthFromHorizon = clamp((row - horizonRow) / Math.max(1, edge - horizonRow), 0, 1);
          if (depthFromHorizon < 0.96) {
            const cx =
              layout.moon.x + Math.sin(time * 1.05 + row * 0.58) * (0.45 + depthFromHorizon * 1.4);
            const halfW = 0.55 + depthFromHorizon * 2.9 + 0.4 * Math.sin(time * 1.9 + row * 0.7);
            const dist = Math.abs(x - cx);
            if (dist <= halfW) {
              const rowShimmer = Math.sin(time * 2.4 + row * 1.83);
              if (rowShimmer > -0.15) {
                const strength = ((halfW - dist) / Math.max(0.6, halfW)) * 0.9;
                if (dither < strength) {
                  const core = dist <= halfW * 0.5;
                  if (core) tone = rowShimmer > 0.45 ? TONE.FOAM : TONE.STAR_GOLD;
                  else tone = rowShimmer > 0.2 ? TONE.STAR_CYAN : TONE.STAR_DIM;
                }
              }
            }
          }
        }
        // lacy foam where the wash meets the sand
        const distShore = edge - yy;
        if (distShore < 2.4) {
          const foam = noise(x * 0.13 + time * 0.75, 3.7) * 1.1 + wakeBoost * 0.6;
          if (distShore < 0.85 + foam && dither < 0.82) tone = TONE.FOAM;
          else if (distShore < 1.7 + foam && dither < 0.45) tone = TONE.WAVE_LIGHT;
        }
        bucket[idx] = tone;
      } else {
        // sand: wet dark band at the wash, warm body, lighter dry foreground
        const depth = clamp((yy - edge) / Math.max(1, rows - edge), 0, 1);
        let tone: number;
        if (depth < 0.2) {
          const p = depth / 0.2;
          tone = dither < p * 0.6 ? TONE.SAND : TONE.SAND_DARK;
        } else if (depth < 0.58) {
          const p = (depth - 0.2) / 0.38;
          tone = dither < p * 0.55 ? TONE.SAND_LIGHT : TONE.SAND;
        } else {
          const p = (depth - 0.58) / 0.42;
          tone = dither < p * 0.5 ? TONE.SAND_LIGHT : TONE.SAND;
        }
        // grain patches
        const grain = noise(x * 0.16 + 11.3, y * 0.22 + 7.9);
        if (grain > 0.7 && dither < (grain - 0.7) * 2.4) tone = TONE.SAND_LIGHT;
        else if (grain < 0.3 && dither < (0.3 - grain) * 2.2) tone = TONE.SAND_DARK;
        // twinkling sand glints
        const h = hash(x * 1.7 + 5.1, y * 2.3 + 9.7);
        if (h < 0.01) {
          const tw = Math.sin(time * 1.9 + h * 370 + x * 0.35);
          if (tw > 0.2) tone = TONE.SAND_GLINT;
        }
        // wet dither just under the shoreline
        if (depth < 0.13 && dither < 0.35) tone = TONE.SAND_DARK;
        bucket[idx] = tone;
      }
    }
  }

  // ── wordmark on top of the night sky ────────────────────────────────────────
  if (word) {
    const wordW = Math.max(1, word.right - word.left + 1);
    const wordH = Math.max(1, word.bottom - word.top + 1);
    for (const [x, y] of word.cells) {
      if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
      if (y >= horizonRow) continue;
      const nx = (x - word.left + 0.5) / wordW;
      const ny = (y - word.top + 0.5) / wordH;
      // Drifting wave boundaries: white crown, sunset strip, sea-blue foot — the same
      // white-on-sunset pixel fill as the big name banner, kept inside the night field.
      const warmStart =
        0.46 + 0.05 * Math.sin(nx * 8 + time * 1.1) + 0.025 * Math.sin(nx * 21 - time * 0.7);
      const seaStart =
        0.68 + 0.055 * Math.sin(nx * 6.5 - time * 0.9) + 0.03 * Math.sin(nx * 17 + time * 1.3);
      const b1 = clamp(warmStart, 0.2, 0.72);
      const b2 = clamp(seaStart, b1 + 0.08, 0.96);
      let tone: number;
      if (ny < b1) {
        tone = TONE.WORD_WHITE;
      } else if (ny < b2) {
        // sunset band: cream pixels melting through sun-gold, sand-orange and accent red
        const grain = hash(x * 1.37 + 3.1, y * 2.11 + 7.3);
        const drift = 0.5 + 0.5 * Math.sin(x * 0.4 + y * 0.5 - time * 1.5);
        const v = grain * 0.65 + drift * 0.35;
        if (v < 0.16) tone = TONE.WORD_WHITE;
        else if (v < 0.42) tone = TONE.STAR_GOLD;
        else if (v < 0.62) tone = TONE.SAND_LIGHT;
        else if (v < 0.82) tone = TONE.STAR_GOLD;
        else tone = TONE.WORD_ACCENT;
      } else {
        // sea band: travelling swell, foam glints at the foot and twinkling sun sparks
        const depth = clamp((ny - b2) / Math.max(0.01, 1 - b2), 0, 1);
        const swell =
          Math.sin(nx * 13 + ny * 8 + time * 1.1) +
          Math.sin(nx * 7 - ny * 12 - time * 0.8) +
          0.6 * Math.sin(nx * 23 + time * 0.6);
        const grain = hash(x * 1.71 + 5.3, y * 1.93 + 9.1);
        const foam = depth > 0.72 ? Math.sin(nx * 22 + ny * 6 + time * 1.7) : -1;
        const twinkle = Math.sin(time * 2.2 + grain * Math.PI * 2);
        if (grain > 0.965 && twinkle > 0.45) tone = TONE.STAR_GOLD;
        else if (foam > 0.8 && grain > 0.25) tone = grain > 0.55 ? TONE.WORD_WHITE : TONE.FOAM;
        else if (swell > 1.0) tone = grain > 0.55 ? TONE.STAR_CYAN : TONE.FOAM;
        else if (swell > 0.1) tone = TONE.FOAM;
        else if (swell > -0.9) tone = grain > 0.75 ? TONE.STAR_CYAN : TONE.WAVE_LIGHT;
        else tone = TONE.WAVE_LIGHT;
      }
      bucket[y * columns + x] = tone;
    }
  }
}
