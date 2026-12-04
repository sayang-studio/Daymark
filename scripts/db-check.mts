// Fails when packages/db/src/schema.ts has changed without a migration: drizzle-kit only adds
// files when the schema and the last snapshot differ, so any new file means one is missing.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = join('packages', 'db', 'drizzle');
const list = () => new Set(readdirSync(folder, { recursive: true, encoding: 'utf8' }));

const journal = join(folder, 'meta', '_journal.json');
const before = list();
const journalBefore = readFileSync(journal, 'utf8');
execFileSync('pnpm', ['--filter', '@daymark/db', 'exec', 'drizzle-kit', 'generate'], {
  stdio: 'ignore',
});
const added = [...list()].filter((f) => !before.has(f));
if (added.length > 0) {
  for (const f of added) rmSync(join(folder, f), { force: true });
  writeFileSync(journal, journalBefore);
  console.error(
    'The database schema changed without a migration. Run `pnpm --filter @daymark/db generate`.',
  );
  process.exit(1);
}
console.log('Every schema change has its migration.');
