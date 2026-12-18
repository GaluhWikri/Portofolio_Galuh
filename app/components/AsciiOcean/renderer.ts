/**
 * Draws the World as a grid of ASCII cells:
 *   1. a plain sea with a faint cell grid
 *   2. a wake field that diffuses where things move, lighting the dots
 *   3. fish as minimal ASCII dashes, one per cell, glinting on hard turns
 *   4. koi as top-down ASCII bodies: undulating spine, rounded head, broad
 *      flanks, fluttering pectoral/pelvic fins and a forked flowing tail,
 *      coloured per variety (kohaku, ogon, showa, tancho)
 *
 * Every colour comes from an OceanPalette, so the same simulation can be
 * inked onto paper or lit in deep water.
 */
import { clamp, hash3, smoothstep } from "./math";
import { PAPER, type OceanPalette } from "./palette";
import { type Koi, type KoiKind, type World } from "./world";

const ALPHA_LEVELS = 6;
const FISH_ALPHAS = [0.28, 0.42, 0.58, 0.74, 0.9];

// Dot colour classes: blue, green, red, pale; the last entry is the wake.
const DOT_CLASSES = 5;
const DOT_BASE_ALPHA = [1, 1, 1, 1, 1];
const WAKE = DOT_CLASSES - 1;

// Glyph ramps per koi region: sparse glyphs on bright skin, dense in shadow.
const BODY_GLYPHS = ":;t%SX8#@";
const FIN_GLYPHS = "%;tS:";
const RIDGE_GLYPHS = "@8%";
const EDGE_HEAVY = ":;";
const EDGE_LIGHT = ".',`";

const FLAG_BODY = 1;
const FLAG_FIN = 2;
const FLAG_RIDGE = 3;
const FLAG_EYE = 4;
/** Soft anti-aliased silhouette glyph, no block. */
const FLAG_EDGE = 5;

const KINDS: KoiKind[] = ["kohaku", "ogon", "showa", "tancho"];

interface KoiColors {
  /** White / main skin RGB. */
  base: [number, number, number];
  /** First pattern patch: white or dark on showa, gold highlight on ogon. */
  patch: [number, number, number];
  /** Second pattern patch: red-orange, or clean white on showa. */
  patch2: [number, number, number];
  /** Translucent fin tint before paper blending. */
  fin: [number, number, number];
  /** Eye colour. */
  eye: [number, number, number];
  /** True when the base is dark enough to need light glyph texture. */
  darkBase: boolean;
}

const KOI_COLORS: Record<KoiKind, KoiColors> = {
  // White body with vivid red-orange patches.
  kohaku: {
    base: [250, 246, 236],
    patch: [234, 68, 32],
    patch2: [234, 68, 32],
    fin: [245, 160, 112],
    eye: [18, 22, 36],
    darkBase: false,
  },
  // Metallic gold body with a brighter gold dorsal shimmer.
  ogon: {
    base: [234, 170, 46],
    patch: [255, 216, 108],
    patch2: [255, 216, 108],
    fin: [246, 188, 68],
    eye: [34, 26, 14],
    darkBase: false,
  },
  // Charcoal-navy base with white and orange patches.
  showa: {
    base: [34, 42, 64],
    patch: [250, 246, 236],
    patch2: [236, 92, 38],
    fin: [188, 196, 212],
    eye: [240, 232, 206],
    darkBase: true,
  },
  // White body with one red crown circle on the forehead.
  tancho: {
    base: [250, 246, 236],
    patch: [230, 54, 30],
    patch2: [230, 54, 30],
    fin: [245, 160, 112],
    eye: [18, 22, 36],
    darkBase: false,
  },
};

/** Koi top-down half-width at s ∈ [0, 1] (nose → tail base), as fraction of length. */
function koiHalfWidth(s: number) {
  if (s < 0 || s > 1) return 0;
  // Wide rounded head, plump shoulders, smooth taper to a narrow tail wrist.
  if (s < 0.16) return 0.115 * Math.sqrt(Math.sin((s / 0.16) * (Math.PI / 2)));
  if (s < 0.36) return 0.115 + 0.05 * smoothstep(0.16, 0.36, s);
  if (s < 0.82) return 0.165 - 0.13 * smoothstep(0.36, 0.82, s);
  return 0.035 * (1 - 0.1 * ((s - 0.82) / 0.18));
}

