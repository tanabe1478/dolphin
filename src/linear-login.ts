import { z } from 'zod';
import { browserLogin, type OpenBrowser } from './browser-login.ts';

const issuer = 'https://mcp.linear.app';
export const linearResource = (write: boolean) => `${issuer}/mcp${write ? '' : '/readonly'}`;

export type LinearOAuth = {
  clientId: string; accessToken: string; refreshToken?: string; expiresAt?: number; write: boolean;
};

async function post(path: '/register' | '/token', body: string | URLSearchParams) {
  const response = await fetch(issuer + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': typeof body === 'string' ? 'application/json' : 'application/x-www-form-urlencoded' }, body,
  }).catch(() => undefined);
  if (!response?.ok) throw new Error(path === '/register' ? 'Linear にクライアントを登録できませんでした。'
    : 'Linear の認証に失敗しました。MCP からブラウザで再接続してください。');
  return response.json().catch(() => undefined);
}

async function exchange(clientId: string, write: boolean, grant: Record<string, string>): Promise<LinearOAuth> {
  const data = await post('/token', new URLSearchParams({ ...grant, client_id: clientId, resource: linearResource(write) }));
  const result = z.object({ access_token: z.string().min(1), token_type: z.string().regex(/^bearer$/i),
    refresh_token: z.string().min(1).optional(), expires_in: z.number().positive().optional(), scope: z.string().optional() }).safeParse(data);
  if (!result.success) throw new Error('Linear の認証応答を確認できませんでした。');
  const token = result.data;
  const scopes = token.scope?.split(/\s+/);
  if (write && scopes && !scopes.includes('write')) throw new Error('書き込み権限は付与されませんでした。読み取り専用で再接続してください。');
  return { clientId, write, accessToken: token.access_token, refreshToken: token.refresh_token ?? grant.refresh_token,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined };
}

export async function linearLogin(write: boolean, open: OpenBrowser) {
  let clientId = '';
  const scope = write ? 'read write' : 'read';
  const grant = await browserLogin('Linear', issuer, open, async redirect => {
    const registered = await post('/register', JSON.stringify({
      client_name: 'Dolphin', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none', scope,
    }));
    const client = z.object({ client_id: z.string().min(1) }).safeParse(registered);
    if (!client.success) throw new Error('Linear のクライアント登録を確認できませんでした。');
    clientId = client.data.client_id;
    const url = new URL('/authorize', issuer);
    url.search = new URLSearchParams({ client_id: clientId, scope, resource: linearResource(write) }).toString();
    return url;
  });
  return exchange(clientId, write, grant);
}

export async function refreshLinear(auth: LinearOAuth) {
  if (!auth.refreshToken) throw new Error('Linear の認証期限が切れました。MCP から再接続してください。');
  return exchange(auth.clientId, auth.write, { grant_type: 'refresh_token', refresh_token: auth.refreshToken });
}
