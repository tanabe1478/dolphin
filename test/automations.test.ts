import { mobileActivity } from '../desktop/mobileActivity.ts';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test, vi } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { webhookServer } from '../src/webhook.ts';

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'dolphin-auto-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const reply = vi.fn(() => fauxAssistantMessage('answer'));
  faux.setResponses(Array(10).fill(reply));
  const app = await openDolphin(base, models);
  try { await app.create('demo', `${faux.getModel().provider}/${faux.getModel().id}`, 'demo'); }
  finally { await app.close(); }
  const open = () => openDolphin(base, models, 'tick');
  const tick = async () => {
    const host = await open();
    try { return await host.tick(); } finally { await host.close(); }
  };
  const write = (name: string, data: unknown) => writeFile(join(base, name), JSON.stringify(data));
  return { base, open, tick, write, reply, faux, models };
}

test('cron coalesces downtime; a watch only wakes the bot after a change', async () => {
  const { base, tick, write, reply, open } = await fixture();
  const clock = vi.spyOn(Date, 'now');
  const start = Date.parse('2030-01-01T08:58:30+09:00');
  try {
    clock.mockReturnValue(start);
    await write('mcp.json', { mcpServers: { local: { command: process.execPath,
      args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))], allow: { demo: ['latest'] } } } });
    await write('automations.json', [
      { type: 'cron', id: 'daily', bot: 'demo', prompt: 'daily', cron: '0 9 * * *', timezone: 'Asia/Tokyo' },
      { type: 'watch', id: 'check', bot: 'demo', prompt: 'check', cron: '* * * * *', server: 'local', tool: 'latest', path: ['0', 'text'] },
    ]);
    await write('sample.txt', 'initial');
    expect(await tick()).toEqual({ active: false, at: start + 30000 });
    clock.mockReturnValue(start + 60000);
    expect(await tick()).toEqual({ active: false, at: start + 90000 });
    expect(reply).not.toHaveBeenCalled();
    clock.mockReturnValue(start + 90000);
    await tick();
    expect(reply).toHaveBeenCalledTimes(1);
    await write('sample.txt', 'changed');
    clock.mockReturnValue(start + 150000);
    await tick();
    await tick();
    expect(reply).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(start + 3 * 86400000);
    await tick();
    expect(reply).toHaveBeenCalledTimes(3);
    const reader = await open();
    try { expect((await reader.runs()).map(run => run.rule)).toEqual(['daily', 'check', 'daily']); }
    finally { await reader.close(); }
  } finally { clock.mockRestore(); await rm(base, { recursive: true, force: true }); }
}, 20000);

test('chat manages its own cron across restarts; automated turns cannot change it', async () => {
  const { base, tick, faux, models, open } = await fixture();
  const clock = vi.spyOn(Date, 'now');
  const start = Date.parse('2030-01-01T00:00:00Z');
  const rule = { id: 'daily', type: 'cron', prompt: 'report', cron: '1 0 * * *', timezone: 'UTC' };
  const tools: string[] = [];
  function respond(args: Record<string, string>) {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('automation', args)], { stopReason: 'toolUse' }),
      req => { tools.push(JSON.stringify(req.messages.at(-1))); return fauxAssistantMessage('ok'); },
    ]);
  }
  async function chat(action: string, params = {}, bot = 'demo') {
    const app = await openDolphin(base, models);
    try {
      respond({ action, ...params });
      await app.chat(bot, action, `request-${tools.length}`);
      return tools.at(-1);
    } finally { await app.close(); }
  }
  try {
    clock.mockReturnValue(start);
    const setup = await openDolphin(base, models);
    try { await setup.create('other', `${faux.getModel().provider}/${faux.getModel().id}`, 'other'); }
    finally { await setup.close(); }
    expect(await chat('create', rule)).toContain('2030-01-01T00:01:00');
    expect(await chat('list')).toContain('daily');
    expect(await chat('list', {}, 'other')).not.toContain('daily');
    expect(await chat('pause', { id: 'daily' }, 'other')).toContain('unavailable');
    expect(await chat('update', { ...rule, cron: '2 0 * * *' })).toContain('2030-01-01T00:02:00');
    expect(await tick()).toMatchObject({ at: start + 120000 });
    const desktop = await open();
    try {
      expect(await desktop.rules('demo')).toMatchObject([{ id: 'daily', editable: true, enabled: true }]);
      await expect(desktop.setEnabled('other', 'daily', false)).rejects.toThrow('見つかりません');
      await desktop.setEnabled('demo', 'daily', false);
      expect(await desktop.rules('demo')).toMatchObject([{ enabled: false }]);
      await desktop.setEnabled('demo', 'daily', true);
    } finally { await desktop.close(); }
    await chat('pause', { id: 'daily' });
    expect((await tick()).at).toBeUndefined();
    await chat('resume', { id: 'daily' });
    clock.mockReturnValue(start + 120000);
    respond({ action: 'pause', id: 'daily' });
    expect(await tick()).toMatchObject({ at: start + 120000 + 86400000 });
    expect(tools.at(-1)).toContain('Direct chat required');
    expect((await tick()).at).toBe(start + 120000 + 86400000);
  } finally { clock.mockRestore(); await rm(base, { recursive: true, force: true }); }
}, 15000);

