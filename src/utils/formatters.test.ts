import { describe, it, expect } from 'vitest';
import { sanitizeNumericInput } from './formatters';

describe('formatters - sanitizeNumericInput', () => {
  it('handles empty string and falsy input', () => {
    expect(sanitizeNumericInput('')).toBe('');
    expect(sanitizeNumericInput(null as any)).toBe('');
    expect(sanitizeNumericInput(undefined as any)).toBe('');
  });

  it('keeps single zero intact', () => {
    expect(sanitizeNumericInput('0')).toBe('0');
  });

  it('strips leading zeros before another digit', () => {
    expect(sanitizeNumericInput('05')).toBe('5');
    expect(sanitizeNumericInput('005')).toBe('5');
    expect(sanitizeNumericInput('000123')).toBe('123');
    expect(sanitizeNumericInput('00')).toBe('0');
    expect(sanitizeNumericInput('000')).toBe('0');
  });

  it('preserves valid decimals starting with zero', () => {
    expect(sanitizeNumericInput('0.')).toBe('0.');
    expect(sanitizeNumericInput('0.0')).toBe('0.0');
    expect(sanitizeNumericInput('0.5')).toBe('0.5');
    expect(sanitizeNumericInput('0.000')).toBe('0.000');
    expect(sanitizeNumericInput('0.005')).toBe('0.005');
  });

  it('strips redundant leading zeros before a decimal zero (e.g. 00.5 -> 0.5)', () => {
    expect(sanitizeNumericInput('00.5')).toBe('0.5');
  });

  it('handles negative numbers', () => {
    expect(sanitizeNumericInput('-05')).toBe('-5');
    expect(sanitizeNumericInput('-005')).toBe('-5');
    expect(sanitizeNumericInput('-0.5')).toBe('-0.5');
    expect(sanitizeNumericInput('-0')).toBe('-0');
    expect(sanitizeNumericInput('-5')).toBe('-5');
  });

  it('leaves normal numbers intact', () => {
    expect(sanitizeNumericInput('5')).toBe('5');
    expect(sanitizeNumericInput('50')).toBe('50');
    expect(sanitizeNumericInput('100.500')).toBe('100.500');
  });
});
