// `node scripts/smoke.mts <base-url>`: is a deployed Daymark really up? Run after every deploy.
// Checks what a broken build or a bad release breaks first: health (database and storage), the
// landing page, the privacy page, the management app and one of its assets, robots.txt and the
// instance API. Retries for a minute, as a new Worker version takes a few seconds to reach every
// location. Exit 0 when all pass, 1 otherwise.
const base = new URL(process.argv[2] ?? process.env.DAYMARK_BASE_URL ?? '');
const deadline = Date.now() + Number(process.env.SMOKE_SECONDS ?? 60) * 1000;

type Check = { name: string; path: string; ok: (res: Response, body: string) => string | null };
const html = (needle: string) => (res: Response, body: string) =>
  res.status !== 200 ? `status ${res.status}` : body.includes(needle) ? null : `no "${needle}"`;

const checks: Check[] = [
  {
    name: 'health',
    path: '/api/health',
    ok: (res, body) => {
      if (res.status !== 200) return `status ${res.status}: ${body.slice(0, 120)}`;
      const h = JSON.parse(body) as { status: string };
      return h.status === 'ok' ? null : `status "${h.status}": ${body}`;
    },
  },
  { name: 'landing page', path: '/', ok: html('Daymark') },
  { name: 'privacy page', path: '/privacy', ok: html('Daymark') },
  { name: 'management app', path: '/app/', ok: html('<script') },
  { name: 'robots.txt', path: '/robots.txt', ok: html('User-agent') },
  {
    name: 'instance API',
    path: '/api/instance',
    ok: (res, body) =>
      res.status !== 200 ? `status ${res.status}` : 'mode' in JSON.parse(body) ? null : 'no mode',
  },
];

async function once(): Promise<string[]> {
  const failures: string[] = [];
  for (const c of checks) {
    try {
      const res = await fetch(new URL(c.path, base), { redirect: 'manual' });
      const body = await res.text();
      const why = c.ok(res, body);
      if (why) failures.push(`${c.name} (${c.path}): ${why}`);
      // The app shell must point at assets that exist, or a half-uploaded build shows a blank page.
      if (c.path === '/app/' && !why) {
        const asset = /(?:src|href)="(\/[^"]+\.(?:js|css))"/.exec(body)?.[1];
        const a = asset ? await fetch(new URL(asset, base)) : null;
        if (!a || a.status !== 200)
          failures.push(`app asset ${asset ?? '(none found)'}: ${a?.status ?? 'missing'}`);
      }
    } catch (e) {
      failures.push(`${c.name} (${c.path}): ${(e as Error).message}`);
    }
  }
  return failures;
}

let failures = await once();
while (failures.length > 0 && Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 5000));
  failures = await once();
}
if (failures.length > 0) {
  console.error(`✗ ${base.origin} failed ${failures.length} of ${checks.length} checks:`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ ${base.origin}: ${checks.map((c) => c.name).join(', ')}`);
