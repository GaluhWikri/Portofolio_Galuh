/**
 * Artificial-life sim for the hero: tiny fish schools drifting around koi.
 *
 * Fish: Reynolds boids (separation / alignment / cohesion) in Couzin-style
 * zones, with a blind spot behind each fish. Alarm spreads from fish to fish
 * through the school (a "wave of agitation"), so a whole school bolts even
 * when only its edge can see a koi. Fleeing fish break sideways around the
 * koi's path, which gives the fountain effect seen in real bait balls.
 *
 * Koi: four decorative koi lazily circling the page. Each steers with a
 * wandering orbit, ocean current, soft separation, frame bounds and the
 * copy-safe ellipse. Their body undulation phase is tied to speed; the
 * renderer uses the same phase for the body wave and fluttering fins. Fish
 * give the koi a wide berth.
 */
import { angleDiff, clamp, current, rand, randInt, TAU } from "./math";
import { pickSpecies, SPECIES } from "./species";

export type KoiKind = "kohaku" | "ogon" | "showa" | "tancho";

/** Which koi to put in the water; size scales body length. */
export type KoiSpec = { kind: KoiKind; size: number };

// The landing hero: four koi with distinct colour patterns and depths.
const DEFAULT_KOI: KoiSpec[] = [
  { kind: "kohaku", size: 1 },
  { kind: "ogon", size: 0.78 },
  { kind: "showa", size: 0.9 },
  { kind: "tancho", size: 0.68 },
];

export interface Fish {
  x: number;
  y: number;
  vx: number;
  vy: number;
  species: number;
  /** 0 calm → 1 panicking. Spreads to neighbours. */
  alarm: number;
  /** Tail-beat phase. */
  phase: number;
  /** Smoothed angular velocity (rad/s); hard turns flash silver. */
  turn: number;
  /** 0.55 far → 1 near. */
  depth: number;
  /** Rotation sense shared by a school when it mills into a bait ball. */
  millDir: 1 | -1;
}

export interface Koi {
  id: number;
  kind: KoiKind;
  /** Body length in px, nose to tail base (the flowing tail extends past it). */
  length: number;
  x: number;
  y: number;
  heading: number;
  speed: number;
  /** Undulation phase (rad): drives the body wave and fin flutter. */
  phase: number;
  /** Slowly drifting steering offset. */
  wander: number;
  orbitDir: 1 | -1;
  orbitRadius: number;
  /** 0 far / dim → 1 near / bright. */
  depth: number;
}

export interface WorldEvent {
  kind: "splash";
  x: number;
  y: number;
}

const FISH_SEPARATION_K = 420;
const FISH_ALIGN_K = 1.4;
const FISH_COHESION_K = 1;
const FISH_FLEE_K = 1100;
const BLIND_COS = -0.6; // ~127° either side of the heading is visible

export class World {
  width = 0;
  height = 0;
  time = 0;
  fish: Fish[] = [];
  koi: Koi[] = [];
  events: WorldEvent[] = [];
  pointer = { x: 0, y: 0, active: false };

  /** Fish neighbourhood radius; the spatial hash bucket size matches it. */
  private perception = 60;
  /** Per-species personal space in px (x, y). */
  private sepX: number[] = [];
  private sepY: number[] = [];
  private foreignSep = 40;
  private bucketCols = 0;
  private bucketRows = 0;
  private bucketHead = new Int32Array(0);
  private bucketCount = new Uint16Array(0);
  private bucketNext = new Int32Array(0);
  private tmp = { x: 0, y: 0 };

  /** fishCount overrides the area-based population (the sidebar wants a single small school). */
  constructor(
    private koiSpecs: KoiSpec[] = DEFAULT_KOI,
    private fishCount?: number,
    /** Ellipse (fractions of the canvas) the koi steer out of, so the copy stays readable. */
    private clear: { x: number; y: number; rx: number; ry: number } = { x: 0.5, y: 0.5, rx: 0.3, ry: 0.16 },
  ) {}

