import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
test('images are model content, not text; image-only and mixed messages survive a reopen in the chosen thread', async () => {
  const base = await mkdtemp(join(tmpdir(),'dolphin-shots-'));
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const messages: unknown[] = [];
  faux.setResponses([1,2].map(() => input => {
    messages.push(input.messages.at(-1));
    return fauxAssistantMessage('ok');
  }));
  let app = await openDolphin(base,models,'desktop');
  try {
    await app.create('demo', `${faux.getModel().provider}/${faux.getModel().id}`, 'test');
    const thread = await app.createThread('demo','画像');
    await app.chat('demo','','one',undefined,'followUp',thread,[png],'image-only');
    await app.chat('demo','比べて','two',undefined,'followUp',thread,[png,png],'mixed');
    const image = { type:'image', mimeType:'image/png', data:png };
    expect(messages).toMatchObject([{role:'user',content:[image]}, {role:'user',content:[{type:'text',text:'比べて'},image,image]}]);
    await app.close();
    app = await openDolphin(base,models,'desktop');
    expect((await app.timeline('demo')).rows).toEqual([]);
    const rows = (await app.timeline('demo',thread,() => 'preview')).rows;
    expect(rows.filter(r => r.role === 'user')).toMatchObject([{id:'chat:image-only',text:'',images:['preview']},{id:'chat:mixed',text:'比べて',images:['preview','preview']}]);
  } finally { await app.close(); await rm(base,{recursive:true,force:true}); }
});

test('text-only models never receive an attachment or a silently stripped question', async () => {
  const base = await mkdtemp(join(tmpdir(),'dolphin-shots-'));
  const models = createModels(), faux = fauxProvider({models:[{id:'text-only',input:['text']}]});
  models.setProvider(faux.provider);
  const app = await openDolphin(base,models,'desktop');
  try {
    await app.create('demo', `${faux.getModel().provider}/text-only`, 'test');
    await expect(app.chat('demo','画像','one',undefined,'followUp',undefined,[png])).rejects.toThrow('画像に対応したモデル');
    expect((await app.timeline('demo')).rows).toEqual([]);
  } finally { await app.close(); await rm(base,{recursive:true,force:true}); }
});
