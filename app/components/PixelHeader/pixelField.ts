// Heat-field maths for the pixel header. Kept free of DOM access so the same
// numbers can drive the canvas, the cursor stamp and the click ripple.

// Ramp for the click ripple / cursor burst (same night-beach tones as the footer).
export const HEAT_PALETTE = [
  '#070B1C',
  '#152656',
  '#2D588F',
  '#268C9C',
  '#5FE0D6',
  '#FFD27A',
] as const;

// Hero night-sky palette lifted cell-for-cell from the footer pixel field:
// five dithered sky bands, dim/gold/cyan stars, moon and glow, a meteor, and
// wave/foam tones for pointer heat. No white anywhere — the sky stays opaque.
export const SKY_PALETTE = [
  '#070B1C', // SKY_DEEP
  '#0D1738', // SKY_MID
  '#152656', // SKY_HIGH
  '#1E3A73', // SKY_DUSK
  '#2D588F', // SKY_HORIZON
  '#6E8FC9', // STAR_DIM
  '#FFD27A', // STAR_GOLD
  '#9BE7FF', // STAR_CYAN
  '#FFE08A', // MOON
  '#3A4F86', // MOON_GLOW
  '#FFE28F', // METEOR
  '#268C9C', // WAVE_LIGHT
  '#5FE0D6', // FOAM
] as const;

/** Palette slots used by stepPixelField; SKY_PALETTE maps them to colours. */
export const SKY_TONE = {
  DEEP: 0,
  MID: 1,
  HIGH: 2,
  DUSK: 3,
  HORIZON: 4,
  STAR_DIM: 5,
  STAR_GOLD: 6,
  STAR_CYAN: 7,
  MOON: 8,
  MOON_GLOW: 9,
  METEOR: 10,
  WAVE: 11,
  FOAM: 12,
} as const;

export function hash(a: number, b: number, c = 0): number {
  const h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return h - Math.floor(h);
}

export function noise(x: number, y: number): number {
  const cellX = Math.floor(x);
  const cellY = Math.floor(y);
  const fracX = x - cellX;
  const fracY = y - cellY;
  const smoothX = fracX * fracX * (3 - 2 * fracX);
  const smoothY = fracY * fracY * (3 - 2 * fracY);
  const topLeft = hash(cellX, cellY);
  const topRight = hash(cellX + 1, cellY);
  const bottomLeft = hash(cellX, cellY + 1);
  const bottomRight = hash(cellX + 1, cellY + 1);
  return (
    topLeft +
    (topRight - topLeft) * smoothX +
    (bottomLeft - topLeft) * smoothY +
    (topLeft - topRight - bottomLeft + bottomRight) * smoothX * smoothY
  );
}

/** 2×2 Bayer ordered-dither thresholds, matching the footer sky blend. */
const BAYER2 = [2, 0, 1, 3].map((v) => (v + 0.5) / 4);

/** Calm row fractions of the sky where each band boundary sits (same as footer). */
const SKY_BOUND_SHARES = [0.2, 0.42, 0.64, 0.83] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Three travelling sine terms bounded to about ±1: the shared wave of the sky boundaries. */
function skyWave(x: number, time: number, columns: number, phase: number): number {
  const u = x / Math.max(1, columns);
  return (
    Math.sin(u * Math.PI * 2 * 1.15 + time * 0.45 + phase) * 0.55 +
    Math.sin(u * Math.PI * 2 * 2.7 - time * 0.7 + phase * 1.6) * 0.28 +
    Math.sin(u * Math.PI * 2 * 0.55 + time * 0.25 + phase * 0.7) * 0.22
  );
}

/** Paint the crescent moon and its dithered glow inside the sky. */
function paintMoon(
  bucket: Int8Array,
  columns: number,
  rows: number,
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
    if (y < 0 || y >= rows) continue;
    for (let lx = 0; lx < w; lx++) {
      const x = cx - span + lx;
      if (x < 0 || x >= columns) continue;
      const idx = y * columns + x;
      if (mask[ly * w + lx]) {
        bucket[idx] = SKY_TONE.MOON;
        continue;
      }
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
      if (d < glow) bucket[idx] = SKY_TONE.MOON_GLOW;
    }
  }
}

export interface PixelField {
  width: number;
  height: number;
  cellSize: number;
  columns: number;
  rows: number;
  heat: Float32Array;
  bucket: Int8Array;
}

