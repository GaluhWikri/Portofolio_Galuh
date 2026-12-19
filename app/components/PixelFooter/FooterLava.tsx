'use client';

import { useEffect, useRef } from 'react';
import { FOOT_GLYPHS } from './footerGlyphs';
import {
  TONE,
  cellThreshold,
  createFooterField,
  placeGlyph,
  placeWordmark,
  stepFooterField,
  type Block,
  type FooterField,
  type FooterGlyph,
} from './footerField';

const GLYPH_ROWS: Record<FooterGlyph, readonly string[]> = FOOT_GLYPHS;
const SEED = 2.7;
/** seconds of field time per second of wall clock: how fast the waves and sky travel */
const FLOW = 0.85;
/** the emblem burns in over roughly half a second, cell by cell through the dither matrix */
const REVEAL_MS = 560;
/** on the way out it dissolves back into the night instead of blinking away */
const SINK_MS = 340;
const RIPPLE_MS = 900;
/** extra canvas-space stroke alpha of the cell grid: dark navy lines, never white */
const GRID_ALPHA = 0.34;

/** the night-beach palette as RGB triples, indexed by TONE, so a frame is one flat buffer */
const PALETTE: readonly [number, number, number][] = [
  [7, 11, 28], // SKY_DEEP
  [13, 23, 56], // SKY_MID
  [21, 38, 86], // SKY_HIGH
  [30, 58, 115], // SKY_DUSK
  [45, 88, 143], // SKY_HORIZON
  [34, 66, 112], // SEA_FAR
  [16, 43, 82], // SEA_MID
  [23, 88, 120], // SEA_NEAR
  [38, 140, 156], // WAVE_LIGHT
  [95, 224, 214], // FOAM
  [98, 68, 42], // SAND_DARK
  [168, 124, 78], // SAND
  [214, 168, 106], // SAND_LIGHT
  [240, 198, 128], // SAND_GLINT
  [110, 143, 201], // STAR_DIM
  [255, 210, 122], // STAR_GOLD
  [155, 231, 255], // STAR_CYAN
  [255, 224, 138], // MOON
  [58, 79, 134], // MOON_GLOW
  [255, 255, 255], // WORD_WHITE
  [255, 226, 143], // METEOR
  [229, 72, 77], // WORD_ACCENT
];

/** dark navy outline punched around a hovered emblem: keeps it legible without white */
const HALO_INK: [number, number, number] = [4, 8, 20];

/**
 * The hovered logo is painted flat in its own brand colour, lifted off the night sky by the
 * dark halo above. Brand tones are tuned to stay readable on the dark strip without using
 * white: GitHub gets a moonlit steel blue instead of its usual white-on-dark mark.
 */
const BRAND: Record<FooterGlyph, [number, number, number]> = {
  mail: [255, 107, 107],
  phone: [74, 222, 128],
  github: [155, 196, 255],
  linkedin: [59, 156, 255],
  instagram: [240, 80, 138],
};

/** One logo burning in or dissolving out through the ordered-dither matrix. */
interface LogoState {
  block: Block & { name: FooterGlyph; halo: Array<[number, number]> };
  /** eased 0..1 of the current leg */
  progress: number;
  startedAt: number;
  mode: 'in' | 'out';
}

interface PointerWake {
  x: number;
  energy: number;
}

interface Ripple {
  x: number;
  startedAt: number;
}

/**
 * Hovering a contact link materialises that link's bitmap in the night sky with a dark navy
 * halo hugging its outline, then paints the glyph in its brand colour: cells light up through
 * the ordered-dither matrix one by one, glowing moon-gold while they settle. Moving over the
 * strip pushes a wake through the waves and washes the surf up the beach; pressing sends a
 * ripple outward; the hovered emblem also lifts the swell beneath it.
 */
