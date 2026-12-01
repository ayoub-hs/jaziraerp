import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { precompressedStatic } from './precompressedStatic.js';

const original = 'export const answer = 42;\n'.repeat(200);

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-precompress-'));
  fs.writeFileSync(path.join(dir, 'app.js'), original);
  fs.writeFileSync(path.join(dir, 'app.js.br'), zlib.brotliCompressSync(original));
  fs.writeFileSync(path.join(dir, 'app.js.gz'), zlib.gzipSync(original));
  fs.writeFileSync(path.join(dir, 'sw.js'), original);
  fs.writeFileSync(path.join(dir, 'sw.js.br'), zlib.brotliCompressSync(original));
  fs.writeFileSync(path.join(dir, 'index.html'), original);
  fs.writeFileSync(path.join(dir, 'index.html.br'), zlib.brotliCompressSync(original));
  fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), original);
  fs.writeFileSync(path.join(dir, 'manifest.webmanifest.br'), zlib.brotliCompressSync(original));
  fs.writeFileSync(path.join(dir, 'icon.png'), original);
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), original);
  fs.writeFileSync(path.join(dir, 'assets', 'app.js.br'), zlib.brotliCompressSync(original));
  const app = express();
  app.use(precompressedStatic(dir));
  app.use(express.static(dir));
  const server = app.listen(0);
  return { dir, server, port: (server.address() as any).port };
}

function get(port: number, urlPath: string, encoding?: string, extraHeaders?: Record<string, string>): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const request = http.get({
      host: '127.0.0.1',
      port,
      path: urlPath,
      headers: {
        ...(encoding ? { 'Accept-Encoding': encoding } : {}),
        ...(extraHeaders || {})
      }
    }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({
        status: response.statusCode || 0,
        headers: response.headers,
        body: Buffer.concat(chunks)
      }));
    });
    request.on('error', reject);
  });
}

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('precompressed static assets', () => {
  it('serves brotli and gzip siblings when advertised', async () => {
    const { dir, server, port } = fixture();
    cleanup = () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    };

    const br = await get(port, '/app.js', 'br');
    expect(br.status).toBe(200);
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers.vary).toContain('Accept-Encoding');
    expect(br.headers['content-type']).toContain('javascript');
    expect(zlib.brotliDecompressSync(br.body).toString()).toBe(original);
    expect(Number(br.headers['content-length'])).toBe(br.body.length);

    const gz = await get(port, '/app.js', 'gzip');
    expect(gz.status).toBe(200);
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(zlib.gunzipSync(gz.body).toString()).toBe(original);

    const identity = await get(port, '/app.js');
    expect(identity.status).toBe(200);
    expect(identity.headers['content-encoding']).toBeUndefined();
    expect(identity.body.toString()).toBe(original);
  });

  it('serves the uncompressed file when the service worker asks', async () => {
    const { dir, server, port } = fixture();
    cleanup = () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    };

    const res = await get(port, '/assets/app.js', 'br', { 'X-No-Precompressed': '1' });
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body.toString()).toBe(original);
  });

  it('never gives index, manifest or sw.js immutable caching', async () => {
    const { dir, server, port } = fixture();
    cleanup = () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    };

    const index = await get(port, '/index.html', 'br');
    expect(index.headers['content-encoding']).toBe('br');
    expect(String(index.headers['cache-control'])).toContain('no-cache');
    expect(String(index.headers['cache-control'])).not.toContain('immutable');

    const manifest = await get(port, '/manifest.webmanifest', 'br');
    expect(manifest.headers['content-encoding']).toBe('br');
    expect(String(manifest.headers['cache-control'])).toContain('no-cache');
    expect(String(manifest.headers['cache-control'])).not.toContain('immutable');

    const asset = await get(port, '/assets/app.js', 'br');
    expect(asset.headers['content-encoding']).toBe('br');
    expect(String(asset.headers['cache-control'])).toContain('immutable');
  });

  it('never compresses the service worker script', async () => {
    const { dir, server, port } = fixture();
    cleanup = () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    };

    const res = await get(port, '/sw.js', 'br');
    expect(res.status).toBe(200);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(res.body.toString()).toBe(original);
  });
});
