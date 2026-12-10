/**
 * Product images are optional remote URLs or same-origin paths. Never render
 * `data:`, `http:` (mixed content) or protocol-relative URLs from a form field.
 */
export function safeImageUrl(raw?: string | null): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  if (/^https:\/\//i.test(value)) return value;
  return null;
}
