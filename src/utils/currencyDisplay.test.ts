import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '../..');

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [full] : [];
  });
}

describe('currency display contract', () => {
  it('never appends a second DT to formatMoney output', () => {
    const offenders: string[] = [];
    for (const file of walk(path.join(root, 'src/components'))) {
      const source = fs.readFileSync(file, 'utf8');
      const lines = source.split('\n');
      lines.forEach((line, index) => {
        if (line.includes('formatMoney(') && /formatMoney\([^)\n]*\)\}?\s*DT/.test(line)) {
          offenders.push(`${path.relative(root, file)}:${index + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
