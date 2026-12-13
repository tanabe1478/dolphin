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

test('approval is bot-scoped; unverified reports reach only the owning Home once across reopen', async () => {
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
    await app.create('beta', `${faux.getModel().provider}/${faux.getModel().id}`, 'other');
    for (const i of items) {
      await expect(app.decide('beta', i.id, true)).rejects.toThrow('承認待ち');
      await expect(app.decide('beta', i.id, false)).rejects.toThrow('承認待ち');
      await app.decide('alpha', i.id, i.text !== 'reject this');
    }
    await expect(app.decide('alpha', items[0].id, true)).rejects.toThrow('承認待ち');
    await app.close();
    app = await openDolphin(dir, models, 'tick');
    await app.tick();
    expect(workerPrompt).toContain('likes tea');
    expect(workerPrompt).toContain('compare options');
    expect(workerPrompt).not.toMatch(/home only|reject this/);
    await app.close();
    app = await openDolphin(dir, models);
    expect((await app.inbox()).find(i => i.kind === 'worker')).toMatchObject({ status: 'unverified', result: 'worker result' });
    expect((await app.history('alpha')).filter(m => m.text.includes('worker result'))).toHaveLength(1);
    expect(await app.history('beta')).toEqual([]);
    await app.automaticMemory('alpha', true);
    faux.setResponses([
      request => {
        expect(JSON.stringify(request.messages)).toContain('worker result');
        return fauxAssistantMessage([fauxToolCall('propose', { kind: 'memory', text: 'likes coffee' })], { stopReason: 'toolUse' });
      },
      fauxAssistantMessage('ok'),
    ]);
    await app.chat('alpha', 'coffee', 'second');
    expect((await app.settings('alpha')).memory).toContain('likes coffee');
    expect((await app.inbox())[0].status).toBe('saved');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});
