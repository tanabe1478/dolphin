import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { loadMcp } from '../src/mcp.ts';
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
    request => {
      prompts.push(JSON.stringify(request.messages.at(-1)));
      return fauxAssistantMessage([fauxToolCall('mcp_list', { server: 'demo', query: 'LOOK' })], { stopReason: 'toolUse' });
    },
    request => { prompts.push(JSON.stringify(request.messages.at(-1))); return call('lookup'); },
    request => { prompts.push(JSON.stringify(request.messages)); return fauxAssistantMessage('ok'); },
    call('blocked'),
    request => { prompts.push(JSON.stringify(request.messages)); return fauxAssistantMessage('denied'); },
  ]);
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { demo: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))],
    allow: { alpha: ['lookup', 'latest'] },
  }, offline: { command: 'not-a-real-mcp-server', allow: { alpha: ['lookup'] } } } }));
  let app = await openDolphin(dir, models);
  try {
    await app.create('alpha', model, 'a');
    await app.create('beta', model, 'b');
    expect(await app.mcpTools('beta')).toEqual([]);
    expect(await app.chat('beta', 'hello', '1')).toBe('no tools');
    expect(prompts[0]).not.toContain('mcp_call');
    expect(await app.chat('alpha', 'lookup', '2')).toBe('ok');
    expect(prompts[1]).toContain('offline');
    expect(prompts[1]).not.toContain('inputSchema');
    expect(prompts[1]).not.toContain('blocked');
    expect(prompts[2]).toContain('inputSchema');
    expect(prompts[2]).not.toContain('latest');
    expect(prompts[2]).not.toContain('blocked');
    expect(prompts[3]).toContain('found:cat');
    const id = await app.schedule('alpha', Date.now(), 'try another');
    await app.close();
    app = await openDolphin(dir, models, 'tick');
    await app.tick();
    expect(await app.result(id)).toMatchObject({ text: 'denied' });
    expect(prompts[4]).toContain('MCP access denied');
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 15000);

test('chat permission does not let a watch invoke an advertised mutation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-watch-'));
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { demo: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))],
    allow: { alpha: ['blocked'] },
  } } }));
  const mcp = await loadMcp(dir);
  try {
    expect(await mcp.list('alpha')).toMatchObject([{ name: 'blocked' }]);
    await expect(mcp.probe('alpha', 'demo', 'blocked', {})).rejects.toThrow('MCP probe denied');
  } finally {
    await mcp.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('failed MCP connections are evicted and a later discovery reconnects', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-reconnect-'));
  let attempts = 0;
  const mcp = await loadMcp(dir, () => [{ name: 'demo', tools: ['lookup'], watch: [], connect: async () => {
    attempts++;
    throw new Error('offline');
  } }]);
  try {
    await Promise.all([1, 2].map(() => expect(mcp.list('alpha')).rejects.toThrow('offline')));
    expect(attempts).toBe(1);
    await expect(mcp.list('alpha')).rejects.toThrow('offline');
    expect(attempts).toBe(2);
  } finally { await mcp.close(); await rm(dir, { recursive: true, force: true }); }
});

