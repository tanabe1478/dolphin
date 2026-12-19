import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { loadWorkspace, saveWorkspace } from '../src/workspace.ts';

const call = (name: string, args: Record<string, string>) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' });

test('workspace tools operate in the selected folder, deny escapes and withhold writes from timers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-files-'));
  const base = join(dir, 'home'), root = join(dir, 'project'), second = join(dir, 'notes');
  await mkdir(base); await mkdir(root); await mkdir(second);
  await symlink(base, join(root, 'outside'), 'junction');
  await writeFile(join(base, 'workspace.json'), JSON.stringify({ bots: { dev: { roots: [root, second], mode: 'workspace' } } }));
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const model = `${faux.getModel().provider}/${faux.getModel().id}`;
  const results: string[] = [];
  const calls = [call('write', { path: 'a.txt', content: 'hello' }), call('read', { path: 'a.txt' }),
    call('grep', { query: 'hello' }), call('write', { path: '../home/leak', content: 'bad' }),
    call('write', { path: 'outside/leak', content: 'bad' }),
    call('write', { path: join(second, 'note.txt'), content: 'second root' }),
    call('edit', { path: 'a.txt', oldText: 'hello', newText: 'edited' }),
    call('write', { path: 'a.txt', content: 'timer' })];
  faux.setResponses(calls.flatMap(message => [message, request => {
    results.push(JSON.stringify(request.messages.at(-1)));
    return fauxAssistantMessage('done');
  }]));
  let app = await openDolphin(base, models);
  try {
    await app.create('dev', model, 'helper');
    for (let i = 0; i < 7; i++) await app.chat('dev', 'test', String(i));
    expect(results[0]).toContain('Successfully wrote');
    expect(results[1]).toContain('hello');
    expect(results[2]).toContain('a.txt:1: hello');
    expect(results.slice(3, 5).every(r => r.includes('Outside workspace'))).toBe(true);
    expect(results[5]).toContain('Successfully wrote');
    const history = await app.timeline('dev');
    const failed = history.rows.flatMap(row => row.calls ?? []).find(c => c.state === 'error')!;
    expect(JSON.stringify(history)).not.toContain('../home/leak');
    const detail = await app.operationDetail('dev', failed.id, {});
    expect(JSON.parse(detail.input).path).toBe('../home/leak');
    expect(detail.output).toContain('Outside workspace');
    expect(await readFile(join(second, 'note.txt'), 'utf8')).toBe('second root');
    await expect(readFile(join(base, 'leak'))).rejects.toMatchObject({ code: 'ENOENT' });
    await app.schedule('dev', Date.now(), 'change');
    await app.close();
    app = await openDolphin(base, models, 'tick');
    await app.tick();
    expect(results[7]).toContain('Workspace access denied');
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('edited');
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});

test('an existing chat sees every configured full-access folder after saving and reopening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-full-'));
  const base = join(dir, 'home'), roots = ['docs', 'aria', 'dolphin'].map(name => join(dir, name));
  await Promise.all([base, ...roots].map(path => mkdir(path)));
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const prompts: string[] = [];
  faux.setResponses([0, 1].map(() => request => {
    prompts.push(request.messages.filter(m => m.role === 'system').flatMap(m => Object.values(m.sections ?? {})).join('\n'));
    return fauxAssistantMessage('ok');
  }));
  const save = async (folders: string[]) => {
    const { version } = (await loadWorkspace(base)).settings('dev');
    await saveWorkspace(base, 'dev', { version, policy: { roots: folders, mode: 'full-access', background: 'off' } });
  };
  try {
    await save(roots.slice(0, 1));
    const first = await openDolphin(base, models);
    try {
      await first.create('dev', `${faux.getModel().provider}/${faux.getModel().id}`, 'helper');
      await first.chat('dev', 'folders?', 'first');
    } finally { await first.close(); }
    await save(roots);
    const reopened = await openDolphin(base, models);
    try { await reopened.chat('dev', 'folders now?', 'second'); }
    finally { await reopened.close(); }
    expect(prompts[0]).toContain(JSON.stringify(roots.slice(0, 1)));
    expect(prompts[1]).toContain(JSON.stringify(roots));
    expect(prompts[1]).toContain('Full access');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('settings reject stale writes and a disconnected folder can still be revoked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-config-'));
  try {
    const base = join(dir, 'home'), root = join(dir, 'project');
    await mkdir(base); await mkdir(root);
    const { version } = (await loadWorkspace(base)).settings('dev');
    await expect(saveWorkspace(base, 'dev', { version, policy: { roots: [dir], mode: 'workspace' } })).rejects.toThrow('保存先');
    await saveWorkspace(base, 'dev', { version, policy: { roots: [root], mode: 'workspace' } });
    await expect(saveWorkspace(base, 'dev', { version, policy: null })).rejects.toThrow('別の操作');
    await rm(root, { recursive: true });
    const disconnected = await loadWorkspace(base);
    expect(disconnected.settings('dev').unavailable).toBe(true);
    await saveWorkspace(base, 'dev', { version: disconnected.settings('dev').version, policy: null });
    expect((await loadWorkspace(base)).settings('dev').policy).toBeNull();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('local grants are opt-in and cannot give workers shell or write tools', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-grants-'));
  try {
    const base = join(dir, 'home'), root = join(dir, 'project');
    await mkdir(base); await mkdir(root);
    const file = join(base, 'workspace.json');
    await writeFile(file, JSON.stringify({ bots: {
      dev: { roots: [root], mode: 'full-access' }, reader: { root, mode: 'read-only' },
      notes: { roots: [root], mode: 'custom', tools: ['read', 'edit'], background: 'read-only' },
    } }));
    const grants = await loadWorkspace(base);
    const names = (bot: string, worker = false) => grants.bind(bot, 1 as Parameters<typeof grants.bind>[1], worker).map(t => t.name);
    expect(names('unknown')).toEqual([]);
    expect(names('reader').sort()).toEqual(['find', 'grep', 'ls', 'read']);
    expect(names('dev')).toContain('bash');
    expect(names('dev', true)).toEqual([]);
    expect(names('notes')).toEqual(['read', 'edit']);
    expect(names('notes', true)).toEqual(['read']);
    await writeFile(file, JSON.stringify({ bots: { invalid: { root, mode: 'custom', tools: ['bash'] } } }));
    await expect(loadWorkspace(base)).rejects.toThrow();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
