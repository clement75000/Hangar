import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { safeStorage } from 'electron';
import type { HangarPaths } from '../core/paths.ts';
import { parseStored, settingsSchema, type Settings } from '../core/state.ts';

export async function loadSettings(paths: HangarPaths): Promise<Settings> {
  const raw = await readFile(paths.settings, 'utf8').catch(() => undefined);
  return parseStored(settingsSchema, raw, settingsSchema.parse({}));
}

/** Whole or not at all, one write after the other, so a crash never leaves half a file. */
let writing: Promise<void> = Promise.resolve();
export function saveSettings(paths: HangarPaths, settings: Settings): Promise<void> {
  const write = async () => {
    await mkdir(dirname(paths.settings), { recursive: true });
    await writeFile(`${paths.settings}.tmp`, `${JSON.stringify(settings, null, 2)}\n`);
    await rename(`${paths.settings}.tmp`, paths.settings);
  };
  writing = writing.catch(() => undefined).then(write);
  return writing;
}

/** The GitHub token, encrypted for the Windows user account (DPAPI via safeStorage). */
export async function loadToken(paths: HangarPaths): Promise<string | undefined> {
  const data = await readFile(paths.token).catch(() => undefined);
  if (!data || !(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
    if (shouldReEncrypt) await saveToken(paths, result);
    return result;
  } catch {
    return undefined;
  }
}

export async function saveToken(paths: HangarPaths, token: string | undefined): Promise<void> {
  if (!token) {
    await rm(paths.token, { force: true });
    return;
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error('Windows can’t encrypt the token, so it was not saved.');
  }
  await mkdir(dirname(paths.token), { recursive: true });
  await writeFile(paths.token, await safeStorage.encryptStringAsync(token));
}
