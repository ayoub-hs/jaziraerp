import { describe, expect, it } from 'vitest';
import { describeApiError, readApiError } from './apiError.js';

describe('API error helper', () => {
  it('reads the server code and message', async () => {
    const res = {
      status: 403,
      json: async () => ({ error: 'Module TEJ désactivé.', code: 'MODULE_DISABLED' })
    } as unknown as Response;

    const info = await readApiError(res, 'fallback');
    expect(info).toEqual({ status: 403, code: 'MODULE_DISABLED', message: 'Module TEJ désactivé.' });
    expect(describeApiError(info, 'fallback')).toContain('Paramètres → Modules');
  });

  it('falls back when the body is not JSON', async () => {
    const res = {
      status: 500,
      json: async () => { throw new Error('invalid json'); }
    } as unknown as Response;

    const info = await readApiError(res, 'Erreur de chargement');
    expect(info.message).toBe('Erreur de chargement');
    expect(describeApiError(info, 'Erreur de chargement')).toBe('Erreur de chargement');
  });

  it('maps auth errors to actionable messages', () => {
    expect(describeApiError({ status: 401, code: 'AUTH_REQUIRED', message: '' }, 'x')).toMatch(/Reconnectez-vous/);
    expect(describeApiError({ status: 403, code: 'ADMIN_REQUIRED', message: '' }, 'x')).toMatch(/administrateur/);
  });
});
