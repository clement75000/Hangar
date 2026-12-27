import { z } from 'zod';
import type { ChangelogResult } from '../core/changelog.ts';
import type { NeedStatus } from '../core/needs.ts';
import type { PairingView } from '../core/pairing.ts';
import { channelSchema, type Build, type Channel } from '../core/releases.ts';
import type { InstallState } from '../core/state.ts';

/** What Hangar is doing with an app's builds right now. */
export type Task =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'downloading'; receivedBytes: number; totalBytes: number }
  | { kind: 'installing' }
  | { kind: 'uninstalling' }
  | { kind: 'moving' };

/** What went wrong, and the part of the app's page where the person asked for it. */
export interface AppProblem {
  part: 'top' | 'needs' | 'version' | 'place';
  /** The need it is about, when `part` is `needs`. */
  need?: string;
  text: string;
}

export type RunState = 'stopped' | 'starting' | 'running' | 'stopping';

/** The changes the available build brings or, once up to date, those of the last update. */
export interface Changelog extends ChangelogResult {
  kind: 'available' | 'installed';
  state: 'loading' | 'ready' | 'failed';
  compareUrl: string;
}

/** Other devices, for an app whose hangar.json has `pairing`. */
export interface PairingStatus {
  /** What the app said last; undefined until it runs. */
  view: PairingView | undefined;
  /** Whether Windows Firewall lets devices reach the app's port; undefined while not known. */
  reachable: boolean | undefined;
  busy: boolean;
  error: string | undefined;
}

export interface AppStatus {
  key: string;
  repo: string;
  name: string;
  description: string;
  /** Whether hangar.json has been read, from the repository or an installed build. */
  known: boolean;
  private: boolean | undefined;
  /** GitHub shows the repository only to a token that can read it: it is private. */
  needsToken: boolean;
  channel: Channel;
  port: number | undefined;
  defaultPort: number | undefined;
  installed: InstallState;
  latest: Build | undefined;
  /** GitHub answered, and this channel has no release yet. */
  unpublished: boolean;
  changelog: Changelog | undefined;
  task: Task;
  run: { state: RunState; error: string | undefined };
  needs: { items: NeedStatus[]; checking: boolean; fixing: string | undefined };
  folders: { id: string; label: string; help: string | undefined; path: string | undefined }[];
  pairing: PairingStatus | undefined;
  /** Where the app's builds and data are. */
  place: { path: string; isDefault: boolean };
  /** Whether the app keeps data in the folder Hangar gives it. */
  keepsData: boolean;
  error: AppProblem | undefined;
}

/** A new version of Hangar itself; `unsupported` when run from its source code. */
export interface SelfUpdateStatus {
  state:
    | 'unsupported'
    | 'idle'
    | 'checking'
    | 'up-to-date'
    | 'available'
    | 'downloading'
    | 'ready'
    | 'failed';
  version: string | undefined;
  progress: number | undefined;
  changelog: Changelog | undefined;
  error: string | undefined;
}

export interface TokenStatus {
  saved: boolean;
  /** A connected repository is private. Public ones never need a token. */
  needed: boolean;
  /** ISO date; undefined when GitHub gave none, or not yet. */
  expires: string | undefined;
  rejected: boolean;
  /** A classic token, which can't be limited to reading a few repositories. */
  broad: boolean;
}

/** Everything the window shows; the main process pushes a new one on every change. */
export interface HangarStatus {
  version: string;
  selfUpdate: SelfUpdateStatus;
  autoUpdate: boolean;
  openAtLogin: boolean;
  apps: AppStatus[];
  selected: string | undefined;
  token: TokenStatus;
  error: string | undefined;
}

/** A repository looked at before connecting it. */
export type Preview =
  | {
      ok: true;
      repo: string;
      private: boolean;
      connected: boolean;
      /** Undefined when the repository has no hangar.json. */
      app:
        | {
            name: string;
            description: string;
            /** The program and its arguments, as written in hangar.json. */
            runs: string;
            needs: string[];
            pairing: boolean;
          }
        | undefined;
    }
  | { ok: false; error: string; needsToken: boolean };

export type RepoList =
  | { ok: true; repos: { name: string; private: boolean; connected: boolean }[] }
  | { ok: false; error: string };

const key = z.string().min(1).max(200);
const onApp = <T extends string>(name: T) => z.strictObject({ do: z.literal(name), key });

/** Everything the window can ask for. The main process checks each message against this. */
export const commandSchema = z.discriminatedUnion('do', [
  onApp('select'),
  onApp('check'),
  onApp('install'),
  onApp('go-back'),
  onApp('uninstall').extend({ keepData: z.boolean() }),
  onApp('start'),
  onApp('stop'),
  onApp('open'),
  onApp('set-channel').extend({ channel: channelSchema }),
  onApp('set-port').extend({ port: z.number().int().min(1024).max(65_535).nullable() }),
  onApp('choose-folder').extend({ folder: z.string().max(30) }),
  onApp('move'),
  onApp('move-back'),
  onApp('show-files'),
  onApp('show-log'),
  onApp('check-needs'),
  onApp('fix-need').extend({ need: z.string().max(200) }),
  onApp('open-firewall'),
  onApp('pairing').extend({
    change: z.discriminatedUnion('action', [
      z.strictObject({ action: z.enum(['on', 'off', 'code']) }),
      z.strictObject({ action: z.literal('remove'), device: z.string().min(1).max(100) }),
    ]),
  }),
  onApp('disconnect').extend({ keepData: z.boolean() }),
  z.strictObject({ do: z.literal('connect'), repo: z.string().max(200) }),
  z.strictObject({ do: z.literal('set-token'), token: z.string().max(500).nullable() }),
  z.strictObject({ do: z.literal('set-auto-update'), on: z.boolean() }),
  z.strictObject({ do: z.literal('set-open-at-login'), on: z.boolean() }),
  z.strictObject({ do: z.literal('check-hangar') }),
  z.strictObject({ do: z.literal('restart-hangar') }),
  z.strictObject({ do: z.literal('open-web'), url: z.string().max(2000) }),
]);
export type Command = z.infer<typeof commandSchema>;

/** The API the preload script exposes on `window.hangar`. */
export interface HangarApi {
  getStatus(): Promise<HangarStatus>;
  onStatus(listener: (status: HangarStatus) => void): () => void;
  send(command: Command): Promise<void>;
  look(repo: string): Promise<Preview>;
  repos(): Promise<RepoList>;
}
