/**
 * What an app may ask the computer to have. The list is closed: hangar.json picks from it, and
 * Hangar alone knows how each one is checked and fixed. A trailing `?` makes a need optional.
 */
export const TOOLS = {
  'claude-code': {
    title: 'Claude Code',
    why: 'Does the work with your own Claude account.',
    winget: 'Anthropic.ClaudeCode',
    program: 'claude',
  },
  ffmpeg: {
    title: 'ffmpeg',
    why: 'Records and cuts video.',
    winget: 'Gyan.FFmpeg',
    program: 'ffmpeg',
  },
  node: {
    title: 'Node.js',
    why: 'Runs some of the steps.',
    winget: 'OpenJS.NodeJS.LTS',
    program: 'node',
  },
  python: {
    title: 'Python',
    why: 'Runs some of the app’s tools.',
    winget: 'Python.Python.3.13',
    program: 'python',
  },
  git: { title: 'Git', why: 'Keeps versions of your files.', winget: 'Git.Git', program: 'git' },
  gh: {
    title: 'GitHub CLI',
    why: 'Opens pull requests for you.',
    winget: 'GitHub.cli',
    program: 'gh',
  },
} as const;
export type ToolId = keyof typeof TOOLS;

export type Need = { optional: boolean } & (
  | { kind: 'tool'; id: ToolId }
  | { kind: 'msfs' }
  | { kind: 'plugin'; plugin: string; repo: string; marketplace: string }
);

const isTool = (id: string): id is ToolId => Object.hasOwn(TOOLS, id);

/** Reads one entry of `needs`; undefined when Hangar doesn't know it. */
export function parseNeed(entry: string): Need | undefined {
  const optional = entry.endsWith('?');
  const id = optional ? entry.slice(0, -1) : entry;
  if (isTool(id)) return { kind: 'tool', id, optional };
  if (id === 'msfs') return { kind: 'msfs', optional };
  // plugin:<plugin>@<owner>/<repo>; its marketplace is named after the repository, in lowercase.
  const [, plugin, owner, name] =
    /^plugin:([a-z0-9][a-z0-9-]*)@([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_][\w.-]*)$/.exec(id) ??
    [];
  if (!plugin || !owner || !name) return undefined;
  return {
    kind: 'plugin',
    plugin,
    repo: `${owner}/${name}`,
    marketplace: name.toLowerCase(),
    optional,
  };
}

export const FIXES = ['install', 'sign-in', 'plugin'] as const;
export type FixKind = (typeof FIXES)[number];

/** A need as the window shows it. `id` is the manifest's entry without its `?`. */
export interface NeedStatus {
  id: string;
  title: string;
  detail: string;
  state: 'ok' | 'missing' | 'optional';
  fix: { kind: FixKind; label: string } | undefined;
}

export interface NeedFacts {
  /** Where the tool was found. */
  tool(id: ToolId): string | undefined;
  /** Name of the simulator installed. */
  msfs: string | undefined;
  hasPlugin(marketplace: string, plugin: string): boolean;
}

export function describeNeeds(entries: readonly string[], facts: NeedFacts): NeedStatus[] {
  return entries.flatMap((entry): NeedStatus[] => {
    const need = parseNeed(entry);
    if (!need) return [];
    const id = entry.replace(/\?$/, '');
    const state = (found: boolean) => (found ? 'ok' : need.optional ? 'optional' : 'missing');
    if (need.kind === 'tool') {
      const { title, why } = TOOLS[need.id];
      const found = facts.tool(need.id);
      const fix = !found
        ? ({ kind: 'install', label: 'Install' } as const)
        : need.id === 'claude-code'
          ? ({ kind: 'sign-in', label: 'Open to sign in' } as const)
          : undefined;
      return [{ id, title, detail: found ?? why, state: state(found !== undefined), fix }];
    }
    if (need.kind === 'msfs') {
      return [
        {
          id,
          title: 'Microsoft Flight Simulator',
          detail: facts.msfs ?? 'Not found on this computer.',
          state: state(facts.msfs !== undefined),
          fix: undefined,
        },
      ];
    }
    const found = facts.hasPlugin(need.marketplace, need.plugin);
    const claude = facts.tool('claude-code') !== undefined;
    return [
      {
        id,
        title: `The ${need.plugin} plugin of Claude Code`,
        detail: found
          ? `Installed from ${need.repo}.`
          : claude
            ? `Claude Code installs it from ${need.repo}.`
            : 'Install Claude Code first.',
        state: state(found),
        fix: !found && claude ? { kind: 'plugin', label: 'Install' } : undefined,
      },
    ];
  });
}

/**
 * Whether a shortcut of the Microsoft Store leads to a program, such as winget. Windows also comes with one
 * named python.exe that only opens the Store.
 */
export const isStoreProgram = (target: string): boolean =>
  /\\WindowsApps\\/i.test(target) && !/\\AppInstallerPythonRedirector\.exe$/i.test(target);

/**
 * PATH for an app: the computer's, with the app's own folders just before the Microsoft Store's
 * placeholders. A real Python on the computer comes first, and the Store's fake one never does.
 */
export function pathWith(computer: string, own: readonly string[]): string {
  const parts = computer.split(';').filter(Boolean);
  const store = parts.findIndex((part) => /\\WindowsApps\\?$/i.test(part));
  parts.splice(store === -1 ? parts.length : store, 0, ...own);
  return parts.join(';');
}
