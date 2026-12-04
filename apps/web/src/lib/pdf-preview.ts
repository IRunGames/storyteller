/** How wide a PDF's first page is drawn: enough for the resources menu and a card's frame. */
export const PDF_PREVIEW_WIDTH = 480;

/**
 * A picture of a PDF's first page, as a WebP, for the resources menu and the
 * attachment card to show what the file is without anyone downloading it.
 * Drawn in the uploader's browser from the file in hand, before or beside its
 * upload, with pdf.js.
 *
 * pdf.js is loaded only when a PDF is uploaded. Its worker module is imported
 * rather than started as a Worker: importing it sets globalThis.pdfjsWorker,
 * which pdf.js then runs on the page itself, so no bundler has to be taught
 * to serve the worker file. One page drawn once is quick enough there.
 *
 * Throws when the file cannot be read as a PDF or the page cannot be drawn;
 * the caller uploads the file without a preview then.
 */
export async function renderPdfFirstPage(file: Blob): Promise<Blob> {
  await import("pdfjs-dist/build/pdf.worker.min.mjs");
  const pdfjs = await import("pdfjs-dist");

  // The loading task is what releases the document, and its worker, after.
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    const page = await pdf.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: PDF_PREVIEW_WIDTH / natural.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("The page could not be drawn."))),
        "image/webp",
        0.85,
      ),
    );
  } finally {
    await task.destroy();
  }
}
