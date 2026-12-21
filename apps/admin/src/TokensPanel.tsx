// Personal access tokens (M29), on the account screen: for scripts, home dashboards and e-ink
// frames, and the card that sets Claude up with one. A new token is shown once, in the dialog that
// makes it; afterwards only its first characters.
import { TokenCreateSchema, type ApiToken, type TokenScope } from '@daymark/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { api, type Instance } from './api';
import { announce, Dialog } from './ui';

const SCOPES: Record<TokenScope, string> = {
  read: 'Read only',
  write: 'Read and write',
};
const EXPIRY = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: 'A year' },
  { days: null, label: 'Never' },
] as const;

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(iso),
  );

/** When a token stops, or that it has: words for the list. */
export function tokenState(token: ApiToken, now: number): string {
  if (!token.expiresAt) return 'Never runs out';
  return Date.parse(token.expiresAt) <= now
    ? `Ran out ${day(token.expiresAt)}`
    : `Runs out ${day(token.expiresAt)}`;
}

/** The address of the MCP endpoint (M41), on the configured origin. */
export const mcpUrl = (baseUrl: string) => new URL('/mcp', baseUrl).href;

/** How to add the endpoint to Claude Code: one command with the token in a header. */
export const claudeCodeCommand = (baseUrl: string, secret: string) =>
  `claude mcp add --transport http daymark ${mcpUrl(baseUrl)} --header "Authorization: Bearer ${secret}"`;

/**
 * How to add it to Claude Desktop, whose config file starts local servers only: `mcp-remote`
 * bridges to the endpoint. The header has no space after the colon, which some shells split on.
 */
export const claudeDesktopConfig = (baseUrl: string, secret: string) =>
  JSON.stringify(
    {
      mcpServers: {
        daymark: {
          command: 'npx',
          args: ['mcp-remote', mcpUrl(baseUrl), '--header', 'Authorization:${DAYMARK_TOKEN}'],
          env: { DAYMARK_TOKEN: `Bearer ${secret}` },
        },
      },
    },
    null,
    2,
  );

/** What a new token is for: anything, or one of the Claude apps, whose setup then holds it. */
type Purpose = 'any' | 'code' | 'desktop';

const CLAUDE = {
  code: {
    name: 'Claude Code',
    how: 'Run this in a terminal.',
    label: 'Claude Code command',
    copy: 'Copy command',
    copied: 'Command copied',
    text: claudeCodeCommand,
  },
  desktop: {
    name: 'Claude Desktop',
    how: 'Add this to claude_desktop_config.json, then restart Claude Desktop. It needs Node.js.',
    label: 'Claude Desktop settings',
    copy: 'Copy settings',
    copied: 'Settings copied',
    text: claudeDesktopConfig,
  },
} as const;

