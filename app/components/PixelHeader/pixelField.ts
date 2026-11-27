// Heat-field maths for the pixel header. Kept free of DOM access so the same
// numbers can drive the canvas, the cursor stamp and the click ripple.

export const HEAT_PALETTE = [
  '#1E1B4B',
  '#4338CA',
  '#7C5CFA',
  '#E5484D',
  '#FF7A28',
  '#FFC43C',
] as const;

export type HeatLevel = 0 | 1 | 2 | 3 | 4 | 5;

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

export function fbm(x: number, y: number): number {
  return (
    0.6 * noise(x, y) +
    0.3 * noise(x * 2.1 + 5, y * 2.1) +
    0.1 * noise(x * 4.3, y * 4.3 + 9)
  );
}

export function bucketFor(value: number): HeatLevel {
  if (value < 0.46) return 0;
  if (value < 0.6) return 1;
  if (value < 0.7) return 2;
  if (value < 0.82) return 3;
  if (value < 0.94) return 4;
  return 5;
}

export interface PixelField {
  width: number;
  height: number;
  cellSize: number;
  columns: number;
  rows: number;
  horizonRow: number;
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
    horizonRow: Math.floor(rows * 0.7),
    heat: new Float32Array(columns * rows),
    bucket: new Int8Array(columns * rows).fill(-1),
  };
}

/** Recomputes one frame of the field: warm noise, a drifting ridge, gaps and a dithered bottom edge. */
export function stepPixelField(
  field: PixelField,
  time: number,
  seed: number,
  density = 1,
  decay = 0.965,
): void {
  const { columns, rows, horizonRow, heat, bucket } = field;
  bucket.fill(-1);

  for (let x = 0; x < columns; x++) {
    const across = x / columns;
    const sky = (noise(x * 0.06, seed * 3 + time * 0.08) - 0.5) * rows * 0.18;
    const surface = horizonRow + sky;
    const drip = Math.floor(
      (Math.max(0, noise(x * 0.17, 3.1 + seed + time * 0.15) - 0.35) * 16 * density +
        hash(x, 7) * 2),
    );

    for (let y = 0; y < rows; y++) {
      const i = y * columns + x;
      heat[i] *= decay;
      const h = heat[i];

      if (h < 0.3) {
        // the field breaks up below its horizon into loose drips
        if (y >= surface + drip * (0.4 + 0.6 * density)) continue;
        if (y >= surface && hash(x, y, Math.floor(time * 2) + seed) < ((y - surface) / (drip + 1)) * 0.55) {
          continue;
        }
      }

      const depth = y / Math.max(1, horizonRow);
      const base = fbm(x * 0.07 - time * 0.9 + seed, y * 0.11 + x * 0.03);
      const line = 0.42 + 0.2 * Math.sin(across * 6.2 + time * 0.6 + seed) + 0.08 * Math.sin(across * 17 - time);
      const ridge = Math.exp(-Math.pow(depth - line, 2) / 0.018);
      const grain = hash(x, y) - 0.5;
      const value = 0.1 + 0.5 * base + 0.42 * ridge * density + 0.18 * density + (h < 0.3 ? h : 0) + grain * 0.2;

      if (base + grain * 0.25 < 0.36 + (1 - density) * 0.38 && ridge * density < 0.35 && h < 0.25) {
        continue;
      }

      const lifted = h >= 0.3 ? Math.max(value, 0.1 + h + grain * 0.1) : value;
      bucket[i] = bucketFor(lifted);
    }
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
