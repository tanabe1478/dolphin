import { dialog, safeStorage, shell, type BrowserWindow } from 'electron';
import { readFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { gwsStatus, loginGws } from '../src/gws.ts';
import { coversScopes, googleClient, googleReadable, googleScopes, type GoogleAccount } from '../src/google.ts';
import { linearLogin, linearResource, refreshLinear, type LinearOAuth } from '../src/linear-login.ts';
import { googleLogin } from '../src/google-login.ts';
import { replaceFile } from '../src/settings.ts';
import type { Connector } from '../src/mcp.ts';
import { googleServices, type Connections, type Service } from '../src/services.ts';

const mode = z.enum(['read', 'write']).optional();
const access = z.strictObject({ gmail: mode, calendar: mode, drive: mode, docs: mode, sheets: mode, contacts: z.literal('read').optional() });
export const Action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('google'), access, method: z.enum(['gws', 'oauth']).default('oauth') }),
  z.strictObject({ kind: z.literal('linearOAuth'), write: z.boolean() }),
  z.strictObject({ kind: z.literal('linear'), key: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/), write: z.boolean() }),
  z.strictObject({ kind: z.literal('disconnect'), service: z.enum(['google', 'linear']) }),
]);
type Linear = { write: boolean; tools: string[]; watch: string[] } & ({ key: string } | { oauth: LinearOAuth });
type Account = { google?: GoogleAccount & { tools: string[] }; linear?: Linear };

