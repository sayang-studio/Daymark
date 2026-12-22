// A PreToolUse hook for Bash: stops the few commands that can't be undone and that no task here
// needs an agent to run. Everything else passes untouched, so it costs nothing day to day.
// Exit 2 blocks the command and tells Claude why; the owner can still run it themselves.
import { readFileSync } from 'node:fs';

/** [pattern, why]; matched against the whole command, so pipes and `&&` chains are covered. */
export const RULES = [
  [
    /\bgit\s+push\b(?=.*(?:\s-f\b|--force\b|--force-with-lease\b|\s\+))(?=.*\b(?:main|master)\b)/,
    'force-pushing main rewrites published history',
  ],
  [
    /\bgit\s+push\b.*(?:--delete\s+|\s:)(?:main|master)\b/,
    'deleting the main branch on the remote',
  ],
  [/\bgit\s+branch\s+-D\s+(?:main|master)\b/, 'deleting the local main branch'],
  [
    /\brm\s+-[a-zA-Z]*(?:r[a-zA-Z]*f|f[a-zA-Z]*r)[a-zA-Z]*\s+(?:--\s+)?(?:\/|~|\$HOME|\.\.?)(?:\/?\*?)?(?:\s|$|;|&)/,
    'recursive delete of /, home, the parent or the whole folder',
  ],
  [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*\s+(?:\S+\s+)*\.git\/?(?:\s|$|;|&)/, 'deleting the git history'],
  [
    /\bwrangler\s+(?:delete|r2\s+bucket\s+delete|d1\s+delete|kv\s+namespace\s+delete|secret\s+delete)\b/,
    'deleting a live Worker, bucket, database or secret',
  ],
  [/\bwrangler\s+r2\s+object\s+delete\b/, 'deleting objects from the live bucket'],
  // Cloudflare's `cf` CLI reaches the whole account: any of its delete, purge or invalidate commands,
  // such as `cf workers delete`, `cf durable-objects … delete`, `cf r2 objects delete` or `cf cache
  // purge`, and the secrets' bulk-edit, which can drop them. Only where cf is the program run, so
  // `grep cf` or `pnpm add cf` pass.
  [
    /(?:^|[;&|(]\s*|\b(?:exec|npx|dlx|pnpm|yarn|bunx?|xargs|sudo|time|then|do|else)\s+|\/|=\S*\s+)(?:cf|cloudflare)(?:@\S*)?\s+(?:-\S+\s+)*(?:[a-z][\w-]*\s+){0,3}(?:delete|bulk-delete|bulk-edit|purge[\w-]*|invalidate[\w-]*)(?=\s|$|[;&|)])/,
    'deleting or purging something live in the Cloudflare account',
  ],
  [/\bgh\s+repo\s+(?:delete|archive)\b/, 'deleting or archiving a repository'],
  [/\bgh\s+repo\s+edit\b.*--visibility\b/, 'changing a repository’s visibility'],
  [/\bgh\s+secret\s+(?:delete|remove)\b/, 'deleting a repository secret'],
  [
    /\b(?:sqlite3|d1\s+execute|psql)\b.*\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE)\b/i,
    'dropping data outside a migration',
  ],
];

export function blocked(command) {
  for (const [re, why] of RULES) if (re.test(command)) return why;
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let command = '';
  try {
    command = JSON.parse(readFileSync(0, 'utf8')).tool_input?.command ?? '';
  } catch {
    process.exit(0);
  }
  const why = blocked(command);
  if (why) {
    console.error(
      `Blocked by .claude/hooks/guard.mjs: ${why}. If it is really needed, ask the owner to run it.`,
    );
    process.exit(2);
  }
}
