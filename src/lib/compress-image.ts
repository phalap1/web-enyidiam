// Pure-browser image resizing and WebP/JPEG compression before upload.
// Keeps every uploaded photo <= 460 KB so Supabase's 1 GB free bucket holds thousands of images.

export interface CompressedImage {
  file: File;
  previewUrl: string;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
  mime: string;
}

const MAX_EDGE = 1200;
const TARGET_MAX_BYTES = 460 * 1024; // stay safely below the 500 KB server ceiling

function loadBitmap(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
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

export async function compressImage(input: File): Promise<CompressedImage> {
  if (!input.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  const { source, width: origW, height: origH, cleanup } = await loadBitmap(input);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(origW, origH));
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

    // Prefer WebP; fall back to JPEG on older Safari builds that return image/png from toBlob('image/webp')
    const probe = await canvasToBlob(canvas, 'image/webp', 0.82);
    const mime = probe && probe.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const ext = mime === 'image/webp' ? 'webp' : 'jpg';

    let blob: Blob | null = mime === 'image/webp' ? probe : await canvasToBlob(canvas, mime, 0.82);
    const qualities = [0.74, 0.64, 0.54, 0.44];
    for (const q of qualities) {
      if (blob && blob.size <= TARGET_MAX_BYTES) break;
      blob = await canvasToBlob(canvas, mime, q);
    }

    // If still above target (e.g. dense high-frequency texture), scale down slightly and re-encode
    if (blob && blob.size > TARGET_MAX_BYTES) {
      w = Math.max(1, Math.round(w * 0.78));
      h = Math.max(1, Math.round(h * 0.78));
      render(w, h);
      blob = await canvasToBlob(canvas, mime, 0.68);
    }

    if (!blob) throw new Error('Could not compress image.');
    if (blob.size > 500 * 1024) {
      throw new Error('Image is still over 500 KB after compression. Please try a smaller photo.');
    }

    const baseName = input.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40) || 'photo';
    const outFile = new File([blob], `${baseName}.${ext}`, { type: mime, lastModified: Date.now() });

    return {
      file: outFile,
      previewUrl: URL.createObjectURL(outFile),
      width: w,
      height: h,
      originalBytes: input.size,
      compressedBytes: outFile.size,
      mime,
    };
  } finally {
    cleanup();
  }
}

export function formatKB(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
