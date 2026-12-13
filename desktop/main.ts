import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { Action, connectorStore } from './connectors.ts';
import { McpChange } from '../src/mcp.ts';
import { openDolphin } from '../src/dolphin.ts';

const base = process.env.DOLPHIN_HOME || join(homedir(), '.dolphin');
const services = connectorStore(base);
const url = pathToFileURL(join(import.meta.dirname, '../ui/index.html')).href;
let tray: Tray;
let quitting = false;
let timer: NodeJS.Timeout | undefined;
let queue = Promise.resolve();

type Core = Awaited<ReturnType<typeof openDolphin>>;
type Work<T> = (core: Core) => Promise<T>;
let active: { core: Promise<Core>; readers: Promise<void>[] } | undefined;

// Allow reads and Home submissions during background work, never concurrent configuration writes.
function interact<T>(work: Work<T>) {
  if (!active || quitting) return useCore(work);
  const result = active.core.then(work);
  active.readers.push(result.then(() => {}, () => {}));
  return result;
}

// Only hold the writer lease while working. CLI and webhook processes can use idle gaps.
function useCore<T>(work: Work<T>, tick = false) {
  if (quitting) return Promise.reject(new Error('終了中です。'));
  const job = queue.then(async () => {
    const readers: Promise<void>[] = [];
    const runtime = ModelRuntime.create();
    const opening = runtime.then(models => openDolphin(base, models, tick ? 'desktop' : 'interactive', services.grants));
    if (tick) active = { core: opening, readers };
    let core: Core | undefined;
    try {
      core = await opening;
      return await work(core);
    } finally {
      active = undefined;
      await Promise.all(readers);
      try { await core?.close(); } finally { await (await runtime).settleCredentialWrites(); }
    }
  });
  queue = job.then(() => {}, () => {});
  return job;
}

