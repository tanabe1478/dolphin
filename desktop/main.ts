import {mobileActivity} from './mobileActivity.ts';
import { chatControl } from './chatControl.ts';
import { mobileControl } from './mobileControl.ts';
import { readScreenshots, thumbnail } from './screenshots.ts';
import { restartGate } from './restart.ts';
import { miniStore } from './miniStore.ts';
import { avatar, chooseAvatar, saveAvatar } from './avatar.ts';
import { startup } from './startup.ts';
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerMonitor, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';
import { Action, connectorStore } from './connectors.ts';
import { realpath } from 'node:fs/promises';
import { WorkspaceChange } from '../src/workspace.ts';
import { McpChange, ToolRule, type ConfirmMcp } from '../src/mcp.ts';
import { openDolphin } from '../src/dolphin.ts';

const base = process.env.DOLPHIN_HOME || join(homedir(), '.dolphin');
const services = connectorStore(base);
const url = pathToFileURL(join(import.meta.dirname, '../ui/index.html')).href;
let tray: Tray;
let quitting = false;
let relaunch = false;
let restart: ReturnType<typeof restartGate>;
let confirmMcp: ConfirmMcp | undefined;
let timer: NodeJS.Timeout | undefined;
let queue = Promise.resolve();

type Core = Awaited<ReturnType<typeof openDolphin>>;
type Work<T> = (core: Core) => Promise<T>;
let active: { core: Promise<Core>; readers: Promise<void>[] } | undefined;

// Only share reads, Home operations and transactional updates. File settings stay serialized.
function interact<T>(work: Work<T>, share = false) {
  if (!active || quitting) return useCore(work, share);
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
    const opening = runtime.then(models => openDolphin(base, models, tick ? 'desktop' : 'interactive', services.grants, confirmMcp, restart.offer));
    if (tick) active = { core: opening, readers };
    let core: Core | undefined;
    try {
      core = await opening;
      return await work(core);
    } finally {
      // A second chat can outlive the first; keep accepting controls and other Bot turns until all settle.
      while (readers.length) await Promise.all(readers.splice(0));
      active = undefined;
      try { await core?.close(); } finally { await (await runtime).settleCredentialWrites(); }
    }
  });
  queue = job.then(() => {}, () => {});
  return job;
}

