import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

const proposal = (kind: 'worker' | 'memory', text: string) => fauxAssistantMessage([fauxToolCall('propose', { kind, text })], { stopReason: 'toolUse' });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-approval-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const open = (mode: 'desktop' | 'interactive' = 'desktop') => openDolphin(dir, models, mode);
  const app = await open();
  await app.create('alpha', model, 'first');
  await app.create('beta', model, 'other');
  return { app, open, faux, dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('named conversations isolate turns and route a sleeping approval back to its origin after restart', async () => {
  const f = await setup();
  let app = f.app;
  try {
    const key = await app.createThread('alpha', '調査 🐬');
    const other = await app.createThread('alpha', '相談');
    await expect(app.timeline('beta', key)).rejects.toThrow('会話');
    await expect(app.stopChat('beta', key)).rejects.toThrow('会話');
    await expect(app.createThread('alpha', '相談')).rejects.toThrow('使用中');
    f.faux.setResponses([proposal('memory', 'coffee'), fauxAssistantMessage('different answer'), fauxAssistantMessage('approved here')]);
    await app.chat('alpha', 'remember', 'turn', undefined, 'followUp', key);
    expect((await app.timeline('alpha', key)).waiting).toBe(true);
    expect(await app.chat('alpha', 'elsewhere', 'turn', undefined, 'followUp', other)).toBe('different answer');
    await app.close(); app = await f.open();
    const [item] = await app.inbox();
    expect(item.origin).toBe((await app.list()).find(b => b.id === 'alpha')?.threads?.[0].home);
    await app.decide('alpha', item.id, true); await app.tick();
    expect(JSON.stringify((await app.timeline('alpha', key)).rows)).toContain('approved here');
    expect(JSON.stringify((await app.timeline('alpha', other)).rows)).not.toContain('approved here');
    expect((await app.timeline('alpha')).rows).toHaveLength(0);
    const model = (await app.settings('alpha')).model;
    await app.saveSetting('alpha', 'model', model, model);
  } finally { await app.close(); await f.cleanup(); }
});

test('delegation needs an explicit decision even on automatic bots and reports to the source thread', async () => {
  const f = await setup(); let app = f.app;
  try {
    await app.approvalMode('alpha', 'both'); await app.approvalMode('beta', 'both');
    const key = await app.createThread('alpha', '調査');
    const decision = fauxAssistantMessage([fauxToolCall('propose', { kind: 'worker', delegateTo: 'beta', text: 'consult' })], { stopReason: 'toolUse' });
    f.faux.setResponses([decision]);
    await app.chat('alpha', 'ask beta', 'one', undefined, 'followUp', key);
    const [pending] = await app.inbox();
    expect(pending).toMatchObject({ bot: 'alpha', delegateTo: 'beta', status: 'pending' });
    await app.close(); app = await f.open();
    await expect(app.decide('beta', pending.id, true)).rejects.toThrow();
    await app.decide('alpha', pending.id, true);
    const respond = (req: { messages: readonly unknown[] }) => fauxAssistantMessage(JSON.stringify(req.messages).includes('This is a background job') ? 'report by beta' : 'queued');
    f.faux.setResponses([respond, respond]);
    await app.tick();
    const [job] = await app.inbox();
    expect(job).toMatchObject({ id: pending.id, bot: 'beta', requestedBy: 'alpha', batch: 1, result: 'report by beta' });
    await expect(app.controlJob('alpha', job.id, 'resume')).rejects.toThrow();
    expect((await app.timeline('alpha', key)).rows.some(r => r.job === job.id && r.text.includes('report by beta'))).toBe(true);
    expect(await app.history('alpha')).toHaveLength(0);
  } finally { await app.close(); await f.cleanup(); }
});

test('desktop waits without a second generation and resumes the same tool after two restarts', async () => {
  const f = await setup();
  let app = f.app;
  let decision = '';
  try {
    f.faux.setResponses([proposal('memory', 'coffee'), req => {
      decision = JSON.stringify(req.messages.filter(m => m.role === 'toolResult'));
      return fauxAssistantMessage('acknowledged');
    }]);
    expect(await app.chat('alpha', 'remember', 'test')).toBe('');
    expect((await app.timeline('alpha')).waiting).toBe(true);
    const [item] = await app.inbox();
    expect(item.approvalTask).toBeDefined();
    await app.close(); app = await f.open('interactive');
    await expect(app.decide('beta', item.id, true)).rejects.toThrow();
    await app.approvalMode('alpha', 'both');
    expect((await app.inbox())[0].status).toBe('pending');
    expect(decision).toBe('');
    await app.decide('alpha', item.id, false);
    await expect(app.decide('alpha', item.id, true)).rejects.toThrow();
    await app.close(); app = await f.open();
    await app.tick();
    expect(decision).toContain('却下済み');
    expect((await app.timeline('alpha')).waiting).toBe(false);
    expect((await app.settings('alpha')).memory).not.toContain('coffee');
    expect((await app.inbox())[0].status).toBe('rejected');
  } finally { await app.close(); await f.cleanup(); }
});

test('approving a separate job after restart signals the original proposal, launches exactly once and reports', async () => {
  const f = await setup();
  let app = f.app;
  const seen: string[] = [];
  try {
    const respond = (req: { messages: readonly unknown[] }) => {
      const worker = JSON.stringify(req.messages).includes('This is a background job');
      seen.push(worker ? 'worker' : 'home');
      return fauxAssistantMessage(worker ? 'worker output' : 'decision received');
    };
    f.faux.setResponses([proposal('worker', 'compare'), respond, respond]);
    await app.chat('alpha', 'please delegate', 'one');
    const [item] = await app.inbox();
    await app.close(); app = await f.open('interactive');
    await app.decide('alpha', item.id, true);
    await app.close(); app = await f.open();
    await app.tick(); await app.tick();
    expect(seen.sort()).toEqual(['home', 'worker']);
    expect((await app.inbox())[0]).toMatchObject({ id: item.id, batch: 1, result: 'worker output' });
    expect((await app.timeline('alpha')).rows.filter(r => r.text.includes('タスクを承認しました'))).toHaveLength(1);
  } finally { await app.close(); await f.cleanup(); }
});

test('a reworded proposal cannot auto-start over a paused job or be approved without an explicit distinction', async () => {
  const f = await setup(); const app = f.app;
  try {
    const old = await app.worker('alpha', 'review saved records');
    await app.controlJob('alpha', old, 'pause'); await app.approvalMode('alpha', 'both');
    f.faux.setResponses([proposal('worker', 'continue reviewing the remaining records')]);
    await app.chat('alpha', 'continue', 'one');
    const [pending] = await app.inbox();
    expect(pending.status).toBe('pending');
    await expect(app.decide('alpha', pending.id, true)).rejects.toThrow('未完了');
    expect((await app.inbox())[0].status).toBe('pending');
    await app.decide('alpha', pending.id, true, [old]);
    expect((await app.inbox())[0].status).toBe('queued');
  } finally { await app.close(); await f.cleanup(); }
});

test('automatic approval is opt-in per Bot and proposal type, runs only after successful chat', async () => {
  const f = await setup();
  let app = f.app;
  try {
    expect(await app.approvalMode('alpha')).toBe('ask');
    await app.approvalMode('alpha', 'worker');
    await app.close(); app = await f.open();
    expect(await app.approvalMode('alpha')).toBe('worker');
    expect(await app.approvalMode('beta')).toBe('ask');
    f.faux.setResponses([proposal('worker', 'compare'), fauxAssistantMessage('queued'), proposal('memory', 'milk')]);
    expect(await app.chat('alpha', 'separate work', 'one')).toBe('queued');
    expect((await app.inbox())[0]).toMatchObject({ kind: 'worker', status: 'queued' });
    await app.chat('alpha', 'remember', 'two');
    expect((await app.inbox())[0]).toMatchObject({ kind: 'memory', status: 'pending' });
    expect((await app.settings('alpha')).memory).not.toContain('milk');
  } finally { await app.close(); await f.cleanup(); }
});

test('research is opt-in, survives restart and never auto-approves regular work', async () => {
  const f = await setup();
  let app = f.app;
  try {
    await app.approvalMode('alpha', 'research');
    await app.automaticMemory('alpha', true);
    await app.close(); app = await f.open();
    expect(await app.approvalMode('alpha')).toBe('memoryResearch');
    expect(await app.approvalMode('beta')).toBe('ask');
    await app.automaticMemory('alpha', false);
    expect(await app.approvalMode('alpha')).toBe('research');
    f.faux.setResponses([proposal('worker', 'publish')]);
    await app.chat('alpha', 'publish separately', 'manual');
    expect((await app.inbox())[0]).toMatchObject({ status: 'pending' });
  } finally { await app.close(); await f.cleanup(); }
});

test.each(['connection', 'permission', 'auth'])('restricted analysis keeps its scope and reports %s', async waitReason => {
  const f = await setup();
  let app = f.app;
  try {
    await app.approvalMode('alpha', 'research');
    f.faux.setResponses([fauxAssistantMessage([fauxToolCall('propose', { kind: 'worker', research: true, text: 'compare' })], { stopReason: 'toolUse' }), fauxAssistantMessage('queued')]);
    await app.chat('alpha', 'compare', 'one');
    expect((await app.inbox())[0]).toMatchObject({ status: 'queued', research: true });
    await app.approvalMode('alpha', 'both');
    await app.close();
    await writeFile(join(f.dir, 'mcp.json'), JSON.stringify({ mcpServers: { example: { command: 'unused', allow: { alpha: ['example'] } } } }));
    app = await f.open();
    const seen: string[] = [];
    f.faux.setResponses([request => {
      for (const message of request.messages) {
        if (message.role === 'system') seen.push(...(message.toolsAdded ?? []).map(tool => tool.name));
      }
      return fauxAssistantMessage([fauxToolCall('job_update', { action: 'blocked', note: 'check', waitReason })], { stopReason: 'toolUse' });
    }, fauxAssistantMessage('held')]);
    await app.tick();
    expect(seen.sort()).toEqual(['job_status', 'job_update']);
    expect((await app.inbox())[0]).toMatchObject({ status: 'blocked', waitReason, research: true });
  } finally { await app.close(); await f.cleanup(); }
});
