import { fitBitmap, runsPath } from './pixelGrid';

/** Sidebar and social glyphs are drawn on a 12-cell grid, so their pixels stay the same size as each other. */
const GLYPH_GRID = 12;

/**
 * One bitmap as a pixel icon. `shapeRendering="crispEdges"` keeps the cells
 * square at any size instead of letting the browser smear their edges.
 *
 * Size should be a multiple of the grid (24px = 2px per cell) so no cell is
 * antialiased.
 */
export function PixelGlyph({
  rows,
  size = 24,
  className = '',
  title,
}: {
  rows: readonly string[];
  size?: number;
  className?: string;
  title?: string;
}) {
  const cells = fitBitmap(rows, GLYPH_GRID, GLYPH_GRID);
  return (
    <svg
      viewBox={`0 0 ${GLYPH_GRID} ${GLYPH_GRID}`}
      width={size}
      height={size}
      className={className}
      shapeRendering="crispEdges"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path d={runsPath(cells, GLYPH_GRID, GLYPH_GRID)} fill="currentColor" />
    </svg>
  );
}
