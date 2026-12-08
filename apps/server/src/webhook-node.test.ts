// Tests for calling webhooks on Node.
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pinnedFetcher, type AddressLookup } from './webhook-node';
import { LocalAddressError, deliver, localAddress, webhookPayload } from './webhooks';

const deck = { id: 'd1', name: 'Lisbon', slug: null } as Parameters<typeof webhookPayload>[0];
const ping = () => webhookPayload(deck, null, new URL('http://localhost:3000'), 0);
const resolvesTo =
  (...ips: string[]): AddressLookup =>
  () =>
    Promise.resolve(ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

describe('webhook calls on Node', () => {
  let port = 0;
  let received: IncomingMessage[] = [];
  let close: () => void = () => undefined;
  beforeEach(async () => {
    received = [];
    const server = createServer((req, res) => {
      received.push(req);
      req.resume();
      req.on('end', () => {
        // A calendar link (M39) reads the answer and sees a redirect without following it.
        if (req.url === '/calendar.ics')
          res.writeHead(200, { 'content-type': 'text/calendar' }).end('BEGIN:VCALENDAR');
        else if (req.url === '/moved') res.writeHead(302, { location: 'http://10.0.0.5/' }).end();
        else res.writeHead(204).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
    close = () => {
      server.close();
    };
  });
  afterEach(() => close());

  it('refuse a public name that resolves to a local address for an owner who isn’t an admin', async () => {
    const fetcher = pinnedFetcher(resolvesTo('127.0.0.1'));
    const url = `http://hooks.example.com:${String(port)}/x`;
    await expect(
      fetcher(new Request(url, { method: 'POST', body: '{}' }), { publicOnly: true }),
    ).rejects.toBeInstanceOf(LocalAddressError);
    expect(await deliver(fetcher, url, 'whsec_x', ping(), 0, true)).toEqual({
      status: null,
      error: 'Only an admin can send webhooks to a local network address',
    });
    expect(received).toHaveLength(0);
  });

  it('refuse a name when any of its addresses is local', async () => {
    const fetcher = pinnedFetcher(resolvesTo('203.0.113.7', '10.0.0.5'));
    await expect(
      fetcher(new Request('http://hooks.example.com/x', { method: 'POST' }), { publicOnly: true }),
    ).rejects.toBeInstanceOf(LocalAddressError);
  });

  it('let an admin reach it, connecting to the address it checked and naming the host', async () => {
    const fetcher = pinnedFetcher(resolvesTo('127.0.0.1'));
    const url = `http://hooks.example.com:${String(port)}/x`;
    expect(await deliver(fetcher, url, 'whsec_x', ping(), 0, false)).toEqual({
      status: 204,
      error: null,
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.headers.host).toBe(`hooks.example.com:${String(port)}`);
    expect(received[0]?.headers['daymark-signature']).toMatch(/^t=0,v1=[0-9a-f]{64}$/);
  });

  it('let anyone reach a name that resolves to a public address', async () => {
    const fetcher = pinnedFetcher(resolvesTo('203.0.113.7'));
    // The check passes and it goes on to connect; nothing answers there, so stop it at once.
    const request = new Request('http://hooks.example.com/x', {
      method: 'POST',
      signal: AbortSignal.timeout(50),
    });
    const error: unknown = await fetcher(request, { publicOnly: true }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(LocalAddressError);
  });

  it('hand back the answer’s body and a redirect’s location, without following it', async () => {
    const fetcher = pinnedFetcher(resolvesTo('127.0.0.1'));
    const base = `http://calendar.example.com:${String(port)}`;
    const res = await fetcher(new Request(`${base}/calendar.ics`));
    expect(res.headers.get('content-type')).toBe('text/calendar');
    expect(await res.text()).toBe('BEGIN:VCALENDAR');
    const moved = await fetcher(new Request(`${base}/moved`, { redirect: 'manual' }));
    expect(moved.status).toBe(302);
    expect(moved.headers.get('location')).toBe('http://10.0.0.5/');
    expect(received.map((r) => r.url)).toEqual(['/calendar.ics', '/moved']);
  });

  it('tell local addresses from public ones', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '169.254.169.254',
      '192.168.1.1',
      '::1',
      '::',
      'fd00::1',
      'fe80::1',
      '::ffff:7f00:1',
      '::ffff:127.0.0.1',
      '64:ff9b::a00:1',
      // 6to4 and Teredo around a private v4 address (M39): 192.168.1.1, 10.0.0.1, and a
      // client 192.168.0.1 behind a public Teredo server.
      '2002:c0a8:101::1',
      '2001:0:a00:1::1',
      '2001:0:cb00:7107::3f57:fffe',
      'not:an:address::x',
    ]) {
      expect(localAddress(ip), ip).toBe(true);
    }
    for (const ip of [
      '203.0.113.7',
      '8.8.8.8',
      '2001:db8::1',
      '2606:4700::1111',
      // Around public v4 addresses: 8.8.8.8 by 6to4, a Teredo client 8.8.8.8 via 203.0.113.7.
      '2002:808:808::1',
      '2001:0:cb00:7107::f7f7:f7f7',
    ]) {
      expect(localAddress(ip), ip).toBe(false);
    }
  });
});
