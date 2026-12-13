import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { test, expect } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('live progress includes partial text and stops at the end of the submission', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-stream-'));
  const models = createModels();
  const faux = fauxProvider({ tokensPerSecond: 30, tokenSize: { min: 1, max: 1 } });
  models.setProvider(faux.provider);
  const answer = 'streamed answer '.repeat(5);
  faux.setResponses([fauxAssistantMessage(answer), fauxAssistantMessage('later')]);
  const app = await openDolphin(dir, models);
  try {
    await app.create('demo', `${faux.getModel().provider}/${faux.getModel().id}`, 'demo');
    const partials: string[] = [];
    expect(await app.chat('demo', 'first', '1', p => partials.push(p.text))).toBe(answer);
    expect(partials.some(text => text && text !== answer && answer.startsWith(text))).toBe(true);
    const count = partials.length;
    await app.chat('demo', 'next', '2');
    expect(partials).toHaveLength(count);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('separate homes, prompt updates and request deduplication survive SQLite reopen', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const prompts: string[] = [];
  faux.setResponses(['first answer', 'second answer', 'other answer'].map(answer => input => {
    prompts.push(JSON.stringify(input.messages));
    return fauxAssistantMessage(answer);
  }));
  let app = await openDolphin(dir, models);
  try {
    await expect(openDolphin(dir, models)).rejects.toThrow('ロック');
    await expect(app.create('../escape', model, 'bad')).rejects.toThrow('Bot ID');
    await app.create('alpha', model, 'Alpha personality');
    await app.create('beta', model, 'Beta personality');
    expect(await app.chat('alpha', 'first question', '1')).toBe('first answer');
    await app.close();
    app = await openDolphin(dir, models);
    expect((await app.list()).map(bot => bot.id)).toEqual(['alpha', 'beta']);
    expect(await app.chat('alpha', 'first question', '1')).toBe('first answer');
    await app.remember('alpha', 'private note');
    expect(await app.history('alpha')).toEqual([
      { role: 'user', text: 'first question' }, { role: 'assistant', text: 'first answer' },
    ]);
    expect(await app.chat('alpha', 'next', '2')).toBe('second answer');
    expect(await app.chat('beta', 'hello', '1')).toBe('other answer');
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain('Alpha personality');
    expect(prompts[1]).toContain('private note');
    expect(prompts[1]).toContain('first answer');
    expect(prompts[2]).toContain('Beta personality');
    expect(prompts[2]).not.toMatch(/private note|first answer|Alpha personality/);
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a process exit during generation releases the lease and the same input can resume', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-crash-'));
  try {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { openDolphin } from './src/dolphin.ts';
      import { createModels, fauxProvider } from '@earendil-works/pi-ai';
      const models = createModels();
      const faux = fauxProvider();
      models.setProvider(faux.provider);
      faux.setResponses([() => process.exit(42)]);
      const app = await openDolphin(process.argv[1], models);
      await app.create('alpha', faux.getModel().provider + '/' + faux.getModel().id, 'test');
      await app.chat('alpha', 'recover me', 'request-1');
    `, dir], { encoding: 'utf8', timeout: 5000 });
    expect(child.status, child.stderr).toBe(42);
    const models = createModels();
    const faux = fauxProvider();
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage('recovered')]);
    const app = await openDolphin(dir, models);
    try {
      expect(await app.chat('alpha', 'recover me', 'request-1')).toBe('recovered');
    } finally { await app.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
}, 15000);
