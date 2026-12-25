import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { addressIn, withoutSecrets, type Launch } from '../core/launch.ts';
import type { Manifest } from '../core/manifest.ts';
import { pathWith } from '../core/needs.ts';
import { currentPath } from './computer.ts';

export interface ProcessEvents {
  /** `address` holds the app's one-time key: it goes to the browser and nowhere else. */
  onReady(address: string): void;
  onExit(error: string | undefined): void;
}

const READY_TIMEOUT_MS = 90_000;
const LOG_LIMIT = 5_000_000;

/** Another Python's settings, or Electron's, would mislead the app's own runtime. */
const DROPPED = /^(path|pythonhome|pythonpath|electron_run_as_node|node_options)$/i;

/**
 * Runs one app. Stopping ends that one program only: what it started apart, such as a flight or a
 * recording, carries on, and the app finds it again at its next start.
 */
export class AppProcess {
  private child: ChildProcess | undefined;
  private stopping = false;
  /** Settles once start() has started the program, or given up. */
  private starting: Promise<void> | undefined;
  private lastLine = '';
  private readonly events: ProcessEvents;

  constructor(events: ProcessEvents) {
    this.events = events;
  }

  get running(): boolean {
    return this.child !== undefined || this.starting !== undefined;
  }

  async start(launch: Launch, manifest: Manifest, port: number | undefined, logFile: string) {
    if (this.running) return;
    this.stopping = false;
    this.starting = this.spawn(launch, manifest, port, logFile);
    try {
      await this.starting;
    } finally {
      this.starting = undefined;
    }
  }

  private async spawn(
    launch: Launch,
    manifest: Manifest,
    port: number | undefined,
    logFile: string,
  ): Promise<void> {
    await mkdir(dirname(logFile), { recursive: true });
    const size = await stat(logFile).then(
      (file) => file.size,
      () => 0,
    );
    if (process.platform !== 'win32') await chmod(launch.command, 0o755);
    const kept = Object.entries(process.env).filter(([name]) => !DROPPED.test(name));
    const env = {
      ...Object.fromEntries(kept),
      ...launch.env,
      PATH: pathWith(await currentPath(), launch.path),
    };
    if (process.platform !== 'win32') env.PATH = process.env.PATH ?? '';
    // Stopped before it began.
    if (this.stopping) {
      this.events.onExit(undefined);
      return;
    }

    const log = createWriteStream(logFile, { flags: size > LOG_LIMIT ? 'w' : 'a' });
    log.on('error', () => undefined);
    log.write(`\n--- ${new Date().toISOString()} start\n`);
    this.lastLine = '';
    const child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    const { ready } = manifest.run;
    let isReady = false;
    const becomeReady = (address: string) => {
      if (isReady || this.child !== child) return;
      isReady = true;
      this.events.onReady(address);
    };

    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', (line) => {
        log.write(`${withoutSecrets(line)}\n`);
        if (line.trim()) this.lastLine = withoutSecrets(line.trim()).slice(0, 300);
        const address = 'output' in ready ? addressIn(ready.output, line) : undefined;
        if (address) becomeReady(address);
      });
    }
    child.on('error', (error) => {
      log.end();
      this.finish(child, `The app could not start: ${error.message}`);
    });
    // 'close' comes after the last line of output, which says what went wrong.
    child.on('exit', (code) => {
      const end = () => {
        log.end();
        const failed = !this.stopping && code !== 0;
        this.finish(
          child,
          failed ? this.lastLine || `The app stopped (${String(code)}).` : undefined,
        );
      };
      // A program the app left running may hold the output open: don't wait for it.
      const timer = setTimeout(end, 500);
      child.once('close', () => {
        clearTimeout(timer);
        end();
      });
    });

    if ('health' in ready && port !== undefined) {
      void this.waitUntilHealthy(child, port, ready.health, becomeReady);
    }
    setTimeout(() => {
      if (isReady || this.child !== child) return;
      child.kill();
      this.finish(child, 'The app started but never said it was ready. The log may say why.');
    }, READY_TIMEOUT_MS).unref();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.starting?.catch(() => undefined);
    const { child } = this;
    if (!child) return;
    // It ended by itself a moment ago: there is no 'exit' left to wait for.
    if (child.exitCode !== null || child.signalCode !== null) {
      this.finish(child, undefined);
      return;
    }
    return new Promise((done) => {
      child.once('exit', () => {
        this.finish(child, undefined);
        done();
      });
      child.kill();
    });
  }

  private finish(child: ChildProcess, error: string | undefined) {
    if (this.child !== child) return;
    this.child = undefined;
    this.events.onExit(error);
  }

  private async waitUntilHealthy(
    child: ChildProcess,
    port: number,
    path: string,
    ready: (address: string) => void,
  ) {
    const address = `http://127.0.0.1:${String(port)}/`;
    while (this.child === child) {
      const response = await fetch(new URL(path, address), {
        signal: AbortSignal.timeout(2000),
      }).catch(() => undefined);
      if (response?.ok) {
        ready(address);
        return;
      }
      await new Promise((wait) => setTimeout(wait, 300));
    }
  }
}
