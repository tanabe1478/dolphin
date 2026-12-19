import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { addFact, editMemory, memoryHistory } from '../src/memory.ts';

async function fixture(text = '# Memory\n') {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-memory-'));
  const path = join(dir, 'MEMORY.md');
  await writeFile(path, text);
  return { dir, read: () => readFile(path, 'utf8'), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('flat memory compacts duplicate facts but preserves dates, case and concurrent additions', async () => {
  const original = '# Memory\r\n- A\r\n- A\r\n- a\r\n- 2020-01-01 A\r\n';
  const f = await fixture(original);
  try {
    await Promise.all(['A', 'B', 'C', 'C'].map(fact => addFact(f.dir, fact, 'proposal')));
    expect(await f.read()).toBe('# Memory\r\n- A\r\n- a\r\n- 2020-01-01 A\r\n- B\r\n- C\r\n');
    const versions = await memoryHistory(f.dir);
    expect(versions).toHaveLength(3);
    expect(versions.at(-1)?.text).toBe(original);
    await expect(editMemory(f.dir, original, 'stale')).rejects.toThrow('別の操作');
    expect(await memoryHistory(f.dir)).toHaveLength(3);
  } finally { await f.cleanup(); }
});

test('custom Markdown stays intact; restoring a version is itself reversible', async () => {
  const original = '# Memory\n## Project\n- example\n  - nested\n- example\n';
  const f = await fixture(original);
  try {
    await addFact(f.dir, 'extra', 'proposal');
    const saved = await f.read();
    expect(saved).toBe(original + '- extra\n');
    await editMemory(f.dir, saved, (await memoryHistory(f.dir))[0].text);
    expect(await f.read()).toBe(original);
    expect((await memoryHistory(f.dir))[0].text).toBe(saved);
  } finally { await f.cleanup(); }
});

test('history is bounded and a corrupted history cannot overwrite live memory', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 22; i++) await editMemory(f.dir, await f.read(), String(i));
    const versions = await memoryHistory(f.dir);
    expect(versions).toHaveLength(20);
    expect(versions[0].text).toBe('20');
    await writeFile(join(f.dir, 'memory-history.json'), 'invalid');
    await expect(addFact(f.dir, 'next', 'cli')).rejects.toThrow('履歴');
    expect(await f.read()).toBe('21');
  } finally { await f.cleanup(); }
});
