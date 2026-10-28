import { describe, it, expect } from 'vitest';
import { amountToFrenchWordsTND, integerToFrenchWords } from '../server/utils/numberToWordsFrench.js';

describe('French Number to Words Converter for TND', () => {
  it('converts basic integers correctly', () => {
    expect(integerToFrenchWords(0)).toBe('zéro');
    expect(integerToFrenchWords(1)).toBe('un');
    expect(integerToFrenchWords(15)).toBe('quinze');
    expect(integerToFrenchWords(20)).toBe('vingt');
    expect(integerToFrenchWords(21)).toBe('vingt et un');
    expect(integerToFrenchWords(35)).toBe('trente-cinq');
    expect(integerToFrenchWords(71)).toBe('soixante et onze');
    expect(integerToFrenchWords(75)).toBe('soixante-quinze');
    expect(integerToFrenchWords(80)).toBe('quatre-vingts');
    expect(integerToFrenchWords(82)).toBe('quatre-vingt-deux');
    expect(integerToFrenchWords(99)).toBe('quatre-vingt-dix-neuf');
    expect(integerToFrenchWords(100)).toBe('cent');
    expect(integerToFrenchWords(200)).toBe('deux cents');
    expect(integerToFrenchWords(205)).toBe('deux cent cinq');
    expect(integerToFrenchWords(1000)).toBe('mille');
    expect(integerToFrenchWords(1250)).toBe('mille deux cent cinquante');
    expect(integerToFrenchWords(1000000)).toBe('un million');
  });

  it('converts TND amounts with millimes into formal accounting French', () => {
    expect(amountToFrenchWordsTND(1450.000)).toBe('mille quatre cent cinquante dinars et zéro millime');
    expect(amountToFrenchWordsTND(25.750)).toBe('vingt-cinq dinars et sept cent cinquante millimes');
    expect(amountToFrenchWordsTND(1.000)).toBe('un dinar et zéro millime');
    expect(amountToFrenchWordsTND(0.500)).toBe('zéro dinar et cinq cents millimes');
    expect(amountToFrenchWordsTND(0.001)).toBe('zéro dinar et un millime');
  });

  it('formats check strings with capitalization and framing stars', () => {
    const formatted = amountToFrenchWordsTND(1450.000, { checkFormatting: true });
    expect(formatted).toBe('*** Mille quatre cent cinquante dinars et zéro millime ***');
  });
});
