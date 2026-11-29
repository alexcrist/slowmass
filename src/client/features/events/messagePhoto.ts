import { decodePhoto } from '../../images/decode';
import { encodePhoto } from '../../images/encode';

// Message photos are not cropped: the whole photo is reduced on the device to
// the 1600px long edge every upload uses, then validated and re-encoded by the
// server. HEIC is decoded here like any other original and never uploaded.
export async function prepareMessagePhoto(file: File) {
  const image = await decodePhoto(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error('Could not prepare this photo. Please try again.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await encodePhoto(canvas);
    return new File([blob], 'photo', { type: blob.type });
  } finally {
    image.close();
  }
}
