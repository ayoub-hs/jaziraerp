import { describe, expect, it } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { listPrecacheUrls, renderServiceWorker } from '../scripts/generate-sw.js';

describe('service worker precache', () => {
  it('lists every hashed js/css asset and skips compressed siblings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-test-'));
    try {
      fs.mkdirSync(path.join(dir, 'assets'));
      for (const file of [
        'index-abc.js',
        'index-abc.js.gz',
        'index-abc.css',
        'PosV2-def.js',
        'PosV2-def.js.br',
        'Backoffice-ghi.js'
      ]) {
        fs.writeFileSync(path.join(dir, 'assets', file), '');
      }

      const urls = listPrecacheUrls(dir);
      expect(urls).toContain('/');
      expect(urls).toContain('/assets/index-abc.js');
      expect(urls).toContain('/assets/index-abc.css');
      expect(urls).toContain('/assets/PosV2-def.js');
      expect(urls).toContain('/assets/Backoffice-ghi.js');
      expect(urls).not.toContain('/assets/PosV2-def.js.br');
      expect(urls).not.toContain('/assets/index-abc.js.gz');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the build version and the full array without placeholders', () => {
    const template = "const v='__SHELL_VERSION__';\nconst p=__PRECACHE_URLS__;";
    const output = renderServiceWorker(template, {
      buildId: 'abc-123',
      precacheUrls: ['/', '/assets/index-abc.js']
    });

    expect(output).toContain("const v='abc-123'");
    expect(output).toContain('"/assets/index-abc.js"');
    expect(output).not.toContain('__SHELL_VERSION__');
    expect(output).not.toContain('__PRECACHE_URLS__');
  });

  it('refuses an empty precache list', () => {
    expect(() =>
      renderServiceWorker('__SHELL_VERSION__ __PRECACHE_URLS__', {
        buildId: 'abc',
        precacheUrls: []
      })
    ).toThrow();
  });
});
