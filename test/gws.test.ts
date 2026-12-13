import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';
import { coversScopes, googleClient, googleScopes } from '../src/google.ts';
import { loginGws } from '../src/gws.ts';

const cli = vi.hoisted(() => ({ commands: [] as string[][], user: 'owner@example.test' }));
vi.mock('node:fs', async importOriginal => ({ ...await importOriginal<typeof import('node:fs')>(), existsSync: () => true }));
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile(_exe: string, args: string[], _options: unknown, done: (error: null | { code: number }, output: string) => void) {
    cli.commands.push(args);
    const stderr = new EventEmitter();
    queueMicrotask(() => {
      if (args[0] === 'calendar') {
        done({ code: 1 }, JSON.stringify({ error: { code: 403, reason: 'accessNotConfigured', message: 'private-project-id' } }));
        return;
      }
      if (args[1] === 'login') {
        stderr.emit('data', 'https://example.test/not-google\nhttps://accounts.google.com/o/oauth2/auth?redirect_uri=https://example.test/\n');
        stderr.emit('data', '  https://accounts.google.com/o/');
        stderr.emit('data', 'oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1234%2Fcallback\r\n');
      }
      done(null, JSON.stringify(args[0] === 'auth' ? { token_valid: true, user: cli.user } : { files: [{ id: 'file' }] }));
    });
    return { stderr };
  },
}));

test('gws uses fixed commands with JSON arguments and refuses another signed-in account', async () => {
  const client = await googleClient({ method: 'gws', email: cli.user, access: { drive: 'read', docs: 'write' } });
  try {
    expect(cli.commands).toHaveLength(0);
    const tools = await client.listTools();
    expect(tools.tools.map(t => t.name)).toEqual(['drive_search', 'docs_read', 'docs_create', 'docs_append']);
    const q = "name contains '議事録 & --output'";
    const result = await client.callTool({ name: 'drive_search', arguments: { q } });
    expect(result.structuredContent).toEqual({ files: [{ id: 'file' }] });
    expect(cli.commands[1].slice(0, 4)).toEqual(['drive', 'files', 'list', '--params']);
    expect(JSON.parse(cli.commands[1][4])).toMatchObject({ q });
    await client.callTool({ name: 'docs_append', arguments: { id: 'doc', revisionId: 'rev', text: '予定' } });
    const edit = cli.commands[3];
    expect(edit.slice(0, 3)).toEqual(['docs', 'documents', 'batchUpdate']);
    expect(JSON.parse(edit[4])).toEqual({ documentId: 'doc' });
    expect(JSON.parse(edit.at(-1)!)).toMatchObject({ writeControl: { requiredRevisionId: 'rev' } });
    cli.user = 'someone-else@example.test';
    const denied = await client.callTool({ name: 'drive_search', arguments: { q } });
    expect(denied.isError).toBe(true);
    expect(cli.commands.at(-1)).toEqual(['auth', 'status']);
  } finally { await client.close(); }
});

test('gws Calendar failure reaches the model with a safe API link and no project information', async () => {
  const client = await googleClient({ method: 'gws', email: cli.user, access: { calendar: 'read' } });
  try {
    const result = await client.callTool({ name: 'calendar_list', arguments: {} });
    expect(result.isError).toBe(true);
    const text = JSON.stringify(result.content);
    expect(text).toContain('Google Calendar API HTTP 403 (accessNotConfigured)');
    expect(text).toContain('https://console.cloud.google.com/apis/library/calendar-json.googleapis.com');
    expect(text).not.toContain('private-project-id');
  } finally { await client.close(); }
});

test('gws accepts existing broader scopes but requests only selected services on explicit login', async () => {
  const required = googleScopes({ drive: 'read', docs: 'read' }).slice(2);
  expect(coversScopes(googleScopes({ drive: 'read', docs: 'write' }), required)).toBe(true);
  expect(coversScopes(required, googleScopes({ drive: 'read', gmail: 'read' }).slice(2))).toBe(false);
  const open = vi.fn(async (_url: string) => {});
  await loginGws(required, open);
  expect(cli.commands.at(-1)).toEqual(['auth', 'login', '--scopes', required.join(',')]);
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0][0]).toMatch(/^https:\/\/accounts.google.com\/o\/oauth2\/auth/);
});
