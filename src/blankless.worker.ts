import { withTimeout } from './net';
// Off-main-thread flood-fill worker for `blankless://` historic aerial imagery tiles.
// Removes white border pixels that touch the tile edge while keeping interior snow/roofs intact.

const BLANK_TILE_BYTES = 1200; // an all-white JPEG tile
const WHITE = 244;

export interface BlanklessRequest {
  type: 'tile' | 'abort';
  id: number;
  url?: string;
}

export interface BlanklessResponse {
  id: number;
  ok: boolean;
  bitmap?: ImageBitmap;
  error?: string;
  aborted?: boolean;
}

const controllers = new Map<number, AbortController>();

self.onmessage = async (event: MessageEvent<BlanklessRequest>) => {
  const msg = event.data;
  if (msg.type === 'abort') {
    const ctrl = controllers.get(msg.id);
    if (ctrl) {
      ctrl.abort();
      controllers.delete(msg.id);
    }
    return;
  }

  const ctrl = new AbortController();
  controllers.set(msg.id, ctrl);
  try {
    const response = await fetch(msg.url!, { signal: withTimeout(ctrl.signal, 15000) });
    if (!response.ok) throw new Error(`Tile ${response.status}`);
    const blob = await response.blob();
    if (ctrl.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });

    if (blob.size < BLANK_TILE_BYTES) {
      const empty = await createImageBitmap(new ImageData(1, 1));
      (self as unknown as Worker).postMessage({ id: msg.id, ok: true, bitmap: empty } satisfies BlanklessResponse, [empty]);
      return;
    }

    const bitmap = await createImageBitmap(blob);
    if (ctrl.signal.aborted) {
      bitmap.close();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    }
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, width, height);
    const px = image.data;
    const isWhite = (i: number) => px[i * 4 + 3] !== 0 && px[i * 4] >= WHITE && px[i * 4 + 1] >= WHITE && px[i * 4 + 2] >= WHITE;

    const stack = new Int32Array(width * height);
    let sp = 0;
    const visit = (i: number) => {
      if (isWhite(i)) {
        px[i * 4 + 3] = 0;
        stack[sp++] = i;
      }
    };
    for (let x = 0; x < width; x++) {
      visit(x);
      visit((height - 1) * width + x);
    }
    for (let y = 0; y < height; y++) {
      visit(y * width);
      visit(y * width + width - 1);
    }

    if (sp === 0) {
      // Fully covered: transfer the original decoded bitmap directly (no double-decode).
      (self as unknown as Worker).postMessage({ id: msg.id, ok: true, bitmap } satisfies BlanklessResponse, [bitmap]);
      return;
    }
    bitmap.close();
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % width;
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (i >= width) visit(i - width);
      if (i < (height - 1) * width) visit(i + width);
    }
    const result = await createImageBitmap(image);
    (self as unknown as Worker).postMessage({ id: msg.id, ok: true, bitmap: result } satisfies BlanklessResponse, [result]);
  } catch (err) {
    const aborted = (err as Error)?.name === 'AbortError';
    (self as unknown as Worker).postMessage({ id: msg.id, ok: false, aborted, error: (err as Error)?.message } satisfies BlanklessResponse);
  } finally {
    controllers.delete(msg.id);
  }
};
