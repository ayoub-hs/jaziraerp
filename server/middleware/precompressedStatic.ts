import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

/**
 * Serves the `.br`/`.gz` siblings written by `scripts/precompress-dist.js`.
 * Static assets are not covered by `compressJson` (which only wraps /api JSON).
 * Falls through to `express.static` when there is no precompressed sibling.
 */
export function precompressedStatic(distPath: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api')) return next();
    // The service worker precache stores decoded responses; compressed bodies
    // replayed with their Content-Encoding header break module imports offline.
    if (req.get('x-no-precompressed') === '1') return next();

    let urlPath: string;
    try {
      urlPath = decodeURIComponent(req.path);
    } catch {
      return next();
    }
    if (urlPath.endsWith('.br') || urlPath.endsWith('.gz')) return next();

    const originalPath = path.join(distPath, urlPath);
    const relative = path.relative(distPath, originalPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return next();
    if (path.basename(originalPath) === 'sw.js') return next();

    const encoding = req.acceptsEncodings(['br', 'gzip']);
    if (encoding !== 'br' && encoding !== 'gzip') return next();

    const compressedPath = `${originalPath}.${encoding === 'br' ? 'br' : 'gz'}`;
    let originalStat: fs.Stats;
    let compressedStat: fs.Stats;
    try {
      originalStat = fs.statSync(originalPath);
      compressedStat = fs.statSync(compressedPath);
    } catch {
      return next();
    }
    if (!originalStat.isFile() || !compressedStat.isFile()) return next();

    res.status(200);
    res.setHeader('Content-Encoding', encoding === 'br' ? 'br' : 'gzip');
    res.setHeader('Content-Length', String(compressedStat.size));
    const existingVary = res.getHeader('Vary');
    res.setHeader(
      'Vary',
      existingVary ? `${String(existingVary)}, Accept-Encoding` : 'Accept-Encoding'
    );
    res.type(path.extname(originalPath));
    const base = path.basename(originalPath);
    if (urlPath.startsWith('/assets/') || urlPath.startsWith('/fonts/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (base === 'index.html' || base.endsWith('.webmanifest')) {
      res.setHeader('Cache-Control', 'no-cache');
    }

    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(compressedPath);
    stream.on('error', () => {
      if (!res.headersSent) next();
      else res.destroy();
    });
    stream.pipe(res);
  };
}
