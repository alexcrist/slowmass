import {
  neutralSongColors,
  songColors,
  type SongColors,
} from '../../../shared/song-colors';

const SIZE = 64;
export const coverUrl = (artworkId: string, size: 'thumb' | 'grid' | 'full') =>
  `/media/songs/${encodeURIComponent(artworkId)}?size=${size}`;

// Reads the cover on this device, so choosing a song spends none of the
// server's image-processing allowance. A browser that blocks reading pixels
// gets neutral colors.
export async function coverColors(
  artworkId: string,
  signal: AbortSignal,
): Promise<SongColors> {
  const image = new Image();
  image.src = coverUrl(artworkId, 'thumb');
  try {
    await image.decode();
  } catch {
    if (signal.aborted) return neutralSongColors;
    throw new Error('Could not load the album cover. Choose the song again.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return neutralSongColors;
  try {
    context.drawImage(image, 0, 0, SIZE, SIZE);
    return songColors(context.getImageData(0, 0, SIZE, SIZE).data);
  } catch {
    return neutralSongColors;
  }
}
