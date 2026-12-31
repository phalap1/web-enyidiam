// Pure-browser crisp HD + thumbnail WebP/JPEG encoder before upload.
// Produces a sharp 1920px HD master (<= 1.4 MB) for full-screen lightbox & downloads
// alongside a lightweight 640px WebP thumbnail (~35-80 KB) for fast Nigerian 3G grids.

export interface CompressedImage {
  file: File;
  thumbFile: File;
  previewUrl: string;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
  thumbBytes: number;
  mime: string;
}

export interface CompressOptions {
  maxEdge?: number;
  targetBytes?: number;
  hardMaxBytes?: number;
  startQuality?: number;
  thumbEdge?: number;
}

const DEFAULT_HD_EDGE = 1920;
const DEFAULT_HD_TARGET = 1100 * 1024;
const DEFAULT_HD_HARD_MAX = 1480 * 1024;
const DEFAULT_THUMB_EDGE = 640;
const THUMB_MAX_BYTES = 200 * 1024;

function loadBitmap(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then((bmp) => ({
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      cleanup: () => bmp.close(),
    }));
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () =>
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(url),
      });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read image file.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));
}

async function encodeScaled(
  source: CanvasImageSource,
  origW: number,
  origH: number,
  maxEdge: number,
  targetBytes: number,
  hardMaxBytes: number,
  startQuality: number,
): Promise<{ blob: Blob; width: number; height: number; mime: string; ext: string }> {
  const scale = Math.min(1, maxEdge / Math.max(origW, origH));
  let w = Math.max(1, Math.round(origW * scale));
  let h = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image compression is not available in this browser.');

  const render = (rw: number, rh: number) => {
    canvas.width = rw;
    canvas.height = rh;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, rw, rh);
    ctx.drawImage(source, 0, 0, rw, rh);
  };

  render(w, h);

  // Prefer WebP; fall back to JPEG on older Safari builds that ignore image/webp
  const probe = await canvasToBlob(canvas, 'image/webp', startQuality);
  const mime = probe && probe.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  const ext = mime === 'image/webp' ? 'webp' : 'jpg';

  let blob: Blob | null = mime === 'image/webp' ? probe : await canvasToBlob(canvas, mime, startQuality);
  const qualities = [startQuality - 0.06, startQuality - 0.14, startQuality - 0.22, 0.62].filter(
    (q) => q < startQuality && q >= 0.52,
  );
  for (const q of qualities) {
    if (blob && blob.size <= targetBytes) break;
    blob = await canvasToBlob(canvas, mime, q);
  }

  if (blob && blob.size > hardMaxBytes) {
    w = Math.max(1, Math.round(w * 0.82));
    h = Math.max(1, Math.round(h * 0.82));
    render(w, h);
    blob = await canvasToBlob(canvas, mime, 0.76);
  }

  if (!blob) throw new Error('Could not encode image.');
  if (blob.size > hardMaxBytes) {
    throw new Error(
      `Image is still ${Math.round(blob.size / 1024)} KB after compression (max ${Math.round(hardMaxBytes / 1024)} KB).`,
    );
  }

  return { blob, width: w, height: h, mime, ext };
}

export async function prepareHdPhoto(
  input: File,
  opts: CompressOptions = {},
): Promise<CompressedImage> {
  if (!input.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  const maxEdge = opts.maxEdge ?? DEFAULT_HD_EDGE;
  const targetBytes = opts.targetBytes ?? DEFAULT_HD_TARGET;
  const hardMaxBytes = opts.hardMaxBytes ?? DEFAULT_HD_HARD_MAX;
  const startQuality = opts.startQuality ?? 0.88;
  const thumbEdge = opts.thumbEdge ?? DEFAULT_THUMB_EDGE;

  const { source, width: origW, height: origH, cleanup } = await loadBitmap(input);
  try {
    const hd = await encodeScaled(source, origW, origH, maxEdge, targetBytes, hardMaxBytes, startQuality);
    const thumb = await encodeScaled(source, origW, origH, thumbEdge, 95 * 1024, THUMB_MAX_BYTES, 0.8);

    const baseName =
      input.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 44) || 'photo';
    const hdFile = new File([hd.blob], `${baseName}-hd.${hd.ext}`, {
      type: hd.mime,
      lastModified: Date.now(),
    });
    const thumbFile = new File([thumb.blob], `${baseName}-thumb.${thumb.ext}`, {
      type: thumb.mime,
      lastModified: Date.now(),
    });

    return {
      file: hdFile,
      thumbFile,
      previewUrl: URL.createObjectURL(thumbFile),
      width: hd.width,
      height: hd.height,
      originalBytes: input.size,
      compressedBytes: hdFile.size,
      thumbBytes: thumbFile.size,
      mime: hd.mime,
    };
  } finally {
    cleanup();
  }
}

// Convenience preset for public tribute form (1600px crisp HD + 640px thumb)
export function compressImage(input: File): Promise<CompressedImage> {
  return prepareHdPhoto(input, {
    maxEdge: 1600,
    targetBytes: 750 * 1024,
    hardMaxBytes: 1400 * 1024,
    startQuality: 0.85,
  });
}

export function formatKB(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
