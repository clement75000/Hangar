import { mkdtemp, readdir, readFile, rename, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { HANGAR_EXE } from './apply-update.ts';
import { extractZip } from './install.ts';
import { compareVersions } from './releases.ts';

/** Hangar's own repository. New versions are read with the saved token, if there is one. */
export const HANGAR_REPO = 'clement75000/Hangar';
/** GitHub's number for it: another repository given the same name is refused. */
export const HANGAR_REPO_ID = 1_511_653_177;
export const HANGAR_ASSET = 'hangar-*-win-x64.zip';

/**
 * The version to publish for a commit on main: the one in package.json when it is newer than
 * every release, else the newest release's with its last number raised.
 */
export function nextVersion(packageVersion: string, tags: readonly string[]): string {
  const plain = /^\d+\.\d+\.\d+$/;
  if (!plain.test(packageVersion)) throw new Error(`Not x.y.z: ${packageVersion}`);
  const newest = tags
    .map((tag) => tag.trim().replace(/^v/, ''))
    .filter((version) => plain.test(version))
    .sort(compareVersions)
    .at(-1);
  if (!newest || compareVersions(packageVersion, newest) > 0) return packageVersion;
  const [major, minor, patch] = newest.split('.').map(Number);
  return `${String(major)}.${String(minor)}.${String((patch ?? 0) + 1)}`;
}

const packageSchema = z.object({ version: z.string() });

/** The version of Hangar unpacked in `folder`; undefined when it isn't a whole one. */
async function versionIn(folder: string): Promise<string | undefined> {
  try {
    const raw = await readFile(join(folder, 'resources', 'app', 'package.json'), 'utf8');
    if (!(await readdir(folder)).includes(HANGAR_EXE)) return undefined;
    return packageSchema.parse(JSON.parse(raw)).version;
  } catch {
    return undefined;
  }
}

/** Where a downloaded version waits, once checked and unpacked; undefined when it isn't there. */
export async function stagedUpdate(root: string, version: string): Promise<string | undefined> {
  const folder = join(root, version);
  return (await versionIn(folder)) === version ? folder : undefined;
}

/** Unpacks a downloaded, checked version under `root`. */
export async function stageUpdate(root: string, version: string, zip: Buffer): Promise<string> {
  const folder = join(root, version);
  const partial = `${folder}.partial`;
  await rm(partial, { recursive: true, force: true });
  await extractZip(zip, partial);
  if ((await versionIn(partial)) !== version) {
    await rm(partial, { recursive: true, force: true });
    throw new Error(`The package is not Hangar ${version}.`);
  }
  await rm(folder, { recursive: true, force: true });
  // Only a whole, checked version ever gets the final name.
  await rename(partial, folder);
  return folder;
}

/** Deletes the downloaded versions but `keep`. One still in use stays until the next time. */
export async function pruneUpdates(root: string, keep?: string): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === keep) continue;
    await rm(join(root, entry.name), { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Whether Hangar may replace its own files (not in Program Files, for example). */
export async function canWrite(folder: string): Promise<boolean> {
  try {
    await rmdir(await mkdtemp(join(folder, '.hangar-')));
    return true;
  } catch {
    return false;
  }
}

/** What the last attempt to replace Hangar did, written by src/updater/updater.ts. */
export const updateResultSchema = z.object({
  version: z.string(),
  error: z.string().optional(),
});
export type UpdateResult = z.infer<typeof updateResultSchema>;
export const updateResultPath = (root: string) => join(root, 'result.json');

/** Why installing `version` failed the last time; undefined when it wasn't tried or worked. */
export async function lastUpdateError(root: string, version: string): Promise<string | undefined> {
  try {
    const result = updateResultSchema.parse(
      JSON.parse(await readFile(updateResultPath(root), 'utf8')),
    );
    return result.version === version ? result.error : undefined;
  } catch {
    return undefined;
  }
}
