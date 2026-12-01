// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readPosCounter, writePosCounter } from './posCounter.js';

describe('posCounter', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('stores and reads the device counter name', () => {
    expect(readPosCounter()).toBeNull();
    writePosCounter('  Téléphone  ');
    expect(localStorage.getItem('jazira_pos_counter')).toBe('Téléphone');
    expect(readPosCounter()).toBe('Téléphone');
  });

  it('clears the counter when given an empty value', () => {
    writePosCounter('Comptoir mobile');
    writePosCounter('   ');
    expect(readPosCounter()).toBeNull();
  });
});
