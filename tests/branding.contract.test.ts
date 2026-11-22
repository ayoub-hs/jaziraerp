import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

describe('business-neutral branding contract', () => {
  it('keeps native and web app labels neutral', () => {
    const android = read('android/app/src/main/res/values/strings.xml');
    expect(android).toContain('<string name="app_name">ERP &amp; POS</string>');
    expect(android).not.toContain('JaziraERP');
    expect(read('capacitor.config.ts')).not.toContain("appName: 'JaziraERP'");
    // `npx cap sync` generates this file and android/.gitignore excludes it, so
    // a clean clone/CI run must not require it. When present, keep the guard.
    const generatedCapacitorConfig = 'android/app/src/main/assets/capacitor.config.json';
    if (fs.existsSync(path.join(root, generatedCapacitorConfig))) {
      expect(read(generatedCapacitorConfig)).not.toContain('"appName": "JaziraERP"');
    }
    expect(read('index.html')).toContain('<title>ERP & POS</title>');
    expect(read('public/manifest.webmanifest')).toContain('"name": "ERP & POS"');
  });

  it('does not leak the old shop or city defaults into user-facing settings', () => {
    const settingsDir = 'src/components/backoffice/tabs/settings';
    const settingsSources = [
      'src/components/backoffice/tabs/SettingsTab.tsx',
      ...fs.readdirSync(path.join(root, settingsDir))
        .filter(file => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
        .map(file => `${settingsDir}/${file}`)
    ];
    for (const source of settingsSources) {
      const contents = read(source);
      expect(contents, source).not.toContain('El May, Djerba');
      expect(contents, source).not.toContain('jazira_backups');
    }

    const serverSettings = read('server/routes/settings.ts');
    expect(serverSettings).not.toContain("check_default_city: 'Sfax'");
    expect(read('server/routes/commercialPaper.ts')).not.toContain("|| 'Sfax'");
  });

  it('uses a neutral legal archive format identifier', () => {
    expect(read('server/routes/exports.ts')).not.toContain('ALJAZIRA-LEGAL-ARCHIVE');
    expect(read('shared/branding.ts')).toContain("LEGAL_ARCHIVE_FORMAT = 'ERP-LEGAL-ARCHIVE'");
  });

  it('does not seed the old company identity for new installs', () => {
    expect(read('scripts/seed.ts')).not.toContain('Société Al Jazira SHSP');
    expect(read('scripts/seed_dev.ts')).not.toContain('Société Al Jazira SHSP');
  });
});
