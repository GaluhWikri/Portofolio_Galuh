'use client';

import { useEffect } from 'react';
import { HEAT_PALETTE, hash } from '../PixelHeader/pixelField';
import { FEEDBACK_CELL, clampLevel, shockwaveShape } from './shockwave';
import {
  CHARGE_MS,
  IMPACT_FROM,
  KICK_CAP,
  KICK_MS,
  SHOCKWAVE_EVENT,
  TAP_MS,
  arrivalMs,
  chargeAt,
  farthestCorner,
  impactStrength,
  kickFalloff,
  moteRadius,
  ringRadius,
  springValue,
  waveSpeed,
  type ShockwaveDetail,
} from './impact';

/** Text fields keep their own click behaviour (caret and selection). */
const OWN_CLICK = 'input,textarea,select,[contenteditable]';
/** Clicks on these get the full-strength burst; empty page gets 60%. */
const STRONG = 'a,button,summary,[role="button"]';
/**
 * Everything the blast throws. Cards, chips and images move as whole objects, and
 * the text inside them moves too: each element animates on top of its parent's
 * transform (composite 'add'), so a card and its heading fly apart instead of
 * gliding as one block. That is what makes it read as an explosion rather than a
 * page-wide slide.
 */
const KICKABLE = [
  // structure
  'section',
  '.neo-card', '.project-card', '.stats-card', '.contact-form-card', '.contact-info-card',
  '.social-links-card', '.available-card', '.contact-header', '.soft-skills-section',
  '.floating-skills-container', '.skill-bubble', '.soft-skill-tag', '.social-link-box',
  '.neo-tabs', '.neo-tab', '.nav-item-new', '.nav-name-card', '.nav-section-indicator',
  '.contribution-graph', '.project-tag', '.neo-button', '.form-group',
  // text
  'h1', 'h2', 'h3', 'h4', 'p', 'li', 'dt', 'dd', 'span', 'strong', 'em', 'label',
  // media
  'img', 'svg', 'button', 'a', 'input', 'textarea',
].join(',');
/** half-size in cells of the canvas the charge motes live on */
const REACH_CELLS = 18;
const MOTES = 10;
/** the scatter on cancel, ms */
const DEFLATE_MS = 150;