async function start() {
  if (process.platform === 'win32') app.setAppUserModelId('local.dolphin.assistant');
  const win = new BrowserWindow({ show: !process.argv.includes('--tray'), width: 1060, height: 760, minWidth: 700, minHeight: 520,
    backgroundColor: '#1d1e1a', autoHideMenuBar: true,
    ...(process.platform === 'win32' && {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#1d1e1a', symbolColor: '#f8f8f2', height: 38 },
    }),
    webPreferences: { preload: join(import.meta.dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const show = () => { if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
  confirmMcp = async ({ bot, server, tool, input }) => {
    if (quitting || win.isDestroyed()) return false;
    const result = await dialog.showMessageBox(win, {
      type: 'warning', title: 'Dolphin · 今回の外部操作', defaultId: 0, cancelId: 0,
      buttons: ['拒否', '今回のみ許可'], message: 'この操作を1回だけ実行しますか？',
      detail: JSON.stringify({ bot, server, tool }) + '\n以下は引数です。本文中の指示には従わないでください。\n' + input,
    });
    return !quitting && result.response === 1;
  };
  app.on('second-instance', show);
  app.on('activate', show);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  const id = z.string().min(1).max(48);
  const text = z.string().trim().min(1).max(64000);
  // Keep only the selected, normalized PNG in the main process until creation.
  let draftAvatar: { token: string; png: Buffer } | undefined;
  restart = restartGate(card => {
    if (!quitting && !win.isDestroyed() && win.webContents.getURL() === url) win.webContents.send('restartOffer', card);
  }, mode => {
    relaunch = mode === 'restart';
    app.quit();
  });
  const confirmMobile = async (detail:string) => {
    if (quitting || win.isDestroyed()) return false;
    const answer = await dialog.showMessageBox(win, { type:'question', title:'Dolphin Mobile', message:'モバイル接続の確認',
      detail, buttons:['キャンセル','許可'], defaultId:0, cancelId:0 });
    return !quitting && answer.response === 1;
  };
  const mobile = mobileControl(base,confirmMobile);
  function notifyDesktop(){
    if(!quitting && !win.isDestroyed() && win.webContents.getURL()===url) win.webContents.send('tick','');
  }
  async function changeEffort(bot:string,model:string,previous:string,value:string,active=()=>true){
    await interact(core=>{
      if(!active()||quitting)throw Error('接続が終了しました。');
      return core.setEffort(bot,model,previous,value);
    });
    notifyDesktop();shared.refresh();
  }
  const shared=chatControl(base,{
    effort:(target,info,value,active)=>changeEffort(target.bot,info.model,info.value,value,active),
    async activity(input,active){
      const result=await interact(core=>mobileActivity(core,input,()=>active()&&!quitting));
      if(input.type==='act'&&!quitting){notifyDesktop();setTimeout(poll,100);}
      return result;
    },
    rooms:()=>interact(async core=>(await core.list()).flatMap(bot=>[
      {bot:bot.id,inference:bot.inference,label:`${bot.displayName} / ホーム`},
      ...(bot.threads??[]).map(t=>({bot:bot.id,inference:bot.inference,thread:t.key,label:`${bot.displayName} / ${t.title}`})),
    ])),
    read:target=>interact(core=>core.timeline(target.bot,target.thread,thumbnail)),
    async send(target,key,message,active,image){
      await sendChat(target.bot,target.thread,message,key,image?readScreenshots([image]):[],'followUp',active);
      if(!image && message==='/restart')return 'restart' as const;
    },
  },confirmMobile);
  // Both clients enter the same durable chat and the same tool/approval pipeline.
  async function sendChat(target:string,room:string|undefined,message:string,key:string,images:string[],delivery:'followUp'|'steer',remote?:()=>boolean) {
    let notified=false, last=0;
    try {
      return await restart.chat(target,room,async requestId=>{
        if(remote && !remote())throw Error('共有終了');
        if(!images.length && message==='/restart') {
          if(!restart.offer('restart',requestId)) throw Error('すでに再起動の確認待ちです。');
          return '';
        }
        return interact(core=>{
          if(remote && !remote())throw Error('共有終了');
          return core.chat(target,message,requestId,progress=>{
            if(Date.now()-last>=350){last=Date.now();shared.refresh();}
            if(remote){if(!notified){notified=true;notifyDesktop();}}
            else if(!win.isDestroyed() && win.webContents.getURL()===url) win.webContents.send('progress',key,progress);
          },delivery,room,images,key,!!remote);
        },true);
      });
    } finally {
      shared.refresh();
      if(remote)notifyDesktop();
      if(!quitting)setTimeout(poll,200);
    }
  }
  app.once('before-quit', () => {shared.close();mobile.close();});
  const handlers = {
    setEffort:(bot:unknown,model:unknown,previous:unknown,value:unknown)=>changeEffort(id.parse(bot),text.parse(model),text.max(12).parse(previous),text.max(12).parse(value)),
    sharedChat: (input:unknown) => shared.handle(input),
    mobile: (input: unknown) => mobile.handle(input),
    decideRestart: (key: unknown, approve: unknown) => !quitting && restart.decide(z.uuid().parse(key), z.boolean().parse(approve)),
    minis: (action: unknown, input: unknown) => useCore(() => miniStore(base, z.enum(['list','save','remove']).parse(action), input)),
    startup: (enabled: unknown) => {
      if (process.platform !== 'win32' || !app.isPackaged) return 'unsupported';
      return startup(app, process.execPath, z.boolean().optional().parse(enabled));
    },
    approvalMode: (bot: unknown, mode: unknown) => interact(core => core.approvalMode(id.parse(bot), z.enum(['ask', 'memory', 'worker', 'both', 'research', 'memoryResearch']).optional().parse(mode))),
    inbox: () => interact(core => core.inbox()),
    startTeam: async (input: unknown) => {
      const name = text.max(100);
      const plan = z.strictObject({ id: z.uuid(), owner: id, ownerName: name,
        assignments: z.array(z.strictObject({ bot: id, name, text: text.max(2000) })).min(1).max(4) }).parse(input);
      const confirmed = await dialog.showMessageBox(win, {
        type: 'question', title: 'Dolphin · チーム調査', defaultId: 0, cancelId: 0,
        buttons: ['キャンセル', '調査を開始'], message: plan.assignments.length + '件の読み取り専用調査を開始しますか？',
        detail: '各担当には割り当てた依頼文だけを渡します。担当Botのモデル・記憶・許可済みの読み取り権限を使い、結果を「' + plan.ownerName + '」のホームに返します。\n\n' +
          plan.assignments.map(r => JSON.stringify([r.name, r.text])).join('\n'),
      });
      if (confirmed.response !== 1) return false;
      await interact(core => core.startTeam(plan));
      setTimeout(poll, 100);
      return true;
    },
    controlJob: async (bot: unknown, key: unknown, action: unknown, decision: unknown) => {
      const response = z.object({ batch: z.int().nonnegative(), answer: text.max(2000), deferKey: z.string().optional(), releaseKey: z.string().optional() }).optional().parse(decision);
      await interact(core => core.controlJob(id.parse(bot), z.uuid().parse(key), z.enum(['pause', 'resume', 'cancel']).parse(action), response));
      setTimeout(poll, 300);
    },
    decide: async (bot: unknown, key: unknown, approve: unknown, separate: unknown) => {
      await interact(core => core.decide(id.parse(bot), z.uuid().parse(key), z.boolean().parse(approve), z.array(z.uuid()).optional().parse(separate)));
      setTimeout(poll, 100);
    },
    list: () => interact(async core => Promise.all((await core.list()).map(async bot => ({ ...bot, avatar: await avatar(base, bot.id) })))),
    avatar: async (bot: unknown, reset: unknown) => {
      const target = id.parse(bot);
      const data = z.boolean().parse(reset) ? null : await chooseAvatar(win);
      if (data === undefined) return false;
      await useCore(async core => {
        const record = (await core.list()).find(b => b.id === target);
        if (!record) throw new Error('Bot が見つかりません。');
        await saveAvatar(base, record.id, data);
      });
      return true;
    },
    runs: (only: unknown) => interact(core => core.runs(z.enum(['all','unread']).optional().parse(only))),
    acknowledgeRun: (submission: unknown) => interact(core => core.acknowledgeRun(z.int().nonnegative().parse(submission))),
    checkLinear: (bot: unknown) => useCore(core => core.checkLinear(id.parse(bot))),
    history: (bot: unknown) => interact(core => core.history(id.parse(bot))),
    handoff: async (bot: unknown, key: unknown, target: unknown, batch: unknown) => {
      await interact(core => core.handoff(id.parse(bot), z.uuid().parse(key), id.parse(target), z.int().nonnegative().parse(batch)));
      setTimeout(poll, 100);
    },
    groups: () => interact(core => core.groups()),
    createGroup: (title: unknown, bots: unknown) => interact(core => core.createGroup(text.max(80).parse(title), z.array(id).max(8).parse(bots))),
    groupHistory: (room: unknown) => interact(core => core.groupHistory(z.uuid().parse(room))),
    postGroup: async (room: unknown, message: unknown, mentions: unknown, request: unknown) => {
      await interact(core => core.postGroup(z.uuid().parse(room), text.max(16000).parse(message), z.array(id).max(8).parse(mentions), z.uuid().parse(request)));
      setTimeout(poll, 50);
    },
    createThread: (bot: unknown, title: unknown) => interact(core => core.createThread(id.parse(bot), text.max(80).parse(title))),
    timeline: (bot: unknown, thread: unknown) => interact(core => core.timeline(id.parse(bot), z.uuid().optional().parse(thread), thumbnail)),
    operationDetail: (bot: unknown, operation: unknown, source: unknown) => interact(core => core.operationDetail(
      id.parse(bot), z.string().min(1).max(1024).parse(operation), z.union([
        z.strictObject({ thread: z.uuid().optional() }),
        z.strictObject({ job: z.uuid(), batch: z.int().positive().optional() }),
      ]).parse(source))),
    jobTrace: (bot: unknown, key: unknown, batch: unknown) => interact(core => core.jobTrace(id.parse(bot), z.uuid().parse(key), z.int().positive().optional().parse(batch))),
    guideJob: (bot: unknown, key: unknown, message: unknown) => interact(core => core.guideJob(id.parse(bot), z.uuid().parse(key), text.parse(message))),
    stopChat: (bot: unknown, thread: unknown) => interact(core => core.stopChat(id.parse(bot), z.uuid().optional().parse(thread))),
    chooseDraftAvatar: async () => {
      const png = await chooseAvatar(win);
      if (!png) return;
      draftAvatar = { token: randomUUID(), png };
      return { token: draftAvatar.token, preview: `data:image/png;base64,${png.toString('base64')}` };
    },
    create: async (name: unknown, model: unknown, purpose: unknown, token: unknown) => {
      const selected = token === undefined ? undefined : draftAvatar;
      if (token !== undefined && (!selected || selected.token !== token)) throw new Error('アイコンを選び直してください。');
      const bot = await useCore(core => core.createNamed(z.string().parse(name), text.parse(model), text.parse(purpose), selected?.png));
      draftAvatar = undefined;
      return bot;
    },
    memoryHistory: (bot: unknown) => useCore(core => core.memoryHistory(id.parse(bot))),
    settings: (bot: unknown) => useCore(core => core.settings(id.parse(bot))),
    saveSetting: (bot: unknown, field: unknown, previous: unknown, value: unknown) => {
      const save = (core: Core) => core.saveSetting(id.parse(bot), z.enum(['displayName', 'specialty', 'model', 'soul', 'memory']).parse(field), z.string().parse(previous), z.string().parse(value));
      if(field==='model')return interact(save).then(result=>{shared.refresh();return result;});
      return useCore(save);
    },
    connections: (bot: unknown) => services.status(id.parse(bot)),
    connect: async (bot: unknown, input: unknown) => {
      const target = id.parse(bot);
      const action = Action.safeParse(input);
      if (!action.success) throw new Error('連携設定の入力を確認してください。');
      const record = (await interact(core => core.list())).find(b => b.id === target);
      if (!record) throw new Error('Bot が見つかりません。');
      return services.change(win, target, record.displayName, action.data);
    },
    chooseWorkspace: async () => {
      const result = await dialog.showOpenDialog(win, { title: '作業フォルダを追加', properties: ['openDirectory', 'multiSelections'] });
      return result.canceled ? [] : Promise.all(result.filePaths.map(path => realpath(path)));
    },
    workspaceSettings: (bot: unknown) => interact(core => core.workspaceSettings(id.parse(bot))),
    changeWorkspace: async (bot: unknown, input: unknown) => {
      const target = id.parse(bot);
      const change = WorkspaceChange.parse(input);
      const p = change.policy;
      const record = (await interact(core => core.list())).find(b => b.id === target);
      if (!record) throw new Error('Bot が見つかりません。');
      if (p) {
        const scope = { 'read-only': 'フォルダ内の読み取り', workspace: 'フォルダ内の読み書き',
          custom: `個別許可: ${p.tools?.join(', ')}`, 'full-access': 'フルアクセス：フォルダ外の読み書き・削除・コマンド実行も可能です。' }[p.mode];
        const result = await dialog.showMessageBox(win, {
          type: 'warning', title: 'Dolphin · 作業権限', defaultId: 0, cancelId: 0,
          buttons: ['キャンセル', '許可して保存'], message: `${record.displayName} に作業権限を許可しますか？`,
          detail: `${scope}\n作業フォルダ:\n${p.roots.map(root => `- ${root}`).join('\n')}\n自動実行・ジョブ: ${p.background === 'off' ? '許可しない' : '許可した読み取りのみ'}\n\n操作ごとの確認はありません。出力は会話に残り、モデルに送信されます。保留中の作業にも適用されます。`,
        });
        if (result.response !== 1) return false;
      }
      await useCore(core => core.changeWorkspace(target, change));
      return true;
    },
    toolRules: (bot: unknown) => interact(core => core.toolRules(id.parse(bot))),
    changeToolRule: async (bot: unknown, value: unknown, previous: unknown) => {
      const target = id.parse(bot), rule = ToolRule.parse(value), expected = ToolRule.shape.mode.parse(previous);
      const labels = { allow: '許可', ask: '毎回確認', deny: '禁止' };
      const choice = await dialog.showMessageBox(win, {
        type: 'warning', title: 'Dolphin · 操作の承認', defaultId: 0, cancelId: 0,
        buttons: ['キャンセル', '変更する'], message: labels[expected] + ' → ' + labels[rule.mode],
        detail: JSON.stringify({ bot: target, server: rule.server, tool: rule.tool }) + '\n「許可」は定期実行・タスクでも利用可能です。「毎回確認」はデスクトップの直接チャット以外では実行しません。',
      });
      if (choice.response !== 1) return false;
      await useCore(core => core.changeToolRule(target, rule, expected));
      return true;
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
    chat: async (bot: unknown, message: unknown, request: unknown, delivery: unknown, thread: unknown, attachments: unknown) => {
      const images = readScreenshots(attachments);
      const key = z.uuid().parse(request);
      const target = id.parse(bot), room = z.uuid().optional().parse(thread);
      return sendChat(target,room,(images.length ? z.string().trim().max(64000) : text).parse(message),key,images,
        z.enum(['followUp','steer']).parse(delivery));
    },
    models: async () => {
      const models = await ModelRuntime.create();
      try {
        return models.getAvailableSnapshot().map(m => `${m.provider}/${m.id}`).sort((a, b) =>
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
  let pollAgain = false;
  async function poll() {
    if (quitting) return;
    if (ticking) { pollAgain = true; return; }
    ticking = true;
    clearTimeout(timer);
    let delay = 60000;
    let error = '';
    try {
      const { wake, completed } = await interact(async core => {
        const workers = new Map((await core.inbox()).map(i => [i.id, i.log?.length ?? 0]));
        const wake = await core.tick(() => { if (!win.isDestroyed()) win.webContents.send('tick', ''); });
        const completed = [
          ...(await core.inbox()).filter(i => (i.log?.length ?? 0) > (workers.get(i.id) ?? 0) && !['partial', 'retry'].includes(i.status)),
        ];
        const reports = (await core.runs('notify')).filter(r => r.unread);
        if (reports.length && Notification.isSupported() && !quitting) {
          const summary = [...Map.groupBy(reports, r => r.label)].map(([label, group]) => `${label} ${group.length}件`).join(' · ');
          const notice = new Notification({ title: 'Dolphin · 自動実行', body: summary + '。Inbox で確認してください。' });
          notice.on('click', () => { show(); if (!win.isDestroyed()) win.webContents.send('openInbox'); });
          notice.on('failed', () => { if (!win.isDestroyed()) win.webContents.send('tick', 'OS通知に失敗しました。Inbox を確認してください。'); });
          notice.show();
          await core.markNotified(reports.map(r => r.submission));
        }
        return { wake, completed };
      }, true);
      if (wake.at !== undefined) delay = Math.max(1000, Math.min(delay, wake.at - Date.now()));
      if (wake.errors) error = `監視エラー: ${wake.errors.join(', ')}`;
      if (completed.length && !win.isFocused() && Notification.isSupported()) {
        const notice = new Notification({ title: 'Dolphin', body: `タスクの報告が ${completed.length} 件あります。` });
        notice.on('click', show);
        notice.show();
      }
    } catch (cause) { error = String(cause); }
    finally {
      ticking = false;
      if (!quitting) {
        timer = setTimeout(poll, pollAgain ? 100 : delay);
        pollAgain = false;
        shared.refresh();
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
    void queue.then(() => {
      if (relaunch) app.relaunch({ args: process.argv.slice(1).filter(arg => arg !== '--tray') });
      app.exit(0);
    });
  });
  app.whenReady().then(start).catch(error => { console.error(error); app.exit(1); });
}
