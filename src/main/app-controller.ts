import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  changelogRange,
  compareUrl,
  readChangelog,
  type ChangelogResult,
} from '../core/changelog.ts';
import { ruleName } from '../core/firewall.ts';
import { GitHubError, type GitHub, type Repo } from '../core/github.ts';
import {
  buildDir,
  installBuild,
  installedManifest,
  readInstallState,
  rollback,
  uninstall,
} from '../core/install.ts';
import { missingFolders, resolveLaunch } from '../core/launch.ts';
import { MANIFEST_FILE, usesDataFolder, type Manifest } from '../core/manifest.ts';
import { PairingClient, type PairingChange } from '../core/pairing.ts';
import { appPaths, defaultAppRoot, type AppPaths, type HangarPaths } from '../core/paths.ts';
import { isEmptyFolder, moveAppFolder, sameFolder } from '../core/relocate.ts';
import type { Channel } from '../core/releases.ts';
import { connectionSchema, keyOf, type Connection } from '../core/state.ts';
import type { AppProblem, AppStatus, Changelog, PairingStatus } from '../shared/ipc.ts';
import { AppProcess } from './app-process.ts';
import { checkNeeds, closeFirewall, firewallPort, fixNeed, openFirewall } from './computer.ts';
import { errorText } from './product.ts';

const PAIRING_EVERY_MS = 4000;
const NO_PAIRING: PairingStatus = {
  view: undefined,
  reachable: undefined,
  busy: false,
  error: undefined,
};

export interface Shared {
  github: GitHub;
  paths: HangarPaths;
  /** Saves the app's connection. */
  save(connection: Connection): Promise<void>;
  changed(): void;
  openInBrowser(address: string): void;
}

/** What Hangar keeps of an app besides its connection. */
type Live = Pick<
  AppStatus,
  | 'private'
  | 'needsToken'
  | 'installed'
  | 'latest'
  | 'unpublished'
  | 'changelog'
  | 'task'
  | 'run'
  | 'needs'
  | 'error'
> & { pairing: PairingStatus };

/** Installs, updates and runs the app of one connected repository. */
export class AppController {
  readonly key: string;
  private connection: Connection;
  private readonly shared: Shared;
  private readonly process: AppProcess;
  private paths: AppPaths;
  /** hangar.json of the installed build. */
  private installed: Manifest | undefined;
  private live: Live;
  private address: string | undefined;
  private pairing: PairingClient | undefined;
  private pairingTimer: NodeJS.Timeout | undefined;
  private checkedPort: number | undefined;
  private readonly changelogs = new Map<string, ChangelogResult>();

  private constructor(connection: Connection, shared: Shared, live: Live) {
    this.connection = connection;
    this.shared = shared;
    this.live = live;
    this.key = keyOf(connection.repo);
    this.paths = appPaths(shared.paths, this.key, connection.installFolder);
    this.process = new AppProcess({
      onReady: (address) => {
        this.ready(address);
      },
      onExit: (error) => {
        this.forgetAddress();
        this.update({ run: { state: 'stopped', error } });
      },
    });
  }

  static async create(connection: Connection, shared: Shared): Promise<AppController> {
    const paths = appPaths(shared.paths, keyOf(connection.repo), connection.installFolder);
    const controller = new AppController(connection, shared, {
      private: undefined,
      needsToken: false,
      installed: await readInstallState(paths.root),
      latest: undefined,
      unpublished: false,
      changelog: undefined,
      task: { kind: 'idle' },
      run: { state: 'stopped', error: undefined },
      needs: { items: [], checking: false, fixing: undefined },
      pairing: NO_PAIRING,
      error: undefined,
    });
    await controller.readInstalled();
    return controller;
  }

  get name(): string {
    return this.manifest?.name ?? this.connection.repo.split('/')[1]?.replaceAll('-', ' ') ?? '';
  }

  get running(): boolean {
    return this.process.running;
  }

  get folder(): string {
    return this.paths.root;
  }

  get logFile(): string {
    return this.paths.log;
  }

  folderPath(id: string): string | undefined {
    return this.connection.folders[id];
  }

  /** The installed build's own description, else the repository's. */
  private get manifest(): Manifest | undefined {
    return this.installed ?? this.connection.manifest;
  }

