// The drawing page of a cross-section plate (a PDF), drawn to a canvas with pdf.js. pdf.js is
// loaded only when a section is first placed in 3D.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const MAX_SIDE = 8192; // px: within every graphics card's largest texture
const WANTED = 2; // px per printed point

export interface Plate {
  canvas: HTMLCanvasElement;
  /** Px per printed point (1/72 inch). */
  pxPerPoint: number;
}

export async function renderPlate(url: string): Promise<Plate> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const loading = pdfjs.getDocument({ url });
  const document_ = await loading.promise;
  try {
    // The first page is a cover sheet with the section's details; the drawing follows it.
    const page = await document_.getPage(Math.min(2, document_.numPages));
    const size = page.getViewport({ scale: 1 });
    const pxPerPoint = Math.min(WANTED, MAX_SIDE / size.width, MAX_SIDE / size.height);
    const viewport = page.getViewport({ scale: pxPerPoint });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    // Create the context first: willReadFrequently only applies to the first getContext call,
    // and pdf.js (v6: pass the canvas, not the context) then draws into this one.
    canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvas, viewport, background: '#fff' }).promise;
    return { canvas, pxPerPoint };
  } finally {
    void loading.destroy(); // pdf.js v6: the loading task frees the document and its worker
  }
}
