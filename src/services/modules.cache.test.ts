// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveEnabledModules } from './modules.js';
import { getShopInfo, setCachedShopInfo } from './shopInfo.js';

describe('module save queue and cache rollback', () => {
  beforeEach(() => {
    localStorage.clear();
    setCachedShopInfo({
      enabled_modules: '["manufacturing"]',
      modules_configured: '1',
      business_preset: 'MANUFACTURING'
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('restores the previous cache when the server rejects the write', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }));

    const saved = await saveEnabledModules(['bookshop'], '');
    expect(saved).toBe(false);
    expect(JSON.parse(getShopInfo().enabled_modules || '[]')).toEqual(['manufacturing']);
    expect(getShopInfo().business_preset).toBe('MANUFACTURING');
  });

  it('serializes overlapping writes so rollback cannot clobber a later success', async () => {
    let resolveFirst!: (value: any) => void;
    let resolveSecond!: (value: any) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }));
    vi.stubGlobal('fetch', fetchMock);

    const first = saveEnabledModules(['manufacturing'], 'MANUFACTURING');
    const second = saveEnabledModules(['manufacturing', 'bookshop'], '');

    await Promise.resolve();
    const callsBeforeFirstCompletes = fetchMock.mock.calls.length;
    resolveFirst({
      ok: true,
      json: async () => ({
        enabled_modules: '["manufacturing"]',
        modules_configured: '1',
        business_preset: 'MANUFACTURING'
      })
    });
    await first;
    await Promise.resolve();
    const callsAfterFirstCompletes = fetchMock.mock.calls.length;

    resolveSecond({
      ok: true,
      json: async () => ({
        enabled_modules: '["manufacturing","bookshop"]',
        modules_configured: '1',
        business_preset: ''
      })
    });
    await second;

    expect(callsBeforeFirstCompletes).toBe(1);
    expect(callsAfterFirstCompletes).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(getShopInfo().enabled_modules || '[]')).toEqual([
      'manufacturing',
      'bookshop'
    ]);
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondBody.business_preset).toBe('');
  });

  it('persists an explicit empty preset when a selection becomes custom', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        enabled_modules: '["manufacturing","bookshop"]',
        modules_configured: '1',
        business_preset: ''
      })
    });
    vi.stubGlobal('fetch', fetchMock);

    const saved = await saveEnabledModules(['manufacturing', 'bookshop'], '');
    expect(saved).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).business_preset).toBe('');
  });
});
