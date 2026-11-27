// The pure numbers behind hold-to-charge and the page impact that follows a
// charged release. Kept out of the drawing so the curves stay checkable.

/** a press shorter than this is a plain tap; the charge starts building after it */
export const TAP_MS = 150;
/** how long a held press takes to reach full charge, counted from the end of the tap window */
export const CHARGE_MS = 1100;
/** charge below this only makes a bigger local burst; above it the whole page takes the hit */
export const IMPACT_FROM = 0.35;
/** charge above this adds a flash */
export const FLASH_FROM = 0.8;
/** the front never crosses the page slower than this (px/s) */
export const MIN_WAVE_SPEED = 1800;
/** a far corner raises the speed so the front lands there within this long */
export const WAVE_REACH_S = 0.7;
/** most elements kicked per impact, nearest first, so a long page cannot stall the release */
export const KICK_CAP = 260;
/** how long the kick's spring-back takes */
export const KICK_MS = 540;
/** cells a charging mote starts from the pointer */
export const MOTE_FROM = 8;

/** Event the release dispatches on window, so widgets with their own hover effects can react as the front passes. */
export const SHOCKWAVE_EVENT = 'pixel-shockwave';

export interface ShockwaveDetail {
  x: number;
  y: number;
  charge: number;
  /** px/s the front travels at, so a listener can time its own reaction */
  speed: number;
}

/**
 * Charge 0..1 after holding for `heldMs`: nothing during the tap window, then
 * ease-out so the first half-second does most of the work.
 */
export function chargeAt(heldMs: number): number {
  const t = Math.max(0, Math.min(1, (heldMs - TAP_MS) / CHARGE_MS));
  return 1 - (1 - t) * (1 - t);
}

/** 0 up to IMPACT_FROM, then rising to 1 at full charge. */
export const impactRamp = (charge: number): number =>
  Math.max(0, Math.min(1, (charge - IMPACT_FROM) / (1 - IMPACT_FROM)));

export interface Impact {
  ramp: number;
  /** px the nearest content is thrown */
  kick: number;
  /** degrees of twist at the nearest content */
  rotate: number;
  /** px the page shakes by */
  shake: number;
  flash: boolean;
}

/** What a release at `charge` does to the page; `ramp` is 0 when it does nothing. */
export function impactStrength(charge: number): Impact {
  const ramp = impactRamp(charge);
  return {
    ramp,
    kick: 18 * charge * ramp,
    rotate: 1.5 * ramp,
    shake: 8 * charge * ramp,
    flash: ramp > 0 && charge > FLASH_FROM,
  };
}

/** Distance from (x, y) to the farthest corner of a viewport: how far the front has to travel. */
export function farthestCorner(x: number, y: number, width: number, height: number): number {
  return Math.max(
    Math.hypot(x, y),
    Math.hypot(width - x, y),
    Math.hypot(x, height - y),
    Math.hypot(width - x, height - y),
  );
}

/** px/s of the page-crossing front: at least MIN_WAVE_SPEED, faster when the far corner would take longer than WAVE_REACH_S. */
export const waveSpeed = (farthest: number): number => Math.max(MIN_WAVE_SPEED, farthest / WAVE_REACH_S);

/** Radius in px of the front `elapsedMs` after release; constant speed, so it reads as a wave rather than a puff. */
export const ringRadius = (elapsedMs: number, speed: number): number => (speed * Math.max(0, elapsedMs)) / 1000;

/** ms until the front reaches something `distance` px from the epicentre. */
export const arrivalMs = (distance: number, speed: number): number => (distance / speed) * 1000;

/** Share of the kick left at `distance`: full beside the epicentre, easing to a quarter so far content still moves. */
export const kickFalloff = (distance: number, farthest: number): number =>
  Math.max(0.25, 1 - distance / (farthest * 1.1));

/** A damped spring's offset at `u` (0..1 of the kick's duration): starts at 1, overshoots past zero and settles at 0. */
export const springValue = (u: number): number => Math.exp(-5 * u) * Math.cos(Math.PI * 2 * 1.25 * u);

/** How far a mote is from the pointer at `progress` (0 = just spawned, 1 = arrived); it accelerates in. */
export const moteRadius = (progress: number): number => MOTE_FROM * (1 - progress * progress);
