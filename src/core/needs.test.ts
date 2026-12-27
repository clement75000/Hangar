import { describe, expect, it } from 'vitest';
import { describeNeeds, isStoreProgram, parseNeed, pathWith, type NeedFacts } from './needs.ts';

const facts = (change: Partial<NeedFacts> = {}): NeedFacts => ({
  tool: () => undefined,
  msfs: undefined,
  hasPlugin: () => false,
  ...change,
});
const PLUGIN = 'plugin:media@clement75000/Claude-Skills';

describe('parseNeed', () => {
  it('knows tools, the simulator and plugins, optional or not', () => {
    expect(parseNeed('ffmpeg?')).toEqual({ kind: 'tool', id: 'ffmpeg', optional: true });
    expect(parseNeed('python?')).toEqual({ kind: 'tool', id: 'python', optional: true });
    expect(parseNeed('msfs')).toEqual({ kind: 'msfs', optional: false });
    expect(parseNeed(PLUGIN)).toMatchObject({ plugin: 'media', marketplace: 'claude-skills' });
  });

  it.each(['', '?', 'toString', 'plugin:', 'plugin:a@b', 'plugin:a@o/r --x', 'plugin:-a@o/r'])(
    'refuses %j',
    (entry) => {
      expect(parseNeed(entry)).toBeUndefined();
    },
  );
});

describe('describeNeeds', () => {
  it('offers to install what is missing, the plugin only once Claude Code is there', () => {
    const [claude, plugin, ffmpeg, msfs] = describeNeeds(
      ['claude-code', PLUGIN, 'ffmpeg?', 'msfs', 'unknown'],
      facts(),
    );
    expect(claude).toMatchObject({ state: 'missing', fix: { kind: 'install' } });
    expect(plugin).toMatchObject({ state: 'missing', fix: undefined });
    expect(ffmpeg).toMatchObject({ id: 'ffmpeg', state: 'optional', fix: { kind: 'install' } });
    expect(msfs).toMatchObject({ state: 'missing', fix: undefined });
  });

  it('says where things are once found', () => {
    const [claude, plugin, msfs] = describeNeeds(
      ['claude-code', PLUGIN, 'msfs?'],
      facts({ tool: () => 'C:/claude.exe', msfs: 'MSFS 2020' }),
    );
    expect(claude).toMatchObject({
      state: 'ok',
      detail: 'C:/claude.exe',
      fix: { kind: 'sign-in' },
    });
    expect(plugin).toMatchObject({ fix: { kind: 'plugin' } });
    expect(msfs).toMatchObject({ state: 'ok', detail: 'MSFS 2020' });
    const [installed] = describeNeeds([PLUGIN], facts({ hasPlugin: () => true }));
    expect(installed).toMatchObject({ state: 'ok', fix: undefined });
  });
});

it('tells the Store’s programs from its stand-in for Python', () => {
  const store = String.raw`C:\Program Files\WindowsApps`;
  const installer = `${store}\\Microsoft.DesktopAppInstaller_1.30.319.0_x64__8wekyb3d8bbwe`;
  expect(isStoreProgram(`${installer}\\winget.exe`)).toBe(true);
  expect(
    isStoreProgram(`${store}\\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\\python3.13.exe`),
  ).toBe(true);
  expect(isStoreProgram(`${installer}\\AppInstallerPythonRedirector.exe`)).toBe(false);
  expect(isStoreProgram(String.raw`D:\gone\python.exe`)).toBe(false);
});

it('puts the app’s own programs after real ones, before the Store’s placeholders', () => {
  const store = String.raw`C:\Users\me\AppData\Local\Microsoft\WindowsApps`;
  expect(pathWith(`C:\\Python;${store};C:\\Git`, ['D:\\app\\python'])).toBe(
    `C:\\Python;D:\\app\\python;${store};C:\\Git`,
  );
  expect(pathWith('C:\\Git;', ['D:\\app'])).toBe('C:\\Git;D:\\app');
});
