import type { AppEvent } from '@dashagent/types';
import { ipcChannels, type DashagentBridge } from '@dashagent/types/bridge';
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

let nextId = 1;

const bridge: DashagentBridge = {
  invoke: (method, params) =>
    ipcRenderer.invoke(ipcChannels.request, { type: 'request', id: nextId++, method, params }),
  onEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, appEvent: AppEvent) => listener(appEvent);
    ipcRenderer.on(ipcChannels.event, handler);
    return () => ipcRenderer.removeListener(ipcChannels.event, handler);
  },
  platform: process.platform,
};

contextBridge.exposeInMainWorld('dashagent', bridge);
