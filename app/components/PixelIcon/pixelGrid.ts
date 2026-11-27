// Pixel-icon maths. Nothing here touches the DOM: a bitmap in, an SVG path out.

/** Lit cells merged into horizontal runs, so a whole icon is one SVG path. */
export function runsPath(lit: ArrayLike<boolean>, width: number, height: number): string {
  let d = '';
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!lit[y * width + x]) continue;
      let w = 1;
      while (x + w < width && lit[y * width + x + w]) w++;
      d += `M${x} ${y}h${w}v1h-${w}z`;
      x += w - 1;
    }
  }
  return d;
}

/**
 * Source rows scaled into a targetW×targetH grid, centred, aspect preserved.
 * Shrinking keeps any lit cell its source area covered, so thin strokes survive.
 */
export function fitBitmap(rows: readonly string[], targetW: number, targetH: number): boolean[] {
  const sourceH = rows.length;
  const sourceW = Math.max(...rows.map((row) => row.length));
  const scale = Math.min(targetW / sourceW, targetH / sourceH);
  const drawnW = Math.max(1, Math.round(sourceW * scale));
  const drawnH = Math.max(1, Math.round(sourceH * scale));
  const offsetX = Math.floor((targetW - drawnW) / 2);
  const offsetY = Math.floor((targetH - drawnH) / 2);

  const lit = new Array<boolean>(targetW * targetH).fill(false);
  for (let y = 0; y < drawnH; y++) {
    // the source band this target row covers, so a shrink never drops a lit row
    const fromY = Math.floor((y * sourceH) / drawnH);
    const toY = Math.max(fromY + 1, Math.ceil(((y + 1) * sourceH) / drawnH));
    for (let x = 0; x < drawnW; x++) {
      const fromX = Math.floor((x * sourceW) / drawnW);
      const toX = Math.max(fromX + 1, Math.ceil(((x + 1) * sourceW) / drawnW));
      let on = false;
      for (let sy = fromY; sy < toY && !on; sy++) {
        for (let sx = fromX; sx < toX && !on; sx++) on = rows[sy]?.[sx] === '#';
      }
      if (on) lit[(offsetY + y) * targetW + offsetX + x] = true;
    }
  }
  return lit;
}