async function linearClient(key: string, write: boolean) {
  const client = new Client({ name: 'dolphin', version: '1' });
  const url = new URL(linearResource(write));
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${key}` }, redirect: 'error' },
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
  });
  try { await client.connect(transport, { timeout: 20000 }); return client; }
  catch { await transport.close(); throw new Error('Linear に接続できません。MCP で認証とアクセス権を確認し、再接続してください。'); }
}

async function discover(client: Client, readOnly?: string[]) {
  try {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await client.listTools({ cursor }, { timeout: 20000 });
      names.push(...result.tools.map(t => t.name));
      readOnly?.push(...result.tools.filter(t => t.annotations?.readOnlyHint === true).map(t => t.name));
      if (!result.nextCursor) break;
      cursor = result.nextCursor;
    }
    if (!names.length) throw new Error('利用可能なツールがありません。');
    return names;
  } finally { await client.close(); }
}

function requireEncryption() {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('OS の暗号化ストレージが利用できません。');
  }
}

let loggingIn = false;
async function connectGws(win: BrowserWindow, access: GoogleAccount['access'], detail: string): Promise<GoogleAccount | undefined> {
  if (loggingIn) throw new Error('gws の認証が進行中です。');
  loggingIn = true;
  try {
    const required = googleScopes(access).slice(2);
    let status = await gwsStatus();
    if (!status.valid || !status.email || !coversScopes(status.scopes, required)) {
      if (!status.configured) throw new Error('gws の初期設定がありません。gws auth setup を実行してください。');
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', defaultId: 0, cancelId: 0, buttons: ['キャンセル', 'ブラウザで再ログイン'],
        message: 'gws の認証が無効、または必要な権限がありません。',
        detail: `Pi や他の Bot と共有する gws のログインを更新します。以前の権限が失われる場合があります。\n${detail}\n\n要求する API 権限（ほかに本人確認用のプロフィールとメール）:\n${required.join('\n')}\n\nBot への接続はログイン後に別途確認します。`,
      });
      if (response !== 1) return undefined;
      await loginGws(required, url => shell.openExternal(url));
      status = await gwsStatus();
      if (!status.valid || !status.email || !coversScopes(status.scopes, required)) throw new Error('gws のアカウントと選択した権限を確認できません。');
    }
    return { method: 'gws', email: status.email, access };
  } finally { loggingIn = false; }
}

export function connectorStore(base: string) {
  const path = (bot: string) => {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(bot)) throw new Error('Invalid Bot');
    return join(base, 'bots', bot, 'connectors.enc');
  };
  function load(bot: string): Account {
    let raw: string;
    try { raw = readFileSync(path(bot), 'utf8'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw e; }
    requireEncryption();
    const stored = JSON.parse(safeStorage.decryptString(Buffer.from(raw, 'base64')));
    if (stored.bot !== bot) throw new Error('連携設定の Bot が一致しません。');
    return stored.account;
  }
  function status(bot: string): Connections {
    const { google, linear } = load(bot);
    return { google: google && { email: google.email, access: google.access, method: google.method ?? 'oauth' },
      linear: linear && { method: 'oauth' in linear ? 'oauth' : 'key', write: linear.write, tools: linear.tools } };
  }
  // A rotated refresh token and changes to a different service share one encrypted file.
  // Reload inside the queue, and never resurrect a removed/replaced login.
  const updates = new Map<string, Promise<void>>();
  function update(bot: string, change: (account: Account) => void) {
    const pending = (updates.get(bot) ?? Promise.resolve()).then(async () => {
      const account = load(bot);
      change(account);
      if (!account.google && !account.linear) await rm(path(bot), { force: true });
      else await replaceFile(path(bot), safeStorage.encryptString(JSON.stringify({ bot, account })).toString('base64'));
    });
    updates.set(bot, pending.catch(() => {}));
    return pending;
  }
  const refreshing = new Map<string, Promise<LinearOAuth>>();
  async function connectLinear(bot: string, linear: Linear) {
    if ('key' in linear) return linearClient(linear.key, linear.write);
    const auth = linear.oauth;
    if (!auth.expiresAt || auth.expiresAt > Date.now() + 60000) return linearClient(auth.accessToken, auth.write);
    const key = `${bot}:${auth.clientId}`;
    let pending = refreshing.get(key);
    if (!pending) {
      pending = (async () => {
        const current = load(bot).linear;
        if (!current || !('oauth' in current) || current.oauth.clientId !== auth.clientId) throw new Error('Linear の接続が変更されました。');
        if (current.oauth.accessToken !== auth.accessToken) return current.oauth;
        const next = await refreshLinear(auth);
        await update(bot, account => {
          if (!account.linear || !('oauth' in account.linear) || account.linear.oauth.accessToken !== auth.accessToken) throw new Error('Linear の接続が変更されました。');
          account.linear.oauth = next;
        });
        return next;
      })().finally(() => refreshing.delete(key));
      refreshing.set(key, pending);
    }
    return linearClient((await pending).accessToken, auth.write);
  }
  const connecting = new Set<string>();
  return {
    status,
    grants(bot: string): Connector[] {
      const { google, linear } = load(bot);
      const result: Connector[] = [];
      if (google) result.push({ name: 'dolphin-google', tools: google.tools, watch: google.tools.filter(googleReadable), connect: () => googleClient(google) });
      if (linear) result.push({ name: 'dolphin-linear', tools: linear.tools, watch: linear.watch, connect: () => connectLinear(bot, linear) });
      return result;
    },
    async change(win: BrowserWindow, bot: string, label: string, action: z.infer<typeof Action>) {
      requireEncryption();
      if (connecting.has(bot)) throw new Error('この Bot の連携設定を変更中です。');
      connecting.add(bot);
      try {
        if (action.kind === 'disconnect') {
          await update(bot, account => { delete account[action.service]; });
        } else if (action.kind === 'google') {
          if (!Object.values(action.access).some(Boolean)) throw new Error('Google サービスを選択してください。');
          const detail = Object.entries(action.access).map(([key, level]) => `${googleServices[key as Service]}: ${level === 'write' ? '書き込み可' : '読み取り'}`).join('\n');
          let google: GoogleAccount | undefined;
          if (action.method === 'gws') {
            google = await connectGws(win, action.access, detail);
            if (!google) return false;
          } else {
            const file = await dialog.showOpenDialog(win, { title: 'デスクトップ用 OAuth クライアント JSON', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
            if (file.canceled) return false;
            google = await googleLogin(await readFile(file.filePaths[0], 'utf8'), action.access, url => shell.openExternal(url));
          }
          if (!await confirm(win, label, google.email, detail)) return false;
          const saved = { ...google, tools: await discover(await googleClient(google)) };
          await update(bot, account => { account.google = saved; });
        } else {
          const credentials = action.kind === 'linearOAuth'
            ? { oauth: await linearLogin(action.write, url => shell.openExternal(url)) } : { key: action.key };
          const readOnly: string[] = [];
          const key = credentials.oauth?.accessToken ?? credentials.key!;
          const tools = await discover(await linearClient(key, action.write), readOnly);
          const watch = !action.write ? tools : credentials.oauth ? readOnly : await discover(await linearClient(key, false));
          if (!await confirm(win, label, 'Linear', `${action.write ? '書き込み可' : '読み取り専用'}\n${tools.join(', ')}`)) return false;
          await update(bot, account => {
            account.linear = { ...credentials, write: action.write, tools, watch: watch.filter(t => tools.includes(t)) };
          });
        }
        return true;
      } finally { connecting.delete(bot); }
    },
  };
}

async function confirm(win: BrowserWindow, bot: string, service: string, detail: string) {
  const { response } = await dialog.showMessageBox(win, { type: 'question', buttons: ['キャンセル', '許可'], cancelId: 0, defaultId: 0,
    message: `${bot} に ${service} の利用を許可しますか？`, detail: `自動実行・Worker でも利用可能です。個別の実行確認はありません。取得した情報はモデルにも送信されます。\n${detail}` });
  return response === 1;
}
