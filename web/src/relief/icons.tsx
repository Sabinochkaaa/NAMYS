import type { ToolId } from './engine';

/* Линейные SVG-иконки инструментов (собственные, 24×24, stroke = currentColor). */
const P: Record<ToolId, string> = {
  grab: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7L4.3 14a1.6 1.6 0 0 1 2.6-1.9L8 13.5',
  pillow: 'M4 8c0-2 1-3 3-3h10c2 0 3 1 3 3v8c0 2-1 3-3 3H7c-2 0-3-1-3-3zM4 8c1.5.8 1.5 7.2 0 8m16-8c-1.5.8-1.5 7.2 0 8',
  plush: 'M12 20a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM7.5 9.5a2.5 2.5 0 1 1 3-3.5m6 3.5a2.5 2.5 0 1 0-3-3.5M10 13h.01M14 13h.01M10.5 16c.8.7 2.2.7 3 0',
  duck: 'M5 14c0 3 3 5 7 5s7-2 7-5c0-1.5-1-2.5-2.5-2.5H13a4 4 0 1 0-6.5-3.2M6.5 8.3 3 9l3 1.5M9 7h.01',
  ball: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 9c4 2 13 2 17 0M3.5 15c4-2 13-2 17 0',
  blocks: 'M4 13h7v7H4zM13 13h7v7h-7zM8.5 4h7v7h-7z',
  feather: 'M20 4C12 4 6 9 6 17v3M6 17c6 0 11-3 12-9M9 13h5M11 9.5h5',
  bubbles: 'M9 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM17.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7 10a2 2 0 0 1 2-1.5',
  fan: 'M12 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 10c-1-3 0-6 3-6 2 0 2 3-1.5 6M13.5 12c3-1 6 0 6 3 0 2-3 2-6-1.5M10.5 12.5c-2 2.5-5 3.5-6.5 1.5-1-1.5 1.5-4 6-3M12 13v7M9 20h6',
  trampoline: 'M3 10c0-1.7 4-3 9-3s9 1.3 9 3-4 3-9 3-9-1.3-9-3zM5 12l-1 7M19 12l1 7M12 13v6',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4',
  confetti: 'M4 20 8 8l8 8zM12 3v2M17 5l-1 2M20 9h-2M14 8c1-1 2-1 3 0M19 14l1 1',
  hearts: 'M12 19s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 7a3.8 3.8 0 0 1 7 2.5C19 14.6 12 19 12 19z',
  slowmo: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 4-8 5-8 9',
  seam: 'M4 5l16 14M4 19 20 5M7 8l2 2m6 4 2 2M7 16l2-2m6-4 2-2',
  cotton: 'M7 18a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1.3A4.5 4.5 0 1 1 17 18z',
  stretch: 'M3 12h18M3 12l5-5M3 12l5 5M21 12l-5-5M21 12l-5 5',
  rope: 'M4 5c6 0 4 14 10 14s4-14 6-14M4 5l2-2M4 5l2 2M20 5l-2-2M20 5l-2 2',
  squeeze: 'M4 12h5m6 0h5M7 8l-3 4 3 4m10-8 3 4-3 4M12 4v16',
};

export function ToolIcon({ id }: { id: ToolId }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[id]} />
    </svg>
  );
}
