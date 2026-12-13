import { afterEach, expect, test, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { googleClient, googleReadable, googleScopes, type GoogleAccount } from '../src/google.ts';
import { googleLogin } from '../src/google-login.ts';
import { loadMcp } from '../src/mcp.ts';

const account: GoogleAccount = { email: 'test@example.com', clientId: 'fake.apps.googleusercontent.com', secret: 'fake-secret',
  refresh: 'fake-refresh', access: { gmail: 'read', calendar: 'read', drive: 'read', docs: 'write', sheets: 'read', contacts: 'read' } };
afterEach(() => vi.unstubAllGlobals());

test('loopback OAuth rejects foreign state, exchanges PKCE code and requests only selected services', async () => {
  const local = fetch;
  const access = { gmail: 'read' } as const;
  let verifier = '';
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = init.body as URLSearchParams;
      verifier = form.get('code_verifier') ?? '';
      expect(form.get('code')).toBe('expected');
      return Response.json({ access_token: 'short', refresh_token: 'refresh', scope: googleScopes(access).join(' ') });
    }
    expect(url).toBe('https://openidconnect.googleapis.com/v1/userinfo');
    return Response.json({ email: account.email });
  });
  vi.stubGlobal('fetch', mock);
  const result = await googleLogin(JSON.stringify({ installed: { client_id: account.clientId, client_secret: account.secret } }), access, async link => {
    const params = new URL(link).searchParams;
    expect(params.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.readonly');
    expect(params.get('code_challenge_method')).toBe('S256');
    const callback = params.get('redirect_uri');
    expect((await local(`${callback}?state=other&code=wrong`)).status).toBe(400);
    expect((await local(`${callback}?state=${params.get('state')}&code=expected`)).status).toBe(200);
  });
  expect(verifier.length).toBeGreaterThan(42);
  expect(result).toMatchObject({ email: account.email, access, refresh: 'refresh' });
});

test('direct OAuth distinguishes insufficient scopes from an unknown 403 without exposing raw errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ access_token: 'token' }))
    .mockResolvedValueOnce(Response.json({ error: { status: 'PERMISSION_DENIED', details: [
      { reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', metadata: { consumer: 'private-id' } },
    ] } }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ error: { reason: 'untrusted-text', message: 'private-id' } }, { status: 403 })));
  const client = await googleClient(account);
  try {
    const list = () => client.callTool({ name: 'calendar_list', arguments: {} });
    const scopes = JSON.stringify(await list());
    expect(scopes).toContain('OAuth の権限が不足');
    expect(scopes).not.toContain('private-id');
    const unknown = JSON.stringify(await list());
    expect(unknown).toContain('原因は未特定');
    expect(unknown).not.toMatch(/private-id|untrusted-text|SERVICE_DISABLED/);
  } finally { await client.close(); }
});

test('Google tools are scoped per bot, decode mail, refuse write probes and use Docs revision guard', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-google-'));
  const mail = { id: 'message', threadId: 'thread', payload: { headers: [{ name: 'Subject', value: '予定' }], parts: [
    { mimeType: 'text/plain', body: { data: Buffer.from('会議の案内').toString('base64url') } },
    { filename: 'private.txt', mimeType: 'text/plain', body: { data: 'YWJj' } },
  ] } };
  const mock = vi.fn(async (url: string | URL) => String(url).includes('oauth2.googleapis.com')
    ? Response.json({ access_token: 'fresh-token' }) : Response.json(mail));
  vi.stubGlobal('fetch', mock);
  const client = await googleClient(account);
  const tools = (await client.listTools()).tools.map(t => t.name);
  const mcp = await loadMcp(dir, bot => bot === 'alpha' ? [{ name: 'dolphin-google', tools, watch: tools.filter(googleReadable), connect: async () => client }] : []);
  try {
    expect(tools).toEqual(expect.arrayContaining(['gmail_read', 'calendar_events', 'drive_search', 'docs_append', 'sheets_read', 'contacts_list']));
    expect(tools).not.toContain('gmail_draft');
    expect(await mcp.list('beta')).toEqual([]);
    await expect(mcp.probe('beta', 'dolphin-google', 'gmail_read', { id: 'message' })).rejects.toThrow('denied');
    await expect(mcp.probe('alpha', 'dolphin-google', 'docs_append', {})).rejects.toThrow('denied');
    expect(mock).not.toHaveBeenCalled();
    expect(await mcp.probe('alpha', 'dolphin-google', 'gmail_read', { id: 'message' })).toMatchObject({ text: '会議の案内' });
    mock.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ messages: [{ id: 'new-mail' }] }));
    expect(await mcp.probe('alpha', 'dolphin-google', 'gmail_latest', {})).toEqual({ latestId: null });
    expect(await mcp.probe('alpha', 'dolphin-google', 'gmail_latest', {})).toEqual({ latestId: 'new-mail' });
    await client.callTool({ name: 'docs_append', arguments: { id: 'doc', revisionId: 'rev', text: 'ok' } });
    expect(mock).toHaveBeenCalledWith(new URL('https://docs.googleapis.com/v1/documents/doc:batchUpdate'), expect.objectContaining({
      body: expect.stringContaining('"requiredRevisionId":"rev"'), method: 'POST',
    }));
  } finally { await mcp.close(); await rm(dir, { recursive: true, force: true }); }
});