/** A square pixel-art canvas of `size` px anchored on a point, above the page and below nothing interactive. */
function createOverlay(x: number, y: number, size: number) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${size}px;height:${size}px;pointer-events:none;z-index:9997`;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return null;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const plot = (gx: number, gy: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(gx * FEEDBACK_CELL, gy * FEEDBACK_CELL, FEEDBACK_CELL, FEEDBACK_CELL);
  };

  /**
   * Snaps the canvas to the page-wide 4px grid and reports the cell the anchor
   * sits in, so every cell lines up with the click cell instead of landing half
   * a pixel off. `jitter` nudges the whole overlay by whole cells.
   */
  const place = (px: number, py: number, jitterX = 0, jitterY = 0) => {
    const left = Math.floor((px - size / 2) / FEEDBACK_CELL) * FEEDBACK_CELL + jitterX * FEEDBACK_CELL;
    const top = Math.floor((py - size / 2) / FEEDBACK_CELL) * FEEDBACK_CELL + jitterY * FEEDBACK_CELL;
    canvas.style.transform = `translate(${left}px,${top}px)`;
    return { cx: Math.floor((px - left) / FEEDBACK_CELL), cy: Math.floor((py - top) / FEEDBACK_CELL) };
  };

  return { canvas, ctx, plot, place, size, remove: () => canvas.remove() };
}

interface Mote {
  /** which way it comes in from, relative to the pointer */
  angle: number;
  /** 0 = just spawned, 1 = arrived */
  progress: number;
  speed: number;
  seen: boolean;
  /** last drawn offset from the pointer in cells, so a cancel can scatter from where it was */
  ox: number;
  oy: number;
}

interface Charge {
  /** ends the charge; a tap comes back with charge 0, which fires a plain burst */
  release(): { held: number; charge: number; cancelled: boolean };
  cancel(): void;
}

/**
 * Hold-to-charge around the pointer: a dotted heat ring tightens as the charge
 * builds, motes are pulled in, and at full charge the whole thing jitters and a
 * halo pulses. Nothing here touches the native cursor, so text fields and the
 * page's own hover styles keep working.
 */
function startCharge(at: () => { x: number; y: number }): Charge | null {
  const size = REACH_CELLS * 2 * FEEDBACK_CELL;
  const first = at();
  const overlay = createOverlay(first.x, first.y, size);
  if (!overlay) return null;
  const { ctx, plot, place } = overlay;

  const start = performance.now();
  const motes: Mote[] = Array.from({ length: MOTES }, (_, i) => ({
    angle: hash(i, 1, 11) * Math.PI * 2,
    progress: hash(i, 2, 11),
    speed: 0.7 + hash(i, 3, 11) * 0.6,
    seen: false,
    ox: 0,
    oy: 0,
  }));

  let raf = 0;
  let last = start;
  let serial = 0;
  let charge = 0;
  let state: 'live' | 'deflate' | 'dead' = 'live';
  let cancelAt = 0;
  let jitterAt = 0;
  let jitterX = 0;
  let jitterY = 0;

  const end = () => {
    state = 'dead';
    cancelAnimationFrame(raf);
    overlay.remove();
  };

  const step = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const p = at();
    const { cx, cy } = place(p.x, p.y, jitterX, jitterY);
    ctx.clearRect(0, 0, size, size);

    if (state === 'live') {
      charge = chargeAt(now - start);
      if (charge >= 1 && now - jitterAt > 45) {
        // whole-cell jitter every few frames reads as a shudder, not a blur
        jitterAt = now;
        jitterX = Math.round(hash(now, 1, 21) * 2 - 1);
        jitterY = Math.round(hash(now, 2, 21) * 2 - 1);
      }

      if (charge > 0) {
        // the ring tightens toward the pointer as the charge builds
        const radius = 9 - 6 * charge;
        const reach = Math.ceil(radius) + 1;
        for (let gy = -reach; gy <= reach; gy++) {
          for (let gx = -reach; gx <= reach; gx++) {
            if (Math.abs(Math.hypot(gx, gy) - radius) > 0.5 || (gx + gy) % 2 !== 0) continue;
            plot(cx + gx, cy + gy, HEAT_PALETTE[clampLevel(2 + charge * 3)]);
          }
        }

        const active = 6 + Math.round(4 * charge);
        for (let i = 0; i < active; i++) {
          const m = motes[i];
          m.progress += dt * m.speed * (0.6 + 2.4 * charge);
          if (m.progress >= 1) {
            m.progress -= 1;
            m.angle = hash(i, ++serial, 12) * Math.PI * 2;
          }
          const r = moteRadius(m.progress);
          m.ox = Math.cos(m.angle) * r;
          m.oy = Math.sin(m.angle) * r;
          m.seen = true;
          plot(
            cx + Math.round(m.ox),
            cy + Math.round(m.oy),
            HEAT_PALETTE[clampLevel(1 + charge * 3 + m.progress * 1.5)],
          );
        }

        if (charge >= 1) {
          // maxed: a dotted one-cell halo pulses in and out around the pointer
          const pulse = Math.sin((now - start) / 90) * 0.5 + 0.5;
          const halo = 6 + Math.round(pulse);
          for (let gy = -halo - 1; gy <= halo + 1; gy++) {
            for (let gx = -halo - 1; gx <= halo + 1; gx++) {
              if (Math.abs(Math.hypot(gx, gy) - halo) > 0.5 || (gx + gy) % 2 !== 0) continue;
              plot(cx + gx, cy + gy, HEAT_PALETTE[pulse > 0.5 ? 5 : 4]);
            }
          }
        }
      }
    } else if (state === 'deflate') {
      const u = Math.min(1, (now - cancelAt) / DEFLATE_MS);
      ctx.globalAlpha = 1 - u;
      for (const m of motes) {
        if (!m.seen) continue;
        const k = 1 + u * 2.5;
        plot(
          cx + Math.round(m.ox * k + Math.cos(m.angle) * u * 6),
          cy + Math.round(m.oy * k + Math.sin(m.angle) * u * 6),
          HEAT_PALETTE[2],
        );
      }
      ctx.globalAlpha = 1;
      if (u >= 1) return end();
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);

  return {
    release() {
      const held = performance.now() - start;
      const cancelled = state !== 'live';
      const result = { held, charge: cancelled ? 0 : chargeAt(held), cancelled };
      end();
      return result;
    },
    cancel() {
      if (state !== 'live') return;
      state = 'deflate';
      cancelAt = performance.now();
    },
  };
}

/** A pixel ring with spokes that shoot past it and snap back, sized by the charge. */
function burst(x: number, y: number, strong: boolean, charge: number) {
  const shape = shockwaveShape(charge, strong);
  const size = (Math.ceil(shape.maxR) + 10) * 2 * FEEDBACK_CELL;
  const overlay = createOverlay(x, y, size);
  if (!overlay) return;
  const { ctx, plot, place, remove } = overlay;
  const { cx, cy } = place(x, y);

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

    if (shape.full && t < 0.25) {
      for (let gy = -2; gy <= 2; gy++) {
        for (let gx = -2; gx <= 2; gx++) {
          plot(cx + gx, cy + gy, Math.abs(gx) < 2 && Math.abs(gy) < 2 ? '#FFFFFF' : HEAT_PALETTE[5]);
        }
      }
    }

    if (t < 1) requestAnimationFrame(step);
    else remove();
  };

  requestAnimationFrame(step);
}

interface Kickable {
  el: HTMLElement;
  cx: number;
  cy: number;
}

/**
 * Every visible piece of content, nested ones included: a heading inside a card is
 * thrown as well as the card, so the text separates from its box. Centred where it
 * sits now, so the throw direction is measured from the epicentre.
 */
function pickKickable(): Kickable[] {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const picked: Kickable[] = [];

  for (const el of document.querySelectorAll<HTMLElement>(KICKABLE)) {
    if (el.closest(OWN_CLICK)) continue;
    // the blast's own canvases and overlays are not content
    if (el.closest('[aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh) continue;
    // a full-screen figure would drag the whole page's backdrop around
    if (r.width > vw * 0.95 && r.height > vh * 0.6) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.position === 'fixed') continue;
    picked.push({ el, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
  }
  return picked;
}

/**
 * The front reaches the element at `delay`, throws it away from the epicentre,
 * and it springs back with a damped overshoot. Composite 'add' so it rides on
 * top of any transform the element already has (reveal animations, hovers).
 */
function kick(el: Element, dx: number, dy: number, rotate: number, delay: number) {
  const rest = 'translate(0px,0px) rotate(0deg) scale(1)';
  const frames: Keyframe[] = [{ offset: 0, transform: rest }];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const v = springValue(u);
    frames.push({
      offset: 0.08 + 0.92 * u,
      transform: `translate(${(dx * v).toFixed(2)}px,${(dy * v).toFixed(2)}px) rotate(${(rotate * v).toFixed(2)}deg) scale(${(1 + 0.03 * v).toFixed(4)})`,
    });
  }
  frames[frames.length - 1].transform = rest;
  el.animate(frames, { duration: KICK_MS, delay, composite: 'add', easing: 'linear' });
}

/** A short shake of the panels, not the cursor's own canvases, which live on body. */
function shake(amplitude: number) {
  const steps = 16;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const k = amplitude * Math.exp(-4 * u) * (1 - u);
    // the last frame is exactly at rest so nothing is left offset
    const x = i === steps ? 0 : Math.cos(Math.PI * 2 * 3.5 * u) * k;
    const y = i === steps ? 0 : Math.sin(Math.PI * 2 * 4.5 * u + 1) * k * 0.6;
    frames.push({ offset: u, transform: `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)` });
  }
  for (const el of document.querySelectorAll('.right-panel,.left-panel')) {
    el.animate(frames, { duration: 350, composite: 'add', easing: 'linear' });
  }
}

/** A faint warm wash from the epicentre, only at near-full charge. */
function flash(x: number, y: number) {
  const el = document.createElement('div');
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:9996;background:radial-gradient(circle at ${x}px ${y}px,#FFFFFF 0%,#FFC43C 70%);opacity:0`;
  document.body.appendChild(el);
  const done = () => el.remove();
  const animation = el.animate([{ opacity: 0.15 }, { opacity: 0 }], { duration: 200, easing: 'ease-out' });
  animation.onfinish = done;
  animation.oncancel = done;
  // belt and braces: a throttled tab never fires onfinish
  setTimeout(done, 500);
}

