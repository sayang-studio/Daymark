// Personal access tokens (M29), on the account screen: for scripts, home dashboards and e-ink
// frames. A new token is shown once; afterwards only its first characters.
import { TokenCreateSchema, type ApiToken, type TokenScope } from '@daymark/core';
import { useEffect, useState, type FormEvent } from 'react';

import { api, type Instance } from './api';
import { announce } from './ui';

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

export function TokensPanel({ instance }: { instance: Pick<Instance, 'baseUrl' | 'mcp'> }) {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<TokenScope>('read');
  const [expiry, setExpiry] = useState<string>('90');
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api.tokens().then(setTokens, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Couldn’t load your tokens.');
    });
  useEffect(() => {
    void load();
  }, []);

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
      setCopied(false);
      setName('');
      announce('Token made. Copy it now.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t make the token.');
    }
    setBusy(false);
  };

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

  const copy = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      announce('Token copied');
    } catch {
      setError('Couldn’t copy. Select the token and copy it yourself.');
    }
  };
  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      announce(`${what} copied`);
    } catch {
      setError('Couldn’t copy. Select the text and copy it yourself.');
    }
  };
  // A token made just now goes into the instructions; otherwise a placeholder to replace.
  const secretForSetup = made?.secret ?? 'dmk_…';

  const now = Date.now();
  return (
    <section className="panel form-panel" aria-labelledby="tokens">
      <h2 id="tokens">Access tokens</h2>
      <p className="hint" style={{ margin: 0 }}>
        For scripts, home dashboards and e-ink frames. A token sees only your own decks.{' '}
        <a href="/api/docs">How to use the API</a>
      </p>

      {made && (
        <div className="notice token-made" role="status">
          <label className="lbl" htmlFor="new-token">
            {made.name}: copy it now, it won’t be shown again
          </label>
          <div className="url-row">
            <input
              className="field token-secret"
              id="new-token"
              readOnly
              value={made.secret}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button className="btn btn-quiet" type="button" onClick={() => void copy(made.secret)}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}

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

      {instance.mcp && (
        <div className="mcp-setup">
          <h3>Use with Claude</h3>
          <p className="hint" style={{ margin: 0 }}>
            Claude Code, Claude Desktop and other MCP clients can read your decks, and with a read
            and write token add and change moments.{' '}
            {made ? 'Your new token is filled in.' : 'Make a token, then replace dmk_… with it.'}
          </p>
          <span className="lbl">Claude Code: run in a terminal</span>
          <pre className="mcp-snippet" tabIndex={0} aria-label="Claude Code command">
            <code>{claudeCodeCommand(instance.baseUrl, secretForSetup)}</code>
          </pre>
          <div>
            <button
              className="btn btn-quiet"
              type="button"
              onClick={() =>
                void copyText(claudeCodeCommand(instance.baseUrl, secretForSetup), 'Command')
              }
            >
              Copy command
            </button>
          </div>
          <span className="lbl">
            Claude Desktop: add to claude_desktop_config.json (needs Node.js)
          </span>
          <pre className="mcp-snippet" tabIndex={0} aria-label="Claude Desktop settings">
            <code>{claudeDesktopConfig(instance.baseUrl, secretForSetup)}</code>
          </pre>
          <div>
            <button
              className="btn btn-quiet"
              type="button"
              onClick={() =>
                void copyText(claudeDesktopConfig(instance.baseUrl, secretForSetup), 'Settings')
              }
            >
              Copy settings
            </button>
          </div>
        </div>
      )}

      <form className="token-form" onSubmit={(e) => void create(e)}>
        <div className="cols">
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
              value={scope}
              onChange={(e) => setScope(e.target.value as TokenScope)}
            >
              {(Object.keys(SCOPES) as TokenScope[]).map((s) => (
                <option key={s} value={s}>
                  {SCOPES[s]}
                </option>
              ))}
            </select>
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
        </div>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            Make a token
          </button>
        </div>
      </form>
    </section>
  );
}
