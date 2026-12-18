'use client';

import { useEffect, useRef } from 'react';
import { SHOCKWAVE_EVENT, type ShockwaveDetail } from '../PixelCursor/impact';
import {
  SKY_PALETTE,
  createPixelField,
  rippleHeat,
  stampHeat,
  stepPixelField,
  type PixelField,
} from './pixelField';

const SEED = 1.3;
const STEP_MS = 40;
const TIME_STEP = 0.02;
const HEAT_DECAY = 0.965;

/**
 * The night-sky pixel field at the top of the home page, matching the footer's
 * sky: drifting bands, twinkling stars, a crescent moon and the odd meteor. It
 * stamps heat under the pixel cursor and ripples where the page is clicked.
 */
export default function PixelHeader({ className = '' }: { className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let field: PixelField = createPixelField(1, 1);
    let width = 0;
    let height = 0;
    let time = 0;
    let last = 0;
    let raf = 0;
    let visible = true;
    let lastColumn: number | null = null;
    let lastRow: number | null = null;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const draw = () => {
      const { columns, rows, cellSize, bucket } = field;
      // The gaps between cells stay night navy instead of showing white paper.
      ctx.fillStyle = SKY_PALETTE[0];
      ctx.fillRect(0, 0, width, height);
      for (let level = 0; level < SKY_PALETTE.length; level++) {
        ctx.beginPath();
        for (let i = 0; i < columns * rows; i++) {
          if (bucket[i] !== level) continue;
          const x = (i % columns) * cellSize;
          const y = Math.floor(i / columns) * cellSize;
          ctx.rect(x + 1, y + 1, cellSize - 1, cellSize - 1);
        }
        ctx.fillStyle = SKY_PALETTE[level];
        ctx.fill();
      }
    };

    const frame = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      if (!last) last = now - STEP_MS;
      if (now - last >= STEP_MS) {
        const elapsed = Math.min(200, now - last);
        last = now;
        time += TIME_STEP * (elapsed / 50);
        stepPixelField(field, time, SEED, 1, Math.pow(HEAT_DECAY, elapsed / 50));
        draw();
      }
      raf = requestAnimationFrame(frame);
    };

    const schedule = () => {
      if (raf || !visible || reduced.matches) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      const nextWidth = Math.round(rect.width);
      const nextHeight = Math.round(rect.height);
      if (!nextWidth || !nextHeight) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(nextWidth * dpr);
      canvas.height = Math.round(nextHeight * dpr);
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      width = nextWidth;
      height = nextHeight;
      field = createPixelField(width, height);
      time = 0;
      last = 0;
      stepPixelField(field, 0, SEED, 1, HEAT_DECAY);
      draw();
      schedule();
    };

    const pointFor = (clientX: number, clientY: number) => {
      const rect = host.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        return null;
      }
      return {
        column: (clientX - rect.left) / field.cellSize,
        row: (clientY - rect.top) / field.cellSize,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || reduced.matches) return;
      const point = pointFor(event.clientX, event.clientY);
      if (!point) {
        lastColumn = null;
        lastRow = null;
        return;
      }

      const fromColumn = lastColumn;
      const fromRow = lastRow;
      lastColumn = point.column;
      lastRow = point.row;
      const steps =
        fromColumn === null || fromRow === null
          ? 1
          : Math.max(
              1,
              Math.min(
                32,
                Math.ceil(Math.hypot(point.column - fromColumn, point.row - fromRow) / 0.5),
              ),
            );
      const now = performance.now();

      for (let step = 1; step <= steps; step++) {
        const column =
          fromColumn === null ? point.column : fromColumn + ((point.column - fromColumn) * step) / steps;
        const row = fromRow === null ? point.row : fromRow + ((point.row - fromRow) * step) / steps;
        stampHeat(field, column, row, 5, now);
      }
      schedule();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerType === 'touch' || reduced.matches) return;
      const point = pointFor(event.clientX, event.clientY);
      if (!point) return;
      const start = performance.now();
      const ripple = (now: number) => {
        const progress = Math.min(1, (now - start) / 520);
        rippleHeat(field, point.column, point.row, progress);
        schedule();
        if (progress < 1) requestAnimationFrame(ripple);
      };
      requestAnimationFrame(ripple);
    };

    /**
     * The blast reaches the header the same way a click there would, but bigger: a
     * heat ring spreads from the point of the header nearest the hold (so a hold
     * anywhere below still hits it from that side), its reach growing with the
     * charge, and the field's own drift carries the heat away afterwards.
     */
    const onShockwave = (event: Event) => {
      if (reduced.matches) return;
      const detail = (event as CustomEvent<ShockwaveDetail>).detail;
      if (!detail) return;
      const box = host.getBoundingClientRect();
      if (box.bottom < 0 || box.top > window.innerHeight) return;
      const entryX = Math.min(Math.max(detail.x, box.left), box.right);
      const entryY = Math.min(Math.max(detail.y, box.top), box.bottom);
      const point = {
        column: (entryX - box.left) / field.cellSize,
        row: (entryY - box.top) / field.cellSize,
      };
      const reach = 11 + 12 * detail.charge;
      const duration = 520 + 260 * detail.charge;
      const start = performance.now();
      const ripple = (now: number) => {
        const progress = Math.min(1, (now - start) / duration);
        rippleHeat(field, point.column, point.row, progress, reach);
        schedule();
        if (progress < 1) requestAnimationFrame(ripple);
      };
      requestAnimationFrame(ripple);
    };

    const onLeave = () => {
      lastColumn = null;
      lastRow = null;
    };

    const observer =
      'IntersectionObserver' in window
        ? new IntersectionObserver((entries) => {
            visible = entries[entries.length - 1]?.isIntersecting ?? true;
            if (visible) schedule();
            else {
              cancelAnimationFrame(raf);
              raf = 0;
            }
          })
        : null;
    observer?.observe(host);

    const resizeObserver =
      'ResizeObserver' in window ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(host);

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else {
        last = 0;
        schedule();
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener(SHOCKWAVE_EVENT, onShockwave);
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', schedule);

    resize();

    return () => {
      cancelAnimationFrame(raf);
      raf = 0;
      observer?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener(SHOCKWAVE_EVENT, onShockwave);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', schedule);
    };
  }, []);

  return (
    <div
      ref={hostRef}
      data-pixel-field="header"
      aria-hidden="true"
      className={`pixel-field ${className}`.trim()}
    >
      <canvas ref={canvasRef} />
    </div>
  );
}
