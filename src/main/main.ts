import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  screen,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import { z } from 'zod';
import { hangarPaths } from '../core/paths.ts';
import { IPC } from '../shared/channels.ts';
import { commandSchema, type Command } from '../shared/ipc.ts';
import { githubUrl } from '../shared/links.ts';
import { Hangar } from './controller.ts';
import { PRODUCT } from './product.ts';
import { addStartMenuShortcut } from './shortcut.ts';

const paths = hangarPaths(
  join(process.env.LOCALAPPDATA ?? app.getPath('userData'), PRODUCT.dataFolder),
);
const PAGE = join(__dirname, 'renderer', 'index.html');
let window: BrowserWindow | undefined;

function createWindow(hangar: Hangar) {
  const area = screen.getPrimaryDisplay().workAreaSize;
  window = new BrowserWindow({
    width: Math.min(1120, area.width),
    height: Math.min(820, area.height),
    minWidth: 620,
    minHeight: 480,
    title: PRODUCT.name,
    icon: join(__dirname, 'renderer', 'hangar.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  // The window shows Hangar's own page and nothing else, ever.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  window.webContents.session.setPermissionRequestHandler((_contents, permission, decide) => {
    decide(permission === 'clipboard-sanitized-write');
  });
  void window.loadFile(PAGE);
  window.on('close', (event) => {
    const { running } = hangar;
    if (running.length === 0 || !window) return;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      message: `Close Hangar and stop ${running.join(' and ')}?`,
      detail:
        'Paired devices lose the connection. A flight or a recording already going carries on.',
      buttons: ['Stop and close', 'Keep open'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (choice === 0) return;
    hangar.selfUpdater.cancelRestart();
    event.preventDefault();
  });
  window.on('closed', () => {
    window = undefined;
  });
}

async function pickFolder(title: string, current: string | undefined): Promise<string | undefined> {
  const options: Electron.OpenDialogOptions = {
    title,
    properties: ['openDirectory', 'createDirectory'],
    ...(current ? { defaultPath: current } : {}),
  };
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? undefined : result.filePaths[0];
}

async function obey(hangar: Hangar, command: Command): Promise<void> {
  switch (command.do) {
    case 'select':
      return hangar.select(command.key);
    case 'check':
      return hangar.app(command.key).check();
    case 'install':
      return hangar.app(command.key).install();
    case 'go-back':
      return hangar.app(command.key).goBack();
    case 'uninstall':
      return hangar.app(command.key).uninstall(command.keepData);
    case 'start':
      return hangar.app(command.key).start();
    case 'stop':
      return hangar.app(command.key).stop();
    case 'open':
      hangar.app(command.key).open();
      return;
    case 'set-channel':
      return hangar.app(command.key).setChannel(command.channel);
    case 'set-port':
      return hangar.app(command.key).setPort(command.port ?? undefined);
    case 'choose-folder': {
      const target = hangar.app(command.key);
      const label = target.folderLabel(command.folder);
      if (label === undefined) return;
      const path = await pickFolder(label, target.folderPath(command.folder));
      if (path) await target.setFolder(command.folder, path);
      return;
    }
    case 'move': {
      const target = hangar.app(command.key);
      const path = await pickFolder(`Where to keep ${target.name}`, target.folder);
      if (path) await target.moveTo(path);
      return;
    }
    case 'move-back':
      return hangar.app(command.key).moveTo(undefined);
    case 'show-files': {
      const { folder } = hangar.app(command.key);
      await mkdir(folder, { recursive: true });
      await shell.openPath(folder);
      return;
    }
    case 'show-log': {
      await mkdir(paths.logs, { recursive: true });
      // An app that never ran has no log: show the folder.
      if (await shell.openPath(hangar.app(command.key).logFile)) await shell.openPath(paths.logs);
      return;
    }
    case 'check-needs':
      return hangar.app(command.key).checkNeeds();
    case 'fix-need':
      return hangar.app(command.key).fixNeed(command.need);
    case 'open-firewall':
      return hangar.app(command.key).openFirewall();
    case 'pairing':
      return hangar.app(command.key).changePairing(command.change);
    case 'disconnect':
      return hangar.disconnect(command.key, command.keepData);
    case 'connect':
      return hangar.connect(command.repo);
    case 'set-token':
      return hangar.setToken(command.token);
    case 'set-auto-update':
      return hangar.setAutoUpdate(command.on);
    case 'set-open-at-login':
      app.setLoginItemSettings({ openAtLogin: command.on });
      hangar.changed();
      return;
    case 'check-hangar':
      return hangar.selfUpdater.check();
    case 'restart-hangar':
      // Closing the window stops the apps, then installs the new version.
      if (await hangar.selfUpdater.prepareRestart()) window?.close();
      return;
    case 'open-web': {
      const link = githubUrl(command.url);
      if (link) await shell.openExternal(link);
    }
  }
}

function registerIpc(hangar: Hangar) {
  const handle = (channel: string, answer: (argument: unknown) => unknown) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, argument: unknown) => {
      if (!window || event.senderFrame !== window.webContents.mainFrame) {
        throw new Error('Refused.');
      }
      return answer(argument);
    });
  };
  handle(IPC.getStatus, () => hangar.getStatus());
  handle(IPC.send, (command) => obey(hangar, commandSchema.parse(command)));
  handle(IPC.look, (repo) => hangar.look(z.string().max(300).parse(repo)));
  handle(IPC.repos, () => hangar.repos());
}

app.setAppUserModelId(PRODUCT.id);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  void app.whenReady().then(async () => {
    const hangar = await Hangar.create({
      paths,
      version: app.getVersion(),
      api: app.isPackaged ? undefined : process.env.HANGAR_TEST_API,
      publish: (status) => window?.webContents.send(IPC.status, status),
      openInBrowser: (address) => {
        // Tests read the address instead of opening a browser.
        if (!app.isPackaged && process.env.HANGAR_TEST_API) console.log(`opened ${address}`);
        else void shell.openExternal(address);
      },
      openAtLogin: () => app.getLoginItemSettings().openAtLogin,
    });
    registerIpc(hangar);
    createWindow(hangar);
    hangar.start();
    addStartMenuShortcut(join(dirname(process.execPath), 'resources', 'hangar.ico'));

    app.on('window-all-closed', () => {
      void hangar.stopAll().finally(() => {
        hangar.selfUpdater.installOnExit();
        app.quit();
      });
    });
  });
}
