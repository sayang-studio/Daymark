// A deck's webhook (M29), in deck settings: where Daymark posts when one of its moments arrives,
// the secret the calls are signed with, a test call, and how the last call went.
import { WebhookUrlSchema, type Webhook } from '@daymark/core';
import { useEffect, useState } from 'react';

import { api } from './api';
import { announce } from './ui';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/** How the last call went, in words; `null` before the first. */
export function lastCall(hook: Webhook): string | null {
  if (!hook.lastSentAt) return null;
  const at = when(hook.lastSentAt);
  if (hook.lastError) return `Last call ${at}: ${hook.lastError}.`;
  return `Last call ${at}: answered ${String(hook.lastStatus ?? '')}.`;
}

export function WebhookSection({ deckId }: { deckId: string }) {
  const [hook, setHook] = useState<Webhook | null | undefined>(undefined);
  const [url, setUrl] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.webhook(deckId).then(
      (h) => {
        setHook(h);
        setUrl(h?.url ?? '');
      },
      () => setHook(null),
    );
  }, [deckId]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
    setBusy(false);
  };
  const save = () =>
    run(async () => {
      const parsed = WebhookUrlSchema.safeParse(url.trim());
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Check the address.');
        return;
      }
      setHook(await api.setWebhook(deckId, parsed.data));
      announce('Webhook saved');
    });
  const test = () =>
    run(async () => {
      const result = await api.testWebhook(deckId);
      setHook(await api.webhook(deckId));
      announce(result.error ? `The test failed: ${result.error}` : 'The test call was answered');
    });
  const rotate = () =>
    run(async () => {
      setHook(await api.newWebhookSecret(deckId));
      setShown(true);
      announce('New secret made');
    });
  const remove = () =>
    run(async () => {
      await api.deleteWebhook(deckId);
      setHook(null);
      setUrl('');
      announce('Webhook removed');
    });

  if (hook === undefined) return null;
  const status = hook ? lastCall(hook) : null;
  return (
    <section className="field-group webhook" aria-labelledby="deck-webhook">
      <h3 className="lbl" id="deck-webhook" style={{ margin: 0 }}>
        Webhook
      </h3>
      <span className="hint" id="deck-webhook-hint">
        Daymark posts to this address when one of the deck’s moments arrives, for Home Assistant and
        the like. <a href="/api/docs#webhooks">How it works</a>
      </span>
      <div className="url-row">
        <input
          className="field"
          type="url"
          inputMode="url"
          aria-label="Webhook address"
          aria-describedby="deck-webhook-hint"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void save();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-quiet"
          disabled={busy || !url.trim() || url.trim() === hook?.url}
          onClick={() => void save()}
        >
          {hook ? 'Save address' : 'Set'}
        </button>
      </div>
      {hook && (
        <>
          <label className="hint" htmlFor="deck-webhook-secret" style={{ marginBottom: -8 }}>
            Signing secret, for the receiving end to check each call
          </label>
          <div className="url-row">
            <input
              className="field token-secret"
              id="deck-webhook-secret"
              readOnly
              type={shown ? 'text' : 'password'}
              value={hook.secret}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className="btn btn-quiet" onClick={() => setShown((s) => !s)}>
              {shown ? 'Hide' : 'Show'}
            </button>
          </div>
          {status && (
            <p className="hint" role="status" style={{ margin: 0 }}>
              {status}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => void test()}
            >
              Send a test
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => void rotate()}
            >
              New secret
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={busy}
              onClick={() => void remove()}
            >
              Remove
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