/** A viewport-wide pixel ring at constant speed, thinning and cooling behind its leading edge. */
function drawFront(x: number, y: number, farthest: number, speed: number, charge: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = Math.round(vw * dpr);
  canvas.height = Math.round(vh * dpr);
  canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:9997';
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.remove();
    return;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const gridW = Math.ceil(vw / FEEDBACK_CELL);
  const gridH = Math.ceil(vh / FEEDBACK_CELL);
  const originX = Math.floor(x / FEEDBACK_CELL);
  const originY = Math.floor(y / FEEDBACK_CELL);
  const duration = arrivalMs(farthest, speed);
  const seed = Math.floor(x * 7 + y * 13);
  const start = performance.now();

  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    ctx.clearRect(0, 0, vw, vh);

    const radius = ringRadius(now - start, speed) / FEEDBACK_CELL;
    const thick = (3 + 1.5 * charge) * (1 - 0.55 * t);
    const keep = 1 - t * 0.75;
    const inner = Math.max(0, radius - thick);
    // enough rays that the ring has no gaps at its current circumference
    const rays = Math.max(8, Math.ceil(radius * Math.PI * 2 * 1.3));

    for (let k = 0; k < rays; k++) {
      const angle = (k / rays) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (let d = inner; d <= radius; d += 0.5) {
        const gx = originX + Math.round(cos * d);
        const gy = originY + Math.round(sin * d);
        if (gx < 0 || gy < 0 || gx >= gridW || gy >= gridH || hash(gx, gy, seed) > keep) continue;
        const u = thick > 0 ? 1 - (radius - d) / thick : 1;
        ctx.fillStyle = HEAT_PALETTE[clampLevel(1 + u * 4 - t * 1.2)];
        ctx.fillRect(gx * FEEDBACK_CELL, gy * FEEDBACK_CELL, FEEDBACK_CELL, FEEDBACK_CELL);
      }
    }

    if (now - start < duration) requestAnimationFrame(step);
    else canvas.remove();
  };

  requestAnimationFrame(step);
  setTimeout(() => canvas.remove(), duration + 400);
}