  resize(width: number, height: number, cellW: number, cellH: number) {
    const first = this.width === 0;
    this.width = width;
    this.height = height;
    // Spacing is set in grid cells so every fish lands in its own cell.
    this.sepX = SPECIES.map((sp) => sp.spacing[0] * cellW);
    this.sepY = SPECIES.map((sp) => sp.spacing[1] * cellH);
    this.perception = Math.max(cellH * 3, cellW * 5.5);
    this.foreignSep = cellW * 3;

    if (first || this.fish.length === 0) {
      this.seed();
      return;
    }
    for (const f of this.fish) {
      f.x = clamp(f.x, 0, width);
      f.y = clamp(f.y, 0, height);
    }
  }

  seed() {
    const { width: W, height: H } = this;
    const minSide = Math.min(W, H);
    const baseLength = clamp(minSide * 0.31, 160, 260);
    const koiCount = this.koiSpecs.length;

    this.koi = [];
    for (let i = 0; i < koiCount; i++) {
      const { kind, size } = this.koiSpecs[i];
      const length = baseLength * size;
      const orbitRadius = minSide * rand(0.29, 0.41);
      const a = (i / koiCount) * TAU + rand(-0.35, 0.35);
      const orbitDir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const x = W / 2 + Math.cos(a) * orbitRadius * (W / minSide) * 0.9;
      const y = H / 2 + Math.sin(a) * orbitRadius;
      const heading = a + (orbitDir * Math.PI) / 2;
      this.koi.push({
        id: i + 1,
        kind,
        length,
        x,
        y,
        heading,
        speed: 32,
        phase: rand(0, TAU),
        wander: 0,
        orbitDir,
        orbitRadius,
        depth: size,
      });
    }
    // Smaller (farther) koi draw first so the big one swims over them.
    this.koi.sort((a, b) => a.length - b.length);

    const total = this.fishCount ?? clamp(Math.round((W * H) / 4400), 85, 340);
    this.fish = [];
    while (this.fish.length < total) {
      const species = pickSpecies();
      const sp = SPECIES[species];
      const size = Math.min(randInt(sp.schoolSize[0], sp.schoolSize[1]), total - this.fish.length);
      const millDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const cx = rand(W * 0.06, W * 0.94);
      const cy = rand(H * 0.08, H * 0.92);
      // Mostly level headings: fish cruise sideways far more than up or down.
      const dir = (Math.random() < 0.5 ? 0 : Math.PI) + rand(-0.5, 0.5);
      for (let k = 0; k < size; k++) {
        this.fish.push({
          x: cx + rand(-1, 1) * this.sepX[species] * Math.sqrt(size),
          y: cy + rand(-1, 1) * this.sepY[species] * Math.sqrt(size) * 0.6,
          vx: Math.cos(dir) * sp.cruise,
          vy: Math.sin(dir) * sp.cruise,
          species,
          alarm: 0,
          phase: rand(0, TAU),
          turn: 0,
          depth: rand(0.55, 1),
          millDir,
        });
      }
    }
    this.bucketNext = new Int32Array(this.fish.length);
  }

  splash(x: number, y: number) {
    this.events.push({ kind: "splash", x, y });
    const r = 240;
    for (const f of this.fish) {
      const dx = f.x - x;
      const dy = f.y - y;
      const d = Math.hypot(dx, dy);
      if (d > r || d < 1e-3) continue;
      // Flash expansion: everybody nearby bolts straight out.
      const k = (1 - d / r) * 260;
      f.vx += (dx / d) * k;
      f.vy += (dy / d) * k;
      f.alarm = 1;
    }
  }

  step(dt: number) {
    this.time += dt;
    this.rebuildHash();
    this.stepFish(dt);
    this.stepKoi(dt);
  }

