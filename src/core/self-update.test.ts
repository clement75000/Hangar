import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ZipFile } from 'yazl';
import { HANGAR_EXE } from './apply-update.ts';
import {
  canWrite,
  lastUpdateError,
  nextVersion,
  pruneUpdates,
  stagedUpdate,
  stageUpdate,
  updateResultPath,
} from './self-update.ts';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'self-update-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('nextVersion', () => {
  const tags = ['v0.5.1', 'v0.5.0', 'something', ''];

  it('publishes the version of package.json when it is new', () => {
    expect(nextVersion('0.6.0', tags)).toBe('0.6.0');
    expect(nextVersion('0.1.0', [])).toBe('0.1.0');
  });

  it('raises the newest release otherwise', () => {
    expect(nextVersion('0.5.1', tags)).toBe('0.5.2');
    expect(nextVersion('0.5.0', [...tags, 'v0.5.10'])).toBe('0.5.11');
  });

  it('refuses a version that is not x.y.z', () => {
    expect(() => nextVersion('0.6.0-beta', tags)).toThrow('Not x.y.z');
  });
});

async function hangarZip(version: string): Promise<Buffer> {
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from('exe'), HANGAR_EXE);
  zip.addBuffer(Buffer.from(JSON.stringify({ version })), 'resources/app/package.json');
  zip.end();
  const chunks: Buffer[] = [];
  for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe('stageUpdate', () => {
  const stage = (zip: Buffer, version: string) => stageUpdate(root, version, zip);

  it('unpacks a checked download, found again later', async () => {
    const folder = await stage(await hangarZip('0.6.1'), '0.6.1');
    expect(folder).toBe(join(root, '0.6.1'));
    expect(await stagedUpdate(root, '0.6.1')).toBe(folder);
    expect(await stagedUpdate(root, '0.6.2')).toBeUndefined();
  });

  it('keeps nothing of a mislabelled download', async () => {
    const zip = await hangarZip('0.6.1');
    await expect(stage(zip, '0.6.2')).rejects.toThrow('not Hangar 0.6.2');
    expect(await readdir(root)).toEqual([]);
  });

  it('deletes the versions no longer needed', async () => {
    await mkdir(join(root, '0.6.0'));
    await mkdir(join(root, '0.6.1'));
    await writeFile(updateResultPath(root), '{}');
    await pruneUpdates(root, '0.6.1');
    expect(await readdir(root)).toEqual(['0.6.1', 'result.json']);
    await pruneUpdates(join(root, 'missing'));
  });
});

describe('lastUpdateError', () => {
  it('reports the failure of that version only', async () => {
    expect(await lastUpdateError(root, '0.6.1')).toBeUndefined();
    await writeFile(updateResultPath(root), JSON.stringify({ version: '0.6.1', error: 'Busy' }));
    expect(await lastUpdateError(root, '0.6.1')).toBe('Busy');
    expect(await lastUpdateError(root, '0.6.2')).toBeUndefined();
  });
});

describe('canWrite', () => {
  it('tries the folder', async () => {
    expect(await canWrite(root)).toBe(true);
    expect(await readdir(root)).toEqual([]);
    expect(await canWrite(join(root, 'missing'))).toBe(false);
  });
});
