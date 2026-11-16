// Phase 0 regression probe: re-runs the original attack steps against the
// patched server and a copy of the production database. Exits non-zero if any
// expected guard is missing.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = '/tmp/opencode/audit-phase0/erp-regression.sqlite';
process.env.HARDWARE_DISABLED = '1';

const repo = '/home/admin/VibeCoding/JaziraERP';
const mod: any = await import(`file://${repo}/server/index.ts`);
const app = mod.default;
const { getDb } = await import(`file://${repo}/server/db/index.ts`);

const server = app.listen(3113, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = 'http://127.0.0.1:3113';

type Check = { name: string; pass: boolean; detail: any };
const checks: Check[] = [];
const record = (name: string, pass: boolean, detail: any) => checks.push({ name, pass, detail });

const call = async (path: string, init?: RequestInit) => {
  const res = await fetch(base + path, init);
  let body: any = null;
  const text = await res.text();
  try { body = JSON.parse(text); } catch { body = text.slice(0, 120); }
  return { status: res.status, body, headers: res.headers };
};
const post = (body?: any, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
  ({ method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers } as RequestInit);

// 1. Settings read must not expose credential material.
{
  const r = await call('/api/settings');
  record('F-01 settings hides pin_hash/install_salt', r.status === 200 && !('pin_hash' in r.body) && !('install_salt' in r.body), { status: r.status, keys: Object.keys(r.body || {}).length });
}

// 2. Settings write must reject auth keys.
{
  const r = await call('/api/settings', { ...post({ is_auth_configured: 'false' }), method: 'PUT' });
  const db = getDb();
  const stillConfigured: any = db.prepare("SELECT value FROM settings WHERE key = 'is_auth_configured'").get();
  record('F-02 settings rejects is_auth_configured', r.status === 400 && stillConfigured?.value === 'true', { status: r.status, value: stillConfigured?.value });
}

// 3. Setup guard still holds.
{
  const r = await call('/api/auth/setup', post({ pin: '9999', password: 'audit-probe-password' }));
  record('F-02 setup refuses re-configuration', r.status === 400, { status: r.status });
}

// 4. Lock is enforced.
{
  await call('/api/auth/lock', post());
  const write = await call('/api/customers', post({ name: 'AUDIT REGRESSION', type: 'RETAIL' }));
  const read = await call('/api/products');
  const backups = await call('/api/backups');
  record('F-04 locked write rejected (423)', write.status === 423, { status: write.status });
  record('F-04 locked read still served', read.status === 200, { status: read.status });
  record('F-10 backup list hidden while locked', backups.status === 423, { status: backups.status });
}

// 5. Restore requires the master password.
{
  const noSecret = await call('/api/backups/restore', post({ filename: 'backup-2026-11-15_08-58-14.sqlite' }));
  record('F-03 restore without master password rejected', noSecret.status === 401, { status: noSecret.status, error: noSecret.body?.error });
}

// 6. Cross-site bodyless write rejected.
{
  const r = await call('/api/auth/lock', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' } });
  record('F-08 cross-site text/plain write rejected', r.status === 403, { status: r.status });
}

// 7. Hardware raw bytes rejected (needs an unlocked register to reach the handler).
{
  const db = getDb();
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'false')").run();
  const r = await call('/api/hardware/printer/print', post({ rawBytes: [27, 64] }));
  record('F-09 rawBytes rejected', r.status === 400, { status: r.status });
}

// 8. Backup list is readable again once unlocked, and test-path stays sanitized.
{
  const list = await call('/api/backups');
  record('F-10 backup list readable when unlocked', list.status === 200 && Array.isArray(list.body), { status: list.status });
  const probe = await call('/api/backups/test-path', post({ path: '/etc' }));
  const text = JSON.stringify(probe.body);
  record('F-07 test-path does not echo path/free space', probe.status === 200 && !text.includes('/etc') && !text.includes('free_bytes'), { status: probe.status, body: probe.body });
}

// 9. Cashier PIN change requires authority.
{
  const r = await call('/api/cashiers/set-pin', post({ cashier_id: 'cashier-admin', pin: '7777' }));
  const verify = await call('/api/cashiers/verify-pin', post({ cashier_id: 'cashier-admin', pin: '7777' }));
  record(
    'F-05 set-pin without authority rejected',
    r.status === 401 && verify.status === 401,
    { set_pin_status: r.status, verify_new_pin_status: verify.status }
  );
}

// 10. Response caching.
{
  const r = await call('/api/health');
  record('F-11 api responses are no-store', r.headers.get('cache-control') === 'no-store', { cache_control: r.headers.get('cache-control') });
}

const failed = checks.filter(c => !c.pass);
console.log(JSON.stringify({ total: checks.length, failed: failed.length, checks }, null, 2));
server.close();
process.exit(failed.length === 0 ? 0 : 1);
