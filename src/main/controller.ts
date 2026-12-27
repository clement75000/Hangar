import { GitHub, GitHubError, type Repo } from '../core/github.ts';
import type { Manifest } from '../core/manifest.ts';
import { describeNeeds } from '../core/needs.ts';
import type { HangarPaths } from '../core/paths.ts';
import { connectionSchema, keyOf, parseRepo, type Settings } from '../core/state.ts';
import type { HangarStatus, Preview, RepoList, TokenStatus } from '../shared/ipc.ts';
import { AppController, type Shared } from './app-controller.ts';
import { errorText } from './product.ts';
import { SelfUpdater } from './self-update.ts';
import { loadSettings, loadToken, saveSettings, saveToken } from './store.ts';

const CHECK_EVERY_MS = 60 * 60 * 1000;

export interface HangarOptions {
  paths: HangarPaths;
  version: string;
  /** Another address for GitHub's API, for tests. */
  api: string | undefined;
  publish(status: HangarStatus): void;
  openInBrowser(address: string): void;
  openAtLogin(): boolean;
}

/** Owns the settings, the token and one AppController per connected repository. */
export class Hangar {
  readonly selfUpdater: SelfUpdater;
  private readonly options: HangarOptions;
  private readonly github: GitHub;
  private readonly shared: Shared;
  private readonly apps = new Map<string, AppController>();
  /** Repositories the person was shown: only these can be connected, as they were shown. */
  private readonly looked = new Map<string, { repo: Repo; manifest: Manifest }>();
  private settings: Settings;
  private token: string | undefined;
  private tokenState: Pick<TokenStatus, 'expires' | 'rejected'> = {
    expires: undefined,
    rejected: false,
  };
  private error: string | undefined;

  private constructor(options: HangarOptions, settings: Settings, token: string | undefined) {
    this.options = options;
    this.settings = settings;
    this.token = token;
    const changed = () => {
      this.changed();
    };
    this.github = new GitHub({
      token: () => this.token,
      onToken: ({ expires, rejected }) => {
        this.tokenState = { expires: expires?.toISOString(), rejected };
        changed();
      },
      ...(options.api ? { api: options.api } : {}),
    });
    this.shared = {
      github: this.github,
      paths: options.paths,
      save: (connection) => {
        const key = keyOf(connection.repo);
        const connections = this.settings.connections.map((old) =>
          keyOf(old.repo) === key ? connection : old,
        );
        return this.save({ connections });
      },
      changed,
      openInBrowser: (address) => {
        options.openInBrowser(address);
      },
    };
    this.selfUpdater = new SelfUpdater({
      github: this.github,
      root: options.paths.updates,
      version: options.version,
      automatic: () => this.settings.autoUpdate,
      changed,
    });
  }

  static async create(options: HangarOptions): Promise<Hangar> {
    const { paths } = options;
    const hangar = new Hangar(options, await loadSettings(paths), await loadToken(paths));
    for (const connection of hangar.settings.connections) {
      hangar.apps.set(
        keyOf(connection.repo),
        await AppController.create(connection, hangar.shared),
      );
    }
    return hangar;
  }

  /** Checks everything now, then the apps every hour. */
  start(): void {
    this.selfUpdater.start();
    this.checkAll();
    setInterval(() => {
      this.checkAll();
    }, CHECK_EVERY_MS).unref();
  }

  app(key: string): AppController {
    const app = this.apps.get(key);
    if (!app) throw new Error(`Unknown app ${key}`);
    return app;
  }

  get running(): string[] {
    return [...this.apps.values()].filter((app) => app.running).map((app) => app.name);
  }

  getStatus(): HangarStatus {
    const { selected, autoUpdate } = this.settings;
    const apps = [...this.apps.values()].map((app) => app.getStatus());
    return {
      version: this.options.version,
      selfUpdate: this.selfUpdater.getStatus(),
      autoUpdate,
      openAtLogin: this.options.openAtLogin(),
      apps,
      selected: selected !== undefined && this.apps.has(selected) ? selected : apps[0]?.key,
      token: {
        ...this.tokenState,
        saved: this.token !== undefined,
        needed: apps.some((app) => app.needsToken || app.private === true),
        broad: this.token !== undefined && !this.token.startsWith('github_pat_'),
      },
      error: this.error,
    };
  }

