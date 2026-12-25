import { join } from 'node:path';
import { fill, type Manifest } from './manifest.ts';

export interface LaunchContext {
  buildDir: string;
  dataDir: string;
  port: number | undefined;
  folders: Readonly<Record<string, string>>;
}

export interface Launch {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Folders of the build for PATH. */
  path: string[];
}

/** Labels of the folders the app needs and nobody has chosen yet. */
export const missingFolders = (manifest: Manifest, folders: Readonly<Record<string, string>>) =>
  manifest.folders.filter(({ id }) => !folders[id]).map(({ label }) => label);

/** Command, arguments and environment to start an installed build. */
export function resolveLaunch({ run }: Manifest, context: LaunchContext): Launch {
  const { buildDir, dataDir, port, folders } = context;
  const values = new Map([
    ['build', buildDir],
    ['data', dataDir],
    ...(port === undefined ? [] : [['port', String(port)] as const]),
    ...Object.entries(folders).map(([id, path]) => [`folder:${id}`, path] as const),
  ]);
  return {
    command: join(buildDir, run.command),
    args: run.args.map((arg) => fill(arg, values)),
    cwd: run.cwd ? join(buildDir, run.cwd) : buildDir,
    env: Object.fromEntries(Object.entries(run.env).map(([k, v]) => [k, fill(v, values)])),
    path: run.path.map((folder) => join(buildDir, folder)),
  };
}

/** The address if it is on this computer, over http; undefined otherwise. */
export function localUrl(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  return url.protocol === 'http:' && local && !url.username ? url.href : undefined;
}

/** The app's address in one line of its output, when the line gives it. */
export function addressIn(pattern: string, line: string): string | undefined {
  if (line.length > 2000) return undefined;
  const address = new RegExp(pattern).exec(line)?.[1];
  return address === undefined ? undefined : localUrl(address);
}

/** Hides one-time keys in what goes to the log: whoever reads the log must not get in. */
export const withoutSecrets = (line: string) =>
  line
    .replace(/([?&](?:key|token|code|secret)=)[^&\s"']+/gi, '$1…')
    .replace(/(pairing code\W{0,3})\d{3}\s?\d{3}/gi, '$1…');
