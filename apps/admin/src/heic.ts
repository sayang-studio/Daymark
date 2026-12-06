// iPhone photos (M6): the server's sharp has no HEIC decoder, so a HEIC still is turned into a
// JPEG in the browser first, where the browser can decode it (Safari can); else a plain answer.

export const HEIC_ADVICE =
  'This iPhone photo is in HEIC, which this browser can’t convert. Open it on the iPhone and share it as JPEG, or set Settings › Camera › Formats to Most Compatible.';

/** Whether a picked file is a HEIC or HEIF still, by its type or, when that is empty, its name. */
export function isHeic(file: File): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** Draws a still into a JPEG; injectable so tests run without a canvas. */
export type JpegEncoder = (file: File) => Promise<Blob>;

const canvasJpeg: JpegEncoder = async (file) => {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('no JPEG'))),
      'image/jpeg',
      0.9,
    ),
  );
};

/** The file to upload: a HEIC still becomes `name.jpg`; anything else goes as it is. */
export async function uploadable(file: File, encode: JpegEncoder = canvasJpeg): Promise<File> {
  if (!isHeic(file)) return file;
  let jpeg: Blob;
  try {
    jpeg = await encode(file);
  } catch {
    throw new Error(HEIC_ADVICE);
  }
  return new File([jpeg], file.name.replace(/\.[^.]*$/, '') + '.jpg', {
    type: 'image/jpeg',
    lastModified: file.lastModified,
  });
}
