'use client';

import { useEffect } from 'react';
import { HEAT_PALETTE, hash } from '../PixelHeader/pixelField';
import { FEEDBACK_CELL, clampLevel, shockwaveShape } from './shockwave';

/** Text fields keep their own click behaviour (caret and selection). */
const OWN_CLICK = 'input,textarea,select,[contenteditable]';
/** Clicks on these get the full-strength burst; empty page gets 60%. */
const STRONG = 'a,button,summary,[role="button"]';

/**
 * A pixel shockwave under every click: a ring of heat cells with spokes that
 * shoot past it and snap back. One canvas per click, removed when the burst
 * ends, so nothing accumulates and nothing runs while the page is idle.
 */
function burst(x: number, y: number, strong: boolean) {
  const shape = shockwaveShape(strong);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = (Math.ceil(shape.maxR) + 10) * 2 * FEEDBACK_CELL;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${size}px;height:${size}px;pointer-events:none;z-index:9997`;
  document.body.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // snap the canvas to the page-wide 4px grid, so every cell of the burst lines
  // up with the click cell instead of landing half a pixel off
  const left = Math.floor((x - size / 2) / FEEDBACK_CELL) * FEEDBACK_CELL;
  const top = Math.floor((y - size / 2) / FEEDBACK_CELL) * FEEDBACK_CELL;
  canvas.style.transform = `translate(${left}px,${top}px)`;
  const cx = Math.floor((x - left) / FEEDBACK_CELL);
  const cy = Math.floor((y - top) / FEEDBACK_CELL);

  const plot = (gx: number, gy: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(gx * FEEDBACK_CELL, gy * FEEDBACK_CELL, FEEDBACK_CELL, FEEDBACK_CELL);
  };

  // the seed makes each click's dither different but repeatable per position
  const seed = Math.floor(x * 7 + y * 13);
  const start = performance.now();

  const step = (now: number) => {
    const t = Math.min(1, (now - start) / shape.durationMs);
    ctx.clearRect(0, 0, size, size);

    const out = 1 - (1 - t) ** 3;
    const radius = shape.maxR * out;
    const thick = shape.thickness * (1 - t * 0.45);
    const reach = Math.ceil(radius + thick + 1);
    // the ring thins out as it ages
    const keep = 1 - t * t * 0.9;

    for (let gy = -reach; gy <= reach; gy++) {
      for (let gx = -reach; gx <= reach; gx++) {
        const d = Math.hypot(gx, gy);
        if (Math.abs(d - radius) > thick / 2 || hash(gx, gy, seed) > keep) continue;
        // hot at the leading edge, cooling behind it and with age
        const u = (d - (radius - thick / 2)) / thick;
        plot(cx + gx, cy + gy, HEAT_PALETTE[clampLevel(1 + u * 4 - t * 1.2)]);
      }
    }

    // spokes outrun the ring, then snap back into it
    const ts = t / 0.6;
    if (ts < 1) {
      const head = shape.spokeReach * (1 - (1 - ts) * (1 - ts));
      const tail = head - shape.spokeLength * (1 - ts * ts);
      for (let i = 0; i < shape.spokes; i++) {
        const angle = (i / shape.spokes) * Math.PI * 2;
        for (let dist = Math.max(0, tail); dist <= head; dist += 0.5) {
          plot(
            cx + Math.round(Math.cos(angle) * dist),
            cy + Math.round(Math.sin(angle) * dist),
            HEAT_PALETTE[dist > head - 1 ? 5 : 4],
          );
        }
      }
    }

    if (t < 1) requestAnimationFrame(step);
    else canvas.remove();
  };

  requestAnimationFrame(step);
}

/**
 * Mounts the click shockwave for the whole page. Pointer-only: a tap under a
 * finger has no cursor to follow, and the burst would be hidden by the hand.
 */
export default function PixelClick() {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const onUp = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerType === 'touch' || reduced.matches) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(OWN_CLICK)) return;
      burst(event.clientX, event.clientY, !!target?.closest(STRONG));
    };

    window.addEventListener('pointerup', onUp);
    return () => window.removeEventListener('pointerup', onUp);
  }, []);

  return null;
}
