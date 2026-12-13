import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { GwsError, gwsRequest, gwsStatus, type GwsTool } from './gws.ts';
import { googleFailure } from './google-errors.ts';
import { googleServices, type Access, type Service } from './services.ts';

export type GoogleAccount = { email: string; access: Access } & (
  { method?: 'oauth'; clientId: string; secret: string; refresh: string } | { method: 'gws' }
);
const scopes = {
  gmail: ['gmail.readonly', 'gmail.compose'], calendar: ['calendar.readonly', 'calendar.events'],
  drive: ['drive.metadata.readonly', 'drive.file'], docs: ['documents.readonly', 'documents'],
  sheets: ['spreadsheets.readonly', 'spreadsheets'], contacts: ['contacts.readonly'],
};
export function googleScopes(access: Access) {
  const result = ['openid', 'email'];
  for (const service of Object.keys(googleServices) as Service[]) {
    if (!access[service]) continue;
    const [read, write] = scopes[service];
    const prefix = 'https://www.googleapis.com/auth/';
    if (access[service] !== 'write' || !['docs', 'sheets'].includes(service)) result.push(prefix + read);
    if (access[service] === 'write' && write) result.push(prefix + write);
  }
  return result;
}

export function coversScopes(granted: string[], required: string[]) {
  const prefix = 'https://www.googleapis.com/auth/';
  const stronger: Record<string, string[]> = {
    'drive.metadata.readonly': ['drive.metadata', 'drive.readonly', 'drive'], 'drive.file': ['drive'],
    'gmail.readonly': ['gmail.modify'], 'gmail.compose': ['gmail.modify'], 'calendar.events': ['calendar'],
  };
  return required.every(scope => {
    const key = scope.slice(prefix.length);
    const alternatives = [key, key.replace(/\.readonly$/, ''), ...(stronger[key] ?? [])];
    return alternatives.some(s => granted.includes(prefix + s)) || (key.startsWith('gmail.') && granted.includes('https://mail.google.com/'));
  });
}

export async function googleToken(fields: Record<string, string>, signal?: AbortSignal) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', body: new URLSearchParams(fields), signal: signal ?? AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new GwsError('Google の認証に失敗しました。MCP で再接続してください。');
  return z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), scope: z.string().optional() }).parse(await response.json());
}

const id = z.string().regex(/^[A-Za-z0-9_-]+$/);
const limit = z.number().int().min(1).max(100).optional();
const pageToken = z.string().optional();
const line = z.string().min(1).max(500).regex(/^[^\r\n]+$/);
const date = z.iso.datetime({ offset: true });
const encode = (s: string) => encodeURIComponent(s);
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me';
const calendar = 'https://www.googleapis.com/calendar/v3';
const drive = 'https://www.googleapis.com/drive/v3/files';
const docs = 'https://docs.googleapis.com/v1/documents';
const sheets = 'https://sheets.googleapis.com/v4/spreadsheets';
const calId = z.string().min(1).refine(s => s !== '.' && s !== '..').optional();
const range = z.string().min(1).refine(s => s !== '.' && s !== '..');
const reads = new Set(['gmail_latest', 'gmail_search', 'gmail_read', 'calendar_list', 'calendar_events', 'drive_search', 'docs_read', 'sheets_read', 'contacts_list']);
export function googleReadable(name: string) { return reads.has(name); }

