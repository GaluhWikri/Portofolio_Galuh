'use client';

// Ported from https://github.com/stackedlol/ascii-sharks (MIT); see LICENSE.

import { useEffect, useRef } from 'react';
import { OceanEngine } from './engine';
import type { OceanPalette } from './palette';
import type { KoiSpec } from './world';

interface AsciiOceanProps {
    className?: string;
    koi?: KoiSpec[];
    palette?: OceanPalette;
}

// Four koi at different depths, each with its own colour pattern:
// kohaku (white + red), ogon (gold), showa (dark + white + orange), tancho (white + red crown).
const KOI: KoiSpec[] = [
    { kind: 'kohaku', size: 1 },
    { kind: 'ogon', size: 0.78 },
    { kind: 'showa', size: 0.9 },
    { kind: 'tancho', size: 0.68 },
];

/** Enough fish to read as schools, few enough to leave the CPU to the page. */
function fishCount() {
    const area = window.innerWidth * window.innerHeight;
    return Math.max(70, Math.min(190, Math.round(area / 9000)));
}

/**
 * The hero copy occupies the left half from the headline down to the buttons, so
 * the koi swim above it (behind the pixel header), across the right half and the
 * strip under the copy instead of swimming through the headline.
 */
const CLEAR = { x: 0.21, y: 0.5, rx: 0.24, ry: 0.26 };

/**
 * The portfolio backdrop: fish schools and ASCII koi on a cell grid.
 * Glyphs come from the canvas font-family, so the stylesheet gives it the mono face.
 * The engine pauses off-screen and honours prefers-reduced-motion.
 */
export default function AsciiOcean({ className, koi = KOI, palette }: AsciiOceanProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const engine = new OceanEngine(canvas, { koi, fishCount: fishCount(), palette, clear: CLEAR });
        (window as unknown as { __ocean?: OceanEngine }).__ocean = engine;
        return () => engine.destroy();
        // The roster is fixed for the life of the canvas.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div aria-hidden="true" className={`ascii-ocean ${className ?? ''}`}>
            <canvas ref={canvasRef} />
        </div>
    );
}
