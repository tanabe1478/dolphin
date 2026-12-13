import { dialog, safeStorage, shell, type BrowserWindow } from 'electron';
import { readFileSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { googleClient, googleReadable, type GoogleAccount } from '../src/google.ts';
import { googleLogin } from '../src/google-login.ts';
import { replaceFile } from '../src/settings.ts';
import type { Connector } from '../src/mcp.ts';
import { googleServices, type Connections, type Service } from '../src/services.ts';

const mode = z.enum(['read', 'write']).optional();
const access = z.strictObject({ gmail: mode, calendar: mode, drive: mode, docs: mode, sheets: mode, contacts: z.literal('read').optional() });
export const Action = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('google'), access }),
  z.strictObject({ kind: z.literal('linear'), key: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/), write: z.boolean() }),
  z.strictObject({ kind: z.literal('disconnect'), service: z.enum(['google', 'linear']) }),
]);
type Account = { google?: GoogleAccount & { tools: string[] }; linear?: { key: string; write: boolean; tools: string[]; watch: string[] } };

async function linearClient(key: string, write: boolean) {
  const client = new Client({ name: 'dolphin', version: '1' });
  const url = new URL(write ? 'https://mcp.linear.app/mcp' : 'https://mcp.linear.app/mcp/readonly');
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${key}` }, redirect: 'error' },
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
  });
  try { await client.connect(transport, { timeout: 20000 }); return client; }
  catch { await transport.close(); throw new Error('Linear に接続できません。API キーとアクセス権を確認してください。'); }
}

async function discover(client: Client) {
  try {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await client.listTools({ cursor }, { timeout: 20000 });
      names.push(...result.tools.map(t => t.name));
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
    return { google: google && { email: google.email, access: google.access },
      linear: linear && { write: linear.write, tools: linear.tools } };
  }
  const connecting = new Set<string>();
  return {
    status,
    grants(bot: string): Connector[] {
      const { google, linear } = load(bot);
      const result: Connector[] = [];
      if (google) result.push({ name: 'dolphin-google', tools: google.tools, watch: google.tools.filter(googleReadable), connect: () => googleClient(google) });
      if (linear) result.push({ name: 'dolphin-linear', tools: linear.tools, watch: linear.watch, connect: () => linearClient(linear.key, linear.write) });
      return result;
    },
    async change(win: BrowserWindow, bot: string, label: string, action: z.infer<typeof Action>) {
      requireEncryption();
      if (connecting.has(bot)) throw new Error('この Bot の連携設定を変更中です。');
      connecting.add(bot);
      try {
        const account = load(bot);
        if (action.kind === 'disconnect') {
          delete account[action.service];
        } else if (action.kind === 'google') {
          if (!Object.values(action.access).some(Boolean)) throw new Error('Google サービスを選択してください。');
          const file = await dialog.showOpenDialog(win, { title: 'デスクトップ用 OAuth クライアント JSON', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
          if (file.canceled) return false;
          const google = await googleLogin(await readFile(file.filePaths[0], 'utf8'), action.access, url => shell.openExternal(url));
          const detail = Object.entries(action.access).map(([key, level]) => `${googleServices[key as Service]}: ${level === 'write' ? '書き込み可' : '読み取り'}`).join('\n');
          if (!await confirm(win, label, google.email, detail)) return false;
          account.google = { ...google, tools: await discover(await googleClient(google)) };
        } else {
          const watch = await discover(await linearClient(action.key, false));
          const tools = action.write ? await discover(await linearClient(action.key, true)) : watch;
          if (!await confirm(win, label, 'Linear', `${action.write ? '書き込み可' : '読み取り専用'}\n${tools.join(', ')}`)) return false;
          account.linear = { key: action.key, write: action.write, tools, watch: watch.filter(t => tools.includes(t)) };
        }
        if (!account.google && !account.linear) await rm(path(bot), { force: true });
        else await replaceFile(path(bot), safeStorage.encryptString(JSON.stringify({ bot, account })).toString('base64'));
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
