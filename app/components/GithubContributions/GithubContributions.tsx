'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { PixelGlyph } from '../PixelIcon/PixelIcon';
import { SOCIAL_GLYPHS } from '../PixelIcon/glyphs';
import AnimatedNumber from '../AnimatedNumber/AnimatedNumber';
import { HEAT_PALETTE } from '../PixelHeader/pixelField';
import { SHOCKWAVE_EVENT, arrivalMs, type ShockwaveDetail } from '../PixelCursor/impact';
import {
  CAL,
  WAVES,
  gridCell,
  gridPoint,
  lift,
  liveWaves,
  spotlight,
  stepToward,
  waveStrength,
  type Wave,
} from './ripple';

interface ContributionDay {
  date: string;
  count: number;
  level: number;
}

interface GithubContributionsProps {
  username?: string;
  className?: string;
}

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

const { cell: CELL, gutter: GUTTER, top: LABEL_HEIGHT } = CAL;
const EMPTY_CELL = '#E5E5E5';
/** the graph only ripples at moments that mean something (arriving, leaving, a click, and once as it scrolls into view) */
const EDGE_COOLDOWN_MS = 900;
/** while the mouse is over the graph the cells away from it dim, so the pointer stays readable against the heat colours */
const SPOT_FADE_MS = 150;
/** the day under the pointer grows, rises and gets an outline, easing in and out */
const PICK_FADE_MS = 120;
const PICK_SCALE = 1.6;

const shortDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

const fullDate = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

const tooltipFor = (date: string, count: number) => {
  const day = new Date(date + 'T00:00:00Z').toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const tail = count === 0 ? 'nothing pushed' : `${count} contribution${count === 1 ? '' : 's'}`;
  return `${day} · ${tail}`;
};

