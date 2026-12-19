import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-activity-'));
  const models = createModels();
  const faux = fauxProvider({ models: [{ id: 'first' }, { id: 'second' }] });
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const app = await openDolphin(dir, models, 'desktop');
  await app.create('alpha', model, 'one');
  await app.create('beta', model, 'two');
  return { app, faux, async close() { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}

test('a delayed Home can be stopped independently of a concurrent Bot turn', async () => {
  const { app, faux, close } = await setup();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  try {
    faux.setResponses([async (_, options) => {
      options?.signal?.addEventListener('abort', () => release.resolve(), { once: true });
      started.resolve(); await release.promise; return fauxAssistantMessage('interrupted');
    }, fauxAssistantMessage('beta answered')]);
    const first = app.chat('alpha', 'slow', 'first').catch(e => String(e));
    await started.promise;
    expect((await app.timeline('alpha')).running).toBe(true);
    const current = (await app.settings('alpha')).model;
    const next = `${faux.getModel().provider}/second`;
    await expect(app.saveSetting('alpha', 'model', current, next)).rejects.toThrow('応答・承認');
    await app.saveSetting('beta', 'model', current, next);
    expect((await app.settings('alpha')).model).toBe(current);
    expect(await app.chat('beta', 'quick', 'second')).toBe('beta answered');
    await app.stopChat('alpha');
    expect(await first).not.toBe('interrupted');
    expect((await app.timeline('alpha')).running).toBe(false);
    expect(JSON.stringify(await app.timeline('beta'))).not.toContain('slow');
  } finally { release.resolve(); await close(); }
});

test('steering joins the current tool round while follow-up waits for the next answer', async () => {
  const { app, faux, close } = await setup();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const prompts: string[] = [];
  try {
    faux.setResponses([async () => {
      started.resolve(); await release.promise;
      return fauxAssistantMessage([fauxToolCall('job_status', {})], { stopReason: 'toolUse' });
    }, input => { prompts.push(JSON.stringify(input.messages)); return fauxAssistantMessage('first answer'); },
    input => { prompts.push(JSON.stringify(input.messages)); return fauxAssistantMessage('next answer'); }]);
    const first = app.chat('alpha', 'initial request', 'initial');
    await started.promise;
    const steer = app.chat('alpha', 'skip appendix', 'direction', undefined, 'steer');
    const next = app.chat('alpha', 'later request', 'follow', undefined, 'followUp');
    // Wait for both admissions before letting the model finish this tool round.
    await expect.poll(async () => (await app.timeline('alpha')).pending.length).toBe(2);
    release.resolve();
    expect(await Promise.all([first, steer, next])).toEqual(['first answer', 'first answer', 'next answer']);
    expect(prompts[0]).toContain('skip appendix');
    expect(prompts[0]).not.toContain('later request');
    expect(prompts[1]).toContain('later request');
  } finally { release.resolve(); await close(); }
});

test('a running worker gets new directions on its next model call while a different Bot replies', async () => {
  const { app, faux, close } = await setup();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let seen = '';
  try {
    const id = await app.worker('alpha', 'compare');
    faux.setResponses([async () => {
      started.resolve(); await release.promise;
      return fauxAssistantMessage([fauxToolCall('job_status', {})], { stopReason: 'toolUse' });
    }, fauxAssistantMessage('beta replied'), input => {
      seen = JSON.stringify(input.messages);
      return fauxAssistantMessage([fauxToolCall('job_update', { action: 'completed', note: 'updated' })], { stopReason: 'toolUse' });
    }, fauxAssistantMessage('result')]);
    const run = app.tick();
    await started.promise;
    await app.guideJob('alpha', id, 'summarize in a table');
    expect(await app.chat('beta', 'hi', 'other')).toBe('beta replied');
    release.resolve(); await run;
    expect(seen).toContain('summarize in a table');
    expect((await app.inbox())[0].status).toBe('completed');
  } finally { release.resolve(); await close(); }
});

test('approval posts a chat receipt; only the owning Bot can see sanitized batch tools and directions', async () => {
  const { app, faux, close } = await setup();
  let seen = '';
  try {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('propose', { kind: 'worker', text: 'compare options' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('proposed'),
      input => { seen = JSON.stringify(input.messages); return fauxAssistantMessage([
        fauxToolCall('job_update', { action: 'completed', note: 'secret-value' }),
      ], { stopReason: 'toolUse' }); },
      fauxAssistantMessage('safe report'),
    ]);
    await app.chat('alpha', 'start', 'request');
    const [{ id }] = await app.inbox();
    await app.decide('alpha', id, true);
    await expect(app.guideJob('beta', id, 'wrong')).rejects.toThrow();
    await app.guideJob('alpha', id, 'skip PDFs');
    let started = false;
    await app.tick(() => { started = true; });
    expect(started).toBe(true);
    expect(seen).toContain('skip PDFs');
    const rows = (await app.timeline('alpha')).rows;
    expect(rows.some(r => r.role === 'event' && r.text.includes('承認しました'))).toBe(true);
    expect(rows.at(-1)).toMatchObject({ role: 'event', job: id, batch: 1 });
    const calls = await app.jobTrace('alpha', id, 1);
    expect(calls).toMatchObject([{ name: 'job_update', state: 'ok' }]);
    expect(JSON.stringify(calls)).not.toContain('secret-value');
    await expect(app.jobTrace('beta', id, 1)).rejects.toThrow();
    const source = { job: id, batch: 1 };
    const detail = await app.operationDetail('alpha', calls[0].id, source);
    expect(JSON.parse(detail.input).note).toBe('secret-value');
    expect(detail.output).toBeDefined();
    await expect(app.operationDetail('beta', calls[0].id, source)).rejects.toThrow();
    await expect(app.operationDetail('alpha', calls[0].id, {})).rejects.toThrow();
  } finally { await close(); }
});
