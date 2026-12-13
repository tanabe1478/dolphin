import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { expect, test, vi } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('one-shot host sleeps across process lifetimes, then delivers once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-events-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const respond = vi.fn(() => fauxAssistantMessage('scheduled reply'));
  faux.setResponses([respond, respond]);
  const at = Date.now() + 3600000;
  const tick = async () => {
    const app = await openDolphin(dir, models, 'tick');
    try { return await app.tick(); } finally { await app.close(); }
  };
  try {
    const app = await openDolphin(dir, models);
    let id: number;
    try {
      await app.create('demo', `${faux.getModel().provider}/${faux.getModel().id}`, 'demo');
      id = await app.schedule('demo', at, 'run later');
    } finally { await app.close(); }
    expect(await tick()).toEqual({ active: false, at });
    expect(respond).not.toHaveBeenCalled();
    vi.spyOn(Date, 'now').mockReturnValue(at + 1);
    expect(await tick()).toEqual({ active: false });
    expect(await tick()).toEqual({ active: false });
    expect(respond).toHaveBeenCalledTimes(1);
    const reader = await openDolphin(dir, models);
    try { expect(await reader.result(id)).toEqual({ status: 'done', text: 'scheduled reply' }); }
    finally { await reader.close(); }
  } finally {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  }
});