  private rebuildHash() {
    const size = this.perception;
    const pad = 2;
    this.bucketCols = Math.ceil(this.width / size) + pad * 2;
    this.bucketRows = Math.ceil(this.height / size) + pad * 2;
    const n = this.bucketCols * this.bucketRows;
    if (this.bucketHead.length !== n) {
      this.bucketHead = new Int32Array(n);
      this.bucketCount = new Uint16Array(n);
    }
    this.bucketHead.fill(-1);
    this.bucketCount.fill(0);
    if (this.bucketNext.length !== this.fish.length) {
      this.bucketNext = new Int32Array(this.fish.length);
    }
    for (let i = 0; i < this.fish.length; i++) {
      const f = this.fish[i];
      const b = this.bucketOf(f.x, f.y);
      this.bucketNext[i] = this.bucketHead[b];
      this.bucketHead[b] = i;
      this.bucketCount[b]++;
    }
  }

  private bucketOf(x: number, y: number) {
    const size = this.perception;
    const c = clamp(Math.floor(x / size) + 2, 0, this.bucketCols - 1);
    const r = clamp(Math.floor(y / size) + 2, 0, this.bucketRows - 1);
    return r * this.bucketCols + c;
  }

  private stepFish(dt: number) {
    const { fish, koi, pointer, width: W, height: H, time } = this;
    const R = this.perception;
    const R2 = R * R;
    const foreignSep = this.foreignSep;
    const size = this.perception;
    const cols = this.bucketCols;
    const rows = this.bucketRows;
    const head = this.bucketHead;
    const next = this.bucketNext;
    const cur = this.tmp;
    const calmDecay = Math.exp(-dt * 0.7);
    const contagion = Math.min(1, dt * 6);

    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      const sp = SPECIES[f.species];
      // Alarmed fish want more room: the school flashes apart around a
      // koi and closes back up once the threat fades.
      const spread = 1 + 1.8 * f.alarm;
      const sepX = this.sepX[f.species] * spread;
      const sepY = this.sepY[f.species] * spread;

      const speed = Math.hypot(f.vx, f.vy) || 1;
      const hx = f.vx / speed;
      const hy = f.vy / speed;

      let ax = 0;
      let ay = 0;
      let sx = 0;
      let sy = 0;
      let avx = 0;
      let avy = 0;
      let cx = 0;
      let cy = 0;
      let n = 0;
      let neighbourAlarm = 0;

      const bc = clamp(Math.floor(f.x / size) + 2, 0, cols - 1);
      const br = clamp(Math.floor(f.y / size) + 2, 0, rows - 1);
      for (let r = Math.max(0, br - 1); r <= Math.min(rows - 1, br + 1); r++) {
        for (let c = Math.max(0, bc - 1); c <= Math.min(cols - 1, bc + 1); c++) {
          let j = head[r * cols + c];
          while (j !== -1) {
            if (j !== i) {
              const o = fish[j];
              const dx = o.x - f.x;
              const dy = o.y - f.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < R2 && d2 > 1e-6) {
                const d = Math.sqrt(d2);
                // Blind zone directly behind the fish.
                if ((dx * hx + dy * hy) / d > BLIND_COS) {
                  // Elliptical personal space: wide along x, tight along y.
                  const qx = dx / sepX;
                  const qy = dy / sepY;
                  const q2 = qx * qx + qy * qy;
                  if (q2 < 1) {
                    const q = Math.sqrt(q2) || 1e-3;
                    const k = (1 - q) / q;
                    sx -= qx * k;
                    sy -= qy * k;
                  }
                  if (o.species === f.species) {
                    avx += o.vx;
                    avy += o.vy;
                    cx += dx;
                    cy += dy;
                    n++;
                  } else if (d < foreignSep) {
                    // Different species keep their own schools.
                    const k = ((1 - d / foreignSep) / d) * 0.6;
                    sx -= dx * k;
                    sy -= dy * k;
                  }
                  if (o.alarm > neighbourAlarm) neighbourAlarm = o.alarm;
                }
              }
            }
            j = next[j];
          }
        }
      }