test('signed webhook rejects forgery, stale messages and repeated delivery across reopen', async () => {
  const { base, open, write, reply } = await fixture();
  await write('automations.json', [{ type: 'webhook', id: 'ready', bot: 'demo', prompt: 'check' }]);
  const secret = 'test'.repeat(10);
  let finished = Promise.resolve();
  const server = webhookServer(secret, async (rule, id, accepted) => {
    const host = await open();
    const work = host.webhook(rule, id, accepted).finally(() => host.close());
    finished = work.then(() => {});
    return work;
  });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const send = async (key: string, timestamp = Date.now()) => {
      const body = JSON.stringify({ rule: 'ready', id: 'event-1', timestamp });
      const signature = createHmac('sha256', key).update(body).digest('hex');
      const res = await fetch(`http://127.0.0.1:${address.port}/events`, { method: 'POST', body, headers: { 'x-dolphin-signature': signature } });
      await finished;
      return res;
    };
    expect((await send('wrong')).status).toBe(401);
    expect((await send(secret, 0)).status).toBe(401);
    expect(reply).not.toHaveBeenCalled();
    expect(await (await send(secret)).json()).toMatchObject({ duplicate: false });
    expect(await (await send(secret)).json()).toMatchObject({ duplicate: true });
    expect(reply).toHaveBeenCalledTimes(1);
  } finally { server.close(); await rm(base, { recursive: true, force: true }); }
});

test.each([true, false])('Aria readiness retries across restarts and admits once (recovered: %s)', async recovered => {
  const { base, tick, write, reply } = await fixture();
  const clock = vi.spyOn(Date, 'now');
  const start = Date.parse('2030-01-01T08:58:30+09:00');
  try {
    clock.mockReturnValue(start);
    await write('mcp.json', { mcpServers: { aria: { command: process.execPath,
      args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))], allow: { demo: ['aria_favorites_list'] } } } });
    await write('automations.json', [{ type: 'cron', id: 'aria-to-linear', bot: 'demo', prompt: 'sync', cron: '0 9 * * *', timezone: 'Asia/Tokyo' }]);
    await tick();
    let now = start + 3600000;
    for (const wait of recovered ? [30000, 120000] : [30000, 120000, 300000, 900000]) {
      clock.mockReturnValue(now);
      expect(await tick()).toMatchObject({ at: now + wait });
      expect(reply).not.toHaveBeenCalled();
      now += wait;
    }
    if (recovered) await write('ready.txt', 'online');
    clock.mockReturnValue(now);
    await tick();
    await tick();
    expect(reply).toHaveBeenCalledTimes(1);
  } finally { clock.mockRestore(); await rm(base, { recursive: true, force: true }); }
}, 30000);

test('missed schedules for one bot run separately; reporting and notification flags are independent and durable', async () => {
  const { base, open, write, tick, faux } = await fixture();
  const clock = vi.spyOn(Date, 'now');
  const start = Date.parse('2030-01-01T05:59:00+09:00');
  try {
    clock.mockReturnValue(start);
    await write('automations.json', ['early','later'].map((id,i) => ({ id, bot:'demo', type:'cron', cron:`0 ${6+i} * * *`, timezone:'Asia/Tokyo', prompt:id })).reverse());
    await tick();
    faux.setResponses([fauxAssistantMessage('【保留】接続待ち'),fauxAssistantMessage('【成功】予定を確認')]);
    const late = start + 5 * 3600000 + 60000;
    clock.mockReturnValue(late);
    await tick();
    let host = await open();
    try {
      const pending = await host.runs('notify');
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ scheduledAt: start+60000, at: late, label: '保留', unread: true });
      await host.markNotified([pending[0].submission]);
      expect(await host.runs('notify')).toEqual([]);
    } finally { await host.close(); }
    await tick();
    host = await open();
    try {
      const reports = await host.runs('unread');
      expect(reports.map(r => r.label)).toEqual(['成功','保留']);
      expect((await host.runs('notify')).map(r => r.rule)).toEqual(['later']);
      const inbox=await mobileActivity(host,{type:'activity'},()=>true);
      const early=inbox.find(i=>i.text==='early')!;
      expect(early).toMatchObject({status:'保留',detail:'【保留】接続待ち',actions:['read']});
      await mobileActivity(host,{type:'act',token:early.token,op:'read'},()=>true);
      await expect(mobileActivity(host,{type:'act',token:early.token,op:'read'},()=>true)).rejects.toThrow();
    } finally { await host.close(); }
    host = await open();
    try {
      expect((await host.runs('unread')).map(r => r.rule)).toEqual(['later']);
      expect(await host.runs()).toHaveLength(2);
    } finally { await host.close(); }
  } finally { clock.mockRestore(); await rm(base,{recursive:true,force:true}); }
});

test('restart offer is restricted to direct desktop inputs, never cron', async () => {
  const { base, models, faux, write } = await fixture();
  const offer = vi.fn(() => true);
  const app = await openDolphin(base, models, 'desktop', undefined, undefined, offer);
  const clock = vi.spyOn(Date, 'now');
  const call = () => fauxAssistantMessage([fauxToolCall('request_restart', { mode:'restart' })], { stopReason:'toolUse' });
  const start = Date.parse('2030-01-01T00:00:00Z');
  try {
    clock.mockReturnValue(start);
    await write('automations.json', [{ id:'demo',bot:'demo',type:'cron',timezone:'UTC',cron:'1 0 * * *',prompt:'report' }]);
    await app.tick();
    faux.setResponses([call(),fauxAssistantMessage('not permitted'),call(),fauxAssistantMessage('check card')]);
    clock.mockReturnValue(start+60000);
    await app.tick();
    expect((await app.runs())[0].text).toBe('not permitted');
    expect(offer).not.toHaveBeenCalled();
    await app.chat('demo','Dolphinを再起動して','direct');
    expect(offer).toHaveBeenCalledExactlyOnceWith('restart','direct');
  } finally { clock.mockRestore(); await app.close(); await rm(base,{recursive:true,force:true}); }
});
