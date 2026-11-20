import fs from 'fs';
import path from 'path';

/**
 * Playwright storage state for the seeded dev install.
 *
 * The app requires a cashier identity before the POS/back-office is usable.
 * Logging in once and persisting the bearer session prevents every spec from
 * being blocked by the PIN overlay. Test-only; the token is gitignored.
 */
export default async function globalSetup(): Promise<void> {
  const base = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5174';
  const res = await fetch(`${base}/api/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '0000', cashier_id: 'cashier-admin' })
  });
  if (!res.ok) {
    throw new Error(
      `E2E setup cannot log in to ${base} as cashier-admin (${res.status}). ` +
      'Start the app with the dev seed (PIN 0000).'
    );
  }
  const data = await res.json() as any;
  if (!data?.token || !data?.session) {
    throw new Error('E2E setup received an invalid session response.');
  }

  const session = { ...data.session, expires_at: data.expires_at };
  const dir = path.join(process.cwd(), 'test-results', '.auth');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'admin.json'),
    JSON.stringify({
      cookies: [],
      origins: [{
        origin: base,
        localStorage: [
          { name: 'aljazira_admin_token', value: String(data.token) },
          { name: 'aljazira_admin_session', value: JSON.stringify(session) }
        ]
      }]
    }),
    'utf8'
  );
}
