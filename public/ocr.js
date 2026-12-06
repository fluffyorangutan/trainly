// Reads the text off a ticket screenshot, on the phone. Tesseract.js and its
// English data are served from /ocr/ (no third party at run time), loaded only
// on the first image, about 7 MB. The image and its text never leave the phone.
// Needs 'wasm-unsafe-eval' in script-src (public/_headers).
'use strict';

// The first read downloads about 7 MB; after that the data comes from the cache.
const OCR_LIMIT_MS = 90000;
// A card is legible well under this; a 12 MP photo is cut down to save memory.
const OCR_MAX_SIDE = 2000;

let ocrLoad = null;

function ocrScript() {
  if (window.Tesseract) return Promise.resolve();
  if (!ocrLoad) {
    ocrLoad = new Promise((resolve, reject) => {
      const tag = document.createElement('script');
      tag.src = '/ocr/tesseract.min.js';
      tag.onload = resolve;
      tag.onerror = () => {
        ocrLoad = null;
        tag.remove();
        reject(new Error('ocr script'));
      };
      document.head.append(tag);
    });
  }
  return ocrLoad;
}

// Decode on the phone (a HEIC from Photos too, where the browser can) and cut
// a large photo down. Anything that fails here goes on as it came.
async function ocrImage(image) {
  try {
    const bitmap = await createImageBitmap(image);
    const scale = Math.min(1, OCR_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return png || image;
  } catch {
    return image;
  }
}

// image: a Blob or File. Returns the text. Rejects when it cannot read, or
// after OCR_LIMIT_MS: Tesseract 5 never settles when its data fails to load.
// options.progress gets every Tesseract log message ({ status, progress }).
// options.signal (an AbortSignal) cancels: the workers end and it rejects at once.
async function readImageText(image, options = {}) {
  const { progress, signal } = options;
  const cancelled = () => new Error('ocr cancel');
  if (signal && signal.aborted) throw cancelled();
  await ocrScript();
  if (signal && signal.aborted) throw cancelled();
  const picture = await ocrImage(image);
  if (signal && signal.aborted) throw cancelled();
  // createWorker builds its Web Worker before its first await: catch it here,
  // so a load that hangs or fails, or a cancel, can still end it.
  const made = [];
  const RealWorker = window.Worker;
  let start;
  window.Worker = function OcrWorker(...args) {
    const w = new RealWorker(...args);
    made.push(w);
    return w;
  };
  try {
    start = window.Tesseract.createWorker('eng', 1, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr/',
      langPath: '/ocr/',
      workerBlobURL: false,
      errorHandler: () => {},
      logger: (message) => {
        if (!progress) return;
        try {
          progress(message);
        } catch {
          // the page's trouble, never the read's
        }
      },
    });
  } finally {
    window.Worker = RealWorker;
  }
  // A late failure after the limit or a cancel is already handled: keep it quiet.
  start.catch(() => {});
  let timer;
  let onAbort;
  const limit = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('ocr time')), OCR_LIMIT_MS);
    if (signal) {
      onAbort = () => reject(cancelled());
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  try {
    const worker = await Promise.race([start, limit]);
    const { data } = await Promise.race([worker.recognize(picture), limit]);
    return (data && data.text) || '';
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    // One read per ticket: free the memory on the phone, on every path.
    for (const w of made) w.terminate();
  }
}
