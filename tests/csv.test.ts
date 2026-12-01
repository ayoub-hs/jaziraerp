import { describe, expect, it } from 'vitest';
import { parseCsv, parseCsvRecords } from '../shared/csv.js';

describe('CSV parser', () => {
  it('handles quotes, commas, CRLF and a BOM', () => {
    const rows = parseCsv('\uFEFFname,description\r\n"Savon, 1L","say ""hi"""\r\n');
    expect(rows).toEqual([
      ['name', 'description'],
      ['Savon, 1L', 'say "hi"']
    ]);
  });

  it('maps records by header and ignores blank rows', () => {
    expect(parseCsvRecords('name,sku_code\nSavon,SKU-1\n\n')).toEqual([
      { name: 'Savon', sku_code: 'SKU-1' }
    ]);
  });

  it('rejects an unclosed quote', () => {
    expect(() => parseCsv('name,description\n"Savon,1L')).toThrow(/guillemet/i);
  });
});
