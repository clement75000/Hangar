import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import {
  encodePowerShell,
  firewallAdd,
  firewallQuery,
  firewallRemove,
  parsePort,
} from '../core/firewall.ts';
import {
  describeNeeds,
  isStoreProgram,
  parseNeed,
  TOOLS,
  type FixKind,
  type ToolId,
} from '../core/needs.ts';

const run = promisify(execFile);
const onWindows = process.platform === 'win32';
const powershell = async (script: string) =>
  (await run('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true })).stdout;

/** PATH as Windows has it now, so a tool installed after Hangar started is found. */
export async function currentPath(): Promise<string> {
  const own = process.env.PATH ?? '';
  if (!onWindows) return own;
  try {
    const fresh = await powershell(
      "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')",
    );
    const parts = `${fresh.trim()};${own}`.split(';').filter(Boolean);
    return [...new Map(parts.map((part) => [part.toLowerCase(), part])).values()].join(';');
  } catch {
    return own;
  }
}

/** Node can't look behind a shortcut of the Store, and says that there is no such file. */
function isProgram(file: string): boolean {
  if (existsSync(file)) return true;
  try {
    return isStoreProgram(readlinkSync(file));
  } catch {
    return false;
  }
}

function which(program: string, path: string): string | undefined {
  const names = onWindows ? [`${program}.exe`, `${program}.cmd`] : [program];
  for (const folder of path.split(delimiter)) {
    for (const name of names) {
      const file = join(folder, name);
      if (folder && isProgram(file)) return file;
    }
  }
  return undefined;
}

const list = (folder: string) => {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
};

/** Claude Code inside the extension of VS Code or an editor like it. It shares the sign-in. */
function claudeInEditor(): string | undefined {
  for (const editor of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf']) {
    const extensions = join(homedir(), editor, 'extensions');
    const newest = list(extensions)
      .filter((name) => name.startsWith('anthropic.claude-code-'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .reverse();
    for (const name of newest) {
      const exe = join(
        extensions,
        name,
        'resources',
        'native-binary',
        onWindows ? 'claude.exe' : 'claude',
      );
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const findTool = (id: ToolId, path: string) =>
  which(TOOLS[id].program, path) ?? (id === 'claude-code' ? claudeInEditor() : undefined);

function simulator(): string | undefined {
  const { APPDATA: roaming, LOCALAPPDATA: local } = process.env;
  if (!roaming || !local) return undefined;
  const editions = [
    ['2024', join(roaming, 'Microsoft Flight Simulator 2024'), 'Microsoft.Limitless_8wekyb3d8bbwe'],
    [
      '2020',
      join(roaming, 'Microsoft Flight Simulator'),
      'Microsoft.FlightSimulator_8wekyb3d8bbwe',
    ],
  ] as const;
  const found = editions.find(
    ([, steam, store]) =>
      existsSync(join(steam, 'UserCfg.opt')) ||
      existsSync(join(local, 'Packages', store, 'LocalCache', 'UserCfg.opt')),
  );
  return found && `Microsoft Flight Simulator ${found[0]}`;
}

function hasPlugin(marketplace: string, plugin: string): boolean {
  const plugins = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'plugins');
  if (list(join(plugins, 'cache', marketplace, plugin)).length > 0) return true;
  try {
    const installed = readFileSync(join(plugins, 'installed_plugins.json'), 'utf8');
    return installed.includes(`"${plugin}@${marketplace}"`);
  } catch {
    return false;
  }
}

export async function checkNeeds(entries: readonly string[]) {
  const path = await currentPath();
  return describeNeeds(entries, {
    tool: (id) => findTool(id, path),
    msfs: simulator(),
    hasPlugin,
  });
}

/** Runs a command in a console window of its own, where the person sees it and can answer it. */
function inConsole(command: string): Promise<void> {
  return new Promise((done, reject) => {
    // Only fixed commands and checked paths get here, never text from a repository.
    spawn('cmd.exe', ['/d', '/s', '/c', `"start "Hangar" /wait cmd.exe /d /s /c "${command}""`], {
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio: 'ignore',
    })
      .on('error', reject)
      .on('exit', () => {
        done();
      });
  });
}

/** How to run Claude Code without a shell: npm's batch file is skipped for what it runs. */
async function claudeProgram(): Promise<[string, ...string[]]> {
  const path = await currentPath();
  const found = findTool('claude-code', path);
  if (!found) throw new Error('Claude Code was not found. Install it first.');
  if (!/\.cmd$/i.test(found)) return [found];
  const pkg = join(found, '..', 'node_modules', '@anthropic-ai', 'claude-code');
  if (existsSync(join(pkg, 'bin', 'claude.exe'))) return [join(pkg, 'bin', 'claude.exe')];
  const node = which('node', path);
  if (node && existsSync(join(pkg, 'cli.js'))) return [node, join(pkg, 'cli.js')];
  throw new Error('Claude Code is installed in a way Hangar can’t run.');
}

/** Runs the fix Hangar knows for one need of an app. */
export async function fixNeed(entry: string, kind: FixKind): Promise<void> {
  const need = parseNeed(entry);
  if (!need) return;
  if (kind === 'install' && need.kind === 'tool') {
    if (!which('winget', await currentPath())) {
      throw new Error(
        'winget is missing. Get “App Installer” from the Microsoft Store, then try again.',
      );
    }
    await inConsole(
      `winget install -e --id ${TOOLS[need.id].winget} --accept-package-agreements --accept-source-agreements || pause`,
    );
  } else if (kind === 'sign-in') {
    const program = await claudeProgram();
    if (program.some((part) => /["%&^|<>!]/.test(part))) {
      throw new Error('Open Claude Code yourself to sign in: its folder has a special character.');
    }
    await inConsole(program.map((part) => `"${part}"`).join(' '));
  } else if (kind === 'plugin' && need.kind === 'plugin') {
    const [program, ...first] = await claudeProgram();
    const claude = (...args: string[]) =>
      run(program, [...first, 'plugin', ...args], {
        cwd: homedir(),
        windowsHide: true,
        timeout: 300_000,
      });
    // Adding a marketplace that is already there fails: the install then says what is wrong.
    await claude('marketplace', 'add', need.repo, '--scope', 'user').catch(() => undefined);
    await claude('install', `${need.plugin}@${need.marketplace}`, '--scope', 'user');
  }
}

/** The port the rule opens; undefined without a rule. */
export async function firewallPort(rule: string): Promise<number | undefined> {
  if (!onWindows) return undefined;
  return parsePort(await powershell(firewallQuery(rule)).catch(() => ''));
}

/** Runs `script` in an elevated PowerShell: one question from Windows. */
async function elevated(script: string, refused: string): Promise<void> {
  try {
    await powershell(
      `Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${encodePowerShell(script)}'`,
    );
  } catch {
    throw new Error(refused);
  }
}

export const openFirewall = (rule: string, port: number) =>
  elevated(firewallAdd(rule, port), 'Windows did not open the port: the permission was refused.');

export async function closeFirewall(rule: string): Promise<void> {
  if ((await firewallPort(rule)) === undefined) return;
  await elevated(
    firewallRemove(rule),
    'The app is gone, but its firewall rule stays: the permission was refused.',
  );
}