export function createPixelField(width: number, height: number): PixelField {
  const cellSize = width < 700 ? 8 : 10;
  const columns = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(height / cellSize));
  return {
    width,
    height,
    cellSize,
    columns,
    rows,
    heat: new Float32Array(columns * rows),
    bucket: new Int8Array(columns * rows).fill(SKY_TONE.DEEP),
  };
}

/**
 * One frame of the hero sky, ported from the footer pixel field's night band:
 * five sky tones blended through 2×2 ordered dither with drifting wavy
 * boundaries, sparse twinkling gold/cyan stars (some with four-point cross),
 * a pulsing crescent moon, the occasional meteor, and pointer/ripple heat
 * glowing as wave/foam. Every cell is painted — no white shows through.
 */
export function stepPixelField(
  field: PixelField,
  time: number,
  seed: number,
  density = 1,
  decay = 0.965,
): void {
  const { columns, rows, heat, bucket } = field;
  // PixelHeader ticks 0.4/s; this matches the footer's FLOW pace.
  const t = time * 2.1;
  const skySoft = Math.max(1, rows * 0.045);
  const halfSoft = skySoft / 2;
  const skyAmp = Math.max(0.4, rows * 0.016);

  // ── sky fill: five night tones blended through 2×2 ordered dither ───────────
  for (let x = 0; x < columns; x++) {
    let prev = 0.5;
    const b0 = clamp(rows * SKY_BOUND_SHARES[0] + skyWave(x, t, columns, seed) * skyAmp, prev + 1, rows - 0.5);
    prev = b0;
    const b1 = clamp(rows * SKY_BOUND_SHARES[1] + skyWave(x, t, columns, seed + 1.7) * skyAmp, prev + 1, rows - 0.5);
    prev = b1;
    const b2 = clamp(rows * SKY_BOUND_SHARES[2] + skyWave(x, t, columns, seed + 3.4) * skyAmp, prev + 1, rows - 0.5);
    prev = b2;
    const b3 = clamp(rows * SKY_BOUND_SHARES[3] + skyWave(x, t, columns, seed + 5.1) * skyAmp, prev + 1, rows - 0.5);

    const bx = x & 1;
    for (let y = 0; y < rows; y++) {
      const yy = y + 0.5;
      const d = BAYER2[((y & 1) << 1) | bx];
      let level: number;
      if (yy < b0 - halfSoft) level = SKY_TONE.DEEP;
      else if (yy < b0 + halfSoft) {
        const p = (yy - (b0 - halfSoft)) / skySoft;
        level = d < p ? SKY_TONE.MID : SKY_TONE.DEEP;
      } else if (yy < b1 - halfSoft) level = SKY_TONE.MID;
      else if (yy < b1 + halfSoft) {
        const p = (yy - (b1 - halfSoft)) / skySoft;
        level = d < p ? SKY_TONE.HIGH : SKY_TONE.MID;
      } else if (yy < b2 - halfSoft) level = SKY_TONE.HIGH;
      else if (yy < b2 + halfSoft) {
        const p = (yy - (b2 - halfSoft)) / skySoft;
        level = d < p ? SKY_TONE.DUSK : SKY_TONE.HIGH;
      } else if (yy < b3 - halfSoft) level = SKY_TONE.DUSK;
      else if (yy < b3 + halfSoft) {
        const p = (yy - (b3 - halfSoft)) / skySoft;
        level = d < p ? SKY_TONE.HORIZON : SKY_TONE.DUSK;
      } else level = SKY_TONE.HORIZON;
      bucket[y * columns + x] = level;
    }
  }

  // ── twinkling stars ─────────────────────────────────────────────────────────
  const starDensity = 0.024 * density;
  for (let y = 0; y < rows; y++) {
    const fade = 1 - 0.35 * ((y + 0.5) / rows);
    for (let x = 0; x < columns; x++) {
      const h = hash(x * 1.37 + 7.1, y * 1.91 + 3.3);
      if (h >= starDensity * fade) continue;
      const phase = hash(x + 13.7, y + 4.1) * Math.PI * 2;
      const speed = 0.7 + hash(x + 2.3, y + 9.9) * 1.8;
      const tw = Math.sin(t * speed + phase);
      const kind = hash(x + 31.1, y + 17.3);
      let tone: number;
      if (tw > 0.18) tone = kind < 0.4 ? SKY_TONE.STAR_CYAN : SKY_TONE.STAR_GOLD;
      else if (tw > -0.55) tone = SKY_TONE.STAR_DIM;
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
          if (nx < 0 || nx >= columns || ny < 0 || ny >= rows) continue;
          bucket[ny * columns + nx] = tone;
        }
      }
    }
  }

  // ── crescent moon and its glow ──────────────────────────────────────────────
  if (rows > 6 && columns > 8) {
    const radius = Math.min(4, Math.max(2, Math.round(rows * 0.13)));
    paintMoon(bucket, columns, rows, { x: Math.round(columns * 0.78), y: Math.round(rows * 0.34), radius }, t);
  }

  // ── occasional meteor crossing the night sky ────────────────────────────────
  const meteorPeriod = 7.5;
  const meteorLocal = (((t + 3.1) % meteorPeriod) + meteorPeriod) % meteorPeriod;
  if (meteorLocal < 1.05 && rows > 4) {
    const cycle = Math.floor((t + 3.1) / meteorPeriod);
    const p = meteorLocal / 1.05;
    const startX = hash(cycle * 3.17 + 11.3, 2.7) * columns * 0.7;
    const startY = hash(cycle * 1.91 + 5.3, 8.3) * rows * 0.32;
    const dirX = columns * 0.42;
    const dirY = rows * 0.42;
    for (let k = 9; k >= 0; k--) {
      const q = p - k * 0.022;
      if (q < 0) continue;
      const x = Math.round(startX + q * dirX);
      const y = Math.round(startY + q * dirY);
      if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
      const idx = y * columns + x;
      if (k === 0) bucket[idx] = SKY_TONE.METEOR;
      else if (k < 3) bucket[idx] = SKY_TONE.STAR_GOLD;
      else if (k < 6) bucket[idx] = SKY_TONE.STAR_CYAN;
      else bucket[idx] = SKY_TONE.STAR_DIM;
    }
  }

  // ── pointer and click heat: glow up through wave → foam → moon ──────────────
  for (let i = 0; i < columns * rows; i++) {
    heat[i] *= decay;
    const h = heat[i];
    if (h < 0.3) continue;
    bucket[i] =
      h > 0.88 ? SKY_TONE.MOON : h > 0.62 ? SKY_TONE.FOAM : h > 0.45 ? SKY_TONE.WAVE : SKY_TONE.HORIZON;
  }
}

