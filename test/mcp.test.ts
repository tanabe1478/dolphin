import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';

test('real stdio discovery, invocation and denial per Home, including scheduled turns', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-mcp-'));
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const prompts: string[] = [];
  const call = (name: string) => fauxAssistantMessage([fauxToolCall('mcp_call', {
    server: 'demo', name, arguments: { query: 'cat' },
  })], { stopReason: 'toolUse' });
  faux.setResponses([
    request => { prompts.push(JSON.stringify(request.messages)); return fauxAssistantMessage('no tools'); },
    fauxAssistantMessage([fauxToolCall('mcp_list', {})], { stopReason: 'toolUse' }),
    request => { prompts.push(JSON.stringify(request.messages)); return call('lookup'); },
    request => { prompts.push(JSON.stringify(request.messages)); return fauxAssistantMessage('ok'); },
    call('blocked'),
    request => { prompts.push(JSON.stringify(request.messages)); return fauxAssistantMessage('denied'); },
  ]);
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { demo: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))],
    allow: { alpha: ['lookup'] },
  } } }));
  let app = await openDolphin(dir, models);
  try {
    await app.create('alpha', model, 'a');
    await app.create('beta', model, 'b');
    expect(await app.mcpTools('beta')).toEqual([]);
    expect(await app.chat('beta', 'hello', '1')).toBe('no tools');
    expect(prompts[0]).not.toContain('mcp_call');
    expect(await app.chat('alpha', 'lookup', '2')).toBe('ok');
    expect(prompts[1]).toContain('inputSchema');
    expect(prompts[1]).not.toContain('blocked');
    expect(prompts[2]).toContain('found:cat');
    const id = await app.schedule('alpha', Date.now(), 'try another');
    await app.close();
    app = await openDolphin(dir, models, 'tick');
    await app.tick();
    expect(await app.result(id)).toMatchObject({ text: 'denied' });
    expect(prompts[3]).toContain('MCP access denied');
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 15000);
