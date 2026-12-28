import { useId, useState } from 'react';
import { time } from '../lib/format';
import { Empty } from './ui';

export function Chart({
  points,
  format = String,
}: {
  points: { at: number; value: number }[];
  format?: (n: number) => string;
}) {
  const id = useId();
  const [hover, set] = useState<number>();
  if (points.length < 2) return <Empty>Waiting for session samples…</Empty>;
  const max = Math.max(1, ...points.map((p) => p.value)) * 1.1;
  const start = points[0].at;
  const elapsed = points.at(-1)!.at - start;
  const x = (i: number) =>
    elapsed
      ? ((points[i].at - start) * 600) / elapsed
      : (i / (points.length - 1)) * 600;
  const y = (v: number) => 158 - (v / max) * 152;
  const line = points
    .map((p, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.value))
    .join(' ');
  const point = hover === undefined ? undefined : points[hover];
  return (
    <div className="chart">
      <div className="axis">
        {[1, 0.5, 0].map((k) => (
          <span key={k}>{format(Number((k * max).toFixed(1)))}</span>
        ))}
      </div>
      <div
        className="plot"
        tabIndex={0}
        role="img"
        aria-label={
          'Session chart, latest ' +
          format(points.at(-1)!.value) +
          '. Use arrow keys to inspect samples.'
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
            set(
              Math.max(
                0,
                Math.min(
                  points.length - 1,
                  (hover ?? points.length - 1) +
                    (e.key === 'ArrowLeft' ? -1 : 1),
                ),
              ),
            );
        }}
        onBlur={() => set(undefined)}
        onMouseLeave={() => set(undefined)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * 600;
          set(
            points.reduce(
              (best, _, i) =>
                Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best,
              0,
            ),
          );
        }}
      >
        <svg viewBox="0 0 600 162" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".22" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          {[6, 44, 82, 120, 158].map((n) => (
            <path
              key={n}
              d={'M0 ' + n + 'h600'}
              stroke="var(--line)"
              strokeDasharray="4 4"
            />
          ))}
          <path fill={'url(#' + id + ')'} d={line + ' L600 158 L0 158 Z'} />
          <path
            stroke="currentColor"
            fill="none"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
            d={line}
          />
          {point && (
            <path
              stroke="var(--muted)"
              strokeDasharray="4 4"
              d={'M' + x(hover!) + ' 0V160'}
            />
          )}
        </svg>
        {point && (
          <output>
            {time(point.at)} · {format(point.value)}
          </output>
        )}
        <div className="between mono">
          <small>{time(points[0].at)}</small>
          <small>{time(points.at(-1)!.at)}</small>
        </div>
      </div>
    </div>
  );
}
