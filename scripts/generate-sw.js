/**
 * Finalise `dist/sw.js` after the Vite build.
 *
 * - The cache name carries the build id, so `activate` drops the previous
 *   release instead of mixing index.html with the wrong chunk hashes.
 * - Every hashed JS/CSS asset of the build is precached. The previous list
 *   only had `/` and the fonts, so a first visit followed by an offline reload
 *   asked the network for a lazy chunk such as `PosV2-*.js` and failed.
 *
 * No runtime dependency: the list is read from the real dist directory.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');

export const BASE_PRECACHE = [
  '/',
  '/theme-boot.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/fonts/inter-variable.woff2',
  '/fonts/plus-jakarta-sans-variable.woff2',
  '/fonts/space-grotesk-variable.woff2',
  '/fonts/jetbrains-mono-variable.woff2'
];

export function listPrecacheUrls(distDir) {
  const urls = [...BASE_PRECACHE];
  const assetsDir = path.join(distDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    for (const file of fs.readdirSync(assetsDir)) {
      if (!/\.(js|css)$/i.test(file)) continue;
      urls.push(`/assets/${file}`);
    }
  }
  return urls.sort();
}

export function renderServiceWorker(template, { buildId, precacheUrls }) {
  if (!buildId) throw new Error('[sw] build id is required');
  if (!template.includes('__SHELL_VERSION__') || !template.includes('__PRECACHE_URLS__')) {
    throw new Error('[sw] template placeholders are missing');
  }
  if (!Array.isArray(precacheUrls) || precacheUrls.length === 0) {
    throw new Error('[sw] precache list is empty');
  }
  const safeBuildId = String(buildId).replace(/[^A-Za-z0-9._-]/g, '-');
  const output = template
    .replace('__SHELL_VERSION__', safeBuildId)
    .replace('__PRECACHE_URLS__', JSON.stringify(precacheUrls, null, 2));
  if (output.includes('__SHELL_VERSION__') || output.includes('__PRECACHE_URLS__')) {
    throw new Error('[sw] placeholders were not replaced');
  }
  return output;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const template = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  const buildId = fs.readFileSync(path.join(DIST, 'build-id.txt'), 'utf8').trim();
  const precacheUrls = listPrecacheUrls(DIST);
  const output = renderServiceWorker(template, { buildId, precacheUrls });
  fs.writeFileSync(path.join(DIST, 'sw.js'), output, 'utf8');
  console.log(`[sw] ${precacheUrls.length} URLs precached for ${buildId}`);
}
