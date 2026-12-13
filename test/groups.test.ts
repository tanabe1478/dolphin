import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('group addresses only selected members; shared turns survive restart without private memory, tools or recursive mentions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-group-'));
  const models = createModels(); const faux = fauxProvider(); models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const open = () => openDolphin(dir, models, 'desktop');
  let app = await open();
  try {
    for (const id of ['alpha', 'beta', 'gamma']) await app.create(id, model, `${id}-persona`);
    await app.remember('alpha', 'private-memory');
    await expect(app.createGroup('dup', ['beta', 'beta'])).rejects.toThrow();
    const room = await app.createGroup('相談', ['alpha', 'beta']);
    await expect(app.postGroup(room, 'hi', ['gamma'], '0')).rejects.toThrow();
    await app.postGroup(room, 'first', ['alpha'], '1');
    await expect(app.postGroup(room, 'second', [], '2')).rejects.toThrow();
    await app.close(); app = await open();
    const prompts: string[] = [];
    const receive = (req: { messages: unknown; tools?: unknown[] }) => {
      prompts.push(JSON.stringify(req));
      expect(req.tools?.length ?? 0).toBe(0);
      return fauxAssistantMessage('reply @beta');
    };
    faux.setResponses([receive, receive, receive]);
    await app.tick(); await app.tick();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('alpha-persona');
    expect(prompts[0]).not.toContain('private-memory');
    expect((await app.groupHistory(room))[0].replies).toMatchObject([{ bot: 'alpha', result: 'reply @beta' }]);
    await app.postGroup(room, 'first', ['alpha'], '1');
    await app.postGroup(room, 'second', [], '2');
    await app.tick();
    expect(prompts).toHaveLength(3);
    expect(prompts.slice(1).every(p => p.includes('reply @beta'))).toBe(true);
    expect((await app.groupHistory(room))[1].replies).toHaveLength(2);
    expect((await app.groups())[0].busy).toBe(false);
    expect(await app.history('alpha')).toEqual([]);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});