      ax += sx * FISH_SEPARATION_K;
      ay += sy * FISH_SEPARATION_K;
      if (n > 0) {
        const alignK = FISH_ALIGN_K * sp.align;
        const cohesionK = FISH_COHESION_K * sp.cohesion * (1 - 0.8 * f.alarm);
        ax += (avx / n - f.vx) * alignK + (cx / n) * cohesionK;
        ay += (avy / n - f.vy) * alignK + (cy / n) * cohesionK;
        if (sp.mill > 0) {
          // Circle the local centre: the school spins into a bait ball.
          const cl = Math.hypot(cx, cy) || 1;
          ax += (-cy / cl) * f.millDir * sp.mill * (1 - f.alarm);
          ay += (cx / cl) * f.millDir * sp.mill * (1 - f.alarm);
        }
      }

      // Koi: give the whole moving body a wide berth, and break sideways
      // around the koi's path so schools part like a fountain.
      let fear = 0;
      for (const ko of koi) {
        const fearR = ko.length * 0.42 + 64;
        const dx = f.x - ko.x;
        const dy = f.y - ko.y;
        const hx2 = Math.cos(ko.heading);
        const hy2 = Math.sin(ko.heading);
        // Nearest point along the koi's spine (nose is +0.5L ahead of centre).
        const along = clamp(dx * hx2 + dy * hy2, -ko.length * 0.55, ko.length * 0.4);
        const bx = ko.x + hx2 * along;
        const by = ko.y + hy2 * along;
        const ox = f.x - bx;
        const oy = f.y - by;
        const d = Math.hypot(ox, oy);
        if (d >= fearR || d < 1e-3) continue;
        let w = 1 - d / fearR;
        w *= w;
        const awayX = ox / d;
        const awayY = oy / d;
        const side = hx2 * dy - hy2 * dx >= 0 ? 1 : -1;
        const push = FISH_FLEE_K * w * 0.72;
        ax += (awayX * 0.7 - hy2 * side * 0.7) * push;
        ay += (awayY * 0.7 + hx2 * side * 0.7) * push;
        fear = Math.max(fear, Math.sqrt(w) * 0.85);
      }