async function start() {
  if (process.platform === 'win32') app.setAppUserModelId('local.dolphin.assistant');
  const win = new BrowserWindow({ show: !process.argv.includes('--tray'), width: 1060, height: 760, minWidth: 700, minHeight: 520,
    backgroundColor: '#f7f9fc', autoHideMenuBar: true,
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const show = () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
  app.on('second-instance', show);
  app.on('activate', show);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  const id = z.string().min(1).max(48);
  const text = z.string().trim().min(1).max(64000);
  const handlers = {
    startup: (enabled: unknown) => {
      if (process.platform !== 'win32' || !app.isPackaged) return null;
      const settings = { path: process.execPath, args: ['--tray'], name: 'Dolphin' };
      if (enabled !== undefined) app.setLoginItemSettings({ ...settings, openAtLogin: z.boolean().parse(enabled) });
      return app.getLoginItemSettings(settings).openAtLogin;
    },
    automaticMemory: (bot: unknown, enabled: unknown) => useCore(core => core.automaticMemory(id.parse(bot), z.boolean().optional().parse(enabled))),
    inbox: () => interact(core => core.inbox()),
    worker: async (bot: unknown, prompt: unknown) => {
      const key = await useCore(core => core.worker(id.parse(bot), text.parse(prompt)));
      setTimeout(poll, 300);
      return key;
    },
    decide: async (key: unknown, approve: unknown) => {
      await useCore(core => core.decide(z.uuid().parse(key), z.boolean().parse(approve)));
      if (approve) setTimeout(poll, 300);
    },
    list: () => interact(core => core.list()),
    runs: () => interact(core => core.runs()),
    history: (bot: unknown) => interact(core => core.history(id.parse(bot))),
    create: (name: unknown, model: unknown, purpose: unknown) => useCore(core => core.createNamed(z.string().parse(name), text.parse(model), text.parse(purpose))),
    settings: (bot: unknown) => useCore(core => core.settings(id.parse(bot))),
    saveSetting: (bot: unknown, field: unknown, previous: unknown, value: unknown) => useCore(core =>
      core.saveSetting(id.parse(bot), z.enum(['displayName', 'model', 'soul', 'memory']).parse(field), z.string().parse(previous), z.string().parse(value))),
    connections: (bot: unknown) => services.status(id.parse(bot)),
    connect: async (bot: unknown, input: unknown) => {
      const target = id.parse(bot);
      const action = Action.safeParse(input);
      if (!action.success) throw new Error('連携設定の入力を確認してください。');
      const record = (await interact(core => core.list())).find(b => b.id === target);
      if (!record) throw new Error('Bot が見つかりません。');
      return services.change(win, target, record.displayName, action.data);
    },
    mcpSettings: (bot: unknown) => useCore(core => core.mcpSettings(id.parse(bot))),
    changeMcp: async (bot: unknown, input: unknown) => {
      const target = id.parse(bot);
      const change = McpChange.parse(input);
      const server = change.server;
      const label = (await interact(core => core.list())).find(b => b.id === target)?.displayName ?? target;
      const result = await dialog.showMessageBox(win, {
        type: 'warning', title: 'Dolphin · MCP', defaultId: 0, cancelId: 0,
        buttons: ['キャンセル', server ? '保存' : '削除'],
        message: `${change.name} を${server ? '保存' : '全 Bot から削除'}しますか？`,
        detail: server ? `起動設定は全 Bot 共通です。信頼するプログラムだけを登録してください。自動実行でも使用されます。\n${JSON.stringify([server.command, ...server.args])}\n${label} の許可: ${server.tools.join(', ') || 'なし'}`
          : '他の Bot のアクセス権や環境変数も削除されます。既存の監視設定は残ります。',
      });
      if (result.response !== 1) return false;
      await useCore(core => core.changeMcp(target, change));
      return true;
    },
    rules: (bot: unknown) => useCore(core => core.rules(id.parse(bot))),
    setEnabled: (bot: unknown, rule: unknown, enabled: unknown) => useCore(core =>
      core.setEnabled(id.parse(bot), z.string().max(64).parse(rule), z.boolean().parse(enabled))),
    mcpTools: (bot: unknown) => useCore(core => core.mcpTools(id.parse(bot))),
    chat: (bot: unknown, message: unknown, request: unknown) => {
      const key = z.uuid().parse(request);
      return interact(core => core.chat(id.parse(bot), text.parse(message), randomUUID(), progress => {
        if (!win.isDestroyed() && win.webContents.getURL() === url) win.webContents.send('progress', key, progress);
      }));
    },
    models: async () => {
      const models = await ModelRuntime.create();
      try {
        return models.getModels().map(m => `${m.provider}/${m.id}`).sort((a, b) =>
          Number(b.startsWith('openai-codex/')) - Number(a.startsWith('openai-codex/')));
      } finally { await models.settleCredentialWrites(); }
    },
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== url) throw new Error('Invalid sender');
      return Reflect.apply(handler, undefined, args);
    });
  }
  tray = new Tray((await app.getFileIcon(process.execPath)).resize({ width: 16, height: 16 }));
  tray.setToolTip('Dolphin');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Dolphin を開く', click: show }, { label: '終了', click: () => app.quit() }]));
  tray.on('click', show);
  win.on('close', event => { if (!quitting) { event.preventDefault(); win.hide(); } });
  await win.loadURL(url);

  let ticking = false;
  async function poll() {
    if (quitting || ticking) return;
    ticking = true;
    clearTimeout(timer);
    let delay = 60000;
    let error = '';
    try {
      const { wake, completed } = await useCore(async core => {
        const before = new Set((await core.runs()).filter(r => r.status === 'done').map(r => r.submission));
        const workers = new Set((await core.inbox()).filter(i => i.status === 'done').map(i => i.id));
        const wake = await core.tick();
        const completed = [
          ...(await core.runs()).filter(r => r.status === 'done' && !before.has(r.submission)),
          ...(await core.inbox()).filter(i => i.status === 'done' && !workers.has(i.id)),
        ];
        return { wake, completed };
      }, true);
      if (wake.at !== undefined) delay = Math.max(1000, Math.min(delay, wake.at - Date.now()));
      if (wake.errors) error = `監視エラー: ${wake.errors.join(', ')}`;
      if (completed.length && !win.isFocused() && Notification.isSupported()) {
        const notice = new Notification({ title: 'Dolphin', body: `作業が${completed.length}件完了しました。` });
        notice.on('click', show);
        notice.show();
      }
    } catch (cause) { error = String(cause); }
    finally {
      ticking = false;
      if (!quitting) {
        timer = setTimeout(poll, delay);
        if (!win.isDestroyed()) win.webContents.send('tick', error);
      }
    }
  }
  powerMonitor.on('resume', poll);
  void poll();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('before-quit', event => {
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    clearTimeout(timer);
    void queue.then(() => app.exit(0));
  });
  app.whenReady().then(start).catch(error => { console.error(error); app.exit(1); });
}
