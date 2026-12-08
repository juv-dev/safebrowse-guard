import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { chromium, expect, test, type BrowserContext } from '@playwright/test';

const rootDir = resolve(import.meta.dirname, '..', '..');
const extensionDir = join(rootDir, 'dist', 'chrome');

interface PackageJson {
  version: string;
}

interface ExtensionManifest {
  name: string;
  manifest_version: number;
  version: string;
  permissions: string[];
}

const packageJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as PackageJson;

let context: BrowserContext;
let profileDir: string;

test.beforeAll(async () => {
  execFileSync(process.execPath, [join(rootDir, 'scripts', 'build-extension.mjs'), 'chrome'], {
    cwd: rootDir,
    stdio: 'pipe',
  });
  profileDir = mkdtempSync(join(tmpdir(), 'safebrowse-e2e-'));
  context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  });
});

test.afterAll(async () => {
  await context.close();
  rmSync(profileDir, { recursive: true, force: true });
});

test.describe('chrome extension', () => {
  test('should register the background service worker from the built bundle', async () => {
    const [worker] = context.serviceWorkers().length > 0
      ? context.serviceWorkers()
      : [await context.waitForEvent('serviceworker')];

    expect(worker?.url()).toMatch(/^chrome-extension:\/\/[a-z]+\/background\.js$/);
  });

  test('should expose the manifest with the audited permissions and release version', async () => {
    const [worker] = context.serviceWorkers().length > 0
      ? context.serviceWorkers()
      : [await context.waitForEvent('serviceworker')];

    const manifest = await worker!.evaluate(
      () =>
        (
          globalThis as unknown as { chrome: { runtime: { getManifest: () => unknown } } }
        ).chrome.runtime.getManifest(),
    ) as ExtensionManifest;

    expect(manifest.name).toBe('SafeBrowse Guard');
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.version).toBe(packageJson.version);
    expect(manifest.permissions).toEqual(['storage', 'tabs']);
  });

  test('should keep regular pages working while the extension is loaded', async () => {
    const page = await context.newPage();
    await page.setContent('<h1>hello</h1>');

    await expect(page.locator('h1')).toHaveText('hello');
  });
});
