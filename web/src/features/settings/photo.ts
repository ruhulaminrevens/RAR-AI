import { LIMITS } from '../../../../shared/limits';
import { IMAGE_INPUT_MAX_BYTES } from '../attachments/image';

const QUALITIES = [0.88, 0.76, 0.6, 0.4];

/** The largest centred square of a picture. */
export function centreSquare(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), side };
}

/**
 * Redraws the picture's centre as a small square JPEG on the device, so location and other metadata are
 * dropped and only this copy is uploaded (T149; same method as chat images, ADR09).
 */
export async function squarePhoto(
  file: File,
): Promise<{ ok: true; dataUrl: string } | { ok: false; error: 'unsupported' | 'tooLarge' }> {
  if (file.size > IMAGE_INPUT_MAX_BYTES) return { ok: false, error: 'tooLarge' };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { ok: false, error: 'unsupported' };
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = LIMITS.profilePhotoSidePx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, error: 'unsupported' };
    ctx.fillStyle = '#ffffff'; // transparent PNG areas become white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    const { x, y, side } = centreSquare(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, x, y, side, side, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const bytes = ((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4;
      if (dataUrl.startsWith('data:image/jpeg') && bytes <= LIMITS.profilePhotoMaxBytes)
        return { ok: true, dataUrl };
    }
    return { ok: false, error: 'unsupported' };
  } finally {
    bitmap.close();
  }
}
