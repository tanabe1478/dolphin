import { z } from 'zod';
import { browserLogin, type OpenBrowser } from './browser-login.ts';
import { googleScopes, googleToken, type GoogleAccount } from './google.ts';
import type { Access } from './services.ts';

export async function googleLogin(json: string, access: Access, open: OpenBrowser): Promise<GoogleAccount> {
  let client;
  try {
    client = z.object({ installed: z.object({ client_id: z.string().endsWith('.apps.googleusercontent.com'), client_secret: z.string().min(1) }) }).parse(JSON.parse(json)).installed;
  } catch { throw new Error('Google Cloud のデスクトップアプリ用 OAuth クライアント JSON を選択してください。'); }
  const scope = googleScopes(access);
  const grant = await browserLogin('Google', 'https://accounts.google.com', open, async () => {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: client.client_id, scope: scope.join(' '),
      access_type: 'offline', prompt: 'consent select_account' }).toString();
    return url;
  });
  const token = await googleToken({ ...client, ...grant });
  const granted = new Set(token.scope?.split(' '));
  if (!token.refresh_token || scope.slice(2).some(s => !granted.has(s))) throw new Error('選択したサービスに必要な権限が不足しています。');
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token.access_token}` }, redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Google アカウントを確認できません。');
  const { email } = z.object({ email: z.string().min(1) }).parse(await response.json());
  return { email, access, clientId: client.client_id, secret: client.client_secret, refresh: token.refresh_token };
}
