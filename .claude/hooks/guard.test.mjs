// `node --test .claude/hooks/`: the guard blocks what it should and nothing of daily work.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { blocked } from './guard.mjs';

test('blocks what cannot be undone', () => {
  for (const c of [
    'git push --force origin main',
    'git push -f origin master',
    'git push origin +main',
    'git push --force-with-lease origin main',
    'git push origin --delete main',
    'git push origin :main',
    'git branch -D main',
    'rm -rf /',
    'rm -rf ~',
    'rm -rf $HOME/',
    'cd x && rm -rf ..',
    'rm -fr .',
    'rm -rf .git',
    'npx wrangler delete',
    'npx wrangler r2 bucket delete daymark',
    'npx wrangler secret delete BETTER_AUTH_SECRET',
    'npx cf workers delete daymark',
    'cf r2 objects delete daymark-media/uploads/x.webp',
    'pnpm exec cf durable-objects namespaces delete 243be8b5',
    'CF_SEND_TELEMETRY=false cf cache purge --everything',
    'cf zones cache invalidate',
    'node_modules/.bin/cf workers secrets bulk-edit',
    'cf workers scripts secrets delete DAYMARK_SECRET',
    'gh repo delete sayang-studio/Daymark --yes',
    'gh repo edit --visibility public',
    'sqlite3 data.db "DROP TABLE decks"',
  ])
    assert.ok(blocked(c), c);
});

test('lets daily work through', () => {
  for (const c of [
    'git push -u origin m47/after',
    'git push origin release-safety',
    'git push --force origin m47/after',
    'git branch -D m47/old',
    'rm -rf dist',
    'rm -rf node_modules apps/admin/dist',
    'rm -rf /private/tmp/claude-501/s/x/scratch',
    'rm -rf ./coverage',
    'npx wrangler deploy --var DAYMARK_BASE_URL:https://daymark.fobr.dk',
    'npx wrangler rollback',
    'pnpm --filter @daymark/server run deploy:worker',
    'CF_SEND_TELEMETRY=false cf deploy --prebuilt --no-provision',
    'cf durable-objects namespaces list',
    'pnpm --filter @daymark/server add -D cf@^1.1.0',
    'grep -rn "cf delete" docs',
    'npx wrangler secret put DAYMARK_UNSPLASH_KEY',
    'gh pr merge 108 --merge --delete-branch',
    'gh repo view',
    'git reset --hard origin/main',
    'grep -rn "drop table" packages/db',
  ])
    assert.equal(blocked(c), null, c);
});