  getStatus(): AppStatus {
    const { connection, manifest, live } = this;
    return {
      ...live,
      key: this.key,
      repo: connection.repo,
      name: this.name,
      description: manifest?.description ?? '',
      known: manifest !== undefined,
      channel: connection.channel,
      port: this.port,
      defaultPort: manifest?.run.port,
      folders: (manifest?.folders ?? []).map(({ id, label, help }) => ({
        id,
        label,
        help,
        path: connection.folders[id],
      })),
      pairing: manifest?.pairing ? live.pairing : undefined,
      place: {
        path: this.paths.root,
        isDefault: sameFolder(this.paths.root, defaultAppRoot(this.shared.paths, this.key)),
      },
      keepsData: manifest !== undefined && usesDataFolder(manifest),
    };
  }

  // Builds --------------------------------------------------------------------------------------

  check(): Promise<void> {
    // Without a build, looking again is the main action, at the top of the page.
    return this.task(this.live.installed.current ? 'version' : 'top', async () => {
      this.update({ task: { kind: 'checking' } });
      await this.readRepository();
    });
  }

  install(): Promise<void> {
    return this.task('top', async () => {
      this.update({ task: { kind: 'checking' } });
      const manifest = await this.readRepository();
      const build = this.live.latest;
      if (!build) throw new Error('This channel has no release to install yet.');
      const { sizeBytes: totalBytes } = build;
      this.update({ task: { kind: 'downloading', receivedBytes: 0, totalBytes } });
      let shown = 0;
      const zip = await this.shared.github.download(
        this.connection.repo,
        build,
        (receivedBytes) => {
          const percent = Math.floor((receivedBytes / totalBytes) * 100);
          if (percent === shown) return;
          shown = percent;
          this.update({ task: { kind: 'downloading', receivedBytes, totalBytes } });
        },
      );
      this.update({ task: { kind: 'installing' } });
      // Unpacked beside the running version, which only stops for the swap itself.
      const installed = await installBuild(this.paths.root, build, zip, manifest.id);
      await this.whileStopped(() => {
        this.update({ installed });
        return this.readInstalled();
      });
      void this.refreshChangelog();
      void this.checkNeeds();
    });
  }

  goBack(): Promise<void> {
    return this.task('version', async () => {
      this.update({ task: { kind: 'installing' } });
      await this.whileStopped(async () => {
        this.update({ installed: await rollback(this.paths.root) });
        await this.readInstalled();
      });
      void this.refreshChangelog();
    });
  }

  uninstall(keepData: boolean): Promise<void> {
    return this.task('place', async () => {
      this.update({ task: { kind: 'uninstalling' } });
      await this.stop();
      this.update({
        installed: await uninstall(this.paths.root, this.paths.data, { keepData }),
        changelog: undefined,
      });
      this.installed = undefined;
      await closeFirewall(ruleName(this.key));
    });
  }

  async setChannel(channel: Channel): Promise<void> {
    if (channel === this.connection.channel) return;
    await this.save({ channel });
    this.update({ latest: undefined, unpublished: false, changelog: undefined });
    await this.check();
  }

  /** Reads the repository again: its hangar.json and the newest build of the channel. */
  private async readRepository(): Promise<Manifest> {
    const { github } = this.shared;
    const repo = await github.repo(this.connection.repo).catch((error: unknown) => {
      if (error instanceof GitHubError && error.needsToken) this.update({ needsToken: true });
      throw error;
    });
    this.update({ private: repo.private, needsToken: false });
    this.pin(repo);
    const manifest = await github.manifest(repo);
    if (!manifest)
      throw new Error(`${repo.name} has no ${MANIFEST_FILE} yet, so Hangar can’t install it.`);
    await this.save({ manifest, repoId: repo.id });
    const latest = await github.latest(
      this.connection.repo,
      this.connection.channel,
      manifest.asset,
    );
    this.update({ latest, unpublished: latest === undefined });
    void this.refreshChangelog();
    return manifest;
  }

  /** Refuses a repository deleted and made again under the same name, maybe by someone else. */
  private pin(repo: Repo): void {
    const { repoId } = this.connection;
    if (repoId !== undefined && repoId !== repo.id) {
      throw new Error(
        `${this.connection.repo} is not the repository you connected: it was replaced by another one with the same name. If you did this, disconnect it and connect it again.`,
      );
    }
  }

  private async readInstalled(): Promise<void> {
    const { current } = this.live.installed;
    this.installed =
      current && (await installedManifest(this.paths.root, current).catch(() => undefined));
    this.shared.changed();
  }

