import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '../../..');

function read(relative: string): string {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

describe('countertop typography contract', () => {
  it('keeps sale-critical desktop cart text on readable tokens', () => {
    const source = read('src/components/desktop/DesktopPos.tsx');
    expect(source).toContain('text-pos-name font-bold text-on-surface line-clamp-2');
    expect(source).toContain('text-pos-qty font-bold font-mono');
    expect(source).toContain('text-pos-price font-mono font-bold');
    expect(source).toContain('text-xl font-mono font-black text-on-surface bg-transparent');
  });

  it('keeps checkout amount fields at or above the 2026-10 targets', () => {
    const source = read('src/components/shared/CheckoutModal.tsx');
    expect(source).toContain('text-pos-input font-bold font-mono');
    expect(source).toContain('text-3xl font-headline font-black text-primary font-mono');
  });

  it('removes arbitrary sub-12px labels from the POS, checkout and module settings', () => {
    for (const relative of [
      'src/components/desktop/DesktopPos.tsx',
      'src/components/shared/CheckoutModal.tsx',
      'src/components/shared/BusinessPresetWizard.tsx',
      'src/components/backoffice/tabs/SettingsTab.tsx',
      'src/components/backoffice/tabs/settings/SettingsSectionCard.tsx',
      'src/components/backoffice/tabs/settings/SettingsNav.tsx',
      'src/components/backoffice/tabs/settings/CompanySettingsPanel.tsx',
      'src/components/backoffice/tabs/settings/DocumentsSettingsPanel.tsx',
      'src/components/backoffice/tabs/settings/SalesDefaultsPanel.tsx',
      'src/components/backoffice/tabs/settings/ModulesSettingsPanel.tsx',
      'src/components/backoffice/tabs/settings/PaymentsSettingsPanel.tsx',
      'src/components/backoffice/tabs/settings/SecuritySettingsPanel.tsx',
      'src/components/backoffice/tabs/settings/BackupSettingsPanel.tsx'
    ]) {
      const source = read(relative);
      expect(source, relative).not.toMatch(/text-\[(9|10|11)px\]/);
    }
  });
});
