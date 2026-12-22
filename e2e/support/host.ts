// Another website for tests that frame Daymark: a page on a second local server.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Page } from '@playwright/test';

/**
 * Another website: a plain page served from a second local server, so it is another origin than
 * Daymark's. (A page Playwright answers itself counts as public, and browsers keep public pages
 * from framing a private address like the test server's.)
 */
export async function hostPage(page: Page, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Our wedding</title></head><body><h1>Our wedding</h1>${body}</body></html>`;
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  page.context().on('close', () => server.close());
  await page.goto(`http://127.0.0.1:${String(port)}/`);
}
