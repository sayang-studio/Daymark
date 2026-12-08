# @daymark/storage

Where Daymark's images and videos live and how they are sized: object stores (a folder in the data
directory, an S3-compatible bucket over signed `fetch`, or a Cloudflare R2 binding), and the
pictures the server draws (share cards, backdrops, icons, e-ink images and print PDFs).

The database stores only object keys; the server serves the files at `/media/<key>` from whichever
store is configured.

## Public surface

- `@daymark/storage`: the `ObjectStore` interface and its stores (`folderStore`, `s3Store`, `r2Store`),
  image sizes, cards, backdrops, icons, e-ink PNGs and PDFs, from `src/index.ts`. No native
  modules, so it runs on Workers too.
- `@daymark/storage/sharp`: resizing uploads with `sharp` on Node (`src/sharp.ts`).
- `@daymark/storage/ffmpeg`: video sizes and posters with `ffmpeg` on Node (`src/ffmpeg.ts`).

## Testing

```sh
pnpm --filter @daymark/storage test    # Vitest
pnpm --filter @daymark/storage check   # tsc
```