/** Stamps a soft disc of heat into the field; returns true when it touched any cell. */
export function stampHeat(
  field: PixelField,
  column: number,
  row: number,
  radius: number,
  time: number,
): boolean {
  const { columns, rows, heat } = field;
  const reach = Math.ceil(radius + 1);
  const flicker = Math.floor(time / 80);
  let touched = false;

  for (let r = Math.max(0, Math.floor(row - reach)); r < Math.min(rows, row + reach); r++) {
    for (let c = Math.max(0, Math.floor(column - reach)); c < Math.min(columns, column + reach); c++) {
      const dx = c + 0.5 - column;
      const dy = r + 0.5 - row;
      const distance = Math.hypot(dx, dy);
      if (distance > radius) continue;
      const value = 1 - distance / radius;
      const jitter = (hash(c, r, flicker) * 2 - 1) * 0.06;
      const index = r * columns + c;
      heat[index] = Math.max(heat[index], 0.3 + value * 0.75 + jitter);
      touched = true;
    }
  }
  return touched;
}

/** One step of the click ripple, `progress` from 0 to 1; `reach` is the radius in cells at the end. */
export function rippleHeat(
  field: PixelField,
  column: number,
  row: number,
  progress: number,
  reach = 11,
): boolean {
  const { columns, rows, heat } = field;
  const radius = reach * (1 - (1 - progress) * (1 - progress));
  const span = Math.ceil(radius + 2);
  const strength = 1 - progress * 0.4;
  let touched = false;

  for (let r = Math.max(0, Math.floor(row - span)); r < Math.min(rows, row + span); r++) {
    for (let c = Math.max(0, Math.floor(column - span)); c < Math.min(columns, column + span); c++) {
      const off = Math.abs(Math.hypot(c + 0.5 - column, r + 0.5 - row) - radius);
      if (off > 1.1) continue;
      const value = strength * (1 - off / 1.6);
      if (value <= 0) continue;
      const index = r * columns + c;
      heat[index] = Math.max(heat[index], value);
      touched = true;
    }
  }
  return touched;
}
