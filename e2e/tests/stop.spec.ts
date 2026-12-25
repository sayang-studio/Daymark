// Stopping the server, as `docker stop` does.
import { once } from 'node:events';
import { connect } from 'node:net';

import { expect, test } from '@playwright/test';

import { startDaymark } from '../support/server';

test('the server stops while a browser holds a connection it never used', async ({
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'No page is opened: once is enough.');
  const daymark = await startDaymark();
  const { hostname, port } = new URL(daymark.url);
  const unused = connect(Number(port), hostname);
  unused.on('error', () => undefined);
  try {
    await once(unused, 'connect');
    const started = Date.now();
    await daymark.stop();
    // Docker kills a container that hasn't stopped after ten seconds.
    expect(Date.now() - started).toBeLessThan(9_000);
  } finally {
    unused.destroy();
  }
});