// Sub-cell sample offsets for anti-aliased silhouettes.
const SUBSAMPLES = [0.25, 0.3, 0.75, 0.3, 0.25, 0.72, 0.75, 0.72];

/** Cell grid, snapped to device pixels and drawn once per resize into the base layer. */
function paintGrid(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  cw: number,
  ch: number,
  dpr: number,
  stroke: string,
) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.strokeStyle = stroke;
  g.lineWidth = 1;
  g.beginPath();
  for (let c = 0; c <= Math.ceil(W / cw); c++) {
    const x = Math.round(c * cw * dpr) + 0.5;
    g.moveTo(x, 0);
    g.lineTo(x, H * dpr);
  }
  for (let r = 0; r <= Math.ceil(H / ch); r++) {
    const y = Math.round(r * ch * dpr) + 0.5;
    g.moveTo(0, y);
    g.lineTo(W * dpr, y);
  }
  g.stroke();
}

export class AsciiRenderer {
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private cw = 12;
  private ch = 18;
  private cols = 0;
  private rows = 0;
  private fontFamily = "ui-monospace, Menlo, monospace";

  private dotKind = new Uint8Array(0); // 0 none, 1 blue, 2 green, 3 red, 4 pale
  private dotPhase = new Float32Array(0);
  private dotFreq = new Float32Array(0);
  private energy = new Float32Array(0);
  private energyTmp = new Float32Array(0);
  private heat = new Float32Array(0);
  private bucketOf = new Uint8Array(0);
  private bucketOrder = new Int32Array(0);
  private bucketCounts = new Int32Array(DOT_CLASSES * ALPHA_LEVELS + 1);
  private dotStyles: string[] = [];

  private koiFlag = new Uint8Array(0);
  private koiShade = new Float32Array(0);
  private koiKey = new Uint32Array(0);
  private koiDepth = new Float32Array(0);
  private koiKind = new Uint8Array(0);
  /** Pattern slot per cell: 0 base, 1 patch, 2 patch2. */
  private koiTone = new Uint8Array(0);
  /** Cells darkened by a koi's shadow on the seabed. */
  private koiShadow = new Uint8Array(0);
  private koiId = 0;
  // Scratch outputs of sampleKoi(), to avoid allocating per sample.
  private hitFlag = 0;
  private hitShade = 0;
  private hitS = 0;
  private hitV = 0;
  private hitTone = 0;

  /** Cells holding a fish this frame (frame stamp); dots skip them. */
  private fishStamp = new Uint32Array(0);
  private frameId = 0;
  /** Fish cells bucketed by brightness, so each bucket is one fillStyle. */
  private fishBuckets: number[][] = FISH_ALPHAS.map(() => []);
  private fishStyles: string[] = [];

  constructor(private canvas: HTMLCanvasElement, private palette: OceanPalette = PAPER) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.bg = document.createElement("canvas");

    const [fr, fg, fb] = palette.fish;
    this.fishStyles = FISH_ALPHAS.map((a) => `rgba(${fr},${fg},${fb},${a})`);

