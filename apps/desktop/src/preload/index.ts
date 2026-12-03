import type { AppEvent } from '@halfdesk/types';
import { ipcChannels, type HalfdeskBridge } from '@halfdesk/types/bridge';
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';

let nextId = 1;

const bridge: HalfdeskBridge = {
  invoke: (method, params) =>
    ipcRenderer.invoke(ipcChannels.request, { type: 'request', id: nextId++, method, params }),
  onEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, appEvent: AppEvent) => listener(appEvent);
    ipcRenderer.on(ipcChannels.event, handler);
    return () => ipcRenderer.removeListener(ipcChannels.event, handler);
  },
  platform: process.platform,
  // A dropped file's place on disk ('' for a File made in code), for a dashboard's drag and drop.
  pathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('halfdesk', bridge);
