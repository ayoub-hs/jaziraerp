/**
 * Write `.br` and `.gz` siblings for the static build. No runtime dependency:
 * Node's zlib is enough. `server/middleware/precompressedStatic.ts` serves
 * them when the browser advertises the encoding.
 *
 * Text assets only; woff2/png/jpg are already compressed.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const DIST = path.resolve(import.meta.dirname, '..', 'dist');
const COMPRESSIBLE = new Set(['.js', '.css', '.html', '.json', '.svg', '.txt', '.webmanifest']);
const SKIP_FILES = new Set(['sw.js']);

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

if (!fs.existsSync(DIST)) {
  console.error('[precompress] dist/ does not exist; run vite build first.');
  process.exit(1);
}

const started = Date.now();
let written = 0;
let savedBytes = 0;
for (const file of walk(DIST)) {
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file);
  if (!COMPRESSIBLE.has(ext) || SKIP_FILES.has(base)) continue;
  const source = fs.readFileSync(file);
  if (source.length < 1024) continue;

  const brotli = zlib.brotliCompressSync(source, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 }
  });
  if (brotli.length < source.length) {
    fs.writeFileSync(`${file}.br`, brotli);
    written += 1;
    savedBytes += source.length - brotli.length;
  }

  const gzip = zlib.gzipSync(source, { level: 9 });
  if (gzip.length < source.length) {
    fs.writeFileSync(`${file}.gz`, gzip);
    written += 1;
    savedBytes += source.length - gzip.length;
  }
}
console.log(`[precompress] ${written} compressed siblings in ${Date.now() - started} ms (${(savedBytes / 1024).toFixed(0)} KB saved)`);