/**
 * A charged release hitting the page: the front crosses the viewport, content is
 * kicked as it arrives, and the panels shake. Below the impact threshold it does
 * nothing.
 */
function pageImpact(x: number, y: number, charge: number) {
  const impact = impactStrength(charge);
  if (impact.ramp <= 0) return;

  const farthest = farthestCorner(x, y, window.innerWidth, window.innerHeight);
  const speed = waveSpeed(farthest);
  drawFront(x, y, farthest, speed, charge);

  const nearestFirst = pickKickable().sort(
    (a, b) => Math.hypot(a.cx - x, a.cy - y) - Math.hypot(b.cx - x, b.cy - y),
  );
  for (const { el, cx, cy } of nearestFirst.slice(0, KICK_CAP)) {
    const distance = Math.hypot(cx - x, cy - y);
    const fall = kickFalloff(distance, farthest);
    // straight up when it is under the epicentre, since there is no direction to throw it
    const ux = distance < 1 ? 0 : (cx - x) / distance;
    const uy = distance < 1 ? -1 : (cy - y) / distance;
    // alternate the twist so neighbours do not all lean the same way
    const sign = hash(Math.floor(cx), Math.floor(cy), 31) < 0.5 ? -1 : 1;
    kick(el, ux * impact.kick * fall, uy * impact.kick * fall, impact.rotate * sign * fall, arrivalMs(distance, speed));
  }

  shake(impact.shake);
  if (impact.flash) flash(x, y);
  // let widgets with their own hover states (the contribution graph) react as the front passes
  window.dispatchEvent(
    new CustomEvent<ShockwaveDetail>(SHOCKWAVE_EVENT, { detail: { x, y, charge, speed } }),
  );
}

/**
 * Click feedback for the whole page: a tap fires the pixel burst, a held press
 * charges and then hits the page, throwing the content around it. Pointer-only:
 * a tap under a finger has no cursor to follow, and the effect would be hidden
 * by the hand.
 */
export default function PixelClick() {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let charge: Charge | null = null;
    let pressedStrong = false;
    let x = 0;
    let y = 0;

    const drop = () => {
      charge?.cancel();
      charge = null;
    };

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.pointerType === 'touch' || reduced.matches) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(OWN_CLICK)) return;
      x = event.clientX;
      y = event.clientY;
      pressedStrong = !!target?.closest(STRONG);
      // the charge reads the live pointer each frame, so moving while holding drags it along
      charge = startCharge(() => ({ x, y }));
    };

    const onMove = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
    };

    const onUp = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (!charge) return;
      const result = charge.release();
      charge = null;
      if (result.cancelled) return;
      // the burst fires where the button was released, not where it was pressed
      const chargeValue = result.held < TAP_MS ? 0 : result.charge;
      burst(event.clientX, event.clientY, pressedStrong, chargeValue);
      if (chargeValue >= IMPACT_FROM) pageImpact(event.clientX, event.clientY, chargeValue);
    };

    // a drag that starts selecting text is a selection, not a charge
    const onSelection = () => {
      if (charge && !window.getSelection()?.isCollapsed) drop();
    };
    // leaving the window cancels a charge: the release would land somewhere we cannot see
    const onLeave = () => drop();
    const onVisibility = () => {
      if (document.hidden) drop();
    };

    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    document.addEventListener('selectionchange', onSelection);
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.removeEventListener('selectionchange', onSelection);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      drop();
    };
  }, []);

  return null;
}
