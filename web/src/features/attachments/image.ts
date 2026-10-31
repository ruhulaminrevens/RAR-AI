/**
 * On-device image re-encoding (docs/04_TRD.md ADR09 Images, R30). The photo is
 * decoded and redrawn on a canvas, so EXIF/location and any other metadata are
 * dropped; the result is one JPEG with the longest side <= 1600 px and at most
 * 1.5 MiB. Only this JPEG (as a data URL) is sent, and never stored.
 */
import { LIMITS } from '../../../../shared/limits';

export type ImageError = 'unsupported' | 'tooLarge' | 'corrupt';

export interface EncodedImage {
  blob: Blob;
  dataUrl: string;
  bytes: number;
  width: number;
  height: number;
}

/** Originals above this are refused before decoding (very large photos could exhaust phone memory). */
export const IMAGE_INPUT_MAX_BYTES = 30 * 1024 * 1024;
const QUALITIES = [0.86, 0.76, 0.66, 0.56];

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name);
}

export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

export async function reencodeImage(
  file: File,
): Promise<{ ok: true; value: EncodedImage } | { ok: false; error: ImageError }> {
  if (file.size < 1) return { ok: false, error: 'corrupt' };
  if (file.size > IMAGE_INPUT_MAX_BYTES) return { ok: false, error: 'tooLarge' };
  let bitmap: ImageBitmap;
  try {
    // Applies the EXIF orientation, then the pixels alone are kept.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { ok: false, error: 'unsupported' }; // e.g. HEIC on a browser that cannot decode it
  }
  try {
    let side: number = LIMITS.imageMaxSidePx;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { ok: false, error: 'unsupported' };
      ctx.fillStyle = '#ffffff'; // transparent PNG areas become white, not black
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      for (const quality of QUALITIES) {
        const blob = await toBlob(canvas, quality);
        if (!blob) return { ok: false, error: 'corrupt' };
        if (blob.size <= LIMITS.imageMaxBytes) {
          return {
            ok: true,
            value: { blob, dataUrl: await blobToDataUrl(blob), bytes: blob.size, width, height },
          };
        }
      }
      side = Math.floor(side * 0.75);
    }
    return { ok: false, error: 'tooLarge' };
  } catch {
    return { ok: false, error: 'corrupt' };
  } finally {
    bitmap.close();
  }
}
