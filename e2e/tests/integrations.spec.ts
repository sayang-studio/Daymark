// M29 API and integrations: tokens made in the account screen and used from outside, the v1
// endpoints, a deck's webhook with a real local receiver, and photo search with the providers
// faked in the browser (the server's own calls to them are covered by Vitest).
import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';

import type { Page } from '@playwright/test';
import sharp from 'sharp';

import { expectNoSeriousA11yIssues } from '../support/axe';
import { expect, test, unique } from '../support/fixtures';

// Firefox's page crashes inside axe on the account screen and in deck settings opened from the
// editor (the account screen's older panels too); milestone M29's Later has the follow-up.
const axeUnlessFirefox = async (page: Page, browserName: string) => {
  if (browserName !== 'firefox') await expectNoSeriousA11yIssues(page);
};

test('a token made in the account screen reads decks from a script, then stops when revoked', async ({
  page,
  owner,
  playwright,
  daymark,
  browserName,
}) => {
  const name = unique('Kitchen frame');
  const deck = await owner.createDeck({
    name: unique('Lisbon'),
    moments: [{ headline: 'Fado night', localDateTime: '2031-02-21T19:00' }],
  });

  await page.goto('/app/account');
  const panel = page.getByRole('region', { name: 'Access tokens' });
  await panel.getByRole('button', { name: 'Make a token' }).click();
  const making = page.getByRole('dialog', { name: 'Make a token' });
  await making.getByLabel('Name').fill(name);
  await making.getByLabel('Access').selectOption({ label: 'Read only' });
  await making.getByLabel('Runs out after').selectOption({ label: '30 days' });
  await making.getByRole('button', { name: 'Make a token' }).click();
  const made = page.getByRole('dialog', { name: 'Copy your token' });
  const secret = made.getByLabel(name);
  await expect(secret).toHaveValue(/^dmk_/);
  const token = await secret.inputValue();
  await axeUnlessFirefox(page, browserName);
  // Shown once, so a click beside the dialog doesn't throw it away.
  await page.mouse.click(5, 5);
  await expect(secret).toBeVisible();
  await made.getByRole('button', { name: 'Done' }).click();
  await expect(made).toHaveCount(0);
  const row = panel.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('Read only');
  await expect(row).toContainText('Never used');
  await axeUnlessFirefox(page, browserName);

  // A script: no cookie, only the token.
  const script = await playwright.request.newContext({
    baseURL: daymark.url,
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const next = await script.get(`/api/v1/next?deck=${deck.id}`);
  expect(next.status()).toBe(200);
  expect(await next.json()).toMatchObject({ next: { headline: 'Fado night' } });
  expect((await script.get('/api/decks')).status()).toBe(200);
  expect((await script.post('/api/decks', { data: { name: 'Nope' } })).status()).toBe(403);

  await page.reload();
  await expect(row).toContainText('Last used');
  await row.getByRole('button', { name: `Revoke ${name}` }).click();
  await expect(row).toHaveCount(0);
  expect((await script.get('/api/decks')).status()).toBe(401);
  await script.dispose();
});

test('a deck shared by link answers what is next as JSON, text and an e-ink picture', async ({
  owner,
  request,
}) => {
  const deck = await owner.createDeck({
    name: unique('Summer'),
    access: 'link',
    moments: [{ headline: 'Lake house', localDateTime: '2031-06-01T12:00' }],
  });
  const json = await request.get(`/api/v1/next?deck=${deck.id}`);
  expect(await json.json()).toMatchObject({
    deck: { id: deck.id },
    next: { headline: 'Lake house', at: '2031-06-01T12:00:00.000Z', timeZone: 'UTC' },
  });
  const text = await (await request.get(`/api/v1/next.txt?deck=${deck.id}`)).text();
  expect(text.split('\n')[0]).toBe('Lake house');
  const png = await request.get(`/api/v1/next.png?deck=${deck.id}&width=400&height=300`);
  expect(png.headers()['content-type']).toBe('image/png');
  expect(await sharp(await png.body()).metadata()).toMatchObject({ width: 400, height: 300 });
  // A private deck answers nobody but its owner.
  const hidden = await owner.createDeck({ name: unique('Private') });
  expect((await request.get(`/api/v1/next?deck=${hidden.id}`)).status()).toBe(404);
});

test('the API is described at /api/docs and as OpenAPI', async ({ page, request }) => {
  await page.goto('/api/docs');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Count down');
  await expect(page.getByRole('heading', { name: 'Webhooks', exact: true })).toBeVisible();
  await expectNoSeriousA11yIssues(page);
  const doc = (await (await request.get('/api/openapi.json')).json()) as { openapi: string };
  expect(doc.openapi).toBe('3.1.0');
});

test('a deck’s webhook is set in deck settings and sends a signed test call', async ({
  page,
  owner,
  browserName,
}) => {
  const received: { headers: IncomingHttpHeaders; body: string }[] = [];
  const receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  const address = receiver.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const deck = await owner.createDeck({ name: unique('Reunion') });
    await page.addInitScript(() => localStorage.setItem('daymark.editor-tips', 'seen'));
    await page.goto(`/app/decks/${deck.id}`);
    await page.getByRole('button', { name: 'Deck settings' }).click();
    const dialog = page.getByRole('dialog', { name: 'Deck settings' });
    // The owner is this server's admin, so a webhook on the local network is allowed.
    await dialog.getByLabel('Webhook address').fill(`http://127.0.0.1:${String(port)}/hook`);
    await dialog.getByRole('button', { name: 'Set' }).click();
    const secret = dialog.getByLabel(/Signing secret/);
    await expect(secret).toHaveValue(/^whsec_/);
    await dialog.getByRole('button', { name: 'Send a test' }).click();
    await expect(dialog.getByText(/answered 204/)).toBeVisible();
    await axeUnlessFirefox(page, browserName);

    expect(received).toHaveLength(1);
    const call = received[0];
    if (!call) throw new Error('No call');
    expect(JSON.parse(call.body)).toMatchObject({ type: 'ping', deck: { id: deck.id } });
    const header = String(call.headers['daymark-signature']);
    const t = /t=(\d+)/.exec(header)?.[1] ?? '';
    const mac = createHmac('sha256', await secret.inputValue())
      .update(`${t}.${call.body}`)
      .digest('hex');
    expect(header).toBe(`t=${t},v1=${mac}`);

    await dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(secret).toHaveCount(0);
  } finally {
    receiver.close();
  }
});

test('photographs found through a provider go on the moment with the photographer’s credit', async ({
  page,
  owner,
}) => {
  const photo = await sharp({
    create: { width: 64, height: 48, channels: 3, background: '#7a8fa6' },
  })
    .jpeg()
    .toBuffer();
  // No real keys: the server says a provider is on, and the search answers from here.
  await page.route('**/api/instance', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), photos: ['unsplash'] } });
  });
  await page.route('**/api/photos/search?**', (route) =>
    route.fulfill({
      json: {
        page: 1,
        pages: 1,
        results: [
          {
            id: 'tram1',
            provider: 'unsplash',
            thumb: 'https://images.example.test/tram-small.jpg',
            url: 'https://images.example.test/tram.jpg',
            width: 64,
            height: 48,
            alt: 'A yellow tram on a hill',
            credit: {
              provider: 'unsplash',
              name: 'Rita Moura',
              url: 'https://unsplash.com/@ritamoura?utm_source=daymark&utm_medium=referral',
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/photos/unsplash/*/download', (route) => route.fulfill({ status: 204 }));
  await page.route('https://images.example.test/**', (route) =>
    route.fulfill({ body: photo, contentType: 'image/jpeg' }),
  );

  const deck = await owner.createDeck({
    name: unique('Lisbon'),
    access: 'link',
    moments: [{ headline: 'Tram 28', localDateTime: '2031-05-01T10:00' }],
  });
  await page.addInitScript(() => localStorage.setItem('daymark.editor-tips', 'seen'));
  await page.goto(`/app/decks/${deck.id}`);
  await page.getByRole('button', { name: 'Search photographs' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search photographs' });
  await dialog.getByRole('searchbox', { name: 'Search Unsplash' }).fill('tram');
  await dialog.getByRole('button', { name: 'Search' }).click();
  await dialog.getByRole('button', { name: 'A yellow tram on a hill, by Rita Moura' }).click();
  await expectNoSeriousA11yIssues(page);
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Photograph 1: A yellow tram/ })).toBeVisible();

  await expect
    .poll(async () => {
      const saved = (await owner.deck(deck.id)) as unknown as {
        events: { images: { credit?: { name: string } }[] }[];
      };
      return saved.events[0]?.images[0]?.credit?.name;
    })
    .toBe('Rita Moura');

  await page.goto(`/d/${deck.id}`);
  // The credit names the provider on the photo; the ⓘ opens the photographer's (M29).
  const credit = page.locator('.dm-moment.is-active .dm-credit');
  await credit.locator('summary').click();
  await expect(credit).toContainText('Photo by Rita Moura on Unsplash');
  await expect(credit.getByRole('link', { name: 'Rita Moura' })).toHaveAttribute(
    'href',
    /unsplash\.com\/@ritamoura/,
  );
});
