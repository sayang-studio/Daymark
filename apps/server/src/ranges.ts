/**
 * Answers a byte-range request from a whole file. Cloudflare's static assets ignore `Range`, and
 * Safari plays a video only from 206 answers, so the Worker serves the landing page's video
 * through this. One range per request; anything else gets the whole file.
 */
export async function withRange(
  res: Response,
  range: string | null,
  method = 'GET',
): Promise<Response> {
  const headers = new Headers(res.headers);
  headers.set('Accept-Ranges', 'bytes');
  if (!res.ok || !range || method === 'HEAD') {
    return new Response(res.body, { status: res.status, headers });
  }
  const body = new Uint8Array(await res.arrayBuffer());
  const size = body.length;
  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m || (m[1] === '' && m[2] === '')) return new Response(body, { status: 200, headers });
  const [start, end] =
    m[1] === ''
      ? [Math.max(0, size - Number(m[2])), size - 1]
      : [Number(m[1]), m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)];
  if (start >= size || start > end) {
    headers.set('Content-Range', `bytes */${String(size)}`);
    headers.delete('Content-Length');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${String(start)}-${String(end)}/${String(size)}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}
