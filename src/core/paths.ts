import { join } from 'node:path';

/** Hangar's folders, under %LOCALAPPDATA%\Hangar. */
export function hangarPaths(root: string) {
  return {
    root,
    settings: join(root, 'settings.json'),
    token: join(root, 'github-token.bin'),
    logs: join(root, 'logs'),
    /** New versions of Hangar, unpacked and waiting to replace it. */
    updates: join(root, 'updates'),
  };
}
export type HangarPaths = ReturnType<typeof hangarPaths>;

export const defaultAppRoot = (paths: HangarPaths, key: string) => join(paths.root, 'apps', key);

/** One app's folders: builds and install.json in `root`, its own data in `data`. */
export function appPaths(paths: HangarPaths, key: string, installFolder?: string) {
  const root = installFolder ?? defaultAppRoot(paths, key);
  return { root, data: join(root, 'data'), log: join(paths.logs, `${key}.log`) };
}
export type AppPaths = ReturnType<typeof appPaths>;