      if (pointer.active) {
        const pr = 130;
        const dx = f.x - pointer.x;
        const dy = f.y - pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < pr && d > 1e-3) {
          const w = (1 - d / pr) ** 2;
          ax += (dx / d) * FISH_FLEE_K * w;
          ay += (dy / d) * FISH_FLEE_K * w;
          fear = Math.max(fear, Math.sqrt(w) * 0.8);
        }
      }

      // Alarm: direct threat sets it, neighbours pass it along (slightly
      // weaker each hop), and it fades on its own.
      let alarm = Math.max(f.alarm * calmDecay, fear);
      const relayed = neighbourAlarm * 0.86;
      if (relayed > alarm) alarm += (relayed - alarm) * contagion;
      f.alarm = alarm;

      // Soft walls.
      const m = 36;
      if (f.x < m) ax += (m - f.x) * 7;
      else if (f.x > W - m) ax -= (f.x - (W - m)) * 7;
      if (f.y < m) ay += (m - f.y) * 7;
      else if (f.y > H - m) ay -= (f.y - (H - m)) * 7;

      // Ambient current and a little individual restlessness.
      current(f.x, f.y, time, cur);
      ax += cur.x * 0.5 + (Math.random() - 0.5) * sp.jitter;
      ay += cur.y * 0.5 + (Math.random() - 0.5) * sp.jitter;
      // Swim level, except when bolting from danger.
      ay -= f.vy * sp.verticalDrag * (1 - 0.7 * f.alarm);

      // Relax toward a preferred speed that rises with panic.
      const preferred = sp.cruise * (1 + 1.3 * f.alarm);
      ax += (preferred - speed) * hx * 1.6;
      ay += (preferred - speed) * hy * 1.6;

      const before = Math.atan2(f.vy, f.vx);
      f.vx += ax * dt;
      f.vy += ay * dt;
      const maxSpeed = sp.maxSpeed * (1 + 1.8 * f.alarm);
      const s = Math.hypot(f.vx, f.vy);
      if (s > maxSpeed) {
        f.vx *= maxSpeed / s;
        f.vy *= maxSpeed / s;
      } else if (s < sp.minSpeed && s > 1e-3) {
        f.vx *= sp.minSpeed / s;
        f.vy *= sp.minSpeed / s;
      }
      f.turn += (angleDiff(before, Math.atan2(f.vy, f.vx)) / dt - f.turn) * Math.min(1, dt * 8);
      f.phase += dt * (7 + Math.hypot(f.vx, f.vy) * 0.12);
      f.x = clamp(f.x + f.vx * dt, -60, W + 60);
      f.y = clamp(f.y + f.vy * dt, -60, H + 60);
    }
  }

  private stepKoi(dt: number) {
    const { koi, width: W, height: H, time } = this;
    const minSide = Math.min(W, H);
    const cxW = W / 2;
    const cyW = H / 2;
    const cur = this.tmp;

    for (const ko of koi) {
      const L = ko.length;
      // Slow wander layered over the orbit, so no two laps trace the same path.
      ko.wander = clamp(ko.wander + (Math.random() - 0.5) * dt * 1.6, -0.95, 0.95);

      // Lazy circuit around the centre of the sheet.
      const rx = (ko.x - cxW) / (W / minSide);
      const ry = ko.y - cyW;
      const r = Math.hypot(rx, ry) || 1;
      const radius = ko.orbitRadius * (1 + 0.16 * Math.sin(time * 0.06 + ko.id * 1.3));
      const radial = clamp((radius - r) / radius, -1, 1);
      let dx = (-ry / r) * ko.orbitDir * 0.7 + (rx / r) * radial * 0.95;
      let dy = (rx / r) * ko.orbitDir * 0.7 + (ry / r) * radial * 0.95;
      dx += Math.cos(ko.heading + ko.wander) * 0.5;
      dy += Math.sin(ko.heading + ko.wander) * 0.5;

      // The ocean current carries them a little too.
      current(ko.x, ko.y, time, cur);
      dx += cur.x * 0.035;
      dy += cur.y * 0.035;

      // Give other koi room: bodies are long, so keep nose-to-nose distance.
      for (const other of koi) {
        if (other === ko) continue;
        const ox = ko.x - other.x;
        const oy = ko.y - other.y;
        const d = Math.hypot(ox, oy) || 1e-3;
        const range = (L + other.length) * 0.72;
        if (d < range) {
          const w = (1 - d / range) * 3;
          dx += (ox / d) * w;
          dy += (oy / d) * w;
        }
      }

      // Keep the copy clear: the ellipse plus room for the body length.
      const clear = this.clear;
      const ex = (ko.x - W * clear.x) / (W * clear.rx + L * 0.45);
      const ey = (ko.y - H * clear.y) / (H * clear.ry + L * 0.45);
      const e2 = ex * ex + ey * ey;
      if (e2 < 1) {
        const e = Math.sqrt(e2) || 1e-3;
        const w = (1 - e) * 3.4;
        dx += (ex / e) * w;
        dy += (ey / e) * w;
      }

      // Soft frame bounds, so koi dip off-screen now and then but never leave.
      const m = L * 0.4 + 42;
      if (ko.x < m) dx += ((m - ko.x) / m) * 4.2;
      else if (ko.x > W - m) dx -= ((ko.x - (W - m)) / m) * 4.2;
      if (ko.y < m) dy += ((m - ko.y) / m) * 4.2;
      else if (ko.y > H - m) dy -= ((ko.y - (H - m)) / m) * 4.2;

      const desired = Math.atan2(dy, dx);
      // Koi turn smoothly; the turning radius grows with body length.
      const maxTurn = Math.min(1.35, 55 / L + 0.35) * dt;
      const turned = clamp(angleDiff(ko.heading, desired), -maxTurn, maxTurn);
      ko.heading += turned;

      // Cruising speed with a gentle surge on each tail beat.
      const surge = 1 + 0.12 * Math.sin(ko.phase * 0.5);
      const cruise = (30 + L * 0.055) * surge;
      ko.speed += (cruise - ko.speed) * Math.min(1, dt * 1.3);
      ko.phase += dt * (2.1 + ko.speed / 38);

      ko.x += Math.cos(ko.heading) * ko.speed * dt;
      ko.y += Math.sin(ko.heading) * ko.speed * dt;
    }
  }
}
