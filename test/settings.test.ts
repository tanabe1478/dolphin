import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('display names are not paths and renaming preserves the Home, memory and MCP grants', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-name-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  let app = await openDolphin(dir, models);
  try {
    await app.create('legacy', model, 'original');
    expect((await app.settings('legacy')).displayName).toBe('legacy');
    await expect(app.createNamed('　 ', model, 'test')).rejects.toThrow('表示名');
    const id = await app.createNamed(' 秘書 / あおい 🐬 ', model, 'test');
    expect(id).toMatch(/^bot-[a-f0-9-]+$/);
    const home = (await app.list())[1].home;
    await app.remember(id, 'private');
    const { version } = await app.mcpSettings(id);
    await app.changeMcp(id, { name: 'box', version, server: { command: 'node', args: [], tools: ['one'] } });
    await expect(app.saveSetting(id, 'displayName', '秘書 / あおい 🐬', 'legacy')).rejects.toThrow('使用中');
    await app.saveSetting(id, 'displayName', '秘書 / あおい 🐬', '新しい名前');
    await app.close();
    app = await openDolphin(dir, models);
    expect((await app.list())[1]).toMatchObject({ id, home, displayName: '新しい名前' });
    expect((await app.settings(id)).memory).toContain('private');
    expect((await app.mcpSettings(id)).servers[0].tools).toEqual(['one']);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('changes survive reopen, reject stale settings and preserve other MCP grants and private env', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-settings-'));
  const models = createModels();
  const faux = fauxProvider({ models: [{ id: 'old' }, { id: 'new' }] });
  models.setProvider(faux.provider);
  const provider = faux.getModel().provider;
  const path = join(dir, 'mcp.json');
  await writeFile(path, JSON.stringify({ mcpServers: { box: {
    command: 'node', env: { TOKEN: 'private' }, allow: { alpha: ['one'], beta: ['two'] },
  } } }));
  let app = await openDolphin(dir, models);
  try {
    await app.create('alpha', `${provider}/old`, 'original');
    const old = await app.settings('alpha');
    await app.saveSetting('alpha', 'model', old.model, `${provider}/new`);
    await app.saveSetting('alpha', 'soul', old.soul, 'updated soul');
    await app.remember('alpha', 'new fact');
    await expect(app.saveSetting('alpha', 'memory', old.memory, 'overwrite')).rejects.toThrow('別の操作');
    const config = await app.mcpSettings('alpha');
    expect(JSON.stringify(config)).not.toContain('private');
    await app.changeMcp('alpha', { name: 'box', version: config.version, server: { command: 'node', args: ['a b'], tools: [] } });
    await expect(app.changeMcp('alpha', { name: 'box', version: config.version, server: null })).rejects.toThrow('別の操作');
    expect(JSON.parse(await readFile(path, 'utf8')).mcpServers.box).toEqual({
      command: 'node', args: ['a b'], env: { TOKEN: 'private' }, allow: { alpha: [], beta: ['two'] },
    });
    await app.close();
    app = await openDolphin(dir, models);
    expect(await app.settings('alpha')).toMatchObject({ model: `${provider}/new`, soul: 'updated soul' });
    let prompt = '';
    faux.setResponses([input => { prompt = JSON.stringify(input.messages); return fauxAssistantMessage('ok'); }]);
    expect(await app.chat('alpha', 'hello', 'request')).toBe('ok');
    expect(prompt).toContain('new fact');
    expect(prompt).toContain('updated soul');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('effort reaches provider across saved and new conversations, workers and model changes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'dolphin-effort-'));
  const models=createModels();
  const faux=fauxProvider({models:[{id:'think',reasoning:true},{id:'plain',reasoning:false}]});
  models.setProvider(faux.provider);
  const provider=faux.getModel().provider,model=`${provider}/think`,plain=`${provider}/plain`;
  const seen:(string|undefined)[]=[];
  faux.setResponses(Array.from({length:7},()=> (_input,options)=>{
    seen.push(options?.reasoning);return fauxAssistantMessage('ok');
  }));
  let app=await openDolphin(dir,models,'desktop');
  try{
    await app.create('alpha',model,'demo');await app.create('beta',model,'demo');
    const old=await app.createThread('alpha','old');
    expect((await app.list())[0].inference.value).toBe('default');
    await app.chat('alpha','first','first');
    await expect(app.setEffort('alpha',model,'default','xhigh')).rejects.toThrow('対応');
    await app.setEffort('alpha',model,'default','high');
    await expect(app.setEffort('alpha',model,'default','low')).rejects.toThrow('別の操作');
    await app.close();app=await openDolphin(dir,models,'desktop');
    const added=await app.createThread('alpha','new');
    expect((await app.list()).find(b=>b.id==='alpha')?.inference.value).toBe('high');
    await app.chat('alpha','home','home');
    await app.chat('alpha','prior','prior',undefined,'followUp',old);
    await app.chat('alpha','added','added',undefined,'followUp',added);
    await app.chat('beta','independent','independent');
    await app.worker('alpha','background');await app.tick();
    await app.saveSetting('alpha','model',model,plain);
    await expect(app.setEffort('alpha',model,'default','low')).rejects.toThrow('別の操作');
    await expect(app.setEffort('alpha',plain,'default','low')).rejects.toThrow('対応');
    expect((await app.list()).find(b=>b.id==='alpha')?.inference).toMatchObject({value:'default',options:['default']});
    await app.chat('alpha','last','last');
    expect(seen).toEqual([undefined,'high','high','high',undefined,'high',undefined]);
  }finally{await app.close();await rm(dir,{recursive:true,force:true});}
});
