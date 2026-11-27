/**
 * Colours for the ASCII ocean.
 *
 * Upstream is built for a black sea. The portfolio is a light sheet with a heat
 * palette in its pixel header, so this palette lifts the same shading onto paper
 * and tints every shark with the site's own colours: indigo, violet, red, orange
 * and sun yellow. Everything the renderer paints comes from here.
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

/** Ink on paper, tinted with the pixel header's heat palette. */
export const PAPER: OceanPalette = {
  sea: "#ffffff",
  grid: "rgba(17,17,17,0.05)",
  dots: [
    [67, 56, 202],
    [124, 92, 250],
    [229, 72, 77],
    [255, 122, 40],
    [255, 196, 60],
  ],
  ambient: false,
  dotAlpha: 1,
  fish: [88, 70, 190],
  // A brighter base than the greyscale version: the species tints need headroom
  // to show as colour rather than as a grey wash.
  skin: [118, 228],
  ink: ["#150F33", "#2A1C4D"],
  highlight: "#FFF4C9",
  edge: [78, 168],
  heat: [
    [255, 122, 40],
    [229, 72, 77],
  ],
  accents: ["#FFC43C", "#FF7A28", "#E5484D", "#7C5CFA", "#4338CA", "#1E1B4B", "#FFE9A8"],
};