export default function FooterLava({ glyph }: { glyph: FooterGlyph | null }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const target = useRef<FooterGlyph | null>(glyph);
  const sync = useRef<() => void>(() => {});

  useEffect(() => {
    target.current = glyph;
    sync.current();
  }, [glyph]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let field: FooterField = createFooterField(1, 1);
    let placed = new Map<FooterGlyph, Block & { name: FooterGlyph; halo: Array<[number, number]> }>();
    let word: Block | null = null;
    let laneCenter = 0;
    let wake = new Float32Array(0);
    /** the strip at one pixel per cell, scaled up to the canvas: one putImageData instead of thousands of rects */
    const cells = document.createElement('canvas');
    const cellCtx = cells.getContext('2d');
    if (!cellCtx) return;
    let pixels: ImageData | null = null;
    let width = 0;
    let height = 0;
    let time = 0;
    let raf = 0;
    let last = 0;
    let visible = true;
    /** the logo that is out, or burning in */
    let incoming: LogoState | null = null;
    /** logos already leaving; hovering quickly between links can leave one behind */
    let sinking: LogoState[] = [];
    let pointer: PointerWake | null = null;
    let ripples: Ripple[] = [];
    /** eased focus energy of the hovered emblem, so the swell breathes in and out */
    let focusEnergy = 0;

    /** zero velocity and acceleration at both ends, so the breathing never stutters at its edges */
    const smootherstep = (p: number) => p * p * p * (p * (p * 6 - 15) + 10);

    /** advance a logo along its current leg; returns raw 0..1 progress */
    const advance = (state: LogoState, now: number) => {
      const duration = state.mode === 'in' ? REVEAL_MS : SINK_MS;
      const progress = Math.min(1, Math.max(0, (now - state.startedAt) / duration));
      state.progress = state.mode === 'in' ? smootherstep(progress) : progress * progress;
      return progress;
    };

    /**
     * Burn one emblem into the pixel buffer. Cells pass the dither threshold one by one, so
     * the shape materialises as pixel dust; while it is still moving it glows moon-gold and
     * cools to its brand colour once settled. A one-cell dark navy halo hugs the shape, so
     * the glyph stays legible over the night sky without any white cutout.
     */
    const paintLogo = (state: LogoState, columns: number, rows: number, data: Uint8ClampedArray) => {
      const [br, bg, bb] = BRAND[state.block.name];
      const glow = PALETTE[TONE.MOON];
      const mix = state.mode === 'out'
        ? Math.min(1, state.progress * 1.5)
        : Math.max(0, 1 - state.progress) * 0.85;
      const r = br + (glow[0] - br) * mix;
      const g = bg + (glow[1] - bg) * mix;
      const b = bb + (glow[2] - bb) * mix;
      const p = state.progress;
      const covered = (x: number, y: number) => {
        const threshold = cellThreshold(x, y);
        return state.mode === 'in' ? threshold <= p : threshold >= p;
      };

      // paint the dark halo first: it covers the sky behind the shape's border instead of
      // punching a transparent hole (which used to show the white card through)
      for (const [x, y] of state.block.halo) {
        if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
        if (!covered(x, y)) continue;
        const i = (y * columns + x) * 4;
        data[i] = HALO_INK[0];
        data[i + 1] = HALO_INK[1];
        data[i + 2] = HALO_INK[2];
        data[i + 3] = 255;
      }
      for (const [x, y] of state.block.cells) {
        if (x < 0 || x >= columns || y < 0 || y >= rows) continue;
        if (!covered(x, y)) continue;
        const i = (y * columns + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    };

    const draw = () => {
      const { columns, rows, bucket } = field;
      if (!pixels || pixels.width !== columns || pixels.height !== rows) {
        cells.width = columns;
        cells.height = rows;
        pixels = cellCtx.createImageData(columns, rows);
      }
      const data = pixels.data;
      data.fill(0);
      for (let i = 0; i < columns * rows; i++) {
        const tone = bucket[i];
        // every cell stays opaque: unknown slots fall back to deep night so no white shows
        const rgb = tone >= 0 && tone < PALETTE.length ? PALETTE[tone] : PALETTE[TONE.SKY_DEEP];
        const p = i * 4;
        data[p] = rgb[0];
        data[p + 1] = rgb[1];
        data[p + 2] = rgb[2];
        data[p + 3] = 255;
      }
      // emblems are painted last: a settled emblem stays flat in its brand colour, while one
      // burning in or dissolving out glows at its cells' edges
      for (const state of sinking) paintLogo(state, columns, rows, data);
      if (incoming) paintLogo(incoming, columns, rows, data);
      cellCtx.putImageData(pixels, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = false;
      // stretched by the sub-cell remainder the floor left over, so the sheet reaches the
      // strip's full width and edge instead of leaving a hairline seam
      ctx.drawImage(cells, 0, 0, width, height);

      // a visible pixel grid over every painted cell: thin dark navy lines, never white.
      // 'source-atop' keeps them off the transparent surround only.
      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = `rgba(4, 8, 20, ${GRID_ALPHA})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < columns; x++) {
        const px = Math.round((x * width) / columns) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
      }
      for (let y = 1; y < rows; y++) {
        const py = Math.round((y * height) / rows) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(width, py);
      }
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    };

    const collectWake = (now: number, dt: number) => {
      wake.fill(0);
      if (pointer) {
        const reach = 3 + pointer.energy * 1.8;
        const amplitude = 0.28 + pointer.energy * 0.32;
        const from = Math.max(0, Math.floor(pointer.x - reach * 3));
        const to = Math.min(field.columns - 1, Math.ceil(pointer.x + reach * 3));
        for (let x = from; x <= to; x++) {
          const distance = (x - pointer.x) / reach;
          wake[x] += amplitude * Math.exp(-distance * distance);
        }
        pointer.energy *= Math.pow(0.9, dt / 16.67);
        if (pointer.energy < 0.03) pointer = null;
      }
      ripples = ripples.filter((ripple) => now - ripple.startedAt < RIPPLE_MS);
      for (const ripple of ripples) {
        const progress = (now - ripple.startedAt) / RIPPLE_MS;
        const radius = 1.5 + progress * field.columns * 0.3;
        const ringWidth = Math.max(2.5, field.columns * 0.045) + progress * 3;
        const strength = 1.25 * Math.pow(1 - progress, 1.4);
        const from = Math.max(0, Math.floor(ripple.x - radius - ringWidth * 3));
        const to = Math.min(field.columns - 1, Math.ceil(ripple.x + radius + ringWidth * 3));
        for (let x = from; x <= to; x++) {
          const band = (Math.abs(x - ripple.x) - radius) / ringWidth;
          wake[x] += strength * Math.exp(-band * band);
        }
      }
    };

    const paint = (now: number, dt: number) => {
      if (incoming) advance(incoming, now);
      sinking = sinking.filter((state) => advance(state, now) < 1);
      if (reduced.matches) {
        if (incoming) incoming.progress = 1;
        sinking = [];
        stepFooterField(field, 0, SEED, null, word);
      } else {
        collectWake(now, dt);
        focusEnergy += ((incoming ? 1 : 0) - focusEnergy) * (1 - Math.exp(-dt / 130));
        const focusReach = Math.max(6, field.columns * 0.16);
        for (let x = 0; x < field.columns; x++) {
          const u = (x - laneCenter) / focusReach;
          wake[x] += Math.exp(-u * u) * focusEnergy * 0.8;
        }
        stepFooterField(field, time, SEED, wake, word);
      }
      draw();
    };

    const frame = (now: number) => {
      raf = 0;
      // the strip idles while it is off screen, but never while a logo is moving
      if (document.hidden || (!visible && !incoming && sinking.length === 0)) return;
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      time += (dt / 1000) * FLOW;
      paint(now, dt);
      raf = requestAnimationFrame(frame);
    };

    const run = () => {
      if (reduced.matches) {
        paint(performance.now(), 0);
        return;
      }
      if (!raf) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };

    const request = (next: FooterGlyph | null) => {
      const now = performance.now();

      // reduced motion: no travel at all, the emblem is simply there (or gone)
      if (reduced.matches) {
        const block = next ? placed.get(next) : null;
        incoming = block && next
          ? { block, progress: 1, startedAt: now, mode: 'in' }
          : null;
        sinking = [];
        pointer = null;
        ripples = [];
        focusEnergy = next ? 1 : 0;
        paint(now, 0);
        return;
      }

      if (incoming?.block.name === next) return;

      // the emblem that is already out becomes a departing one: it dissolves back into the sheet
      if (incoming) {
        sinking.push({
          ...incoming,
          mode: 'out',
          progress: 0,
          startedAt: now,
        });
        incoming = null;
      }

      const block = next ? placed.get(next) : null;
      if (block && next) {
        incoming = { block, progress: 0, startedAt: now, mode: 'in' };
      }
      run();
    };
    sync.current = () => request(target.current);

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const nextWidth = Math.round(rect.width);
      const nextHeight = Math.round(rect.height);
      if (!nextWidth || !nextHeight) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(nextWidth * dpr);
      canvas.height = Math.round(nextHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      width = nextWidth;
      height = nextHeight;
      field = createFooterField(width, height);
      placed = new Map(
        (Object.keys(GLYPH_ROWS) as FooterGlyph[]).map((name) => [
          name,
          placeGlyph(field, name, GLYPH_ROWS[name]),
        ]),
      );
      word = placeWordmark(field);
      const sample = placed.get('github');
      laneCenter = sample ? (sample.left + sample.right) / 2 : field.columns * 0.78;
      wake = new Float32Array(field.columns);
      if (incoming) {
        const block = placed.get(incoming.block.name);
        incoming = block ? { ...incoming, block } : null;
      }
      sinking = [];
      pixels = null;
      paint(performance.now(), 16);
      run();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (reduced.matches) return;
      const rect = host.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * field.columns;
      const speed = pointer ? Math.abs(x - pointer.x) : 0;
      pointer = { x, energy: Math.min(4, 0.8 + speed * 0.45) };
      run();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (reduced.matches) return;
      const rect = host.getBoundingClientRect();
      ripples.push({ x: ((event.clientX - rect.left) / rect.width) * field.columns, startedAt: performance.now() });
      run();
    };
    const onPointerLeave = () => {
      pointer = null;
    };
    const observer =
      'IntersectionObserver' in window
        ? new IntersectionObserver((entries) => {
            const next = entries[entries.length - 1]?.isIntersecting ?? true;
            if (next === visible) return;
            visible = next;
            if (next) run();
            else if (!incoming && sinking.length === 0) {
              cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    observer?.observe(host);
    const resizeObserver = 'ResizeObserver' in window ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(host);

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        last = 0;
        run();
      }
    };
    const onReduced = () => {
      if (reduced.matches) {
        cancelAnimationFrame(raf);
        raf = 0;
        request(target.current);
      } else {
        last = 0;
        run();
      }
    };

    host.addEventListener('pointermove', onPointerMove);
    host.addEventListener('pointerdown', onPointerDown);
    host.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', onReduced);
    resize();
    request(target.current);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      resizeObserver?.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerdown', onPointerDown);
      host.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', onReduced);
      sync.current = () => {};
    };
  }, []);

  return (
    <div ref={hostRef} aria-hidden="true" className="footer-field">
      <canvas ref={canvasRef} />
    </div>
  );
}
