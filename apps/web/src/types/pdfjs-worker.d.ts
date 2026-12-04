// pdf.js ships no types for its worker module. lib/pdf-preview.ts imports it
// only for what it does on import: it sets globalThis.pdfjsWorker, which
// pdf.js then runs on the page instead of in a Worker.
declare module "pdfjs-dist/build/pdf.worker.min.mjs";
