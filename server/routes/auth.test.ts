import { describe, it, expect, beforeEach } from 'vitest';
import { resetTestDb, app, request, getDb, unauthenticatedRequest } from '../../tests/testApp.js';
import { hashSecret, verifySecret, getInstallSalt, isValidPinHash } from './auth.js';
import { verifyPinHash } from '../services/cashierPin.js';
import { cleanupOldSettings } from '../db/index.js';

describe('Auth Router — Real HTTP Integration Tests & scrypt Hardening', () => {
  beforeEach(() => {
    resetTestDb();
  });

  it('generates a per-install cryptographic salt and hashes secrets using scrypt', () => {
    const db = getDb();
    const salt1 = getInstallSalt(db);
    expect(salt1).toHaveLength(32); // 16 bytes in hex

    // Second call retrieves the exact same salt from settings
    const salt2 = getInstallSalt(db);
    expect(salt2).toBe(salt1);

    const hash = hashSecret('1234', salt1);
    expect(hash).toHaveLength(128); // 64 bytes in hex
    expect(verifySecret('1234', hash, salt1)).toBe(true);
    expect(verifySecret('9999', hash, salt1)).toBe(false);
  });

  it('GET /api/auth/status returns unconfigured and locked on fresh install without defaulting credentials', async () => {
    const res = await request(app).get('/api/auth/status');
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.locked).toBe(true);

    // Verify settings has no default credentials
    const db = getDb();
    const pinRow = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get();
    expect(pinRow).toBeUndefined();
  });

  it('POST /api/auth/unlock rejects unlocking when unconfigured', async () => {
    const res = await request(app)
      .post('/api/auth/unlock')
      .send({ pin: '1234' });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/non configurée/i);
  });

  it('isValidPinHash strictly validates 128-hex scrypt hashes and rejects placeholders', () => {
    expect(isValidPinHash(undefined)).toBe(false);
    expect(isValidPinHash('')).toBe(false);
    expect(isValidPinHash('configured_hash')).toBe(false);
    expect(isValidPinHash('1234')).toBe(false);
    expect(isValidPinHash('a'.repeat(64))).toBe(false);
    expect(isValidPinHash('a'.repeat(128))).toBe(true);
    expect(isValidPinHash('0123456789abcdef'.repeat(8))).toBe(true);
  });

  it('GET /api/auth/status treats dummy configured_hash as unconfigured', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', 'configured_hash')").run();

    const res = await request(app).get('/api/auth/status');
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
  });

  it('POST /api/auth/lock rejects locking session when unconfigured', async () => {
    const res = await request(app).post('/api/auth/lock');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/pas encore configurés/i);
  });

  it('POST /api/auth/setup validates 4-digit PIN and minimum master password length', async () => {
    // 1. PIN too short
    const resShortPin = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '12', password: 'validpassword' });
    expect(resShortPin.status).toBe(400);
    expect(resShortPin.body.error).toMatch(/exactement 4 chiffres/i);

    // 2. Non-numeric PIN
    const resAlphaPin = await request(app)
      .post('/api/auth/setup')
      .send({ pin: 'abcd', password: 'validpassword' });
    expect(resAlphaPin.status).toBe(400);

    // 3. Password too short
    const resShortPass = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '1234', password: 'abc' });
    expect(resShortPass.status).toBe(400);
    expect(resShortPass.body.error).toMatch(/au moins 8 caractères/i);
  });

  it('POST /api/auth/setup configures PIN, Master Password, and shop metadata with scrypt hashing', async () => {
    const res = await request(app)
      .post('/api/auth/setup')
      .send({
        pin: '4321',
        password: 'masterRecoveryKey123',
        shop_name: 'Al Jazira SHSP Sfax',
        tax_id: '1234567/M'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.pin_hash).toBeUndefined();
    expect(typeof res.body.token).toBe('string');
    expect(res.body.session?.role).toBe('ADMIN');
    expect(res.body.expires_at).toBeTruthy();

    // Verify database state
    const db = getDb();
    const pinRow: any = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get();
    const masterRow: any = db.prepare(`SELECT value FROM settings WHERE key = 'master_password_hash'`).get();
    const shopRow: any = db.prepare(`SELECT value FROM settings WHERE key = 'shop_name'`).get();

    expect(pinRow.value).toHaveLength(128);
    expect(masterRow.value).toHaveLength(128);
    expect(shopRow.value).toBe('Al Jazira SHSP Sfax');

    // Status now reports configured and unlocked
    const statusRes = await request(app).get('/api/auth/status');
    expect(statusRes.body.configured).toBe(true);
    expect(statusRes.body.locked).toBe(false);

    // Attempting setup again returns 400 and preserves existing credentials
    const duplicateSetup = await request(app)
      .post('/api/auth/setup')
      .send({
        pin: '9999',
        password: 'hackerPassword123'
      });
    expect(duplicateSetup.status).toBe(400);
    expect(duplicateSetup.body.error).toMatch(/déjà configurée/i);

    const pinRowAfter: any = db.prepare(`SELECT value FROM settings WHERE key = 'pin_hash'`).get();
    expect(pinRowAfter.value).toBe(pinRow.value);
  });

  it('creates the first ADMIN cashier from setup and seeds no default cashiers', async () => {
    const db = getDb();
    expect((db.prepare('SELECT COUNT(*) as c FROM cashiers').get() as any).c).toBe(0);

    const res = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '4321', password: 'masterRecoveryKey123' });
    expect(res.status).toBe(200);
    expect(res.body.session?.cashier_id).toBe('cashier-admin');

    const admin: any = db.prepare("SELECT id, name, pin, role, active FROM cashiers WHERE id = 'cashier-admin'").get();
    expect(admin).toBeTruthy();
    expect(admin.name).toBe('Administrateur');
    expect(admin.role).toBe('ADMIN');
    expect(admin.active).toBe(1);
    expect(verifyPinHash('4321', admin.pin).ok).toBe(true);
    expect(verifyPinHash('0000', admin.pin).ok).toBe(false);
    expect(db.prepare("SELECT id FROM cashiers WHERE id = 'cashier-1'").get()).toBeUndefined();
  });

  it('POST /api/auth/lock and POST /api/auth/unlock manage session lock state', async () => {
    // 1. Initial setup
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '5566', password: 'adminPassword123' });

    // 2. Lock the session
    const lockRes = await request(app).post('/api/auth/lock');
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.locked).toBe(true);

    const statusLocked = await request(app).get('/api/auth/status');
    expect(statusLocked.body.locked).toBe(true);

    // 3. Attempt unlock with wrong PIN -> 401
    const wrongUnlock = await request(app)
      .post('/api/auth/unlock')
      .send({ pin: '0000' });
    expect(wrongUnlock.status).toBe(401);

    // 4. Unlock with correct PIN -> 200
    const correctUnlock = await request(app)
      .post('/api/auth/unlock')
      .send({ pin: '5566' });
    expect(correctUnlock.status).toBe(200);
    expect(correctUnlock.body.success).toBe(true);

    const statusUnlocked = await request(app).get('/api/auth/status');
    expect(statusUnlocked.body.locked).toBe(false);

    // 5. Lock and unlock using Master Password
    await request(app).post('/api/auth/lock');
    const masterUnlock = await request(app)
      .post('/api/auth/unlock')
      .send({ password: 'adminPassword123' });
    expect(masterUnlock.status).toBe(200);
    expect(masterUnlock.body.success).toBe(true);
  });

  it('POST /api/auth/change updates credentials only with valid current authentication', async () => {
    // 1. Initial setup
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '1122', password: 'oldMasterKey' });

    // 2. Reject change with wrong current secret
    const badChange = await request(app)
      .post('/api/auth/change')
      .send({ current_secret: 'wrong', new_pin: '9988' });
    expect(badChange.status).toBe(401);

    // 3. Successfully change PIN
    const goodChange = await request(app)
      .post('/api/auth/change')
      .send({ current_secret: '1122', new_pin: '9988' });
    expect(goodChange.status).toBe(200);

    // 4. Old PIN fails, new PIN succeeds
    await request(app).post('/api/auth/lock');
    const oldAttempt = await request(app).post('/api/auth/unlock').send({ pin: '1122' });
    expect(oldAttempt.status).toBe(401);

    const newAttempt = await request(app).post('/api/auth/unlock').send({ pin: '9988' });
    expect(newAttempt.status).toBe(200);
  });

  it('only lets an ADMIN with the current master change the master password', async () => {
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '1122', password: 'oldMasterKey' });

    // The register PIN is not sufficient, even for a caller with no session.
    const pinOnly = await unauthenticatedRequest(app)
      .post('/api/auth/change')
      .send({ current_secret: '1122', new_password: 'attackerMasterKey' });
    expect(pinOnly.status).toBe(401);

    const adminLogin = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ master_password: 'oldMasterKey' });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.token as string;

    // An ADMIN session plus the PIN is still not sufficient.
    const pinWithAdmin = await unauthenticatedRequest(app)
      .post('/api/auth/change')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ current_secret: '1122', new_password: 'attackerMasterKey' });
    expect(pinWithAdmin.status).toBe(401);

    // Wrong current master is rejected.
    const wrongMaster = await unauthenticatedRequest(app)
      .post('/api/auth/change')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ current_secret: 'wrongMasterKey', new_password: 'attackerMasterKey' });
    expect(wrongMaster.status).toBe(401);

    // ADMIN + current master succeeds.
    const changed = await unauthenticatedRequest(app)
      .post('/api/auth/change')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ current_secret: 'oldMasterKey', new_password: 'newMasterKey123' });
    expect(changed.status).toBe(200);

    const oldLogin = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ master_password: 'oldMasterKey' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ master_password: 'newMasterKey123' });
    expect(newLogin.status).toBe(200);
  });

  it('rejects short and common master passwords at setup and on change', async () => {
    const short = await unauthenticatedRequest(app)
      .post('/api/auth/setup')
      .send({ pin: '1234', password: 'short' });
    expect(short.status).toBe(400);
    expect(short.body.error).toMatch(/au moins 8/i);

    const common = await unauthenticatedRequest(app)
      .post('/api/auth/setup')
      .send({ pin: '1234', password: 'password' });
    expect(common.status).toBe(400);
    expect(common.body.error).toMatch(/too common/i);

    const ok = await unauthenticatedRequest(app)
      .post('/api/auth/setup')
      .send({ pin: '1234', password: 'A-strong-passphrase-2026' });
    expect(ok.status).toBe(200);

    const login = await unauthenticatedRequest(app)
      .post('/api/auth/session')
      .send({ master_password: 'A-strong-passphrase-2026' });
    expect(login.status).toBe(200);

    const weakChange = await unauthenticatedRequest(app)
      .post('/api/auth/change')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ current_secret: 'A-strong-passphrase-2026', new_password: '12345678' });
    expect(weakChange.status).toBe(400);
    expect(weakChange.body.error).toMatch(/too common/i);
  });

  it('triggers HTTP 429 lockout after 5 consecutive failed unlock attempts', async () => {
    // 1. Initial setup
    await request(app)
      .post('/api/auth/setup')
      .send({ pin: '7788', password: 'secureMasterKey123' });

    // 2. Lock session
    await request(app).post('/api/auth/lock');

    // 3. Make 4 wrong attempts -> each returns 401 with attempts_left
    for (let i = 1; i <= 4; i++) {
      const res = await request(app).post('/api/auth/unlock').send({ pin: '0000' });
      expect(res.status).toBe(401);
      expect(res.body.attempts_left).toBe(5 - i);
    }

    // 4. 5th wrong attempt triggers lockout -> 429
    const resLockout = await request(app).post('/api/auth/unlock').send({ pin: '0000' });
    expect(resLockout.status).toBe(429);
    expect(resLockout.body.retry_after_seconds).toBeGreaterThan(0);

    // 5. Even providing the correct PIN during lockout returns 429
    const resDuringLockout = await request(app).post('/api/auth/unlock').send({ pin: '7788' });
    expect(resDuringLockout.status).toBe(429);

    // 6. Fast-forward lockouts in DB settings to test recovery. PIN attempts
    // without a device id count in the shared __no_device__ bucket (T8); the
    // legacy master key is fast-forwarded too for the pre-T8 assertion path.
    const db = getDb();
    const past = new Date(Date.now() - 1000).toISOString();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_locked_until', ?)").run(past);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_device_locked_until:__no_device__', ?)").run(past);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('auth_shop_locked_until', ?)").run(past);

    // 7. Now correct PIN unlocks successfully and resets the device failures
    const resUnlocked = await request(app).post('/api/auth/unlock').send({ pin: '7788' });
    expect(resUnlocked.status).toBe(200);
    expect(resUnlocked.body.unlocked).toBe(true);

    const failRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auth_device_attempts:__no_device__'").get();
    expect(failRow).toBeUndefined();
    const shopRow: any = db.prepare("SELECT value FROM settings WHERE key = 'auth_shop_failed_attempts'").get();
    expect(shopRow?.value).toBe('0');
  });

  it('setup returns an ADMIN session that can complete module onboarding', async () => {
    const setup = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '4455', password: 'setupMasterKey123' });
    expect(setup.status).toBe(200);
    expect(setup.body.token).toBeTruthy();

    const onboarding = await unauthenticatedRequest(app)
      .put('/api/settings/shop')
      .set('Authorization', `Bearer ${setup.body.token}`)
      .send({
        enabled_modules: ['manufacturing'],
        business_preset: 'MANUFACTURING',
        modules_configured: '1'
      });
    expect(onboarding.status).toBe(200);
    expect(JSON.parse(onboarding.body.enabled_modules)).toEqual(['manufacturing']);
  });

  it('repairs a legacy configured_hash through first-run setup, not dev credentials', async () => {
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pin_hash', 'configured_hash')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('master_password_hash', 'legacy')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_auth_configured', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('is_locked', 'false')").run();

    cleanupOldSettings(db);

    const status = await request(app).get('/api/auth/status');
    expect(status.body.configured).toBe(false);
    expect(status.body.locked).toBe(true);

    const setup = await request(app)
      .post('/api/auth/setup')
      .send({ pin: '2468', password: 'newMasterKey123' });
    expect(setup.status).toBe(200);

    const unlock = await request(app).post('/api/auth/unlock').send({ pin: '2468' });
    expect(unlock.status).toBe(200);

    const oldDevPin = await request(app).post('/api/auth/unlock').send({ pin: '1234' });
    expect(oldDevPin.status).toBe(401);
  });
});
