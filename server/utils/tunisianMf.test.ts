import { describe, expect, it } from 'vitest';
import { computeMfControlKey, parseTunisianMf, normalizeMfForTej, validateMfForWrite } from '../../shared/tunisianMf.js';

describe('Tunisian matricule fiscal parser', () => {
  it('decodes a personne morale from the full MF', () => {
    const info = parseTunisianMf('1168830/P/A/M/000');
    expect(info).toMatchObject({
      normalized: '1168830PAM000',
      core: '1168830P',
      fiscalNumber: '1168830',
      controlKey: 'P',
      tvaCode: 'A',
      categoryCode: 'M',
      establishment: '000',
      category: 'PM',
      isFull: true,
      isValid: true
    });
  });

  it('decodes commerçant and profession libérale as PP', () => {
    expect(parseTunisianMf('1168830/P/A/C/000').category).toBe('PP');
    expect(parseTunisianMf('1168830/P/A/P/000').category).toBe('PP');
  });

  it('does not force PP/PM for N or E categories', () => {
    const employer = parseTunisianMf('1168830/P/A/N/000');
    expect(employer.category).toBeNull();
    expect(employer.categoryLabel).toMatch(/employeur/i);

    const branch = parseTunisianMf('1168830/P/A/E/001');
    expect(branch.category).toBeNull();
    expect(branch.categoryLabel).toMatch(/établissement secondaire/i);
  });

  it('keeps the core 8-character MF but cannot determine PP/PM', () => {
    const short = parseTunisianMf('0029548J');
    expect(short.core).toBe('0029548J');
    expect(short.category).toBeNull();
    expect(short.isFull).toBe(false);
    expect(short.isValid).toBe(true);
  });

  it('rejects invalid control keys and lengths', () => {
    expect(parseTunisianMf('1168830I').isValid).toBe(false);
    expect(parseTunisianMf('1168830PAM00').isValid).toBe(false);
  });

  it('computes and checks the control letter', () => {
    expect(computeMfControlKey('1168830')).toBe('P');
    expect(computeMfControlKey('0029548')).toBe('J');
    expect(computeMfControlKey('1234567')).toBe('R');
    expect(computeMfControlKey('9876543')).toBe('N');
    expect(parseTunisianMf('1234567R').isValid).toBe(true);
    const wrong = parseTunisianMf('1234567A');
    expect(wrong.isValid).toBe(false);
    expect(wrong.expectedControlKey).toBe('R');
    expect(wrong.issues.join(' ')).toMatch(/attendu: R/);
  });

  it('validates structured MFs on write but leaves legacy free text alone', () => {
    expect(validateMfForWrite('1234567R').ok).toBe(true);
    expect(validateMfForWrite('1234567A').ok).toBe(false);
    expect(validateMfForWrite('MF-FIGE').ok).toBe(true);
    expect(validateMfForWrite('').ok).toBe(true);
  });

  it('normalizes the core identifier accepted by TEJ', () => {
    expect(normalizeMfForTej('1168830/P/A/M/000')).toBe('1168830P');
    expect(normalizeMfForTej(' 1168830 p ')).toBe('1168830P');
  });
});
