import { contextBridge, ipcRenderer } from 'electron';
import type { Connections } from '../src/services.ts';
import type { Action } from './connectors.ts';
import type { z } from 'zod';
import type { openDolphin, Progress } from '../src/dolphin.ts';

type Core = Awaited<ReturnType<typeof openDolphin>>;
export type Bridge = Pick<Core, 'list' | 'history' | 'runs' | 'rules' | 'setEnabled' | 'mcpTools' | 'settings' | 'saveSetting' | 'mcpSettings' | 'inbox' | 'worker' | 'decide' | 'automaticMemory'> & {
  create: Core['createNamed'];
  connections(bot: string): Promise<Connections>;
  connect(bot: string, action: z.infer<typeof Action>): Promise<boolean>;
  startup(enabled?: boolean): Promise<boolean | null>;
  changeMcp(...args: Parameters<Core['changeMcp']>): Promise<boolean>;
  chat(id: string, message: string, onProgress: (value: Progress) => void): Promise<string>;
  models(): Promise<string[]>;
  onTick(callback: (error: string) => void): () => void;
};
const bridge: Bridge = {
  list: () => ipcRenderer.invoke('list'),
  models: () => ipcRenderer.invoke('models'),
  history: id => ipcRenderer.invoke('history', id),
  create: (name, model, purpose) => ipcRenderer.invoke('create', name, model, purpose),
  settings: id => ipcRenderer.invoke('settings', id),
  saveSetting: (id, field, previous, value) => ipcRenderer.invoke('saveSetting', id, field, previous, value),
  connections: id => ipcRenderer.invoke('connections', id),
  connect: (id, action) => ipcRenderer.invoke('connect', id, action),
  mcpSettings: id => ipcRenderer.invoke('mcpSettings', id),
  changeMcp: (id, change) => ipcRenderer.invoke('changeMcp', id, change),
  startup: enabled => ipcRenderer.invoke('startup', enabled),
  automaticMemory: (id, enabled) => ipcRenderer.invoke('automaticMemory', id, enabled),
  inbox: () => ipcRenderer.invoke('inbox'),
  worker: (bot, text) => ipcRenderer.invoke('worker', bot, text),
  decide: (id, approve) => ipcRenderer.invoke('decide', id, approve),
  rules: id => ipcRenderer.invoke('rules', id),
  setEnabled: (id, rule, enabled) => ipcRenderer.invoke('setEnabled', id, rule, enabled),
  mcpTools: id => ipcRenderer.invoke('mcpTools', id),
  async chat(id, message, onProgress) {
    const request = crypto.randomUUID();
    const listener = (_: unknown, key: string, value: Progress) => { if (key === request) onProgress(value); };
    ipcRenderer.on('progress', listener);
    try { return await ipcRenderer.invoke('chat', id, message, request); }
    finally { ipcRenderer.removeListener('progress', listener); }
  },
  runs: () => ipcRenderer.invoke('runs'),
  onTick(callback) {
    const listener = (_: unknown, error: string) => callback(error);
    ipcRenderer.on('tick', listener);
    return () => ipcRenderer.removeListener('tick', listener);
  },
};
contextBridge.exposeInMainWorld('dolphin', bridge);
