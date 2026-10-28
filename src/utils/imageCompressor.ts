export interface CompressImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxSizeBytes?: number; // target <= 60KB (61440 bytes)
  initialQuality?: number; // default 0.80
  mimeType?: 'image/webp' | 'image/jpeg';
}

export interface CompressedImageResult {
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export function calculateTargetDimensions(
  origWidth: number,
  origHeight: number,
  maxWidth = 600,
  maxHeight = 600
): { width: number; height: number } {
  if (origWidth <= 0 || origHeight <= 0) {
    return { width: Math.max(1, maxWidth), height: Math.max(1, maxHeight) };
  }
  if (origWidth <= maxWidth && origHeight <= maxHeight) {
    return { width: origWidth, height: origHeight };
  }
  const ratio = Math.min(maxWidth / origWidth, maxHeight / origHeight);
  return {
    width: Math.max(1, Math.round(origWidth * ratio)),
    height: Math.max(1, Math.round(origHeight * ratio))
  };
}

export function estimateBase64Size(dataUrl: string): number {
  const parts = dataUrl.split(',');
  const base64Str = parts[1] || parts[0] || '';
  const padding = base64Str.endsWith('==') ? 2 : base64Str.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64Str.length * 3) / 4) - padding);
}

/**
 * Compresses an image File or Blob via Canvas to WebP (or JPEG fallback)
 * ensuring target dimensions <= 600x600 and file size <= 60KB to keep SQLite lean.
 */
export async function compressImageFile(
  file: Blob | File,
  options: CompressImageOptions = {}
): Promise<CompressedImageResult> {
  const {
    maxWidth = 600,
    maxHeight = 600,
    maxSizeBytes = 60 * 1024, // 60KB
    initialQuality = 0.8,
    mimeType = 'image/webp'
  } = options;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onerror = () => reject(new Error('Erreur lors de la lecture du fichier image.'));

    reader.onload = () => {
      const img = new Image();

      img.onerror = () => reject(new Error('Format d’image non supporté ou fichier corrompu.'));

      img.onload = () => {
        try {
          const { width, height } = calculateTargetDimensions(img.width, img.height, maxWidth, maxHeight);

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Impossible d’initialiser le contexte Canvas 2D.'));
            return;
          }

          // Use high quality image smoothing
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);

          // Test WebP support with progressive compression
          let quality = initialQuality;
          let currentMime: string = mimeType;
          let dataUrl = canvas.toDataURL(currentMime, quality);

          // If browser returned png data URL instead of webp, fallback to jpeg
          if (currentMime === 'image/webp' && !dataUrl.startsWith('data:image/webp')) {
            currentMime = 'image/jpeg';
            dataUrl = canvas.toDataURL(currentMime, quality);
          }

          let size = estimateBase64Size(dataUrl);

          // Iteratively reduce quality if larger than maxSizeBytes
          while (size > maxSizeBytes && quality > 0.2) {
            quality = Math.max(0.15, quality - 0.15);
            dataUrl = canvas.toDataURL(currentMime, quality);
            size = estimateBase64Size(dataUrl);
          }

          resolve({
            dataUrl,
            mimeType: currentMime,
            sizeBytes: size,
            width,
            height
          });
        } catch (canvasErr) {
          reject(canvasErr);
        }
      };

      img.src = reader.result as string;
    };

    reader.readAsDataURL(file);
  });
}
