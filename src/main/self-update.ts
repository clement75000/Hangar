import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { app } from 'electron';
import { HANGAR_EXE } from '../core/apply-update.ts';
import { compareUrl, readChangelog } from '../core/changelog.ts';
import type { GitHub } from '../core/github.ts';
import { compareVersions, type Build } from '../core/releases.ts';
import {
  canWrite,
  HANGAR_ASSET,
  HANGAR_REPO,
  HANGAR_REPO_ID,
  lastUpdateError,
  pruneUpdates,
  stagedUpdate,
  stageUpdate,
} from '../core/self-update.ts';
import type { SelfUpdateStatus } from '../shared/ipc.ts';
import { errorText } from './product.ts';

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

export interface SelfUpdaterOptions {
  github: GitHub;
  /** Folder the new versions are unpacked in. */
  root: string;
  version: string;
  automatic(): boolean;
  changed(): void;
}

/**
 * Keeps Hangar itself up to date. It never restarts on its own, since an app may be in use: a
 * downloaded version is installed when the window closes, or on request.
 */
export class SelfUpdater {
  private status: SelfUpdateStatus;
  private build: Build | undefined;
  private staged: string | undefined;
  private relaunch = false;
  private working = false;
  private readonly options: SelfUpdaterOptions;
  private readonly target = dirname(process.execPath);

  constructor(options: SelfUpdaterOptions) {
    this.options = options;
    this.status = {
      state: app.isPackaged ? 'idle' : 'unsupported',
      version: undefined,
      progress: undefined,
      changelog: undefined,
      error: undefined,
    };
  }

  getStatus(): SelfUpdateStatus {
    return this.status;
  }

  start(): void {
    if (this.status.state === 'unsupported') return;
    void this.check();
    setInterval(() => void this.check(), CHECK_EVERY_MS).unref();
  }

  async check(): Promise<void> {
    await this.work(async () => {
      const known = this.staged !== undefined;
      if (!known) this.update({ state: 'checking', error: undefined });
      let latest: Build | undefined;
      try {
        await this.checkRepository();
        latest = await this.options.github.latest(HANGAR_REPO, 'stable', HANGAR_ASSET);
      } catch (error) {
        // A version already downloaded can still be installed.
        if (!known) this.update({ state: 'failed', error: errorText(error) });
        return;
      }
      if (known && latest?.version === this.build?.version) return;
      const newer = latest && compareVersions(latest.version, this.options.version) > 0;
      await pruneUpdates(this.options.root, newer ? latest?.version : undefined);
      this.staged = undefined;
      this.build = newer ? latest : undefined;
      if (!this.build) {
        this.update({ state: 'up-to-date', version: undefined, changelog: undefined });
        return;
      }
      const { version } = this.build;
      this.update({
        state: 'available',
        version,
        error: await lastUpdateError(this.options.root, version),
      });
      void this.readChanges(version);
      if (this.options.automatic()) await this.download();
    });
  }

  async settingChanged(): Promise<void> {
    if (!this.options.automatic() || this.status.state !== 'available') return;
    await this.work(() => this.download());
  }

  /** Downloads the new version if needed; true when Hangar can close to install it. */
  async prepareRestart(): Promise<boolean> {
    await this.work(() => this.download());
    this.relaunch = this.staged !== undefined;
    return this.relaunch;
  }

  /** The window stayed open after all. */
  cancelRestart(): void {
    this.relaunch = false;
  }

  /** Call when Hangar closes: hands over to the new version's updater. */
  installOnExit(): void {
    if (!this.staged || !this.build || !(this.relaunch || this.options.automatic())) return;
    const updater = join(this.staged, 'resources', 'app', 'dist', 'updater.cjs');
    const mode = this.relaunch ? 'relaunch' : 'quiet';
    spawn(join(this.staged, HANGAR_EXE), [updater, this.target, this.build.version, mode], {
      // Not Hangar's own folder, which would lock it.
      cwd: this.options.root,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
      .on('error', () => undefined)
      .unref();
    this.staged = undefined;
  }

  private async checkRepository(): Promise<void> {
    const { id } = await this.options.github.repo(HANGAR_REPO);
    if (id !== HANGAR_REPO_ID) {
      throw new Error(`${HANGAR_REPO} is now another repository: Hangar won’t update from it.`);
    }
  }

  private async download(): Promise<void> {
    const { build } = this;
    if (!build || this.staged) return;
    try {
      if (!(await canWrite(this.target))) {
        throw new Error(`Hangar can’t change its own folder (${this.target}).`);
      }
      this.staged = await stagedUpdate(this.options.root, build.version);
      if (!this.staged) {
        this.update({ state: 'downloading', progress: 0 });
        await this.checkRepository();
        const zip = await this.options.github.download(HANGAR_REPO, build, (received, total) => {
          const progress = Math.floor((received / total) * 100) / 100;
          if (progress !== this.status.progress) this.update({ progress });
        });
        this.staged = await stageUpdate(this.options.root, build.version, zip);
      }
      this.update({ state: 'ready' });
    } catch (error) {
      this.update({ state: 'available', error: errorText(error) });
    }
  }

  private async readChanges(version: string): Promise<void> {
    const [from, to] = [`v${this.options.version}`, `v${version}`];
    const url = compareUrl(HANGAR_REPO, from, to);
    const result = await this.options.github
      .compare(HANGAR_REPO, from, to)
      .then((raw) => readChangelog(raw, HANGAR_REPO, ['main', 'dev']))
      .catch(() => undefined);
    if (this.status.version !== version) return;
    this.update({
      changelog: {
        ...(result ?? { pullRequests: [], truncated: false }),
        kind: 'available',
        state: result ? 'ready' : 'failed',
        compareUrl: url,
      },
    });
  }

  private async work(task: () => Promise<void>): Promise<void> {
    if (this.working || this.status.state === 'unsupported') return;
    this.working = true;
    try {
      await task();
    } finally {
      this.working = false;
    }
  }

  private update(patch: Partial<SelfUpdateStatus>): void {
    this.status = { ...this.status, ...patch };
    this.options.changed();
  }
}
