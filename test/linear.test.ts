import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { linearLogin, refreshLinear } from '../src/linear-login.ts';

afterEach(() => vi.unstubAllGlobals());

test('Linear OAuth binds the loopback callback, PKCE verifier and refresh to the read-only resource', async () => {
  const local = fetch;
  let redirect = '';
  let challenge = '';
  const resource = 'https://mcp.linear.app/mcp/readonly';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/register')) {
      const registration = JSON.parse(String(init.body));
      expect(registration).toMatchObject({ scope: 'read', token_endpoint_auth_method: 'none' });
      redirect = registration.redirect_uris[0];
      return Response.json({ client_id: 'client' });
    }
    expect(url).toBe('https://mcp.linear.app/token');
    const form = init.body as URLSearchParams;
    expect(form.get('client_id')).toBe('client');
    expect(form.get('resource')).toBe(resource);
    if (form.get('grant_type') === 'refresh_token') {
      expect(form.get('refresh_token')).toBe('original');
      return Response.json({ token_type: 'Bearer', access_token: 'fresh', refresh_token: 'rotated' });
    }
    expect(form.get('code')).toBe('expected');
    expect(form.get('redirect_uri')).toBe(redirect);
    expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(challenge);
    return Response.json({ token_type: 'bearer', access_token: 'access', refresh_token: 'original', expires_in: 3600 });
  });
  const auth = await linearLogin(false, async link => {
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('https://mcp.linear.app/authorize');
    expect(url.searchParams.get('scope')).toBe('read');
    expect(url.searchParams.get('resource')).toBe(resource);
    expect(url.searchParams.get('redirect_uri')).toBe(redirect);
    challenge = url.searchParams.get('code_challenge')!;
    const state = url.searchParams.get('state');
    expect((await local(`${redirect}?code=wrong&state=invalid`)).status).toBe(400);
    expect((await local(`${redirect}?code=wrong&state=${state}&iss=https://example.test`)).status).toBe(400);
    expect((await local(`${redirect}?code=expected&state=${state}&iss=https://mcp.linear.app`)).status).toBe(200);
  });
  expect(await refreshLinear(auth)).toMatchObject({ accessToken: 'fresh', refreshToken: 'rotated', write: false });
});

test('declining Linear authorization never exchanges a code', async () => {
  const local = fetch;
  const register = vi.fn(async () => Response.json({ client_id: 'test' }));
  vi.stubGlobal('fetch', register);
  await expect(linearLogin(true, async link => {
    const params = new URL(link).searchParams;
    expect(params.get('scope')).toBe('read write');
    await local(`${params.get('redirect_uri')}?state=${params.get('state')}&error=access_denied`);
  })).rejects.toThrow('キャンセル');
  expect(register).toHaveBeenCalledTimes(1);
});
