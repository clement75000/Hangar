import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { MANIFEST_FILE, parseManifest, type Manifest } from './manifest.ts';
import type { Build } from './releases.ts';
import { installStateSchema, parseStored, type InstallState } from './state.ts';

/**
 * Install layout under an app's `root` (%LOCALAPPDATA%\Hangar\apps\<app>):
 *   versions/<version>/   one extracted build each
 *   install.json          the current and previous builds
 */
export const versionsDir = (root: string) => join(root, 'versions');
const statePath = (root: string) => join(root, 'install.json');

export class InstallError extends Error {}

export function buildDir(root: string, build: Pick<Build, 'version'>): string {
  return join(versionsDir(root), build.version);
}

export async function readInstallState(root: string): Promise<InstallState> {
  const raw = await readFile(statePath(root), 'utf8').catch(() => undefined);
  return parseStored(installStateSchema, raw, {});
}

async function writeInstallState(root: string, state: InstallState): Promise<void> {
  await mkdir(root, { recursive: true });
  const target = statePath(root);
  await writeFile(`${target}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  await rename(`${target}.tmp`, target);
}

/** hangar.json of an installed build: how to run that build, whatever the repository says now. */
export async function installedManifest(root: string, build: Pick<Build, 'version'>) {
  return readManifest(buildDir(root, build));
}

async function readManifest(folder: string): Promise<Manifest> {
  const json = await readFile(join(folder, MANIFEST_FILE), 'utf8').catch(() => undefined);
  if (json === undefined) throw new InstallError(`The package has no ${MANIFEST_FILE}.`);
  return parseManifest(json);
}

/**
 * Deletes a folder whole or not at all: Windows refuses to rename one with a program still
 * running, such as a recording started by an earlier version, and it then stays complete.
 */
async function removeFolder(folder: string): Promise<boolean> {
  const doomed = `${folder}.removed`;
  await rm(doomed, { recursive: true, force: true }).catch(() => undefined);
  try {
    await rename(folder, doomed);
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT';
  }
  await rm(doomed, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
  return true;
}

const IN_USE = 'Something the app started is still running, such as a recording. Try again later.';

/**
 * Verifies `zip` against the build's checksum, extracts it next to the other versions, checks it
 * is the app `appId` and makes it current. The build it replaces becomes `previous`; older ones are deleted.
 */
export async function installBuild(
  root: string,
  build: Build,
  zip: Buffer,
  appId: string,
): Promise<InstallState> {
  const digest = createHash('sha256').update(zip).digest('hex');
  if (digest !== build.sha256)
    throw new InstallError('The download is corrupt (checksum mismatch).');

  const target = buildDir(root, build);
  const partial = `${target}.partial`;
  await rm(partial, { recursive: true, force: true });
  await extractZip(zip, partial);

  try {
    const manifest = await readManifest(partial);
    if (manifest.id !== appId) {
      throw new InstallError(`The package holds ${manifest.id}, not ${appId}.`);
    }
    await access(join(partial, manifest.run.command)).catch(() => {
      throw new InstallError(`The package has no ${manifest.run.command}.`);
    });
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }

  if (!(await removeFolder(target))) {
    await rm(partial, { recursive: true, force: true });
    throw new InstallError(IN_USE);
  }
  await rename(partial, target);

  const before = await readInstallState(root);
  const state: InstallState = { current: build };
  const previous = before.current?.version === build.version ? before.previous : before.current;
  if (previous) state.previous = previous;
  await writeInstallState(root, state);
  await prune(root, state);
  return state;
}

/** Makes the previous build current again. */
export async function rollback(root: string): Promise<InstallState> {
  const { current, previous } = await readInstallState(root);
  if (!previous) throw new InstallError('There is no previous version to go back to.');
  const state: InstallState = { current: previous };
  if (current) state.previous = current;
  await writeInstallState(root, state);
  return state;
}

/**
 * Removes the app: every build and install.json, and its data folder unless `keepData`.
 * The data folder (paired devices, caches) survives so a reinstall picks up where it left off.
 */
export async function uninstall(
  root: string,
  dataDir: string,
  { keepData }: { keepData: boolean },
): Promise<InstallState> {
  if (!(await removeFolder(versionsDir(root)))) throw new InstallError(IN_USE);
  await rm(statePath(root), { force: true });
  if (!keepData) await rm(dataDir, { recursive: true, force: true });
  return {};
}

/** Deletes every version folder that is neither current nor previous. */
export async function prune(root: string, state: InstallState): Promise<void> {
  const keep = new Set([state.current?.version, state.previous?.version]);
  const entries = await readdir(versionsDir(root)).catch(() => []);
  for (const name of entries) {
    if (!keep.has(name)) await removeFolder(join(versionsDir(root), name));
  }
}

function openZip(zip: Buffer): Promise<yauzl.ZipFile> {
  return new Promise((resolveZip, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (error, zipFile) => {
      if (error) reject(new InstallError(`The package is not a valid zip: ${error.message}`));
      else resolveZip(zipFile);
    });
  });
}

export async function extractZip(zip: Buffer, target: string): Promise<void> {
  const root = resolve(target);
  await mkdir(root, { recursive: true });
  const zipFile = await openZip(zip);
  await new Promise<void>((done, reject) => {
    zipFile.on('error', reject);
    zipFile.on('end', () => {
      done();
    });
    zipFile.on('entry', (entry: yauzl.Entry) => {
      const path = resolve(root, entry.fileName);
      if (!path.startsWith(root + sep) || entry.fileName.includes(':')) {
        reject(new InstallError(`Unsafe path in package: ${entry.fileName}`));
        zipFile.close();
        return;
      }
      if (entry.fileName.endsWith('/')) {
        mkdir(path, { recursive: true }).then(() => {
          zipFile.readEntry();
        }, reject);
        return;
      }
      zipFile.openReadStream(entry, (error, stream) => {
        if (error) {
          reject(error);
          return;
        }
        mkdir(dirname(path), { recursive: true })
          .then(() => pipeline(stream, createWriteStream(path)))
          .then(() => {
            zipFile.readEntry();
          }, reject);
      });
    });
    zipFile.readEntry();
  });
}
