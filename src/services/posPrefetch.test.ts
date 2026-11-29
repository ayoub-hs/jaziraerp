import { afterEach, describe, expect, it, vi } from 'vitest';
import { startPosBootstrapPrefetch, takePosBootstrapPrefetch } from './posPrefetch.js';

const order: string[] = [];

vi.mock('./syncMeta.js', () => ({
  getFlushGeneration: async () => {
    order.push('generation');
    return 7;
  },
  getLocalSaleSeq: async () => {
    order.push('seq');
    return 3;
  }
}));

describe('POS bootstrap prefetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('captures flush generation and sale seq before the request starts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      order.push('fetch');
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) } as any;
    }));

    startPosBootstrapPrefetch();
    const prefetch = await takePosBootstrapPrefetch()!;

    expect(prefetch.generation).toBe(7);
    expect(prefetch.seq).toBe(3);
    expect(order).toEqual(['generation', 'seq', 'fetch']);
  });
});