    for (let c = 0; c < DOT_CLASSES; c++) {
      const [r, g, b] = palette.dots[c];
      for (let l = 0; l < ALPHA_LEVELS; l++) {
        const a = (DOT_BASE_ALPHA[c] * (l + 1) * palette.dotAlpha) / ALPHA_LEVELS;
        this.dotStyles.push(`rgba(${r},${g},${b},${a.toFixed(3)})`);
      }
    }
  }

  get cellWidth() {
    return this.cw;
  }

  get cellHeight() {
    return this.ch;
  }

  setFontFamily(family: string) {
    if (family) this.fontFamily = family;
  }

  resize(width: number, height: number, dpr: number) {
    const prevCols = this.cols;
    const prevRows = this.rows;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.cw = clamp(Math.round(width / 200), 4, 7);
    this.ch = Math.round(this.cw * 1.45);
    this.cols = Math.ceil(width / this.cw);
    this.rows = Math.ceil(height / this.ch);

    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.bg.width = this.canvas.width;
    this.bg.height = this.canvas.height;

    const n = this.cols * this.rows;
    if (this.cols !== prevCols || this.rows !== prevRows) {
      this.dotKind = new Uint8Array(n);
      this.dotPhase = new Float32Array(n);
      this.dotFreq = new Float32Array(n);
      this.energy = new Float32Array(n);
      this.energyTmp = new Float32Array(n);
      this.heat = new Float32Array(n);
      this.bucketOf = new Uint8Array(n);
      this.bucketOrder = new Int32Array(n);
      this.koiFlag = new Uint8Array(n);
      this.koiShade = new Float32Array(n);
      this.koiKey = new Uint32Array(n);
      this.koiDepth = new Float32Array(n);
      this.koiKind = new Uint8Array(n);
      this.koiTone = new Uint8Array(n);
      this.koiShadow = new Uint8Array(n);
      this.fishStamp = new Uint32Array(n);
    }

    const ambient = this.palette.ambient;
    for (let i = 0; i < n; i++) {
      const col = i % this.cols;
      const row = (i / this.cols) | 0;
      // Ambient dots dapple the sea as in the reference; without them the grid
      // stays bare and only the wake lights cells.
      this.dotKind[i] = ambient
        ? 1 + Math.min(DOT_CLASSES - 2, Math.floor(hash3(col, row, 11) * (DOT_CLASSES - 1)))
        : 0;
      this.dotPhase[i] = hash3(col, row, 23) * Math.PI * 2;
      this.dotFreq[i] = 0.3 + hash3(col, row, 37) * 1.1;
    }
    this.paintBackground();
  }

  private paintBackground() {
    const g = this.bg.getContext("2d");
    if (!g) return;
    const { width: W, height: H, dpr, cw, ch } = this;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = this.palette.sea;
    g.fillRect(0, 0, W, H);
    paintGrid(g, W, H, cw, ch, dpr, this.palette.grid);
  }

  render(world: World, dt: number) {
    const { ctx, dpr, cols, ch } = this;
    if (cols === 0) return;
    const t = world.time;

    this.consumeEvents(world);
    this.rasterizeKoi(world.koi, t);
    this.depositWake(world);
    this.diffuse(dt);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bg, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.markFish(world);
    this.drawDots(t);

    ctx.font = `600 ${Math.round(ch * 0.74)}px ${this.fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    this.drawHeat();
    this.drawFish();
    this.drawKoi(t);
  }

  // ── simulation → field ──────────────────────────────────────────────

  private cellIndex(x: number, y: number) {
    const c = Math.floor(x / this.cw);
    const r = Math.floor(y / this.ch);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  private stamp(field: Float32Array, x: number, y: number, radius: number, amount: number) {
    const c0 = Math.floor(x / this.cw);
    const r0 = Math.floor(y / this.ch);
    for (let r = r0 - radius; r <= r0 + radius; r++) {
      for (let c = c0 - radius; c <= c0 + radius; c++) {
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const d = Math.hypot(c - c0, (r - r0) * 1.4);
        if (d > radius + 0.5) continue;
        const i = r * this.cols + c;
        field[i] = Math.min(1.6, field[i] + amount * (1 - d / (radius + 1)));
      }
    }
  }

  private consumeEvents(world: World) {
    for (const e of world.events) {
      this.stamp(this.energy, e.x, e.y, 6, 1.4);
      // A click on the water throws a small warm ripple.
      this.stamp(this.heat, e.x, e.y, 2, 0.85);
    }
    world.events.length = 0;
  }

  private depositWake(world: World) {
    const { energy } = this;
    for (const f of world.fish) {
      const i = this.cellIndex(f.x, f.y);
      if (i >= 0) energy[i] = Math.min(1.6, energy[i] + 0.012 + f.alarm * 0.03);
    }
    for (const ko of world.koi) {
      const L = ko.length;
      const hx = Math.cos(ko.heading);
      const hy = Math.sin(ko.heading);
      // Tail sweeps the most water: stamp the tail wave and the body flanks.
      const tailX = ko.x - hx * L * 0.72;
      const tailY = ko.y - hy * L * 0.72;
      const ti = this.cellIndex(tailX, tailY);
      if (ti >= 0) energy[ti] = Math.min(1.6, energy[ti] + 0.045 + ko.speed * 0.0011);
      const noseX = ko.x + hx * L * 0.42;
      const noseY = ko.y + hy * L * 0.42;
      const ni = this.cellIndex(noseX, noseY);
      if (ni >= 0) energy[ni] = Math.min(1.6, energy[ni] + 0.022);
      const px = -hy;
      const py = hx;
      const side = L * 0.12;
      const li = this.cellIndex(ko.x + px * side, ko.y + py * side);
      const ri = this.cellIndex(ko.x - px * side, ko.y - py * side);
      if (li >= 0) energy[li] = Math.min(1.6, energy[li] + 0.018);
      if (ri >= 0) energy[ri] = Math.min(1.6, energy[ri] + 0.018);
    }
    if (world.pointer.active) {
      this.stamp(energy, world.pointer.x, world.pointer.y, 1, 0.08);
    }
  }

  /** Blur + decay so wakes spread out like ripples and fade. */
  private diffuse(dt: number) {
    const { cols, rows, energy, energyTmp: tmp, heat } = this;
    const decay = Math.exp(-dt * 1.5);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const l = c > 0 ? energy[i - 1] : energy[i];
        const rt = c < cols - 1 ? energy[i + 1] : energy[i];
        const u = r > 0 ? energy[i - cols] : energy[i];
        const d = r < rows - 1 ? energy[i + cols] : energy[i];
        tmp[i] = (energy[i] * 4 + l + rt + u + d) * 0.125 * decay;
      }
    }
    this.energy = tmp;
    this.energyTmp = energy;
    const heatDecay = Math.exp(-dt * 2.2);
    for (let i = 0; i < heat.length; i++) heat[i] *= heatDecay;
  }

  // ── koi ─────────────────────────────────────────────────────────────

  /** Pattern slot for a body point (s along 0..1, vn across -1..1). */
  private koiPatternTone(kind: KoiKind, s: number, vn: number, seed: number) {
    const blob = (cs: number, cv: number, rs: number, rv: number) =>
      ((s - cs) / rs) ** 2 + ((vn - cv) / rv) ** 2 < 1;

    if (kind === "ogon") {
      // Metallic gold: brighter dorsal band running down the back.
      return Math.abs(vn) < 0.32 && s > 0.08 && s < 0.9 ? 2 : 0;
    }
    if (kind === "tancho") {
      // One clean red crown circle centred on the forehead.
      return blob(0.135, 0, 0.062, 0.42) ? 2 : 0;
    }
    if (kind === "kohaku") {
      // Two separated red-orange saddles over a mostly white body.
      if (s < 0.2) return 0;
      const b1 = blob(0.38 + 0.025 * Math.sin(seed), 0.14 * Math.cos(seed * 2), 0.105, 0.72);
      const b2 = blob(0.67 + 0.025 * Math.cos(seed * 1.3), -0.16 * Math.sin(seed * 2.1), 0.09, 0.66);
      return b1 || b2 ? 2 : 0;
    }
    // Showa: charcoal base with separated white and orange patches.
    const w1 = blob(0.33 + 0.025 * Math.sin(seed * 1.2), -0.2 * Math.sin(seed), 0.095, 0.7);
    const w2 = blob(0.67 + 0.025 * Math.cos(seed), 0.2 * Math.cos(seed * 1.4), 0.09, 0.64);
    if (w1 || w2) return 1;
    const o1 = blob(0.48 + 0.03 * Math.sin(seed * 2.1), 0.22 * Math.cos(seed), 0.075, 0.6);
    const o2 = blob(0.84, -0.2 * Math.sin(seed * 1.6), 0.06, 0.46);
    return o1 || o2 ? 2 : 0;
  }

  /**
   * Classify one point against a koi. Body coordinates: s = 0 at the nose,
   * 1 at the tail base (tail fin extends to ~1.34); v is lateral offset from
   * the undulating spine. Fills hit* scratch fields and returns hit/miss.
   */
  private sampleKoi(px: number, py: number, ko: Koi, L: number, t: number) {
    const hx = Math.cos(ko.heading);
    const hy = Math.sin(ko.heading);
    const dx = px - ko.x;
    const dy = py - ko.y;
    const along = dx * hx + dy * hy;
    const acrossRaw = -dx * hy + dy * hx;
    const s = 0.5 - along / L;
    if (s < -0.02 || s > 1.15) return false;

    // Travelling body wave: the head stays near the centre, the tail sweeps wide.
    const waveT = clamp((s - 0.08) / 1.05, 0, 1.35);
    const wave = Math.sin(ko.phase - s * 5.2) * L * 0.07 * Math.pow(waveT, 1.7);
    const v = acrossRaw - wave;
    const av = Math.abs(v);
    const bw = koiHalfWidth(s) * L;
    const seed = ko.id * 1.7;
    const lightSide = (dx * -0.6 + dy * -0.8) / L;

    // Body.
    if (bw > 0 && av <= bw) {
      const across = av / (bw || 1);
      let shade = 0.62 - across * across * 0.34 + lightSide * 0.14;
      let flag = FLAG_BODY;
      let tone = 0;
      if (s > 0.092 && s < 0.122 && av > 0.055 * L && av < 0.085 * L) {
        // Eyes: two dark beads set wide on the head.
        flag = FLAG_EYE;
        shade = 0.12;
      } else if (s > 0.3 && s < 0.68 && av < 0.02 * L) {
        // Dorsal ridge: a lit spine line down the back.
        flag = FLAG_RIDGE;
        shade = 1;
      } else {
        if (s < 0.05) shade = Math.max(shade, 0.78);
        const vn = v / (L * 0.165);
        tone = this.koiPatternTone(ko.kind, s, vn, seed);
        // Slightly brighter top edge so the back reads round.
        shade += 0.08 * (1 - across);
      }
      this.hitFlag = flag;
      this.hitShade = clamp(shade, 0, 1);
      this.hitS = s;
      this.hitV = v;
      this.hitTone = tone;
      return true;
    }

    // Pectoral fins: paired broad fan-shaped paddles behind the head.
    if (s > 0.22 && s < 0.47) {
      const fs = (s - 0.22) / 0.25;
      const edge = koiHalfWidth(s) * L;
      const flutter = 1 + 0.13 * Math.sin(ko.phase * 1.15 + (v < 0 ? 0.6 : 0));
      const reach = L * 0.2 * Math.pow(Math.sin(Math.PI * clamp(fs, 0, 1)), 0.65) * flutter;
      if (av > edge && av <= edge + reach) {
        const ac = (av - edge) / (reach || 1);
        this.hitFlag = FLAG_FIN;
        this.hitShade = clamp(0.78 - ac * 0.34 + lightSide * 0.1, 0, 1);
        this.hitS = s;
        this.hitV = v;
        this.hitTone = 0;
        return true;
      }
    }

    // Pelvic fins: smaller pair further back.
    if (s > 0.54 && s < 0.68) {
      const fs = (s - 0.54) / 0.14;
      const edge = koiHalfWidth(s) * L;
      const reach = L * 0.075 * Math.pow(Math.sin(Math.PI * clamp(fs, 0, 1)), 0.7);
      if (av > edge && av <= edge + reach) {
        this.hitFlag = FLAG_FIN;
        this.hitShade = clamp(0.62 - 0.2 * ((av - edge) / (reach || 1)) + lightSide * 0.08, 0, 1);
        this.hitS = s;
        this.hitV = v;
        this.hitTone = 0;
        return true;
      }
    }

    // Flowing fan tail: short, broad and lightly forked behind the tail wrist.
    if (s > 0.8 && s <= 1.12) {
      const tf = (s - 0.8) / 0.32;
      const span = L * (0.04 + 0.125 * Math.pow(tf, 0.8));
      const flutter = L * 0.012 * tf * Math.sin(ko.phase * 0.9 + tf * 5.2);
      const fork = tf > 0.5 ? (tf - 0.5) * L * 0.13 : 0;
      if (av <= span + flutter && av >= fork) {
        this.hitFlag = FLAG_FIN;
        this.hitShade = clamp(0.74 - tf * 0.3 + 0.08 * Math.sin(t * 1.2 + tf * 4), 0, 1);
        this.hitS = s;
        this.hitV = v;
        this.hitTone = 0;
        return true;
      }
    }

    return false;
  }

  /**
   * Supersample every cell in each koi's rotated bounding box for an
   * anti-aliased silhouette; partial cells become edge glyphs.
   */
  private rasterizeKoi(koi: Koi[], t: number) {
    const { koiFlag, koiShade, koiKey, koiDepth, koiKind, koiTone, koiShadow, cw, ch, cols, rows } = this;
    koiFlag.fill(0);
    koiShadow.fill(0);

    for (const ko of koi) {
      const L = ko.length;
      const hx = Math.cos(ko.heading);
      const hy = Math.sin(ko.heading);
      this.koiId = ko.id;
      const kindIndex = KINDS.indexOf(ko.kind);

      // Axis-aligned bounds of the rotated body + tail + fins box.
      const cx = ko.x - hx * L * 0.18;
      const cy = ko.y - hy * L * 0.18;
      const ex = Math.abs(hx) * 0.82 * L + Math.abs(hy) * 0.42 * L;
      const ey = Math.abs(hy) * 0.82 * L + Math.abs(hx) * 0.42 * L;
      const c0 = Math.max(0, Math.floor((cx - ex) / cw));
      const c1 = Math.min(cols - 1, Math.floor((cx + ex) / cw));
      const r0 = Math.max(0, Math.floor((cy - ey) / ch));
      const r1 = Math.min(rows - 1, Math.floor((cy + ey) / ch));
      if (c0 > c1 || r0 > r1) continue;

      const shadowDc = Math.round((L * 0.03) / cw) + 1;
      const shadowDr = Math.round((L * 0.02) / ch) + 1;

      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const x = c * cw;
          const y = r * ch;
          const centerHit = this.sampleKoi(x + cw / 2, y + ch / 2, ko, L, t);
          let flag = this.hitFlag;
          let shade = this.hitShade;
          const s = this.hitS;
          const v = this.hitV;
          const tone = this.hitTone;

          let hits = centerHit ? 1 : 0;
          for (let k = 0; k < SUBSAMPLES.length; k += 2) {
            if (this.sampleKoi(x + SUBSAMPLES[k] * cw, y + SUBSAMPLES[k + 1] * ch, ko, L, t)) hits++;
          }
          if (hits === 0) continue;
          const coverage = hits / 5;

          const i = r * cols + c;
          // Body-anchored key so each glyph rides along with the skin.
          const key = centerHit
            ? (hash3(Math.round(s * 64), Math.round(v / (cw * 0.9)), ko.id * 13 + 5) * 4294967295) >>> 0
            : (hash3(c, r, ko.id * 13 + 7) * 4294967295) >>> 0;
          koiKey[i] = key;
          koiDepth[i] = ko.depth;
          koiKind[i] = kindIndex;

          if (centerHit && coverage >= 0.6) {
            koiFlag[i] = flag;
            koiShade[i] = shade;
            koiTone[i] = tone;
            const sc = c + shadowDc;
            const sr = r + shadowDr;
            if (sc < cols && sr < rows) koiShadow[sr * cols + sc] = 1;
          } else {
            flag = FLAG_EDGE;
            koiFlag[i] = FLAG_EDGE;
            koiShade[i] = coverage;
            koiTone[i] = 0;
          }
        }
      }
    }
  }

  private drawKoi(t: number) {
    const { ctx, cols, rows, cw, ch, koiFlag, koiShade, koiKey, koiDepth, koiKind, koiTone, palette } = this;
    const accents = palette.accents;
    const n = cols * rows;

    for (let i = 0; i < n; i++) {
      const flag = koiFlag[i];
      if (!flag) continue;
      const col = i % cols;
      const row = (i / cols) | 0;
      const x = col * cw;
      const y = row * ch;
      const key = koiKey[i];
      const shade = koiShade[i];
      const dim = 0.86 + 0.14 * koiDepth[i];
      const colors = KOI_COLORS[KINDS[koiKind[i]]];

      // Colours re-roll on a staggered clock so scales occasionally glint.
      const tick = Math.floor(t * 2.2 + (key % 997) / 97);
      const roll = hash3(key, tick, 7);

      if (flag === FLAG_EDGE) {
        const set = shade >= 0.5 ? EDGE_HEAVY : EDGE_LIGHT;
        const base = colors.base;
        const lum = base[0] * 0.3 + base[1] * 0.59 + base[2] * 0.11;
        // Light koi need a cool slate edge to read against the white paper; the
        // dark showa gets a pale edge instead.
        const edge = lum > 170 ? [86, 104, 140] : [206, 214, 230];
        const g = (0.62 + shade * 0.42) * dim;
        ctx.fillStyle = `rgba(${Math.round(edge[0] * g)},${Math.round(edge[1] * g)},${Math.round(edge[2] * g)},${(
          0.38 +
          shade * 0.5
        ).toFixed(2)})`;
        ctx.fillRect(x, y, cw, ch);
        if (shade >= 0.5) {
          ctx.fillStyle = `rgba(20,30,52,${(0.25 + shade * 0.25).toFixed(2)})`;
          ctx.fillText(set[(key >>> 8) % set.length], x + cw / 2, y + ch / 2 + 1);
        }
        continue;
      }

      let rgb: [number, number, number];
      let glyph: string;
      let glyphAlpha: number;
      let lightGlyph = false;
      let isFin = false;

      if (flag === FLAG_FIN) {
        // Translucent fins: light paper blend keeps them glassy yet colourful.
        const a = 0.22;
        rgb = [
          Math.round(colors.fin[0] * (1 - a) + 255 * a),
          Math.round(colors.fin[1] * (1 - a) + 255 * a),
          Math.round(colors.fin[2] * (1 - a) + 255 * a),
        ];
        glyph = FIN_GLYPHS[(key >>> 8) % FIN_GLYPHS.length];
        glyphAlpha = 0.34 + shade * 0.14;
        isFin = true;
      } else if (flag === FLAG_EYE) {
        rgb = colors.eye;
        glyph = "o";
        glyphAlpha = 0.9;
        lightGlyph = true;
      } else if (flag === FLAG_RIDGE) {
        const kind = KINDS[koiKind[i]];
        rgb = kind === "ogon" ? colors.patch2 : colors.base;
        glyph = RIDGE_GLYPHS[(key >>> 8) % RIDGE_GLYPHS.length];
        glyphAlpha = 0.2;
      } else {
        const tone = koiTone[i];
        rgb = tone === 2 ? colors.patch2 : tone === 1 ? colors.patch : colors.base;
        glyph = BODY_GLYPHS[(key >>> 8) % BODY_GLYPHS.length];
        glyphAlpha = 0.34;
        // Brightness of the chosen colour decides ink contrast (showa's dark base).
        const lum = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11;
        lightGlyph = lum < 120;
      }

      // Top-left light, belly shadow, depth fade, plus a tiny per-cell mosaic jitter.
      const mosaic = ((key >>> 12) & 7) * 0.012 - 0.042;
      const baseLum = colors.base[0] * 0.3 + colors.base[1] * 0.59 + colors.base[2] * 0.11;
      // Light bodies need deeper shadow falloff to stay sculpted on white paper.
      const lightBody = baseLum > 170 && flag === FLAG_BODY;
      const f = (lightBody ? 0.56 + shade * 0.5 : 0.74 + shade * 0.36) * (dim + mosaic) * (isFin ? 1.04 : 1);
      const r = clamp(Math.round(rgb[0] * f), 0, 255);
      const g = clamp(Math.round(rgb[1] * f), 0, 255);
      const b = clamp(Math.round(rgb[2] * f), 0, 255);

      // Full-cell fill so the koi reads as one smooth colourful body, no white seams.
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x, y, cw, ch);

      // Sparse ASCII glyph texture: keeps the pixel-glyph character without mud.
      if (roll < 0.04) {
        ctx.fillStyle = accents[key % accents.length];
        ctx.fillText(glyph, x + cw / 2, y + ch / 2 + 1);
      } else if (((key >>> 5) & 7) < 5) {
        ctx.fillStyle = lightGlyph
          ? `rgba(255,246,220,${(glyphAlpha + 0.1).toFixed(2)})`
          : `rgba(7,11,28,${glyphAlpha.toFixed(2)})`;
        ctx.fillText(glyph, x + cw / 2, y + ch / 2 + 1);
      }
    }
  }

  // ── fish, dots, heat ────────────────────────────────────────────────

  /**
   * Snap each fish to a cell and bucket it by brightness: far fish are dim,
   * near fish brighter, and turning or panicking fish glint. Nearer fish
   * claim a cell first when two land in the same one.
   */
  private markFish(world: World) {
    const { fishStamp, fishBuckets, koiFlag } = this;
    const frame = ++this.frameId;
    for (const bucket of fishBuckets) bucket.length = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (const f of world.fish) {
        if ((f.depth > 0.78 ? 0 : 1) !== pass) continue;
        const i = this.cellIndex(f.x, f.y);
        if (i < 0 || fishStamp[i] === frame || koiFlag[i]) continue;
        fishStamp[i] = frame;
        const glint = clamp(Math.abs(f.turn) / 3.5, 0, 1);
        const v = 0.3 + (0.4 * (f.depth - 0.55)) / 0.45 + 0.3 * Math.max(glint, f.alarm);
        fishBuckets[clamp(Math.floor(v * FISH_ALPHAS.length), 0, FISH_ALPHAS.length - 1)].push(i);
      }
    }
  }

  private drawFish() {
    const { ctx, cw, ch, cols, fishBuckets } = this;
    for (let b = 0; b < fishBuckets.length; b++) {
      const bucket = fishBuckets[b];
      if (!bucket.length) continue;
      ctx.fillStyle = this.fishStyles[b];
      for (const i of bucket) {
        ctx.fillText("-", (i % cols) * cw + cw / 2, ((i / cols) | 0) * ch + ch / 2 + 1);
      }
    }
  }

  private drawHeat() {
    const { ctx, heat, cols, cw, ch, palette } = this;
    const [hot, cool] = palette.heat;
    for (let i = 0; i < heat.length; i++) {
      const h = heat[i];
      if (h < 0.08) continue;
      const col = i % cols;
      const row = (i / cols) | 0;
      const [r, g, b] = h > 0.5 ? hot : cool;
      const a = h > 0.5 ? h : h * 1.6;
      ctx.fillStyle = `rgba(${r},${g},${b},${a.toFixed(2)})`;
      ctx.fillText(h > 0.6 ? "*" : "·", col * cw + cw / 2, row * ch + ch / 2 + 1);
    }
  }

  /**
   * Every cell's dot twinkles on its own clock, is modulated by slow
   * caustic light bands, and flares cyan where the wake field is strong.
   * Dots are bucketed by colour/alpha so each bucket is one fillStyle.
   */
  private drawDots(t: number) {
    const { ctx, cols, rows, cw, ch, dotKind, dotPhase, dotFreq, energy, koiFlag, koiShadow, fishStamp, frameId } = this;
    const { bucketOf, bucketOrder, bucketCounts } = this;
    const n = cols * rows;
    const SKIP = bucketCounts.length - 1;
    bucketCounts.fill(0);

    for (let i = 0; i < n; i++) {
      const e = energy[i];
      const kind = dotKind[i];
      if (koiFlag[i] || fishStamp[i] === frameId || (kind === 0 && e < 0.45)) {
        bucketOf[i] = SKIP;
        continue;
      }
      let bucket: number;
      if (e > 0.45) {
        const level = clamp(Math.floor((e - 0.45) * 5), 0, ALPHA_LEVELS - 1);
        bucket = WAKE * ALPHA_LEVELS + level;
      } else {
        const col = i % cols;
        const row = (i / cols) | 0;
        // Dots stay bright and crisp; the twinkle is a gentle breathe, not a fade.
        const twinkle = 0.5 + 0.5 * Math.sin(t * dotFreq[i] + dotPhase[i]);
        const caustic = 0.85 + 0.15 * Math.sin(col * 0.11 + t * 0.35) * Math.sin(row * 0.17 - t * 0.27);
        let v = clamp((0.55 + 0.45 * twinkle) * caustic + e * 2, 0, 1);
        if (koiShadow[i]) v *= 0.2;
        bucket = (kind - 1) * ALPHA_LEVELS + clamp(Math.floor(v * ALPHA_LEVELS), 0, ALPHA_LEVELS - 1);
      }
      bucketOf[i] = bucket;
      bucketCounts[bucket]++;
    }

    // Counting sort cells by bucket.
    const starts = new Int32Array(bucketCounts.length);
    for (let b = 1; b < bucketCounts.length; b++) starts[b] = starts[b - 1] + bucketCounts[b - 1];
    const cursor = starts.slice();
    for (let i = 0; i < n; i++) {
      const b = bucketOf[i];
      if (b !== SKIP) bucketOrder[cursor[b]++] = i;
    }

    const small = Math.max(2, Math.round(cw * 0.19));
    const large = small + 1;
    for (let b = 0; b < SKIP; b++) {
      const count = bucketCounts[b];
      if (!count) continue;
      ctx.fillStyle = this.dotStyles[b];
      const size = b >= WAKE * ALPHA_LEVELS ? large : small;
      const start = starts[b];
      for (let k = start; k < start + count; k++) {
        const i = bucketOrder[k];
        const col = i % cols;
        const row = (i / cols) | 0;
        // Sit the dot low-right in its cell, as in the reference.
        ctx.fillRect(Math.round(col * cw + cw * 0.66 - size / 2), Math.round(row * ch + ch * 0.64 - size / 2), size, size);
      }
    }
  }
}