  /**
   * Reads what the available build changes or, once up to date, what the last update did. Runs
   * beside the tasks and never fails them: without the list, the update can still be installed.
   */
  private async refreshChangelog(): Promise<void> {
    const { repo, manifest } = this.connection;
    const range = changelogRange(this.live.installed, this.live.latest);
    if (!range || !manifest) {
      this.update({ changelog: undefined });
      return;
    }
    const { kind, from, to } = range;
    const url = compareUrl(repo, from, to);
    const known = this.changelogs.get(url);
    const shown = known ?? { pullRequests: [], truncated: false };
    this.update({
      changelog: { ...shown, kind, state: known ? 'ready' : 'loading', compareUrl: url },
    });
    if (known) return;
    const finish = (patch: Partial<Changelog>) => {
      const { changelog } = this.live;
      if (changelog?.compareUrl === url) this.update({ changelog: { ...changelog, ...patch } });
    };
    try {
      const raw = await this.shared.github.compare(repo, from, to);
      const result = readChangelog(raw, repo, ['main', 'master', 'dev']);
      this.changelogs.set(url, result);
      finish({ ...result, state: 'ready' });
    } catch {
      finish({ state: 'failed' });
    }
  }

  // Running -------------------------------------------------------------------------------------

  private get port(): number | undefined {
    return this.connection.port ?? this.manifest?.run.port;
  }

  async start(): Promise<void> {
    const { current } = this.live.installed;
    if (!current || this.process.running || this.live.run.state !== 'stopped') return;
    if (!this.installed) {
      this.update({
        run: { state: 'stopped', error: 'The installed files are damaged. Install again.' },
      });
      return;
    }
    const missing = missingFolders(this.installed, this.connection.folders);
    if (missing.length > 0) {
      this.update({ run: { state: 'stopped', error: `Choose first: ${missing.join(', ')}.` } });
      return;
    }
    this.update({ run: { state: 'starting', error: undefined } });
    try {
      await mkdir(this.paths.data, { recursive: true });
      const launch = resolveLaunch(this.installed, {
        buildDir: buildDir(this.paths.root, current),
        dataDir: this.paths.data,
        port: this.port,
        folders: this.connection.folders,
      });
      await this.process.start(launch, this.installed, this.port, this.paths.log);
    } catch (error) {
      this.update({ run: { state: 'stopped', error: errorText(error) } });
    }
  }

  async stop(): Promise<void> {
    if (!this.process.running) return;
    this.update({ run: { state: 'stopping', error: undefined } });
    await this.process.stop();
  }

  open(): void {
    if (this.address) this.shared.openInBrowser(this.address);
  }

  private ready(address: string): void {
    this.address = address;
    this.update({ run: { state: 'running', error: undefined } });
    this.open();
    const spec = this.installed?.pairing;
    if (!spec) return;
    this.pairing = new PairingClient(address, spec.path);
    void this.refreshPairing();
    this.pairingTimer = setInterval(() => void this.refreshPairing(), PAIRING_EVERY_MS);
  }

  private forgetAddress(): void {
    clearInterval(this.pairingTimer);
    this.address = undefined;
    this.pairing = undefined;
    this.checkedPort = undefined;
    this.update({ pairing: NO_PAIRING });
  }

  /** Stops the app around `work` and starts it again if it was running. */
  private async whileStopped(work: () => Promise<void>): Promise<void> {
    const again = this.process.running;
    await this.stop();
    try {
      await work();
    } finally {
      if (again) await this.start();
    }
  }

  // Other devices -------------------------------------------------------------------------------

  /** Turns devices on or off, makes a code, removes a device. The app does it; Hangar asks. */
  async changePairing(change: PairingChange): Promise<void> {
    const { pairing } = this;
    if (!pairing || this.live.pairing.busy) return;
    this.updatePairing({ busy: true, error: undefined });
    try {
      const view = await pairing.change(change);
      if (this.pairing === pairing) this.updatePairing({ view });
    } catch (error) {
      if (this.pairing === pairing) this.updatePairing({ error: errorText(error) });
    } finally {
      this.updatePairing({ busy: false });
    }
    await this.checkFirewall();
  }

  async openFirewall(): Promise<void> {
    const port = this.pairingPort;
    if (port === undefined) return;
    this.updatePairing({ busy: true, error: undefined });
    try {
      await openFirewall(ruleName(this.key), port);
    } catch (error) {
      this.updatePairing({ error: errorText(error) });
    }
    this.checkedPort = undefined;
    await this.checkFirewall();
    this.updatePairing({ busy: false });
  }

  private get pairingPort(): number | undefined {
    return this.live.pairing.view?.port ?? this.manifest?.pairing?.port;
  }

  private isPairingBusy(): boolean {
    return this.live.pairing.busy;
  }