/** The access tokens, and beside them (with the MCP endpoint on) the card for Claude. */
export function TokensPanel({ instance }: { instance: Pick<Instance, 'baseUrl' | 'mcp'> }) {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [making, setMaking] = useState<Purpose | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api.tokens().then(setTokens, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Couldn’t load your tokens.');
    });
  useEffect(() => {
    void load();
  }, []);

  const revoke = async (token: ApiToken) => {
    setBusy(true);
    setError(null);
    try {
      await api.revokeToken(token.id);
      announce(token.app ? `${token.name} signed out` : `${token.name} revoked`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t revoke it.');
    }
    setBusy(false);
  };

  const now = Date.now();
  return (
    <>
      <section className="panel form-panel" aria-labelledby="tokens">
        <div className="field-group" style={{ gap: 4 }}>
          <h2 id="tokens">Access tokens</h2>
          <span className="hint">
            For scripts, home dashboards and e-ink frames. A token sees only your own decks.{' '}
            <a href="/api/docs">How to use the API</a>
          </span>
        </div>

        {tokens && tokens.length > 0 && (
          <ul className="token-list" aria-label="Your tokens">
            {tokens.map((token) => (
              <li key={token.id}>
                <div className="token-text">
                  <strong>{token.name}</strong>
                  <span className="hint">
                    {token.app ? (
                      'Signed in to the Android app'
                    ) : (
                      <>
                        {SCOPES[token.scope]} · <code>{token.prefix}…</code> ·{' '}
                        {tokenState(token, now)}
                      </>
                    )}
                    {' · '}
                    {token.lastUsedAt ? `Last used ${day(token.lastUsedAt)}` : 'Never used'}
                  </span>
                </div>
                <button
                  className="btn btn-quiet"
                  disabled={busy}
                  aria-label={`${token.app ? 'Sign out' : 'Revoke'} ${token.name}`}
                  onClick={() => void revoke(token)}
                >
                  {token.app ? 'Sign out' : 'Revoke'}
                </button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div>
          <button className="btn btn-primary" type="button" onClick={() => setMaking('any')}>
            Make a token
          </button>
        </div>
      </section>

      {instance.mcp && (
        <section className="panel form-panel" aria-labelledby="with-claude">
          <div className="field-group" style={{ gap: 4 }}>
            <h2 id="with-claude">Use with Claude</h2>
            <span className="hint">
              Let Claude read your decks, and add and change moments if you allow it. Each gets a
              token of its own. <a href="/api/docs">Other MCP clients</a>
            </span>
          </div>
          <div className="actions">
            <button className="btn btn-quiet" type="button" onClick={() => setMaking('code')}>
              Set up Claude Code
            </button>
            <button className="btn btn-quiet" type="button" onClick={() => setMaking('desktop')}>
              Set up Claude Desktop
            </button>
          </div>
        </section>
      )}

      {making && (
        <TokenDialog
          purpose={making}
          baseUrl={instance.baseUrl}
          onMade={() => void load()}
          onClose={() => setMaking(null)}
        />
      )}
    </>
  );
}

/** Makes a token, then shows it the one time, on its own or inside a Claude app's setup. */
function TokenDialog({
  purpose,
  baseUrl,
  onMade,
  onClose,
}: {
  purpose: Purpose;
  baseUrl: string;
  onMade: () => void;
  onClose: () => void;
}) {
  const claude = purpose === 'any' ? null : CLAUDE[purpose];
  const [name, setName] = useState<string>(claude?.name ?? '');
  const [scope, setScope] = useState<TokenScope>('read');
  const [expiry, setExpiry] = useState<string>('90');
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  // The form and its focused button are gone once the token is made.
  useEffect(() => {
    if (made) heading.current?.focus();
  }, [made]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = TokenCreateSchema.safeParse({
      name: name.trim(),
      scope,
      expiresInDays: expiry === 'never' ? null : Number(expiry),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the fields.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { token, secret } = await api.createToken(parsed.data);
      setMade({ name: token.name, secret });
      onMade();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t make the token.');
    }
    setBusy(false);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setError(null);
      announce(claude?.copied ?? 'Token copied');
    } catch {
      setError('Couldn’t copy. Select the text and copy it yourself.');
    }
  };

  const problem = error && (
    <p className="notice error" role="alert">
      {error}
    </p>
  );
  const title = claude ? `Set up ${claude.name}` : 'Make a token';

  if (made) {
    const text = claude ? claude.text(baseUrl, made.secret) : made.secret;
    return (
      // A tap beside it would lose the token for good; Done and Escape still close it.
      <Dialog label={claude ? title : 'Copy your token'} onClose={onClose} keepOnBackdrop>
        <div className="dialog-body">
          <h2 ref={heading} tabIndex={-1}>
            {claude ? title : 'Copy your token'}
          </h2>
          <p className="muted" style={{ margin: 0 }}>
            {claude && `${claude.how} Your new token is in it. `}This is the only time Daymark shows
            the token. Lost it? Revoke it and make another.
          </p>
          {claude ? (
            <pre className="mcp-snippet" tabIndex={0} role="region" aria-label={claude.label}>
              <code>{text}</code>
            </pre>
          ) : (
            <div className="field-group">
              <label className="lbl" htmlFor="new-token">
                {made.name}
              </label>
              <input
                className="field token-secret"
                id="new-token"
                readOnly
                value={text}
                onFocus={(e) => e.currentTarget.select()}
              />
            </div>
          )}
          {problem}
          <button className="btn btn-primary" type="button" onClick={() => void copy(text)}>
            {copied ? 'Copied' : (claude?.copy ?? 'Copy token')}
          </button>
          <div className="dialog-actions">
            <button className="btn btn-quiet" type="button" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    // Closed halfway, the token would be made and never shown.
    <Dialog label={title} onClose={() => !busy && onClose()}>
      <form onSubmit={(e) => void create(e)}>
        <h2>{title}</h2>
        {claude && (
          <p className="muted" style={{ margin: 0 }}>
            First a token for it. The next step shows what to copy.
          </p>
        )}
        <div className="field-group">
          <label className="lbl" htmlFor="token-name">
            Name
          </label>
          <input
            className="field"
            id="token-name"
            required
            maxLength={60}
            placeholder="Kitchen frame"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="token-scope">
            Access
          </label>
          <select
            className="field"
            id="token-scope"
            aria-describedby="token-scope-hint"
            value={scope}
            onChange={(e) => setScope(e.target.value as TokenScope)}
          >
            {(Object.keys(SCOPES) as TokenScope[]).map((s) => (
              <option key={s} value={s}>
                {SCOPES[s]}
              </option>
            ))}
          </select>
          <span className="hint" id="token-scope-hint">
            {scope === 'read'
              ? 'Sees your decks, changes nothing.'
              : 'Sees your decks, and can add, change and delete.'}
          </span>
        </div>
        <div className="field-group">
          <label className="lbl" htmlFor="token-expiry">
            Runs out after
          </label>
          <select
            className="field"
            id="token-expiry"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          >
            {EXPIRY.map((x) => (
              <option key={x.label} value={x.days === null ? 'never' : String(x.days)}>
                {x.label}
              </option>
            ))}
          </select>
        </div>
        {problem}
        <div className="dialog-actions">
          <button className="btn btn-quiet" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {claude ? 'Continue' : 'Make a token'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
