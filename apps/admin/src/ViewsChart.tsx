// A deck's visits over the last 30 days (M22), in deck settings: one bar per day, a tooltip on
// hover and a table for screen readers. Daily totals only; the owner's own visits aren't counted.
import { useEffect, useState } from 'react';

import { api, type ViewDay } from './api';

const W = 300;
const H = 72;
const SLOT = W / 30;

const dayLabel = (day: string, weekday = false) =>
  new Intl.DateTimeFormat(undefined, {
    ...(weekday ? { weekday: 'short' } : {}),
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(Date.parse(`${day}T00:00:00Z`));

export const viewsText = (n: number) => `${String(n)} ${n === 1 ? 'view' : 'views'}`;

export function ViewsChart({ deckId }: { deckId: string }) {
  const [days, setDays] = useState<ViewDay[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    api.deckViews(deckId).then(
      (r) => setDays(r.days),
      () => setFailed(true),
    );
  }, [deckId]);

  if (failed) return <p className="hint">Couldn’t load the view counts.</p>;
  if (!days) return <p className="hint">Loading the view counts…</p>;

  const total = days.reduce((n, d) => n + d.views, 0);
  const max = Math.max(1, ...days.map((d) => d.views));
  const slot = SLOT;
  const shown = hover === null ? null : days[hover];

  return (
    <div className="views">
      <p className="views-total">
        <span className="views-number">{total}</span> {total === 1 ? 'view' : 'views'} in the last
        30 days
      </p>
      <div className="views-plot" onMouseLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${String(W)} ${String(H)}`}
          aria-hidden="true"
          preserveAspectRatio="none"
        >
          <line x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} className="views-base" />
          {days.map((d, i) => {
            const h = d.views === 0 ? 0 : Math.max(2, (d.views / max) * (H - 4));
            const x = i * slot + 1;
            const w = slot - 2;
            const r = Math.min(2, h / 2);
            return (
              <g key={d.day}>
                {h > 0 && (
                  <path
                    className={`views-bar${hover === i ? ' on' : ''}`}
                    d={`M${String(x)},${String(H)} v${String(-(h - r))} q0,${String(-r)} ${String(r)},${String(-r)} h${String(w - 2 * r)} q${String(r)},0 ${String(r)},${String(r)} v${String(h - r)} z`}
                  />
                )}
                <rect
                  x={i * slot}
                  y={0}
                  width={slot}
                  height={H}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
        {shown && hover !== null && (
          <span
            className="views-tip"
            style={{ left: `${String(((hover + 0.5) / days.length) * 100)}%` }}
            aria-hidden="true"
          >
            {dayLabel(shown.day, true)}: {viewsText(shown.views)}
          </span>
        )}
      </div>
      <div className="views-axis hint" aria-hidden="true">
        <span>{days[0] ? dayLabel(days[0].day) : ''}</span>
        <span>Today</span>
      </div>
      <table className="sr-only">
        <caption>Views per day, last 30 days</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Views</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day}>
              <td>{dayLabel(d.day, true)}</td>
              <td>{d.views}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint" style={{ margin: 0 }}>
        Counted once per page load, as daily totals only: nothing about who visited is kept, and
        your own visits don’t count.
      </p>
    </div>
  );
}
