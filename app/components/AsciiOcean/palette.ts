/**
 * Colours for the ASCII ocean.
 *
 * Upstream is built for a black sea. The portfolio is a light sheet, and the
 * footer's night-beach pixel field sets the palette: deep navy sky, blue sea,
 * teal waves, aqua foam, sand and moon gold. The hero ocean lifts those same
 * tones onto paper so the two pixel fields read as one coastline.
 */
export interface OceanPalette {
  /** Canvas base fill. */
  sea: string;
  /** Cell grid stroke. */
  grid: string;
  /** Dot colours by class; the last entry is the wake. */
  dots: [number, number, number][];
  /**
   * Whether every cell carries a dot, as in the reference's dappled sea.
   * Off leaves the grid bare so only the wake lights up.
   */
  ambient: boolean;
  /** Overall opacity of the dot field; the sea is dappled, not speckled solid. */
  dotAlpha: number;
  /** Fish glyph colour. */
  fish: [number, number, number];
  /** Shark skin block luminance, shadow → lit. */
  skin: [number, number];
  /** Glyph colour on the skin: shadow, then lit. */
  ink: [string, string];
  /** Occasional bright glyph that makes the hide shimmer. */
  highlight: string;
  /** Anti-aliased silhouette glyph luminance, faint → heavy coverage. */
  edge: [number, number];
  /** Feeding heat glyph colour: strong, faint. */
  heat: [[number, number, number], [number, number, number]];
  /** Accent glyphs that shimmer across the hide. */
  accents: string[];
}

/** Ink on paper, tinted with the footer's night-beach palette. */
export const PAPER: OceanPalette = {
  sea: "#ffffff",
  grid: "rgba(7,11,28,0.05)",
  dots: [
    [16, 43, 82],
    [23, 88, 120],
    [38, 140, 156],
    [155, 231, 255],
    [255, 210, 122],
  ],
  ambient: false,
  dotAlpha: 1,
  fish: [45, 88, 143],
  // A brighter base than the greyscale version: the species tints need headroom
  // to show as colour rather than as a grey wash.
  skin: [118, 228],
  ink: ["#070B1C", "#152656"],
  highlight: "#FFE08A",
  edge: [78, 168],
  heat: [
    [255, 210, 122],
    [214, 168, 106],
  ],
  accents: ["#FFD27A", "#F0C680", "#D6A86A", "#5FE0D6", "#9BE7FF", "#2D588F", "#FFE28F"],
};
