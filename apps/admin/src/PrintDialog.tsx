// Print (M37): a poster of one moment, place cards or an advent calendar's doors, as a PDF the
// server draws. Opened from Share and access by owners and from the deck's menu by editors; the
// preview is the first page as the server draws it.
import {
  DEFAULT_PRINT,
  printPath,
  type MemberDeck,
  type PaperSize,
  type PrintKind,
  type PrintOptions,
} from '@daymark/core';
import { useEffect, useState } from 'react';

import { shareableMoments } from './share-links';
import { Dialog, Icon } from './ui';

const KINDS: { value: PrintKind; name: string; hint: string }[] = [
  {
    value: 'poster',
    name: 'Poster',
    hint: 'One moment, large, with its photograph and a QR code to the countdown.',
  },
  {
    value: 'cards',
    name: 'Place cards',
    hint: 'Eight to a sheet, with a line for a guest’s name and the deck’s QR code. Cut along the dashed lines.',
  },
  {
    value: 'advent',
    name: 'Advent doors',
    hint: 'A door for each moment kept as a surprise, with its day and a QR code. No titles or photographs.',
  },
];
const SIZES: { value: PaperSize; name: string }[] = [
  { value: 'a4', name: 'A4' },
  { value: 'a3', name: 'A3' },
];

/** Whether a deck has doors to print: a visible moment kept as a surprise until a date. */
export const hasDoors = (deck: Pick<MemberDeck, 'events'>) =>
  deck.events.some((e) => e.visible && e.reveal);

export function PrintDialog({ deck, onClose }: { deck: MemberDeck; onClose: () => void }) {
  const moments = shareableMoments(deck, Date.now());
  const kinds = KINDS.filter((k) => k.value !== 'advent' || hasDoors(deck));
  const [options, setOptions] = useState<PrintOptions>(DEFAULT_PRINT);
  const [preview, setPreview] = useState<{ url: string; error: string } | null>(null);
  const set = (patch: Partial<PrintOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const chosen = KINDS.find((k) => k.value === options.kind) ?? KINDS[0];
  const pdf = printPath(deck.id, options, 'pdf');
  const svg = printPath(deck.id, options, 'svg');
  const [fetching, setFetching] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const empty = moments.length === 0 && options.kind === 'poster';

  // The preview is fetched rather than an <img src>, so a refusal can say why.
  useEffect(() => {
    setRefused(null);
    if (empty) return;
    const abort = new AbortController();
    let url = '';
    setPreview(null);
    fetch(svg, { signal: abort.signal, credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setPreview({ url: '', error: body?.error ?? 'Couldn’t draw the preview.' });
          return;
        }
        url = URL.createObjectURL(await res.blob());
        setPreview({ url, error: '' });
      })
      .catch((err: unknown) => {
        if (!abort.signal.aborted) {
          setPreview({
            url: '',
            error: err instanceof Error ? err.message : 'Couldn’t draw the preview.',
          });
        }
      });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [svg, empty]);

  // Fetched first, so a refusal (the deck changed since the preview) says why instead of being
  // saved as the file.
  const download = async () => {
    if (fetching) return;
    setFetching(true);
    setRefused(null);
    try {
      const res = await fetch(pdf, { credentials: 'same-origin' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error);
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download =
        /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'print.pdf';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    } catch (err) {
      setRefused((err instanceof Error && err.message) || 'Couldn’t make the PDF. Try again.');
    } finally {
      setFetching(false);
    }
  };

  return (
    <Dialog label="Print" onClose={onClose} wide className="print-dialog">
      <div className="dialog-body">
        <div className="dialog-head">
          <div className="field-group" style={{ gap: 2 }}>
            <h2>Print</h2>
            <span className="muted">{deck.name}</span>
          </div>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <div className="print">
          <div className="print-main">
            <div className="field-group">
              <span className="lbl" id="print-kind">
                What to print
              </span>
              <div className="seg seg-tall" role="group" aria-labelledby="print-kind">
                {kinds.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={options.kind === k.value}
                    onClick={() => set({ kind: k.value })}
                  >
                    {k.name}
                  </button>
                ))}
              </div>
              <span className="hint">{chosen?.hint}</span>
            </div>
            {options.kind === 'poster' && moments.length > 0 && (
              <div className="field-group">
                <label className="lbl" htmlFor="print-moment">
                  Moment
                </label>
                <select
                  className="field"
                  id="print-moment"
                  value={options.moment ?? ''}
                  onChange={(e) => set({ moment: e.target.value || null })}
                >
                  <option value="">The one the deck opens on</option>
                  {moments.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.headline || 'Untitled moment'}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="field-group">
              <span className="lbl" id="print-size">
                Paper
              </span>
              <div className="seg seg-tall print-size" role="group" aria-labelledby="print-size">
                {SIZES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    aria-pressed={options.size === s.value}
                    onClick={() => set({ size: s.value })}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
            {options.kind === 'poster' && (
              <label className="check print-days">
                <input
                  type="checkbox"
                  checked={options.days}
                  onChange={(e) => set({ days: e.target.checked })}
                />
                <span>
                  <span className="lbl">Add the days left</span>
                  <span className="hint">
                    Paper doesn’t count down, so it prints the date. Add “42 days to go, as of
                    today” if you’ll put it up today.
                  </span>
                </span>
              </label>
            )}
            <p className="hint">
              Surprises stay covered on paper: a covered moment prints as “A surprise” with the day
              it opens.
            </p>
          </div>
          <figure className="print-preview" aria-live="polite">
            {empty ? (
              <p className="hint">Add a moment to print a poster.</p>
            ) : preview?.url ? (
              <img
                src={preview.url}
                alt={`Preview of the first page: ${chosen?.name ?? ''}, ${options.size.toUpperCase()}`}
              />
            ) : preview?.error ? (
              <p className="notice error" role="alert">
                {preview.error}
              </p>
            ) : (
              <p className="hint">Drawing the preview…</p>
            )}
            <figcaption className="hint">First page · {options.size.toUpperCase()}</figcaption>
          </figure>
        </div>
        {refused && (
          <p className="field-error" role="alert">
            {refused}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Close
          </button>
          {empty || preview?.error ? (
            <button type="button" className="btn btn-primary" disabled>
              <Icon name="download" />
              Download PDF
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              aria-disabled={fetching}
              onClick={() => void download()}
            >
              <Icon name="download" />
              Download PDF
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