test('tool approvals apply per call and per bot, fail closed on timers, and survive restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-approval-mcp-'));
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { demo: {
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/mcp.mjs', import.meta.url))],
    allow: { alpha: ['lookup'], beta: ['lookup'] },
  } } }));
  const decisions: string[] = [];
  const open = () => openDolphin(dir, models, 'desktop', undefined, async request => {
    decisions.push(request.input);
    return decisions.length === 1;
  });
  const rule = { server: 'demo', tool: 'lookup' };
  const results: string[] = [];
  const call = (query: string) => fauxAssistantMessage([fauxToolCall('mcp_call', {
    server: rule.server, name: rule.tool, arguments: { query },
  })], { stopReason: 'toolUse' });
  let app = await open();
  try {
    await app.create('alpha', model, 'one'); await app.create('beta', model, 'two');
    await expect(app.changeToolRule('alpha', { ...rule, tool: 'other', mode: 'allow' }, 'allow')).rejects.toThrow('denied');
    await app.changeToolRule('alpha', { ...rule, mode: 'ask' }, 'allow');
    await expect(app.changeToolRule('alpha', { ...rule, mode: 'allow' }, 'allow')).rejects.toThrow('設定');
    await app.close(); app = await open();
    expect(await app.toolRules('alpha')).toEqual([{ ...rule, mode: 'ask' }]);
    expect(await app.toolRules('beta')).toEqual([{ ...rule, mode: 'allow' }]);
    faux.setResponses(['first', 'second', 'timer', 'denied', 'other'].flatMap(query => [call(query), request => {
      results.push(JSON.stringify(request.messages.at(-1))); return fauxAssistantMessage('done');
    }]));
    await app.chat('alpha', 'first', 'one'); await app.chat('alpha', 'second', 'two');
    await app.schedule('alpha', Date.now(), 'timer'); await app.tick();
    await app.changeToolRule('alpha', { ...rule, mode: 'deny' }, 'ask');
    expect(await app.mcpTools('alpha')).toEqual([]);
    await app.chat('alpha', 'denied', 'three'); await app.chat('beta', 'other', 'four');
    expect(decisions.map(s => JSON.parse(s).query)).toEqual(['first', 'second']);
    expect(results[0]).toContain('found:first'); expect(results[1]).toContain('declined');
    expect(results[2]).toContain('requires desktop chat approval');
    expect(results[3]).toContain('MCP access denied'); expect(results[4]).toContain('found:other');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
}, 20000);

test('a watch cannot run a tool requiring confirmation or a denied tool', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-watch-approval-'));
  await writeFile(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { demo: {
    command: 'never-run-this', allow: { alpha: ['lookup'] },
  } } }));
  const mcp = await loadMcp(dir);
  try {
    const rule = { server: 'demo', tool: 'lookup' };
    await mcp.updateRule('alpha', { ...rule, mode: 'ask' }, 'allow');
    await expect(mcp.probe('alpha', 'demo', 'lookup', {})).rejects.toThrow('MCP probe denied');
    await mcp.updateRule('alpha', { ...rule, mode: 'deny' }, 'ask');
    await expect(mcp.probe('alpha', 'demo', 'lookup', {})).rejects.toThrow('MCP probe denied');
  } finally { await mcp.close(); await rm(dir, { recursive: true, force: true }); }
});

test.each(['empty','mismatch','temporary','offline'])('Linear discovery reconnects once without making any tool call: %s', async scenario => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-linear-discovery-'));
  let connects = 0, calls = 0, closes = 0;
  const runtime = await loadMcp(dir, () => [{ name: 'dolphin-linear', tools: ['list_issues'], watch: [], connect: async () => {
    const attempt = ++connects;
    return {
      async listTools() {
        if (scenario === 'offline') throw new Error('sensitive transport detail');
        if (scenario === 'mismatch') return { tools: [{name: 'other'}] };
        if (scenario === 'empty' || attempt === 1) return { tools: [] };
        return { tools: [{ name:'list_issues', inputSchema:{ type:'object' } }] };
      },
      async callTool() { calls++; }, async close() { closes++; },
    } as unknown as import('@modelcontextprotocol/sdk/client/index.js').Client;
  } }]);
  try {
    const query = { server:'dolphin-linear', name:'list_issues' };
    expect(await runtime.list('demo',undefined,{ ...query, name:'forbidden' })).toEqual([]);
    expect(connects).toBe(0);
    if (scenario === 'temporary') expect(await runtime.list('demo',undefined,query)).toMatchObject([{ name:'list_issues' }]);
    else await expect(runtime.list('demo',undefined,query)).rejects.toThrow(scenario === 'empty' ? '一覧が空' : scenario === 'offline' ? '一覧取得に失敗' : '対象操作がありません');
    expect(connects).toBe(2);
    expect(calls).toBe(0);
  } finally { await runtime.close(); await rm(dir,{recursive:true,force:true}); }
  expect(closes).toBe(2);
});
