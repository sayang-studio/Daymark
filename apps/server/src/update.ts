// The admin's update notice (M22): asks GitHub for Daymark's release tags, at most once a day and
// only while an admin has the check switched on. Nothing about this instance is sent.

/** Daymark's public tags; a release is a tag such as `v1.2.0`. */
export const TAGS_URL = 'https://api.github.com/repos/sayang-studio/Daymark/tags?per_page=100';
export const RELEASES_PAGE = 'https://github.com/sayang-studio/Daymark/tags';
const DAY = 86_400_000;

export type UpdateStatus = {
  enabled: boolean;
  /** The running release, `null` for a build from source. */
  current: string | null;
  /** The newest release, `null` when it isn't known (off, or GitHub didn't answer). */
  latest: string | null;
  /** Whether `latest` is newer than `current`. */
  newer: boolean;
  checkedAt: string | null;
  /** Where to read about the releases. */
  url: string;
  /** Set when the last check failed. */
  error?: string;
};

type Version = [number, number, number];

/** `v1.2.3` or `1.2.3`; pre-releases and anything else are `null`. */
export function parseVersion(tag: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The newest release among GitHub's tags. */
export function newestRelease(tags: readonly string[]): string | null {
  let best: { tag: string; v: Version } | null = null;
  for (const tag of tags) {
    const v = parseVersion(tag);
    if (v && (!best || compare(v, best.v) > 0)) best = { tag, v };
  }
  return best?.tag ?? null;
}

export function updateChecker({
  current,
  fetcher = fetch,
  now = () => Date.now(),
}: {
  current: string | undefined;
  fetcher?: typeof fetch;
  now?: () => number;
}) {
  let last: { at: number; latest: string | null; error?: string } | null = null;
  let pending: Promise<void> | null = null;

  const check = async () => {
    const at = now();
    try {
      const res = await fetcher(TAGS_URL, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Daymark' },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`GitHub answered ${String(res.status)}`);
      const tags = (await res.json()) as { name?: unknown }[];
      const names = tags.flatMap((t) => (typeof t.name === 'string' ? [t.name] : []));
      last = { at, latest: newestRelease(names) };
    } catch (error) {
      // A failed check counts too, so GitHub is still asked at most once a day.
      last = {
        at,
        latest: last?.latest ?? null,
        error: error instanceof Error ? error.message : 'The check failed',
      };
    }
  };

  /** What the settings screen shows; asks GitHub only when on and the last check is a day old. */
  return async (enabled: boolean): Promise<UpdateStatus> => {
    const running = current && parseVersion(current) ? current : null;
    if (enabled && (!last || now() - last.at >= DAY)) {
      pending ??= check().finally(() => (pending = null));
      await pending;
    }
    const known = enabled ? last : null;
    const latest = known?.latest ?? null;
    const a = running ? parseVersion(running) : null;
    const b = latest ? parseVersion(latest) : null;
    return {
      enabled,
      current: running,
      latest,
      newer: !!a && !!b && compare(b, a) > 0,
      checkedAt: known ? new Date(known.at).toISOString() : null,
      url: RELEASES_PAGE,
      ...(known?.error ? { error: known.error } : {}),
    };
  };
}