type Request = { url: string; path?: Record<string, string>; params?: Record<string, string | number | boolean | undefined>; body?: unknown };
type Part = { mimeType?: string; filename?: string; body?: { data?: string }; parts?: Part[] };
function body(part: Part, mime: string): string {
  if (part.filename) return '';
  if (part.mimeType === mime && part.body?.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  return (part.parts ?? []).map(p => body(p, mime)).filter(Boolean).join('\n');
}
function project(name: string, data: Record<string, unknown>) {
  if (name === 'gmail_latest') {
    const inbox = z.object({ messages: z.array(z.object({ id: z.string() })).optional() }).parse(data);
    return { latestId: inbox.messages?.[0]?.id ?? null };
  }
  if (name === 'gmail_read') {
    const mail = z.object({ id: z.string(), threadId: z.string(), payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })) }) }).parse(data);
    const headers = mail.payload.headers.filter(h => /^(from|to|cc|subject|date)$/i.test(h.name));
    return { id: mail.id, threadId: mail.threadId, headers, text: body(data.payload as Part, 'text/plain') || body(data.payload as Part, 'text/html') };
  }
  if (name === 'docs_read') {
    const text: string[] = [];
    JSON.stringify(data.tabs, (key, value) => {
      if (key === 'textRun' && typeof value?.content === 'string') text.push(value.content);
      return value;
    });
    return { title: data.title, revisionId: data.revisionId, text: text.join('') };
  }
  return data;
}
export async function googleClient(account: GoogleAccount) {
  const server = new McpServer({ name: 'dolphin-google', version: '1' });
  let token: Promise<string> | undefined;
  let expires = 0;
  async function execute(name: GwsTool, request: Request, signal: AbortSignal) {
    if (account.method === 'gws') {
      const status = await gwsStatus(signal);
      if (!status.valid) throw new GwsError('gws の認証が無効です。MCP で再ログインしてください。');
      if (status.email !== account.email) throw new GwsError('gws の接続先アカウントが一致しないため実行を中止しました。MCP で確認してください。');
      return gwsRequest(name, request, signal);
    }
    const url = new URL(request.url);
    for (const [key, value] of Object.entries(request.params ?? {})) if (value !== undefined) url.searchParams.set(key, String(value));
    if (!token || Date.now() >= expires) {
      expires = Date.now() + 45 * 60 * 1000;
      token = googleToken({ client_id: account.clientId, client_secret: account.secret,
        grant_type: 'refresh_token', refresh_token: account.refresh }).then(t => t.access_token);
    }
    const response = await fetch(url, {
      method: request.body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers: { Authorization: `Bearer ${await token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request.body),
    });
    if (!response.ok) throw new GwsError(googleFailure(name.split('_')[0] as Service, await response.text(), response.status));
    return await response.json() as Record<string, unknown>;
  }
  function register<T extends z.ZodRawShape>(name: GwsTool, description: string, shape: T,
    build: (args: z.infer<z.ZodObject<T>>) => Request) {
    const service = name.split('_')[0] as Service;
    const read = googleReadable(name);
    if (!account.access[service] || (!read && account.access[service] !== 'write')) return;
    server.registerTool(name, { description, inputSchema: shape as z.ZodRawShape, annotations: { readOnlyHint: read } }, async (args, extra) => {
      try {
        const request = build(z.strictObject(shape).parse(args) as z.infer<z.ZodObject<T>>);
        const data = project(name, await execute(name, request, extra.signal));
        const serialized = JSON.stringify(data);
        const result = serialized.length > 60000 ? { truncated: true, preview: serialized.slice(0, 60000) } : data;
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (e) { return { isError: true, content: [{ type: 'text', text: e instanceof GwsError ? e.message : 'Google の接続または認証に失敗しました。' }] }; }
    });
  }
  register('gmail_latest', 'For automation watch: latest matching message ID or null. Use path ["latestId"]. Defaults to inbox.', { q: z.string().optional() },
    a => ({ url: `${gmail}/messages`, path: { userId: 'me' }, params: { q: a.q ?? 'in:inbox', maxResults: 1, fields: 'messages/id' } }));
  register('gmail_search', 'Search Gmail using Gmail query syntax. Returns message IDs.', { q: z.string(), limit, pageToken },
    a => ({ url: `${gmail}/messages`, path: { userId: 'me' }, params: { q: a.q, maxResults: a.limit ?? 10, pageToken: a.pageToken } }));
  register('gmail_read', 'Read message headers and decoded body, excluding attachments.', { id },
    a => ({ url: `${gmail}/messages/${a.id}`, path: { userId: 'me', id: a.id }, params: { format: 'full' } }));
  register('gmail_draft', 'Create a plain-text draft, never send.', { to: z.email(), subject: line, text: z.string() }, a => {
    const mime = [`To: ${a.to}`, `Subject: =?UTF-8?B?${Buffer.from(a.subject).toString('base64')}?=`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(a.text).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? ''].join('\r\n');
    return { url: `${gmail}/drafts`, path: { userId: 'me' }, body: { message: { raw: Buffer.from(mime).toString('base64url') } } };
  });
  register('calendar_list', 'List calendars.', { pageToken }, a => ({ url: `${calendar}/users/me/calendarList`, params: a }));
  register('calendar_events', 'List occurrences in an RFC3339 interval.', { calendarId: calId, timeMin: date, timeMax: date, limit, pageToken },
    a => ({ url: `${calendar}/calendars/${encode(a.calendarId ?? 'primary')}/events`, path: { calendarId: a.calendarId ?? 'primary' }, params: { timeMin: a.timeMin, timeMax: a.timeMax,
      maxResults: a.limit ?? 20, singleEvents: true, orderBy: 'startTime', pageToken: a.pageToken } }));
  register('calendar_create', 'Create event without inviting attendees.', { calendarId: calId, summary: line, start: date, end: date },
    a => ({ url: `${calendar}/calendars/${encode(a.calendarId ?? 'primary')}/events`, path: { calendarId: a.calendarId ?? 'primary' }, body: { summary: a.summary, start: { dateTime: a.start }, end: { dateTime: a.end } } }));
  register('drive_search', 'Search Drive file metadata using Drive q syntax.', { q: z.string(), limit, pageToken },
    a => ({ url: drive, params: { q: a.q, pageSize: a.limit ?? 20, pageToken: a.pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true,
      fields: 'nextPageToken,files(id,name,mimeType,webViewLink,modifiedTime,parents)' } }));
  register('drive_create_folder', 'Create a folder in My Drive root.', { name: line }, a => ({ url: drive, body: { name: a.name, mimeType: 'application/vnd.google-apps.folder' } }));
  register('docs_read', 'Read Google Docs text and revisionId.', { id }, a => ({ url: `${docs}/${a.id}`, path: { documentId: a.id }, params: { includeTabsContent: true } }));
  register('docs_create', 'Create an empty Google Doc.', { title: line }, a => ({ url: docs, body: a }));
  register('docs_append', 'Append text to first tab only if revision matches docs_read.', { id, revisionId: z.string().min(1), text: z.string().min(1) },
    a => ({ url: `${docs}/${a.id}:batchUpdate`, path: { documentId: a.id }, body: { writeControl: { requiredRevisionId: a.revisionId }, requests: [{ insertText: { endOfSegmentLocation: {}, text: a.text } }] } }));
  register('sheets_read', 'Read a spreadsheet A1 range.', { id, range }, a => ({ url: `${sheets}/${a.id}/values/${encode(a.range)}`, path: { spreadsheetId: a.id, range: a.range } }));
  register('sheets_append', 'Append rows with RAW values to an A1 range.', { id, range, values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).min(1) },
    a => ({ url: `${sheets}/${a.id}/values/${encode(a.range)}:append`, path: { spreadsheetId: a.id, range: a.range }, params: { valueInputOption: 'RAW' }, body: { values: a.values } }));
  register('contacts_list', 'List Google Contacts with names and email addresses.', { limit, pageToken }, a => ({ url: 'https://people.googleapis.com/v1/people/me/connections',
    path: { resourceName: 'people/me' }, params: { personFields: 'names,emailAddresses', pageSize: a.limit ?? 50, pageToken: a.pageToken } }));
  const [local, remote] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  const client = new Client({ name: 'dolphin', version: '1' });
  await client.connect(local);
  return client;
}
