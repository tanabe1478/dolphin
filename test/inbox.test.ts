import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('desktop chat can answer while a separate worker is waiting', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-worker-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  faux.setResponses([async () => {
    started.resolve();
    await resume.promise;
    return fauxAssistantMessage('worker answer');
  }, fauxAssistantMessage('home answer')]);
  const app = await openDolphin(dir, models, 'desktop');
  try {
    await app.create('alpha', `${faux.getModel().provider}/${faux.getModel().id}`, 'demo');
    await app.worker('alpha', 'slow');
    const background = app.tick();
    await started.promise;
    expect(await app.chat('alpha', 'quick', 'request')).toBe('home answer');
    resume.resolve();
    await background;
    expect((await app.inbox())[0].result).toBe('worker answer');
  } finally { resume.resolve(); await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('proposals require approval and worker results survive reopen without entering Home', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-inbox-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  let workerPrompt = '';
  faux.setResponses([
    fauxAssistantMessage([
      fauxToolCall('propose', { kind: 'memory', text: 'likes tea' }),
      fauxToolCall('propose', { kind: 'memory', text: 'reject this' }),
      fauxToolCall('propose', { kind: 'worker', text: 'compare options' }),
    ], { stopReason: 'toolUse' }),
    fauxAssistantMessage('proposed'),
    input => { workerPrompt = JSON.stringify(input.messages); return fauxAssistantMessage('worker result'); },
  ]);
  let app = await openDolphin(dir, models);
  try {
    await app.create('alpha', `${faux.getModel().provider}/${faux.getModel().id}`, 'demo');
    await app.chat('alpha', 'home only', 'first');
    const items = await app.inbox();
    expect(items).toHaveLength(3);
    expect((await app.settings('alpha')).memory).not.toContain('likes tea');
    for (const i of items) await app.decide(i.id, i.text !== 'reject this');
    await expect(app.decide(items[0].id, true)).rejects.toThrow('承認待ち');
    await app.close();
    app = await openDolphin(dir, models, 'tick');
    await app.tick();
    expect(workerPrompt).toContain('likes tea');
    expect(workerPrompt).toContain('compare options');
    expect(workerPrompt).not.toMatch(/home only|reject this/);
    await app.close();
    app = await openDolphin(dir, models);
    expect((await app.inbox()).find(i => i.kind === 'worker')).toMatchObject({ status: 'done', result: 'worker result' });
    expect(JSON.stringify(await app.history('alpha'))).not.toContain('worker result');
    await app.automaticMemory('alpha', true);
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propose', { kind: 'memory', text: 'likes coffee' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('ok'),
    ]);
    await app.chat('alpha', 'coffee', 'second');
    expect((await app.settings('alpha')).memory).toContain('likes coffee');
    expect((await app.inbox())[0].status).toBe('saved');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});
