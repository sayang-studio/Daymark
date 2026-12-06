// Webhook calls and calendar links on Node (M29, M39): resolve the name, refuse an address on a
// local network when asked to, and connect to the very address that was checked, so a name can't
// resolve to a public address for the check and a private one for the call (DNS rebinding).

import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { Readable } from 'node:stream';

import { LocalAddressError, localAddress, type Fetcher } from './webhooks';

export type AddressLookup = (host: string) => Promise<{ address: string; family: number }[]>;

const systemLookup: AddressLookup = (host) => dnsLookup(host, { all: true });

/** A fetcher for webhook calls, with `lookup` standing in for the system's resolver in tests. */
export function pinnedFetcher(lookup: AddressLookup = systemLookup): Fetcher {
  return async (request, options) => {
    const url = new URL(request.url);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const family = isIP(host);
    const addresses = family ? [{ address: host, family }] : await lookup(host);
    const chosen = addresses[0];
    if (!chosen) throw new Error(`No address for ${host}`);
    if (options?.publicOnly && addresses.some((a) => localAddress(a.address))) {
      throw new LocalAddressError();
    }
    const pinned: LookupFunction = (_host, opts, callback) => {
      if (opts.all) callback(null, [chosen]);
      else callback(null, chosen.address, chosen.family);
    };
    const body = Buffer.from(await request.arrayBuffer());
    const headers = Object.fromEntries(request.headers);
    headers['content-length'] = String(body.length);
    return new Promise<Response>((resolve, reject) => {
      const req = (url.protocol === 'https:' ? https : http).request(
        url,
        { method: request.method, headers, lookup: pinned, signal: request.signal },
        (res) => {
          // A redirect isn't followed: the caller checks where it points first (M39). A webhook
          // cancels the body; an import reads it, up to its own limit.
          const status = res.statusCode ?? 502;
          const ok = status >= 200 && status <= 599;
          const headers = new Headers();
          for (const name of ['location', 'content-type', 'content-length']) {
            const value = res.headers[name];
            if (typeof value === 'string') headers.set(name, value);
          }
          const bodyless =
            !ok || status === 204 || status === 205 || status === 304 || request.method === 'HEAD';
          if (bodyless) res.resume();
          resolve(
            new Response(bodyless ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
              status: ok ? status : 502,
              headers,
            }),
          );
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  };
}
