/**
 * Checks the packaged Hangar of `pnpm dist` on Windows: its exe is Electron's own, it opens, and
 * its updater replaces an older copy.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { _electron } from 'playwright-core';

const packaged = resolve('release/win-unpacked');
const official: unknown = createRequire(import.meta.url)('electron');
assert(typeof official === 'string');
const hash = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
assert.equal(
  await hash(join(packaged, 'Hangar.exe')),
  await hash(official),
  'Hangar.exe differs from electron.exe: Smart App Control would block it',
);
console.log('- Hangar.exe is Electron’s own');

const root = await mkdtemp(join(tmpdir(), 'hangar-packaged-'));
try {
  const app = await _electron.launch({
    executablePath: join(packaged, 'Hangar.exe'),
    args: [`--user-data-dir=${join(root, 'electron')}`],
    env: { ...process.env, LOCALAPPDATA: root },
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole('heading', { name: 'Sim Pilot' }).waitFor();
    // Both names grow when a newer Hangar is out.
    await page.getByRole('button', { name: /^Settings/ }).click();
    await page.getByRole('tab', { name: /^Hangar/ }).click();
    await page.getByText(/^Version \d/).waitFor();
  } finally {
    // Left open, it locks the folder deleted below, and that error hides the real one.
    await app.close();
  }
  console.log('- it opens');

  const target = join(root, 'installed');
  const staged = join(root, 'updates', '9.9.9');
  await Promise.all([
    cp(packaged, target, { recursive: true }),
    cp(packaged, staged, { recursive: true }),
  ]);
  const inApp = ['resources', 'app', 'new.txt'];
  await writeFile(join(staged, ...inApp), 'new');
  await writeFile(join(target, 'mine.txt'), 'mine');
  await promisify(execFile)(
    join(staged, 'Hangar.exe'),
    [join(staged, 'resources', 'app', 'dist', 'updater.cjs'), target, '9.9.9', 'quiet'],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 90_000 },
  );
  assert.equal(await readFile(join(target, ...inApp), 'utf8'), 'new');
  assert.equal(await readFile(join(target, 'mine.txt'), 'utf8'), 'mine');
  console.log('- it updates an older copy, and leaves other files alone');
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
