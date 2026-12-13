import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { z } from 'zod';
import { googleScopes, googleToken, type GoogleAccount } from './google.ts';
import type { Access } from './services.ts';

export async function googleLogin(json: string, access: Access, open: (url: string) => Promise<void>): Promise<GoogleAccount> {
  let client;
  try {
    client = z.object({ installed: z.object({ client_id: z.string().endsWith('.apps.googleusercontent.com'), client_secret: z.string().min(1) }) }).parse(JSON.parse(json)).installed;
  } catch { throw new Error('Google Cloud のデスクトップアプリ用 OAuth クライアント JSON を選択してください。'); }
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const scope = googleScopes(access);
  const callback = Promise.withResolvers<string>();
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET' || url?.pathname !== '/callback' || url.searchParams.get('state') !== state) {
      res.writeHead(400).end(); return;
    }
    const code = url.searchParams.get('code');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end('このタブを閉じて Dolphin に戻ってください。');
    if (code) callback.resolve(code);
    else callback.reject(new Error('Google の認証がキャンセルされました。'));
  });
  const timer = setTimeout(() => callback.reject(new Error('Google 認証がタイムアウトしました。')), 180000);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('認証ポートを開けません。');
    const redirect_uri = `http://127.0.0.1:${address.port}/callback`;
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: client.client_id, redirect_uri, response_type: 'code', scope: scope.join(' '),
      access_type: 'offline', prompt: 'consent select_account', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
    const [, code] = await Promise.all([open(url.href), callback.promise]);
    const token = await googleToken({ ...client, redirect_uri, code, code_verifier: verifier, grant_type: 'authorization_code' });
    const granted = new Set(token.scope?.split(' '));
    if (!token.refresh_token || scope.slice(2).some(s => !granted.has(s))) throw new Error('選択したサービスに必要な権限が不足しています。');
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${token.access_token}` }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Google アカウントを確認できません。');
    const { email } = z.object({ email: z.string().min(1) }).parse(await response.json());
    return { email, access, clientId: client.client_id, secret: client.client_secret, refresh: token.refresh_token };
  } finally {
    clearTimeout(timer);
    server.close(); server.closeAllConnections();
  }
}
