/**
 * Drives the real Hangar window against a fake GitHub and a sample app: connect, install, start,
 * pair, update, go back, uninstall. `SHOTS=<folder>` also saves screenshots.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, type Locator, type Page } from 'playwright-core';
import { fakeGitHub, TOKEN } from './fake-github.ts';

const electron: unknown = createRequire(import.meta.url)('electron');
assert(typeof electron === 'string');
const shots = process.env.SHOTS;
const root = await mkdtemp(join(tmpdir(), 'hangar-e2e-'));
const flights = join(root, 'my flights & films');
await mkdir(flights);
const github = await fakeGitHub();
const data = join(root, 'Hangar', 'apps', 'clement75000--sim-pilot', 'data');
const APP = 'http://127.0.0.1:4391';
const DEVICE = 'http://127.0.0.1:4392';

const app = await _electron.launch({
  executablePath: electron,
  args: [
    ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []),
    `--user-data-dir=${join(root, 'electron')}`,
    '.',
  ],
  env: { ...process.env, LOCALAPPDATA: root, HANGAR_TEST_API: github.url },
});
const output: string[] = [];
app.process().stdout?.on('data', (chunk) => output.push(String(chunk)));
app.process().stderr?.on('data', (chunk) => output.push(String(chunk)));

let page: Page | undefined;
const step = (name: string) => {
  console.log(`- ${name}`);
};
const about = async (): Promise<unknown> => (await fetch(`${APP}/about`)).json();
const gone = (url: string) =>
  fetch(url).then(
    () => false,
    () => true,
  );
const work = async () => (await readFile(join(data, 'work.txt'))).length;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(what: string, check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await pause(100);
  }
  assert.fail(`Never happened: ${what}`);
}
async function endWork() {
  const pid = Number(await readFile(join(data, 'work.pid'), 'utf8').catch(() => '0'));
  if (pid > 0) {
    try {
      process.kill(pid);
    } catch {
      // already gone
    }
  }
}

try {
  page = await app.firstWindow();
  const window = page;
  window.setDefaultTimeout(10_000);
  const button = (name: string | RegExp) => window.getByRole('button', { name, exact: true });
  const shot = async (name: string) => {
    if (!shots) return;
    await window.screenshot({ path: join(shots, `${name}.png`) });
  };
  const inSight = async (what: Locator) => {
    const box = await what.boundingBox();
    const height = await window.evaluate(() => innerHeight);
    return box !== null && box.y >= 0 && box.y < height;
  };
  const tab = (name: RegExp) => window.getByRole('tab', { name });
  const text = (words: string | RegExp) => window.getByText(words).first();

  step('a public repository never asks for a token');
  await button(/^Flight Studio/i).click();
  await text(/has published nothing/).waitFor();
  assert.equal(await button('Add your GitHub token').count(), 0);
  await button('Connect a repository').click();
  await button('Look at clement75000/notes').waitFor();
  assert.equal(await text(/Save a GitHub token/).count(), 0);
  await shot('0-public');

  step('without a token, a private repository is explained');
  await button(/^Sim Pilot/i).click();
  await text(/save a GitHub token in Settings/).waitFor();
  await shot('1-no-token');

  step('a saved token opens it');
  await button('Add your GitHub token').click();
  await shot('2-settings');
  await window.getByLabel('GitHub token').fill(TOKEN);
  await button('Save the token').click();
  await text(/A token is saved. It ends on/).waitFor();
  assert(!(await window.content()).includes(TOKEN));
  const stored = await readFile(join(root, 'Hangar', 'github-token.bin'));
  assert(!stored.includes(TOKEN), 'the token is stored as is');

  step('a repository without hangar.json gets the template');
  await button('Connect a repository').click();
  await button('Look at clement75000/notes').click();
  await text(/has no hangar.json yet/).waitFor();
  assert(await inSight(text(/has no hangar.json yet/)), 'what was found is out of sight');
  await shot('3-connect');

  step('an app without a release says so');
  await button(/^Flight Studio/).click();
  await text(/has published nothing/).waitFor();

  step('install');
  await button(/^Sim Pilot/).click();
  await button('Install').first().click();
  await button('Start').first().waitFor();
  await shot('4-installed');

  step('it asks for its folder before it starts');
  await button('Start').first().click();
  await text('Choose first: Flights folder.').waitFor();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, flights);
  await tab(/^What it needs 1 missing/).click();
  await button('Choose: Flights folder').click();
  await text(flights).waitFor();

  step('start, and open the address the app gave');
  await button('Start').first().click();
  await button('Open').waitFor();
  assert.deepEqual(await about(), { version: '1.0.0', flights });
  await until('the browser opens', () =>
    Promise.resolve(output.join('').includes(`opened ${APP}/?key=once`)),
  );
  const log = await readFile(join(root, 'Hangar', 'logs', 'clement75000--sim-pilot.log'), 'utf8');
  assert(!log.includes('key=once'), 'the one-time key is in the log');

  step('pair a device with the code shown, then remove it');
  await tab(/^Other devices/).click();
  await window.getByRole('switch').click();
  await button('Show a pairing code').click();
  const digits = (await window.locator('.digits').innerText()).replaceAll(/\D/g, '');
  await shot('5-pairing');
  const pair = (code: string) =>
    fetch(`${DEVICE}/pair`, { method: 'POST', body: JSON.stringify({ code }) });
  assert.equal((await pair('000000')).status, 401);
  assert.equal((await pair(digits)).status, 200);
  const visit = async () => (await fetch(DEVICE, { headers: { Cookie: 'device=tablet' } })).status;
  assert.equal(await visit(), 200);
  await text('iPad, Safari').waitFor();
  await shot('6-paired');
  await tab(/^Other devices/).press('ArrowRight');
  await window.getByRole('tabpanel', { name: /^What it needs/ }).waitFor();
  await tab(/^What it needs/).press('End');
  await window.getByRole('tabpanel', { name: /^On this computer/ }).waitFor();
  await tab(/^On this computer/).press('ArrowRight');
  await window.getByRole('tabpanel', { name: /^Other devices/ }).waitFor();
  if (shots) {
    for (const [name, title] of [
      ['needs', /^What it needs/],
      ['version', /^Version/],
      ['place', /^On this computer/],
      ['devices', /^Other devices/],
    ] as const) {
      await tab(title).click();
      await shot(`6-tab-${name}`);
    }
    await window.emulateMedia({ colorScheme: 'dark' });
    await shot('6-dark');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(620, 820);
    });
    await pause(300);
    await shot('6-narrow');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(620, 480);
    });
    await tab(/^What it needs/).click();
    await pause(300);
    await shot('6-low');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(620, 820);
    });
    await tab(/^Other devices/).click();
    await window.emulateMedia({ colorScheme: 'light' });
  }
  await button('Remove iPad, Safari').click();
  await text('iPad, Safari').waitFor({ state: 'detached' });
  assert.equal(await visit(), 401);

  step('update while it runs: it comes back as the new version');
  github.publishUpdate();
  await tab(/^Version/).click();
  await button('Check for updates').click();
  await button('Update to 1.1.0').waitFor();
  await text('Plan a flight by voice').waitFor();
  await shot('7-update');
  await endWork();
  await text('Updating restarts Sim Pilot.').waitFor();
  await button('Update to 1.1.0').click();
  await until('version 1.1.0 runs', async () => {
    const running = await about().catch(() => null);
    return JSON.stringify(running).includes('1.1.0');
  });

  await text('1.1.0 is the newest.').waitFor();

  step('stopping the app leaves its long work alone');
  await button('Open').waitFor();
  await button('Stop').click();
  await text('Stopped').waitFor();
  assert(await gone(APP));
  const before = await work();
  await pause(600);
  assert((await work()) > before, 'the work ended with the app');
  await endWork();

  step('stop right after start');
  await button('Start').first().click();
  await button('Stop').click();
  await text('Stopped').waitFor();
  await pause(500);
  assert(await gone(APP));
  await endWork();

  step('go back');
  await button('Go back to 1.0.0').click();
  await button('Update to 1.1.0').waitFor();
  await button('Start').first().click();
  await button('Open').waitFor();
  assert.deepEqual(await about(), { version: '1.0.0', flights });

  step('closing Hangar asks first, since an app runs');
  await app.evaluate(({ dialog, BrowserWindow }) => {
    dialog.showMessageBoxSync = () => 1;
    BrowserWindow.getAllWindows()[0]?.close();
  });
  await pause(300);
  assert.equal(await gone(`${APP}/about`), false);

  step('a repository replaced by another one is refused');
  github.replaceRepository();
  await button('Check for updates').click();
  const refused = window.getByRole('tabpanel', { name: /^Version/ }).getByRole('alert');
  await refused.waitFor();
  assert.match(await refused.innerText(), /is not the repository you connected/);
  assert(await inSight(refused), 'the error is out of sight');
  await shot('8-replaced');

  step('uninstall, with its data');
  await endWork();
  await tab(/^On this computer/).click();
  await tab(/^Version Problem/).waitFor();
  await button('Uninstall').click();
  await window.getByRole('dialog').getByLabel('Also delete its settings and data').check();
  await shot('9-uninstall');
  await window.getByRole('dialog').getByRole('button', { name: 'Uninstall' }).click();
  await button('Install').first().waitFor();
  assert(await gone(APP));
  assert(!existsSync(data), 'the data is still there');
  assert(existsSync(flights), 'the person’s own folder is gone');

  step('with public repositories only, settings ask for no token');
  await button('Disconnect the repository').click();
  await window.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await button(/^Sim Pilot/i).waitFor({ state: 'detached' });
  await button('Settings').click();
  await text(/No token is needed/).waitFor();
  await button('Remove it').click();
  await window.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await button('Remove it').click();
  await window.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await text('Add a token for a private repository').waitFor();
  assert.equal(await window.getByLabel('GitHub token').isVisible(), false);
  await shot('10-no-token-needed');
  await tab(/^Hangar/).click();
  await text(/^Version \d/).waitFor();
  await shot('11-hangar');

  console.log('All steps passed.');
} catch (error) {
  console.error(output.join(''));
  if (page && shots)
    await page.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined);
  if (page)
    console.error(
      await page
        .locator('main')
        .innerText()
        .catch(() => ''),
    );
  throw error;
} finally {
  await endWork();
  await app
    .evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 0;
    })
    .catch(() => undefined);
  await app.close();
  github.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
