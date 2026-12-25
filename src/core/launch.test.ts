import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addressIn, localUrl, missingFolders, resolveLaunch, withoutSecrets } from './launch.ts';
import { parseManifest } from './manifest.ts';

const manifest = parseManifest(
  JSON.stringify({
    schema: 1,
    id: 'a',
    name: 'A',
    description: 'A.',
    asset: 'a-*.zip',
    run: {
      command: 'bin/a.exe',
      args: ['--port={port}', '{folder:flights}', '{build}'],
      cwd: 'app',
      env: { DATA: '{data}' },
      path: ['bin'],
      port: 4500,
      ready: { health: '/' },
    },
    folders: [{ id: 'flights', label: 'Flights folder' }],
  }),
);

it('fills the command line once, so a folder’s name is never read as a placeholder', () => {
  const launch = resolveLaunch(manifest, {
    buildDir: '/b',
    dataDir: '/d',
    port: 5000,
    folders: { flights: '/my {data} & flights' },
  });
  expect(launch).toEqual({
    command: join('/b', 'bin/a.exe'),
    args: ['--port=5000', '/my {data} & flights', '/b'],
    cwd: join('/b', 'app'),
    env: { DATA: '/d' },
    path: [join('/b', 'bin')],
  });
});

it('names the folders still to choose', () => {
  expect(missingFolders(manifest, {})).toEqual(['Flights folder']);
  expect(missingFolders(manifest, { flights: '/f' })).toEqual([]);
});

describe('the app’s address', () => {
  const pattern = String.raw`^Open:\s+(\S+)`;
  it('is read from its output', () => {
    expect(addressIn(pattern, 'Open:  http://127.0.0.1:4391/?key=abc')).toBe(
      'http://127.0.0.1:4391/?key=abc',
    );
    expect(addressIn(pattern, 'Runs: /x')).toBeUndefined();
    expect(addressIn(pattern, `Open: http://127.0.0.1/${'x'.repeat(3000)}`)).toBeUndefined();
  });

  it.each([
    'https://evil.test/',
    'http://127.0.0.1.evil.test/',
    'http://127.0.0.1@evil.test/',
    'http://user@127.0.0.1/',
    'file:///C:/Windows/System32/calc.exe',
    'ms-settings:',
    'nothing',
  ])('is never %s', (address) => {
    expect(localUrl(address)).toBeUndefined();
  });
});

it('keeps keys and pairing codes out of the log', () => {
  expect(withoutSecrets('Open: http://127.0.0.1:1/?key=s3cret&a=1')).toBe(
    'Open: http://127.0.0.1:1/?key=…&a=1',
  );
  expect(withoutSecrets('Pairing code: 123 456 (10 min)')).toBe('Pairing code: … (10 min)');
});
