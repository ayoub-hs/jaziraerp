import { describe, it, expect } from 'vitest';
import { calculateTargetDimensions, estimateBase64Size } from './imageCompressor.js';

describe('Image Compressor Utility', () => {
  it('preserves dimensions when already smaller than max dimensions', () => {
    const dim = calculateTargetDimensions(400, 300, 600, 600);
    expect(dim.width).toBe(400);
    expect(dim.height).toBe(300);
  });

  it('downscales proportionally when width exceeds max', () => {
    const dim = calculateTargetDimensions(1200, 800, 600, 600);
    expect(dim.width).toBe(600);
    expect(dim.height).toBe(400);
  });

  it('downscales proportionally when height exceeds max', () => {
    const dim = calculateTargetDimensions(800, 1200, 600, 600);
    expect(dim.width).toBe(400);
    expect(dim.height).toBe(600);
  });

  it('handles square images proportionally', () => {
    const dim = calculateTargetDimensions(1000, 1000, 600, 600);
    expect(dim.width).toBe(600);
    expect(dim.height).toBe(600);
  });

  it('calculates estimateBase64Size accurately', () => {
    // 4 characters in base64 = 3 bytes
    const dummyDataUrl = 'data:image/webp;base64,AAAA';
    expect(estimateBase64Size(dummyDataUrl)).toBe(3);

    const dummyDataUrlWithPadding = 'data:image/webp;base64,AAA=';
    expect(estimateBase64Size(dummyDataUrlWithPadding)).toBe(2);
  });
});
