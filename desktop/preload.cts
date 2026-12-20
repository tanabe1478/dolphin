import { contextBridge, ipcRenderer } from 'electron';
import type { Connections } from '../src/services.ts';
import type { Action } from './connectors.ts';
import type { z } from 'zod';
import type { openDolphin, Progress } from '../src/dolphin.ts';

type Core = Awaited<ReturnType<typeof openDolphin>>;
export type Bridge = Pick<Core, 'setEffort' | 'handoff' | 'groups' | 'createGroup' | 'postGroup' | 'groupHistory' | 'createThread' | 'operationDetail' | 'jobTrace' | 'guideJob' | 'stopChat' | 'history' | 'checkLinear' | 'acknowledgeRun' | 'rules' | 'setEnabled' | 'mcpTools' | 'toolRules' | 'memoryHistory' | 'settings' | 'saveSetting' | 'mcpSettings' | 'workspaceSettings' | 'inbox' | 'controlJob' | 'decide' | 'approvalMode'> & {
  minis(action: 'list'|'save'|'remove', input?: string | import('../src/mini.ts').Mini): Promise<import('../src/mini.ts').Entry[]>;
  list(): Promise<Array<Awaited<ReturnType<Core['list']>>[number] & { avatar?: string }>>;
  avatar(bot: string, reset: boolean): Promise<boolean>;
  chooseDraftAvatar(): Promise<{ token: string; preview: string } | undefined>;
  create(name: string, model: string, purpose: string, avatarToken?: string): Promise<string>;
  connections(bot: string): Promise<Connections>;
  connect(bot: string, action: z.infer<typeof Action>): Promise<boolean>;
  sharedChat(command: import('./chatControl.ts').ChatCommand): ReturnType<ReturnType<typeof import('./chatControl.ts').chatControl>['handle']>;
  mobile(command: import('./mobileControl.ts').MobileCommand): ReturnType<ReturnType<typeof import('./mobileControl.ts').mobileControl>['handle']>;
  startup(enabled?: boolean): Promise<import('./startup.ts').StartupState>;
  chooseWorkspace(): Promise<string[]>;
  changeWorkspace(...args: Parameters<Core['changeWorkspace']>): Promise<boolean>;
  changeToolRule(...args: Parameters<Core['changeToolRule']>): Promise<boolean>;
  startTeam(plan: Parameters<Core['startTeam']>[0]): Promise<boolean>;
  changeMcp(...args: Parameters<Core['changeMcp']>): Promise<boolean>;
  chat(id: string, message: string, onProgress: (value: Progress) => void, delivery?: 'steer' | 'followUp', thread?: string, images?: string[], displayId?: string): Promise<string>;
  models(): Promise<string[]>;
  timeline(bot: string, thread?: string): ReturnType<Core['timeline']>;
  runs(only?: 'all'|'unread'): ReturnType<Core['runs']>;
  onOpenInbox(callback: () => void): () => void;
  onRestartOffer(callback: (card: import('./restart.ts').Offer) => void): () => void;
  decideRestart(key: string, approve: boolean): Promise<boolean>;
  onTick(callback: (error: string) => void): () => void;
};
const bridge: Bridge = {
  sharedChat: command => ipcRenderer.invoke('sharedChat',command),
  mobile: command => ipcRenderer.invoke('mobile', command),
  minis: (action,input) => ipcRenderer.invoke('minis',action,input),
  list: () => ipcRenderer.invoke('list'),
  avatar: (bot, reset) => ipcRenderer.invoke('avatar', bot, reset),
  models: () => ipcRenderer.invoke('models'),
  history: id => ipcRenderer.invoke('history', id),
  handoff: (bot, key, target, batch) => ipcRenderer.invoke('handoff', bot, key, target, batch),
  groups: () => ipcRenderer.invoke('groups'),
  createGroup: (name, ids) => ipcRenderer.invoke('createGroup', name, ids),
  groupHistory: room => ipcRenderer.invoke('groupHistory', room),
  postGroup: (room, message, mentions, request) => ipcRenderer.invoke('postGroup', room, message, mentions, request),
  createThread: (id, title) => ipcRenderer.invoke('createThread', id, title),
  timeline: (id, thread) => ipcRenderer.invoke('timeline', id, thread),
  operationDetail: (bot, operation, source) => ipcRenderer.invoke('operationDetail', bot, operation, source),
  jobTrace: (bot, id, batch) => ipcRenderer.invoke('jobTrace', bot, id, batch),
  guideJob: (bot, id, message) => ipcRenderer.invoke('guideJob', bot, id, message),
  stopChat: (bot, thread) => ipcRenderer.invoke('stopChat', bot, thread),
  chooseDraftAvatar: () => ipcRenderer.invoke('chooseDraftAvatar'),
  create: (name, model, purpose, token) => ipcRenderer.invoke('create', name, model, purpose, token),
  settings: id => ipcRenderer.invoke('settings', id),
  memoryHistory: id => ipcRenderer.invoke('memoryHistory', id),
  setEffort: (id,model,previous,value)=>ipcRenderer.invoke('setEffort',id,model,previous,value),
  saveSetting: (id, field, previous, value) => ipcRenderer.invoke('saveSetting', id, field, previous, value),
  connections: id => ipcRenderer.invoke('connections', id),
  connect: (id, action) => ipcRenderer.invoke('connect', id, action),
  chooseWorkspace: () => ipcRenderer.invoke('chooseWorkspace'),
  workspaceSettings: id => ipcRenderer.invoke('workspaceSettings', id),
  changeWorkspace: (id, change) => ipcRenderer.invoke('changeWorkspace', id, change),
  toolRules: id => ipcRenderer.invoke('toolRules', id),
  changeToolRule: (id, rule, expected) => ipcRenderer.invoke('changeToolRule', id, rule, expected),
  startTeam: plan => ipcRenderer.invoke('startTeam', plan),
  mcpSettings: id => ipcRenderer.invoke('mcpSettings', id),
  changeMcp: (id, change) => ipcRenderer.invoke('changeMcp', id, change),
  startup: enabled => ipcRenderer.invoke('startup', enabled),
  approvalMode: (id, mode) => ipcRenderer.invoke('approvalMode', id, mode),
  inbox: () => ipcRenderer.invoke('inbox'),
  controlJob: (bot, id, action, decision) => ipcRenderer.invoke('controlJob', bot, id, action, decision),
  decide: (bot, id, approve, separate) => ipcRenderer.invoke('decide', bot, id, approve, separate),
  rules: id => ipcRenderer.invoke('rules', id),
  setEnabled: (id, rule, enabled) => ipcRenderer.invoke('setEnabled', id, rule, enabled),
  mcpTools: id => ipcRenderer.invoke('mcpTools', id),
  async chat(id, message, onProgress, delivery = 'followUp', thread, images, displayId) {
    const request = displayId ?? crypto.randomUUID();
    const listener = (_: unknown, key: string, value: Progress) => { if (key === request) onProgress(value); };
    ipcRenderer.on('progress', listener);
    try { return await ipcRenderer.invoke('chat', id, message, request, delivery, thread, images); }
    finally { ipcRenderer.removeListener('progress', listener); }
  },
  runs: only => ipcRenderer.invoke('runs', only),
  acknowledgeRun: submission => ipcRenderer.invoke('acknowledgeRun', submission),
  checkLinear: id => ipcRenderer.invoke('checkLinear', id),
  onOpenInbox(callback) {
    const listener = () => callback();
    ipcRenderer.on('openInbox', listener);
    return () => { ipcRenderer.removeListener('openInbox', listener); };
  },
  decideRestart: (key, approve) => ipcRenderer.invoke('decideRestart', key, approve),
  onRestartOffer(callback) {
    const listener = (_: unknown, card: import('./restart.ts').Offer) => callback(card);
    ipcRenderer.on('restartOffer', listener);
    return () => { ipcRenderer.removeListener('restartOffer', listener); };
  },
  onTick(callback) {
    const listener = (_: unknown, error: string) => callback(error);
    ipcRenderer.on('tick', listener);
    return () => ipcRenderer.removeListener('tick', listener);
  },
};
contextBridge.exposeInMainWorld('dolphin', bridge);