  async select(key: string): Promise<void> {
    this.app(key);
    this.error = undefined;
    await this.save({ selected: key });
  }

  async setAutoUpdate(autoUpdate: boolean): Promise<void> {
    await this.save({ autoUpdate });
    await this.selfUpdater.settingChanged();
  }

  async setToken(typed: string | null): Promise<void> {
    const token = typed?.trim() || undefined;
    this.error = undefined;
    try {
      if (token !== undefined && !/^[\w-]{20,}$/.test(token)) {
        throw new Error('That is not a GitHub token: it starts with github_pat_.');
      }
      await saveToken(this.options.paths, token);
      this.token = token;
      this.tokenState = { expires: undefined, rejected: false };
    } catch (error) {
      this.error = errorText(error);
    }
    this.changed();
    if (token !== undefined && token === this.token) {
      this.checkAll();
      void this.selfUpdater.check();
    }
  }

  // Repositories --------------------------------------------------------------------------------

  async repos(): Promise<RepoList> {
    try {
      const repos = await this.visibleRepos();
      return {
        ok: true,
        repos: repos.map(({ name, private: secret }) => ({
          name,
          private: secret,
          connected: this.apps.has(keyOf(name)),
        })),
      };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  }

  /** The token's repositories; without one, the public ones of the owners already connected. */
  private async visibleRepos(): Promise<Repo[]> {
    if (this.token && !this.tokenState.rejected) return this.github.repos();
    const owners = this.settings.connections.map(({ repo }) => repo.split('/')[0] ?? '');
    const lists = [...new Set(owners)].map((owner) => this.github.publicRepos(owner));
    return (await Promise.all(lists)).flat();
  }

  /** Reads a repository so the person can decide whether to connect it. */
  async look(typed: string): Promise<Preview> {
    const name = parseRepo(typed);
    if (!name) {
      const error = 'Write it as owner/name, or paste its GitHub address.';
      return { ok: false, error, needsToken: false };
    }
    try {
      const repo = await this.github.repo(name);
      const manifest = await this.github.manifest(repo);
      if (manifest) this.looked.set(keyOf(repo.name), { repo, manifest });
      const nothing = { tool: () => undefined, msfs: undefined, hasPlugin: () => false };
      return {
        ok: true,
        repo: repo.name,
        private: repo.private,
        connected: this.apps.has(keyOf(repo.name)),
        app: manifest && {
          name: manifest.name,
          description: manifest.description,
          runs: [manifest.run.command, ...manifest.run.args].join(' '),
          needs: describeNeeds(manifest.needs, nothing).map(({ title }) => title),
          pairing: manifest.pairing !== undefined,
        },
      };
    } catch (error) {
      const needsToken = error instanceof GitHubError && error.needsToken;
      return { ok: false, error: errorText(error), needsToken };
    }
  }

  async connect(name: string): Promise<void> {
    const key = keyOf(name);
    const looked = this.looked.get(key);
    if (!looked || this.apps.has(key)) return;
    const { repo, manifest } = looked;
    const connection = connectionSchema.parse({ repo: repo.name, repoId: repo.id, manifest });
    this.apps.set(key, await AppController.create(connection, this.shared));
    await this.save({ connections: [...this.settings.connections, connection], selected: key });
    this.checkApp(this.app(key));
  }

  async disconnect(key: string, keepData: boolean): Promise<void> {
    const app = this.app(key);
    await app.uninstall(keepData);
    const { installed, error } = app.getStatus();
    if (installed.current) return; // it could not be removed, and its page says why
    this.error = error?.text;
    this.apps.delete(key);
    await this.save({
      connections: this.settings.connections.filter(({ repo }) => keyOf(repo) !== key),
    });
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.apps.values()].map((app) => app.stop()));
  }

  private checkAll(): void {
    for (const app of this.apps.values()) this.checkApp(app);
  }

  private checkApp(app: AppController): void {
    void app.check().then(() => app.checkNeeds());
  }

  private async save(patch: Partial<Settings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    this.changed();
    await saveSettings(this.options.paths, this.settings);
  }

  changed(): void {
    this.options.publish(this.getStatus());
  }
}
