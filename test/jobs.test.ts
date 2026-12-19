import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { afterEach, expect, test, vi } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

const tool = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' });
const update = (action: string, note: string, extra = {}) => tool('job_update', { action, note, ...extra });
const reply = (text: string) => fauxAssistantMessage(text);
afterEach(() => vi.restoreAllMocks());
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-jobs-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const app = await openDolphin(dir, models, 'desktop');
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  await app.create('alpha', model, 'demo');
  await app.create('beta', model, 'other');
  return { dir, app, faux, models };
}

test('verified checkpoints survive a fresh batch; reports and job status are bot scoped', async () => {
  const fixture = await setup();
  const { dir, faux, models } = fixture;
  let app = fixture.app;
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const id = await app.worker('alpha', 'process two');
    await expect(app.controlJob('beta', id, 'cancel')).rejects.toThrow();
    faux.setResponses([
      tool('job_status', {}), request => {
        const view = JSON.stringify(request.messages.at(-1));
        expect(view).toContain('japan'); expect(view).toContain('activeSchedules'); expect(view).toContain(id);
        return update('checkpoint', 'verify before writing', { key: 'a', total: 2 });
      }, update('item_done', 'verified A', { key: 'a' }), update('partial', 'one more'), reply('first report'),
    ]);
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ phase: 'partial', total: 2, receipts: [{ key: 'a', done: true }] });
    await app.close();
    clock.mockReturnValue(now + 3000);
    app = await openDolphin(dir, models, 'tick');
    faux.setResponses([tool('job_status', { id }), request => {
      expect(JSON.stringify(request.messages.at(-1))).toContain('verified A');
      return update('item_done', 'verified B', { key: 'b' });
    }, update('completed', 'two verified'), reply('final report')]);
    await app.tick(); await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ phase: 'completed', batch: 2, result: 'final report' });
    expect((await app.history('alpha')).map(m => m.text)).toEqual([expect.stringContaining('first report'), expect.stringContaining('final report')]);
    expect(await app.history('beta')).toEqual([]);
    await expect(app.controlJob('alpha', id, 'resume')).rejects.toThrow();
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('an explicit decision can defer only an untouched item and release only that key after restart', async () => {
  const fixture = await setup();
  let app = fixture.app;
  const { faux, models, dir } = fixture;
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const id = await app.worker('alpha', 'three independent tasks');
    faux.setResponses([update('question', 'Which folder?', { key: 'a', total: 3 }), reply('choose')]);
    await app.tick();
    const decision = { batch: 1, deferKey: 'a', answer: 'continue the rest' };
    expect((await app.inbox())[0]).toMatchObject({ status: 'blocked', waitReason: 'decision' });
    await expect(app.controlJob('beta', id, 'resume', decision)).rejects.toThrow();
    await expect(app.controlJob('alpha', id, 'resume', { ...decision, deferKey: 'b' })).rejects.toThrow();
    await app.controlJob('alpha', id, 'resume', decision);
    await app.close(); app = await openDolphin(dir, models, 'desktop');
    faux.setResponses([update('item_done', 'not allowed', { key: 'a' }), update('item_done', 'verified', { key: 'b' }), update('partial', 'one more'), reply('progress')]);
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ status: 'partial', guidance: ['continue the rest'], receipts: [{ key: 'a', done: false, decision: 'deferred' }, { key: 'b', done: true }] });
    clock.mockReturnValue(now + 3000);
    faux.setResponses([update('item_done', 'verified', { key: 'c' }), update('completed', 'not allowed'), update('blocked', 'awaiting decision'), reply('two verified')]);
    await app.tick();
    expect((await app.inbox())[0].status).toBe('blocked');
    await expect(app.controlJob('alpha', id, 'resume', decision)).rejects.toThrow('更新');
    await app.controlJob('alpha', id, 'resume', { batch: 3, releaseKey: 'a', answer: 'use the first folder' });
    faux.setResponses([update('item_done', 'verified', { key: 'a' }), update('completed', 'done'), reply('three verified')]);
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ status: 'completed', guidance: ['continue the rest', 'use the first folder'] });
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('handoff transfers a paused job once with verified receipts, never a pending external checkpoint', async () => {
  const { app, dir, faux } = await setup();
  try {
    const id = await app.worker('alpha', 'first');
    await expect(app.handoff('alpha', id, 'beta', 0)).rejects.toThrow();
    faux.setResponses([update('item_done', 'confirmed', { key: 'a' }), update('partial', 'more'), reply('one')]);
    await app.tick(); await app.controlJob('alpha', id, 'pause');
    await expect(app.handoff('alpha', id, 'beta', 0)).rejects.toThrow();
    await app.handoff('alpha', id, 'beta', 1);
    await expect(app.handoff('alpha', id, 'beta', 1)).rejects.toThrow();
    await expect(app.controlJob('alpha', id, 'cancel')).rejects.toThrow();
    faux.setResponses([update('checkpoint', 'verify', { key: 'b' }), update('blocked', 'hold'), reply('two')]);
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ id, requestedBy: 'alpha', bot: 'beta', batch: 2, receipts: [{ key: 'a', done: true }, { key: 'b', done: false }] });
    await expect(app.handoff('beta', id, 'alpha', 2)).rejects.toThrow('照合');
    expect((await app.history('alpha')).at(-1)?.text).toContain('two');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('pause, resume, no progress hold and cancellation are durable; sibling jobs run serially', async () => {
  const { app, dir, faux } = await setup();
  try {
    const id = await app.worker('alpha', 'first');
    await expect(app.worker('alpha', 'first')).rejects.toThrow('同じ依頼');
    await app.controlJob('alpha', id, 'pause');
    await expect(app.worker('alpha', ' FIRST。 ')).rejects.toThrow('同じ依頼');
    await expect(app.worker('alpha', 'second')).rejects.toThrow('未完了');
    await app.controlJob('alpha', id, 'resume');
    const other = await app.worker('alpha', 'second', [id]);
    faux.setResponses([update('partial', 'no proof'), reply('hold')]);
    await app.tick();
    expect((await app.inbox()).find(i => i.id === id)?.phase).toBe('blocked');
    expect((await app.inbox()).find(i => i.id === other)?.phase).toBe('queued');
    await app.controlJob('alpha', other, 'cancel');
    await app.tick();
    await expect(app.controlJob('alpha', other, 'resume')).rejects.toThrow();
    expect(await app.history('alpha')).toHaveLength(1);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('two concurrent resumes admit one job only, and consolidation preserves history without another resume target', async () => {
  const { app, dir, faux } = await setup();
  try {
    const a = await app.worker('alpha', 'review files');
    faux.setResponses([update('item_done', 'verified', { key: 'one' }), update('blocked', 'wait'), reply('report')]);
    await app.tick();
    const b = await app.worker('alpha', 'continue file review', [a]);
    await app.controlJob('alpha', b, 'pause');
    const results = await Promise.allSettled([a,b].map(id => app.controlJob('alpha', id, 'resume')));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const [queued] = (await app.inbox()).filter(i => i.status === 'queued');
    const expected = { total: 3, verified: 1, pending: 0, summary: 'one verified' };
    await expect(app.consolidateJobs('alpha', [b,a], expected)).rejects.toThrow('停止済み');
    await app.controlJob('alpha', queued.id, 'pause');
    await expect(app.consolidateJobs('alpha', [b,a], { ...expected, verified: 2 })).rejects.toThrow('件数');
    await app.consolidateJobs('alpha', [b,a], expected);
    const items = await app.inbox();
    expect(items.find(i => i.id === b)).toMatchObject({ status: 'paused', mergedCount: 1, receipts: [{ key: 'one', done: true }] });
    expect(items.find(i => i.id === a)).toMatchObject({ status: 'cancelled', mergedInto: b, log: [{ note: 'report' }] });
    await expect(app.controlJob('alpha', a, 'resume')).rejects.toThrow();
    await app.controlJob('alpha', b, 'resume');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('interrupting a running worker stops it and only an explicit resume launches a new batch', async () => {
  const { app, dir, faux } = await setup();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  try {
    const id = await app.worker('alpha', 'slow');
    faux.setResponses([async (_, options) => {
      options?.signal?.addEventListener('abort', () => release.resolve(), { once: true });
      started.resolve(); await release.promise; return reply('interrupted');
    }]);
    const background = app.tick();
    await started.promise;
    await app.controlJob('alpha', id, 'pause');
    await background;
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ phase: 'paused', batch: 1 });
    await app.controlJob('alpha', id, 'resume');
    faux.setResponses([update('completed', 'verified'), reply('finished')]);
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ phase: 'completed', batch: 2 });
  } finally { release.resolve(); await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a worker cannot request automatic retry after an external call or claim a pending receipt as complete', async () => {
  const fixture = await setup();
  const { dir, models, faux } = fixture;
  await fixture.app.close();
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { fixture: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))], allow: { alpha: ['lookup'] },
  } } }));
  const app = await openDolphin(dir, models, 'tick');
  const messages: string[] = [];
  try {
    await app.worker('alpha', 'try one');
    faux.setResponses([update('checkpoint', 'pending', { key: 'one' }),
      tool('mcp_call', { server: 'fixture', name: 'lookup', arguments: { query: 'one' } }),
      req => { messages.push(JSON.stringify(req.messages.at(-1))); return update('retry', 'try again'); },
      req => { messages.push(JSON.stringify(req.messages.at(-1))); return update('completed', 'finished'); },
      req => { messages.push(JSON.stringify(req.messages.at(-1))); return update('blocked', 'check it'); }, reply('wait')]);
    await app.tick();
    expect(messages[0]).toContain('found:one');
    expect(messages[1]).toContain('Verify external effects');
    expect(messages[2]).toContain('Unfinished items');
    expect((await app.inbox())[0].status).toBe('blocked');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('losing the MCP reply after acceptance prevents deferral and automatic redelivery after restart', async () => {
  const fixture = await setup();
  const { dir, models, faux } = fixture;
  await fixture.app.close();
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { fixture: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))], allow: { alpha: ['disconnect'] },
  } } }));
  let app = await openDolphin(dir, models, 'desktop');
  try {
    const id = await app.worker('alpha', 'lost reply');
    faux.setResponses([update('checkpoint', 'intent', { key: 'one' }), tool('mcp_call', { server: 'fixture', name: 'disconnect', arguments: {} }),
      update('question', 'new item', { key: 'two' }), update('retry', 'try again'), update('blocked', 'verify result'), reply('wait')]);
    await app.tick();
    await app.close(); app = await openDolphin(dir, models, 'desktop');
    await app.tick();
    await expect(app.controlJob('alpha', id, 'resume', { batch: 1, answer: 'skip', deferKey: 'one' })).rejects.toThrow('未照合');
    expect((await app.inbox())[0]).toMatchObject({ status: 'blocked', batch: 1, waitReason: 'uncertain', receipts: [{ key: 'one', done: false }] });
    expect(await readFile(join(dir, 'calls.txt'), 'utf8')).toBe('accepted\n');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('a due cron takes priority without losing the queued job; retries have a deadline', async () => {
  const { app, dir, faux } = await setup();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    await writeFile(join(dir, 'automations.json'), JSON.stringify([{ id: 'daily', bot: 'alpha', type: 'cron', cron: '* * * * *', prompt: 'cron' }]));
    await app.tick();
    const id = await app.worker('alpha', 'later');
    clock.mockReturnValue(now + 61000);
    faux.setResponses([reply('cron received')]);
    await app.tick();
    expect((await app.inbox())[0].phase).toBe('queued');
    expect((await app.runs())[0]?.text).toBe('cron received');
    faux.setResponses([update('retry', 'temporary'), reply('waiting')]);
    await app.tick(); await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ id, phase: 'retry', batch: 1, due: now + 121000 });
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test.each(['exhaust', 'disable', 'recover'])('only read-only connection holds retry after restart: %s', async scenario => {
  const f = await setup();
  let app = f.app;
  let now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    await app.approvalMode('alpha', 'research');
    const hold = update('blocked', 'offline', { waitReason: 'connection' });
    f.faux.setResponses([tool('propose', { kind: 'worker', text: 'analysis', research: true }), reply('queued'), hold, reply('offline')]);
    await app.chat('alpha', 'analyze', 'start');
    await app.tick();
    expect((await app.inbox())[0]).toMatchObject({ phase: 'retry', due: now + 60000, batch: 1 });
    await app.close(); app = await openDolphin(f.dir, f.models, 'desktop');
    if (scenario === 'disable') await app.approvalMode('alpha', 'ask');
    await app.tick();
    expect((await app.inbox())[0].batch).toBe(1);
    clock.mockReturnValue(now += 60000);
    f.faux.setResponses(scenario === 'recover' ? [update('completed', 'done'), reply('ok')] : [hold, reply('offline')]);
    await app.tick();
    if (scenario === 'disable') expect((await app.inbox())[0]).toMatchObject({ phase: 'blocked', batch: 1 });
    if (scenario === 'recover') expect((await app.inbox())[0]).toMatchObject({ phase: 'completed', batch: 2 });
    if (scenario === 'exhaust') {
      expect((await app.inbox())[0]).toMatchObject({ phase: 'retry', batch: 2, due: now + 120000 });
      clock.mockReturnValue(now += 120000);
      f.faux.setResponses([hold, reply('offline')]);
      await app.tick();
      expect((await app.inbox())[0]).toMatchObject({ phase: 'blocked', waitReason: 'connection', batch: 3 });
    }
  } finally { await app.close(); await rm(f.dir, { recursive: true, force: true }); }
});
