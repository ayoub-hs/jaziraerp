import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import zlib from 'zlib';

const MIN_BYTES = 1024;

/**
 * JSON compression + ETag without adding a runtime dependency. Sensitive
 * responses keep the api-wide no-store header; this middleware only reduces
 * bytes and enables conditional revalidation where the route allows it.
 */
export function compressJson(req: Request, res: Response, next: NextFunction): void {
  const originalJson = res.json.bind(res);
  const accept = String(req.get('accept-encoding') || '').toLowerCase();
  const useBrotli = accept.includes('br');
  const useGzip = accept.includes('gzip');

  res.json = ((body: any) => {
    if (body === undefined || body === null) return originalJson(body);
    let raw: Buffer;
    let etagRaw: Buffer;
    try {
      raw = Buffer.from(JSON.stringify(body), 'utf8');
      const etagBody = body && typeof body === 'object' && !Array.isArray(body) && 'server_time' in body
        ? { ...body, server_time: undefined }
        : body;
      etagRaw = Buffer.from(JSON.stringify(etagBody), 'utf8');
    } catch {
      return originalJson(body);
    }
    const etag = `W/"${etagRaw.length.toString(16)}-${crypto.createHash('sha1').update(etagRaw).digest('base64url')}"`;
    res.setHeader('ETag', etag);
    if (req.get('if-none-match') === etag) {
      res.status(304).end();
      return res;
    }
    if (raw.length < MIN_BYTES || (!useGzip && !useBrotli)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', String(raw.length));
      res.end(raw);
      return res;
    }

    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const finish = (err: Error | null, compressed: Buffer) => {
      if (err) {
        res.setHeader('Content-Length', String(raw.length));
        res.end(raw);
        return;
      }
      res.setHeader('Content-Encoding', useBrotli ? 'br' : 'gzip');
      res.setHeader('Content-Length', String(compressed.length));
      res.end(compressed);
    };
    if (useBrotli) {
      zlib.brotliCompress(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }, finish);
    } else {
      zlib.gzip(raw, { level: 6 }, finish);
    }
    return res;
  }) as Response['json'];

  next();
}