export default function GithubContributions({
  username = 'GaluhWikri',
  className = '',
}: GithubContributionsProps) {
  const [data, setData] = useState<ContributionDay[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  const fetchData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/github-contributions?username=${username}`);
      if (!res.ok) throw new Error('Failed to load GitHub activity');
      const json = await res.json();
      if (json.contributions && json.contributions.length > 0) {
        setData(json.contributions);
        setTotal(
          typeof json.total === 'number'
            ? json.total
            : json.contributions.reduce((sum: number, day: ContributionDay) => sum + day.count, 0),
        );
      } else {
        throw new Error('No contribution data found');
      }
    } catch (err: unknown) {
      console.error(err);
      setError(err instanceof Error ? err.message : 'Error fetching contributions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [username]);

  // The calendar is wider than a phone: open it on the newest weeks.
  useEffect(() => {
    if (data.length > 0 && scrollRef.current && window.innerWidth < 1024) {
      const timer = window.setTimeout(() => {
        if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
      }, 100);
      return () => window.clearTimeout(timer);
    }
  }, [data]);

  const days = useMemo(
    () => [...data].sort((a, b) => a.date.localeCompare(b.date)),
    [data],
  );

  const { weeks, monthLabels, stats, dateRange } = useMemo(() => {
    if (days.length === 0) {
      return {
        weeks: [] as (ContributionDay | null)[][],
        monthLabels: [] as { index: number; label: string }[],
        stats: { longest: 0, current: 0, activeDays: 0, best: null as ContributionDay | null, longestStart: null as ContributionDay | null, longestEnd: null as ContributionDay | null },
        dateRange: '',
      };
    }

    const weeksArr: (ContributionDay | null)[][] = [];
    let currentWeek: (ContributionDay | null)[] = [];
    const firstDay = new Date(days[0].date + 'T00:00:00Z').getUTCDay();
    for (let i = 0; i < firstDay; i++) currentWeek.push(null);

    for (const day of days) {
      currentWeek.push(day);
      if (currentWeek.length === 7) {
        weeksArr.push(currentWeek);
        currentWeek = [];
      }
    }
    if (currentWeek.length > 0) {
      while (currentWeek.length < 7) currentWeek.push(null);
      weeksArr.push(currentWeek);
    }

    const labels: { index: number; label: string }[] = [];
    let previousMonth = -1;
    weeksArr.forEach((week, index) => {
      const first = week.find((day): day is ContributionDay => day !== null);
      if (!first) return;
      const month = new Date(first.date + 'T00:00:00Z').getUTCMonth();
      if (month === previousMonth) return;
      previousMonth = month;
      // the last two weeks belong to a partial month: their labels would run off the edge
      if (index > weeksArr.length - 3) return;
      labels.push({ index, label: MONTH_NAMES[month] });
    });

    let longest = 0;
    let run = 0;
    let longestEnd = 0;
    days.forEach((day, index) => {
      if (day.count > 0) {
        run += 1;
        if (run > longest) {
          longest = run;
          longestEnd = index;
        }
      } else {
        run = 0;
      }
    });

    let current = 0;
    for (let i = days.length - 1; i >= 0; i--) {
      if (days[i].count === 0) break;
      current += 1;
    }

    let best = days[0];
    let activeDays = 0;
    for (const day of days) {
      if (day.count > 0) activeDays += 1;
      if (day.count > best.count) best = day;
    }

    const range = `${fullDate(days[0].date)} – ${fullDate(days[days.length - 1].date)}`;
    return {
      weeks: weeksArr,
      monthLabels: labels,
      stats: {
        longest,
        current,
        activeDays,
        best,
        longestStart: days[Math.max(0, longestEnd - longest + 1)],
        longestEnd: days[longestEnd],
      },
      dateRange: range,
    };
  }, [days]);

  const thresholds = useMemo(() => {
    const active = days
      .map((day) => day.count)
      .filter((count) => count > 0)
      .sort((a, b) => a - b);
    if (active.length === 0) return [1, 2, 3, 4, 5];
    return [0.15, 0.35, 0.55, 0.75, 0.9].map(
      (share) => active[Math.min(active.length - 1, Math.floor(active.length * share))],
    );
  }, [days]);

  const levelFor = (count: number) => {
    if (count <= 0) return -1;
    const level = thresholds.findIndex((threshold) => count < threshold);
    return level === -1 ? 5 : level;
  };

  const width = GUTTER + weeks.length * CELL;
  const height = LABEL_HEIGHT + 7 * CELL;

  const statItems = [
    {
      value: stats.longest,
      label:
        stats.longest > 0 && stats.longestStart && stats.longestEnd
          ? `days in a row, my longest streak (${shortDate(stats.longestStart.date)} – ${shortDate(stats.longestEnd.date)})`
          : 'days in a row, my longest streak',
    },
    {
      value: stats.best?.count ?? 0,
      label: stats.best
        ? `contributions in a single day, on ${shortDate(stats.best.date)}`
        : 'contributions in a single day',
    },
    {
      value: stats.activeDays,
      label: 'days with at least one contribution',
    },
    {
      value: stats.current,
      label: 'days in a row, my current streak',
    },
  ];

  useEffect(() => {
    const svg = svgRef.current;
    const tip = tipRef.current;
    if (!svg || !tip) return;

    const cells = Array.from(svg.querySelectorAll<SVGRectElement>('rect[data-col]')).map((el) => ({
      el,
      col: Number(el.dataset.col),
      row: Number(el.dataset.row),
      level: Number(el.dataset.level),
      fill: el.getAttribute('fill') ?? EMPTY_CELL,
      /** 0..1: how selected the cell is, easing toward its target */
      pick: 0,
    }));
    if (cells.length === 0) return;

    const byPosition = new Map(cells.map((cell) => [`${cell.col},${cell.row}`, cell]));
    const columns = Math.max(...cells.map((cell) => cell.col)) + 1;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let waves: Wave[] = [];
    let raf = 0;
    const spot = { col: 0, row: 0, amount: 0, target: 0, last: 0 };

    // Cells near the cursor are redrawn on a layer above the grid, so a raised
    // cell overlaps its neighbours instead of being cut off by them.
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    layer.style.pointerEvents = 'none';
    svg.appendChild(layer);
    const raised = new Map<SVGRectElement, SVGRectElement>();
    let selected: (typeof cells)[number] | null = null;

    const frame = (now: number) => {
      const dt = now - (spot.last || now);
      spot.last = now;
      spot.amount = stepToward(spot.amount, spot.target, reduced ? 1 : Math.min(1, dt / SPOT_FADE_MS));
      const pickStep = reduced ? 1 : Math.min(1, dt / PICK_FADE_MS);
      let settling = false;

      for (const cell of cells) {
        const pickTarget = cell === selected ? 1 : 0;
        cell.pick = stepToward(cell.pick, pickTarget, pickStep);
        if (cell.pick !== pickTarget) settling = true;

        const w = waveStrength(waves, cell.col, cell.row, now);
        const distance = Math.hypot(cell.col + 0.5 - spot.col, cell.row + 0.5 - spot.row);
        const dim = spot.amount > 0 ? spotlight(distance, spot.amount) : 1;
        const rise = spot.amount > 0 ? lift(distance, spot.amount) : 0;
        // a wave lights an empty cell back up through the dim
        const level = cell.level < 0 ? (w > 0.35 ? 1 : -1) : Math.min(5, cell.level + Math.round(w * 3));
        const fill = level < 0 ? cell.fill : HEAT_PALETTE[level];
        const base = 1 + 0.8 * w + 0.5 * rise;
        const scale = base + (PICK_SCALE - base) * cell.pick;

        let clone = raised.get(cell.el);
        if (rise > 0.02 || cell.pick > 0.01) {
          if (!clone) {
            const body = cell.el.cloneNode() as SVGRectElement;
            body.removeAttribute('data-tip');
            layer.appendChild(body);
            raised.set(cell.el, (clone = body));
          }
          const raise = Math.max(rise, cell.pick);
          cell.el.style.opacity = '0';
          clone.style.opacity = '1';
          clone.setAttribute('fill', fill);
          // the stroke is divided by the scale so it stays 2px on screen
          clone.setAttribute('stroke', '#ffffff');
          clone.setAttribute('stroke-width', String(2 / scale));
          clone.setAttribute('stroke-opacity', String(cell.pick));
          clone.style.transform = `translateY(${-(2.5 * rise + 1.5 * cell.pick)}px) scale(${scale})`;
          clone.style.filter = `drop-shadow(0 ${3 * raise + 2 * cell.pick}px ${1.5 * raise + cell.pick}px rgba(17,17,17,${0.45 + 0.2 * cell.pick}))`;
          continue;
        }

        if (clone) {
          clone.remove();
          raised.delete(cell.el);
        }
        cell.el.style.opacity = Math.max(dim, w) < 1 ? String(Math.max(dim, w)) : '';
        cell.el.style.transform = w > 0.03 ? `scale(${scale})` : '';
        cell.el.setAttribute('fill', fill);
      }

      // the selected day stays on top of its raised neighbours, or their edges cut across its outline
      const top = selected && raised.get(selected.el);
      if (top && layer.lastChild !== top) layer.appendChild(top);

      waves = liveWaves(waves, now);
      raf = waves.length || spot.amount !== spot.target || settling ? requestAnimationFrame(frame) : 0;
      if (!raf) spot.last = 0;
    };

    const ripple = (col: number, row: number, kind: keyof typeof WAVES) => {
      if (reduced) return;
      waves.push({ col, row, at: performance.now(), ...WAVES[kind] });
      raf ||= requestAnimationFrame(frame);
    };

    /** the grid cell under the pointer, even when it is over a gap between cells */
    const under = (event: PointerEvent) => {
      const box = svg.getBoundingClientRect();
      const viewBox = svg.viewBox.baseVal;
      return gridCell(
        ((event.clientX - box.left) / box.width) * viewBox.width,
        ((event.clientY - box.top) / box.height) * viewBox.height,
        columns,
      );
    };

    let quietUntil = 0;
    const onEnter = (event: PointerEvent) => {
      // a real pointer takes the graph over from the blast's spotlight
      endBlast();
      if (event.pointerType !== 'mouse' || performance.now() < quietUntil) return;
      quietUntil = performance.now() + EDGE_COOLDOWN_MS;
      const { col, row } = under(event);
      ripple(col, row, 'edge');
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        const box = svg.getBoundingClientRect();
        const viewBox = svg.viewBox.baseVal;
        const point = gridPoint(
          ((event.clientX - box.left) / box.width) * viewBox.width,
          ((event.clientY - box.top) / box.height) * viewBox.height,
        );
        spot.col = point.col;
        spot.row = point.row;
        spot.target = 1;
        const { col, row } = under(event);
        selected = byPosition.get(`${col},${row}`) ?? null;
        raf ||= requestAnimationFrame(frame);
      }

      // a mouse reads the selected day, so the tip holds across the gaps between cells; touch reads what it hit
      const text =
        event.pointerType === 'mouse'
          ? selected?.el.dataset.tip
          : (event.target as Element | null)?.getAttribute?.('data-tip');
      const box = tip.parentElement?.getBoundingClientRect();
      if (!text || !box) {
        tip.style.opacity = '0';
        return;
      }
      tip.textContent = text;
      tip.style.transform = `translate(${Math.max(0, Math.min(event.clientX - box.left + 12, box.width - 260))}px,${event.clientY - box.top - 48}px)`;
      tip.style.opacity = '1';
    };

    const onLeave = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && performance.now() >= quietUntil) {
        quietUntil = performance.now() + EDGE_COOLDOWN_MS;
        const { col, row } = under(event);
        ripple(col, row, 'edge');
      }
      tip.style.opacity = '0';
      spot.target = 0;
      selected = null;
      raf ||= requestAnimationFrame(frame);
    };

    const onDown = (event: PointerEvent) => {
      const { col, row } = under(event);
      ripple(col, row, 'click');
    };

    /**
     * The blast lights the graph the way the pointer would: the front arrives at the
     * day nearest the hold, that day lifts with the spotlight on it, the heat wave
     * spreads from there, and a moment later the pointer "leaves" so it all settles.
     * The entry point follows the hold, so the reaction comes from the cursor's side
     * of the card instead of always starting in the middle.
     */
    let blastAt = 0;
    let blastOut = 0;
    const endBlast = () => {
      window.clearTimeout(blastAt);
      window.clearTimeout(blastOut);
      blastAt = 0;
      blastOut = 0;
    };

    const onShockwave = (event: Event) => {
      const detail = (event as CustomEvent<ShockwaveDetail>).detail;
      if (!detail || reduced) return;
      const box = svg.getBoundingClientRect();
      // only when the card is on screen and the front can reach it in this pass
      if (box.bottom < 0 || box.top > window.innerHeight) return;

      // where the blast meets the graph: the nearest point of the card to the hold
      const entryX = Math.min(Math.max(detail.x, box.left), box.right);
      const entryY = Math.min(Math.max(detail.y, box.top), box.bottom);
      const viewBox = svg.viewBox.baseVal;
      const { col, row } = gridCell(
        ((entryX - box.left) / box.width) * viewBox.width,
        ((entryY - box.top) / box.height) * viewBox.height,
        columns,
      );
      const reach = arrivalMs(Math.hypot(entryX - detail.x, entryY - detail.y), detail.speed);

      endBlast();
      blastAt = window.setTimeout(() => {
        // the front lands: same state as the pointer entering at that day
        spot.col = col + 0.5;
        spot.row = row + 0.5;
        spot.target = 1;
        selected = byPosition.get(`${col},${row}`) ?? null;
        ripple(col, row, 'edge');
        raf ||= requestAnimationFrame(frame);

        // and leaves again, so the spotlight fades instead of sticking to the card
        blastOut = window.setTimeout(() => {
          spot.target = 0;
          selected = null;
          raf ||= requestAnimationFrame(frame);
        }, 560);
      }, Math.max(0, reach));
    };

    svg.addEventListener('pointerenter', onEnter);
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerdown', onDown);
    svg.addEventListener('pointerleave', onLeave);
    window.addEventListener(SHOCKWAVE_EVENT, onShockwave);

    // one sweep as the graph scrolls into view, so it arrives with a ripple
    let observer: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer?.disconnect();
          ripple(0, 3, 'sweep');
        },
        { threshold: 0.6 },
      );
      observer.observe(svg);
    }

    return () => {
      observer?.disconnect();
      cancelAnimationFrame(raf);
      svg.removeEventListener('pointerenter', onEnter);
      svg.removeEventListener('pointermove', onMove);
      svg.removeEventListener('pointerdown', onDown);
      svg.removeEventListener('pointerleave', onLeave);
      window.removeEventListener(SHOCKWAVE_EVENT, onShockwave);
      endBlast();
      layer.remove();
      for (const cell of cells) {
        cell.el.style.transform = '';
        cell.el.style.opacity = '';
        cell.el.setAttribute('fill', cell.fill);
      }
    };
  }, [days]);

  return (
    <div className={`w-full ${className}`}>
      <div className="w-full overflow-hidden border-[3px] border-black bg-white shadow-[8px_8px_0_#111]">
        <div className="p-6 md:p-8">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div className="flex items-center gap-4 md:gap-5">
              {/* the mark is drawn on the site's 12-cell pixel grid, like the sidebar and social icons */}
              <PixelGlyph rows={SOCIAL_GLYPHS.github} size={36} className="shrink-0 md:hidden" />
              <PixelGlyph rows={SOCIAL_GLYPHS.github} size={48} className="hidden shrink-0 md:block" />
              <div>
                <p className="text-4xl font-black leading-none tracking-[-0.05em] tabular-nums md:text-[56px]">
                  <AnimatedNumber value={total} />
                </p>
                <p className="mt-1 text-sm text-gray-600 md:text-base">
                  contributions on GitHub in the last 12 months
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <a
                href={`https://github.com/${username}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm font-bold underline decoration-2 underline-offset-4 transition-colors hover:text-black"
              >
                @{username} on GitHub ↗
              </a>
              <button
                type="button"
                onClick={fetchData}
                title="Refresh contributions"
                aria-label="Refresh contributions"
                className="border-2 border-black bg-white p-2 shadow-[2px_2px_0_#111] transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {loading && (
            <div className="flex flex-col items-center justify-center gap-3 py-16 font-mono text-xs text-gray-600">
              <RefreshCw size={24} className="animate-spin text-black" />
              <span>Loading GitHub activity stream...</span>
            </div>
          )}

          {!loading && error && (
            <div className="mt-6 flex items-center justify-between border-2 border-accent bg-accent-soft p-4 font-mono text-xs text-accent-ink">
              <span>Error: {error}</span>
              <button onClick={fetchData} className="font-bold underline hover:text-black">
                Retry
              </button>
            </div>
          )}

          {!loading && !error && days.length > 0 && (
            <>
              <div className="relative mt-8">
                <div ref={scrollRef} className="overflow-x-auto pb-1">
                  <svg
                    ref={svgRef}
                    role="img"
                    aria-label={`${total} contributions on GitHub in the last 12 months`}
                    viewBox={`0 0 ${width} ${height}`}
                    className="contribution-graph block h-auto w-full min-w-[680px] touch-pan-y overflow-visible select-none"
                  >
                    {monthLabels.map((month) => (
                      <text
                        key={`${month.index}-${month.label}`}
                        x={GUTTER + month.index * CELL}
                        y={9}
                        fontSize="9"
                        className="fill-gray-500 font-mono"
                      >
                        {month.label}
                      </text>
                    ))}
                    {[1, 3, 5].map((row) => (
                      <text
                        key={row}
                        x={0}
                        y={LABEL_HEIGHT + row * CELL + 9}
                        fontSize="9"
                        className="fill-gray-500 font-mono"
                      >
                        {row === 1 ? 'Mon' : row === 3 ? 'Wed' : 'Fri'}
                      </text>
                    ))}
                    {weeks.flatMap((week, weekIndex) =>
                      week.map((day, dayIndex) => {
                        if (!day) return null;
                        const level = levelFor(day.count);
                        return (
                          <rect
                            key={day.date}
                            x={GUTTER + weekIndex * CELL + 1}
                            y={LABEL_HEIGHT + dayIndex * CELL + 1}
                            width={CELL - 2}
                            height={CELL - 2}
                            fill={level < 0 ? EMPTY_CELL : HEAT_PALETTE[level]}
                            data-tip={tooltipFor(day.date, day.count)}
                            data-col={weekIndex}
                            data-row={dayIndex}
                            data-level={level}
                          />
                        );
                      }),
                    )}
                  </svg>
                </div>

                <div
                  ref={tipRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute left-0 top-0 z-10 whitespace-nowrap rounded-lg bg-black px-3 py-2 font-mono text-xs text-white opacity-0 transition-opacity duration-150"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px] leading-relaxed text-gray-500 md:text-[12px]">
                <span>
                  {dateRange} · click anywhere on it. It ripples when you arrive and leave, too.
                </span>
                <span className="flex items-center">
                  <span className="mr-1">Less</span>
                  {HEAT_PALETTE.map((color) => (
                    <span
                      key={color}
                      className="mx-0.5 inline-block h-3.5 w-3.5"
                      style={{ background: color }}
                    />
                  ))}
                  <span className="ml-1">More</span>
                </span>
              </div>

              <dl className="mt-8 grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-4 md:gap-x-6 md:gap-y-8">
                {statItems.map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-col-reverse justify-end gap-1.5 border-t-2 border-black pt-4"
                  >
                    <dt className="text-xs leading-snug text-gray-600 md:text-sm">{item.label}</dt>
                    <dd className="text-3xl font-black leading-none tracking-[-0.05em] tabular-nums md:text-5xl">
                      <AnimatedNumber value={item.value} />
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