  private async refreshPairing(): Promise<void> {
    const { pairing } = this;
    if (!pairing || this.isPairingBusy()) return;
    try {
      const view = await pairing.view();
      if (this.pairing !== pairing || this.isPairingBusy()) return;
      const { view: known, error } = this.live.pairing;
      if (error !== undefined || JSON.stringify(view) !== JSON.stringify(known)) {
        this.updatePairing({ view, error: undefined });
      }
    } catch (error) {
      if (this.pairing === pairing) this.updatePairing({ error: errorText(error) });
      return;
    }
    await this.checkFirewall();
  }

  /** Once per port: asking Windows takes a second. */
  private async checkFirewall(): Promise<void> {
    const port = this.pairingPort;
    if (!this.live.pairing.view?.on || port === undefined || port === this.checkedPort) return;
    this.checkedPort = port;
    const open = await firewallPort(ruleName(this.key));
    this.updatePairing({ reachable: open === port });
  }

  private updatePairing(patch: Partial<PairingStatus>): void {
    this.update({ pairing: { ...this.live.pairing, ...patch } });
  }

  // What it needs, and where it is --------------------------------------------------------------

  async checkNeeds(): Promise<void> {
    if (this.live.needs.checking) return;
    this.updateNeeds({ checking: true });
    try {
      this.updateNeeds({ items: await checkNeeds(this.manifest?.needs ?? []) });
    } finally {
      this.updateNeeds({ checking: false });
    }
  }

  async fixNeed(id: string): Promise<void> {
    const item = this.live.needs.items.find((need) => need.id === id);
    if (!item?.fix || this.live.needs.fixing) return;
    this.updateNeeds({ fixing: id });
    this.update({ error: undefined });
    try {
      await fixNeed(id, item.fix.kind);
    } catch (error) {
      const text = `${item.title}: ${errorText(error).slice(0, 500)}`;
      this.update({ error: { part: 'needs', need: id, text } });
    } finally {
      this.updateNeeds({ fixing: undefined });
    }
    await this.checkNeeds();
  }

  private updateNeeds(patch: Partial<Live['needs']>): void {
    this.update({ needs: { ...this.live.needs, ...patch } });
  }

  /** Whether hangar.json asks for this folder. */
  folderLabel(id: string): string | undefined {
    return this.manifest?.folders.find((folder) => folder.id === id)?.label;
  }

  async setFolder(id: string, path: string): Promise<void> {
    if (this.folderLabel(id) === undefined) return;
    await this.save({ folders: { ...this.connection.folders, [id]: path } });
    this.update({ run: { ...this.live.run, error: undefined } });
    await this.restart();
  }

  async setPort(port: number | undefined): Promise<void> {
    await this.save({ port });
    await this.restart();
  }

  private async restart(): Promise<void> {
    if (this.process.running) await this.whileStopped(() => Promise.resolve());
  }

  /**
   * Moves the app's builds and data to `chosen` (undefined: the default folder). An empty folder
   * is used as is; any other gets a folder named after the app, so uninstalling never touches the
   * person's own files.
   */
  moveTo(chosen: string | undefined): Promise<void> {
    return this.task('place', async () => {
      const home = defaultAppRoot(this.shared.paths, this.key);
      let target = chosen ?? home;
      if (chosen && !sameFolder(chosen, this.paths.root) && !(await isEmptyFolder(chosen))) {
        target = join(chosen, this.key);
      }
      if (sameFolder(target, this.paths.root)) return;
      this.update({ task: { kind: 'moving' } });
      await this.whileStopped(async () => {
        await moveAppFolder(this.paths.root, target);
        const installFolder = sameFolder(target, home) ? undefined : target;
        this.paths = appPaths(this.shared.paths, this.key, installFolder);
        await this.save({ installFolder });
      });
    });
  }

  // ---------------------------------------------------------------------------------------------

  private async save(patch: {
    [K in keyof Connection]?: Connection[K] | undefined;
  }): Promise<void> {
    const merged = Object.entries({ ...this.connection, ...patch }).filter(
      ([, v]) => v !== undefined,
    );
    this.connection = connectionSchema.parse(Object.fromEntries(merged));
    await this.shared.save(this.connection);
  }

  /** One task at a time; a failure is shown in its part of the app's page. */
  private async task(part: AppProblem['part'], work: () => Promise<void>): Promise<void> {
    if (this.live.task.kind !== 'idle') return;
    this.update({ error: undefined });
    try {
      await work();
    } catch (error) {
      this.update({ error: { part, text: errorText(error) } });
    } finally {
      this.update({ task: { kind: 'idle' } });
    }
  }

  private update(patch: Partial<Live>): void {
    this.live = { ...this.live, ...patch };
    this.shared.changed();
  }
}
