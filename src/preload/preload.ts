import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC } from '../shared/channels.ts';
import type { HangarApi, HangarStatus, Preview, RepoList } from '../shared/ipc.ts';

const api: HangarApi = {
  getStatus: () => ipcRenderer.invoke(IPC.getStatus) as Promise<HangarStatus>,
  onStatus: (listener) => {
    const handler = (_event: IpcRendererEvent, status: HangarStatus) => {
      listener(status);
    };
    ipcRenderer.on(IPC.status, handler);
    return () => {
      ipcRenderer.off(IPC.status, handler);
    };
  },
  send: (command) => ipcRenderer.invoke(IPC.send, command) as Promise<void>,
  look: (repo) => ipcRenderer.invoke(IPC.look, repo) as Promise<Preview>,
  repos: () => ipcRenderer.invoke(IPC.repos) as Promise<RepoList>,
};

contextBridge.exposeInMainWorld('hangar', api);
