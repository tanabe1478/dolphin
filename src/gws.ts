import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { googleFailure } from './google-errors.ts';
import type { Service } from './services.ts';

// Resolve a native executable only. No shell, working-directory lookup or model-supplied flags.
function executable() {
  const file = process.platform === 'win32' ? 'gws.exe' : 'gws';
  const dirs = [join(homedir(), '.pi', 'agent', 'bin'), ...(process.env.PATH ?? '').split(delimiter)];
  const path = dirs.filter(isAbsolute).map(dir => join(dir, file)).find(p => existsSync(p));
  if (!path) throw new GwsError('gws が見つかりません。Google Workspace CLI をインストールしてください。');
  return path;
}

export class GwsError extends Error {}

function run(args: string[], { signal, open, service }: {
  signal?: AbortSignal; open?: (url: string) => Promise<void>; service?: Service;
} = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(executable(), args, { windowsHide: true, timeout: open ? 180000 : 20000,
      maxBuffer: 12 * 1024 * 1024, signal, encoding: 'utf8' }, (error, stdout) => {
      if (!error) return resolve(stdout);
      // Never forward raw stderr, OAuth responses or command lines to the renderer or model.
      if (service && error.code === 1) return reject(new GwsError(googleFailure(service, stdout)));
      const message = open ? 'gws の再認証が完了しませんでした。' : error.code === 2 ? 'gws の再ログインが必要です。'
        : error.code === 3 ? 'gws の入力形式を確認してください。' : error.code === 4 ? 'Google API の定義を取得できません。ネットワークを確認してください。'
        : 'gws の実行に失敗しました。';
      reject(new GwsError(message));
    });
    child.stdin?.end();
    if (!open) return;
    let opened = false;
    function listen(stream: typeof child.stdout) {
      let pending = '';
      stream?.on('data', chunk => {
        if (opened) return;
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop() ?? '';
        for (const line of lines) {
          const url = URL.parse(line.trim());
          if (url?.origin !== 'https://accounts.google.com' || url.username || url.password || !url.pathname.startsWith('/o/oauth2/')) continue;
          const redirect = URL.parse(url.searchParams.get('redirect_uri') ?? '');
          if (!redirect || redirect.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(redirect.hostname)) continue;
          opened = true;
          open!(url.href).catch(() => child.kill());
          break;
        }
      });
    }
    listen(child.stdout); listen(child.stderr);
  });
}

export async function gwsStatus(signal?: AbortSignal) {
  const raw = await run(['auth', 'status'], { signal });
  try {
    const status = z.object({ token_valid: z.boolean().optional(), user: z.string().optional(),
      client_config_exists: z.boolean().optional(), scopes: z.array(z.string()).optional() }).parse(JSON.parse(raw));
    return { valid: status.token_valid === true, email: status.user, configured: status.client_config_exists === true, scopes: status.scopes ?? [] };
  } catch { throw new GwsError('gws の認証状態を取得できません。'); }
}

export async function loginGws(scopes: string[], open: (url: string) => Promise<void>) {
  await run(['auth', 'login', '--scopes', scopes.join(',')], { open });
}

const methods = {
  gmail_search: 'gmail users messages list', gmail_latest: 'gmail users messages list',
  gmail_read: 'gmail users messages get', gmail_draft: 'gmail users drafts create',
  calendar_list: 'calendar calendarList list', calendar_events: 'calendar events list', calendar_create: 'calendar events insert',
  drive_search: 'drive files list', drive_create_folder: 'drive files create',
  docs_read: 'docs documents get', docs_create: 'docs documents create', docs_append: 'docs documents batchUpdate',
  sheets_read: 'sheets spreadsheets values get', sheets_append: 'sheets spreadsheets values append',
  contacts_list: 'people people connections list',
};
export type GwsTool = keyof typeof methods;
export async function gwsRequest(name: GwsTool, request: { path?: Record<string, string>; params?: object; body?: unknown }, signal: AbortSignal) {
  const params = { ...request.params, ...request.path };
  const args = [...methods[name].split(' '), '--params', JSON.stringify(params), '--format', 'json'];
  if (request.body !== undefined) args.push('--json', JSON.stringify(request.body));
  const raw = await run(args, { signal, service: name.split('_')[0] as Service });
  try { return z.record(z.string(), z.unknown()).parse(JSON.parse(raw)); }
  catch { throw new GwsError('gws から JSON の応答がありません。'); }
}
