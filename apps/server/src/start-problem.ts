// What the Worker answers when it can't start (docs/self-hosting.md#cloudflare): Node prints the
// reason in the terminal, but Cloudflare's own error page says nothing about it.

/** A configuration `loadConfig` refused; its message names the variables and never their values. */
export class ConfigProblem extends Error {}

/** Runs `load`, marking what it throws as a problem with the configuration. */
export function checkedConfig<T>(load: () => T): T {
  try {
    return load();
  } catch (error) {
    throw new ConfigProblem(error instanceof Error ? error.message : String(error));
  }
}

/** A plain page saying why; anything but the configuration is only for the log. */
export function startProblem(error: unknown): Response {
  const why =
    error instanceof ConfigProblem
      ? error.message
      : 'Daymark can’t start. The Worker’s log says why.';
  return new Response(`${why}\n`, {
    status: 500,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}
