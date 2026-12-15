import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Step 6: AndroidManifest.xml Configuration', () => {
  const manifestPath = path.resolve(__dirname, '../android/app/src/main/AndroidManifest.xml');
  const content = fs.readFileSync(manifestPath, 'utf8');

  it('configures windowSoftInputMode="stateAlwaysHidden|adjustResize" on MainActivity', () => {
    expect(content).toContain('android:windowSoftInputMode="stateAlwaysHidden|adjustResize"');
    expect(content).not.toContain('adjustPan');
  });

  it('does NOT declare WAKE_LOCK permission', () => {
    expect(content).not.toContain('WAKE_LOCK');
  });

  it('leaves hardwareAccelerated at default', () => {
    expect(content).not.toContain('android:hardwareAccelerated');
  });

  it('does NOT allow cleartext traffic (usesCleartextTraffic="true")', () => {
    expect(content).not.toContain('android:usesCleartextTraffic');
  });
});

describe('Android release signing (T26)', () => {
  const gradlePath = path.resolve(__dirname, '../android/app/build.gradle');
  const gradle = fs.readFileSync(gradlePath, 'utf8');
  const gitignore = fs.readFileSync(path.resolve(__dirname, '../android/.gitignore'), 'utf8');

  it('disables platform backup so POS storage/tokens are never auto-backed-up', () => {
    const manifest = fs.readFileSync(path.resolve(__dirname, '../android/app/src/main/AndroidManifest.xml'), 'utf8');
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).not.toContain('android:allowBackup="true"');
  });

  it('signs release builds only from environment-provided keystore settings', () => {
    expect(gradle).toContain("System.getenv('JAZIRA_KEYSTORE_PATH')");
    expect(gradle).toContain("System.getenv('JAZIRA_KEYSTORE_PASSWORD')");
    expect(gradle).toContain("System.getenv('JAZIRA_KEY_ALIAS')");
    expect(gradle).toContain("System.getenv('JAZIRA_KEY_PASSWORD')");
    expect(gradle).toContain('signingConfigs');
    // No committed secrets: passwords/paths are never hardcoded literals.
    expect(gradle).not.toMatch(/storePassword\s*['"][^'"]+['"]/);
    expect(gradle).not.toMatch(/keyPassword\s*['"][^'"]+['"]/);
    expect(gradle).not.toContain('.jks');
    expect(gradle).not.toContain('.keystore');
  });

  it('keeps keystore files out of version control', () => {
    expect(gitignore).toMatch(/^[^#\n]*\*\.jks$/m);
    expect(gitignore).toMatch(/^[^#\n]*\*\.keystore$/m);
  });
});
