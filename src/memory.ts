import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { checkVersion, replaceFile } from './settings.ts';

const history = z.array(z.strictObject({ at: z.number(), source: z.enum(['edit', 'proposal', 'cli']), text: z.string() }));
type Source = z.infer<typeof history>[number]['source'];
const historyPath = (dir: string) => join(dir, 'memory-history.json');
export async function memoryHistory(dir: string) {
  const data = await readFile(historyPath(dir), 'utf8').catch(e => {
    if (e.code === 'ENOENT') return '[]';
    throw e;
  });
  try { return history.parse(JSON.parse(data)); }
  catch { throw new Error('記憶の変更履歴を読み取れません。履歴ファイルを確認してください。'); }
}

// The core holds the writer lease; serialize overlapping chat, CLI and UI updates in this process too.
const writes = new Map<string, Promise<void>>();
function change(dir: string, source: Source, update: (current: string) => string) {
  const task = (writes.get(dir) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const path = join(dir, 'MEMORY.md');
    const current = await readFile(path, 'utf8');
    const next = update(current);
    if (current === next) return;
    const previous = await memoryHistory(dir);
    if (previous[0]?.text !== current) {
      previous.unshift({ at: Date.now(), source, text: current });
      await replaceFile(historyPath(dir), JSON.stringify(previous.slice(0, 20)) + '\n');
    }
    checkVersion(await readFile(path, 'utf8'), current);
    await replaceFile(path, next);
  });
  writes.set(dir, task);
  return task.finally(() => { if (writes.get(dir) === task) writes.delete(dir); });
}
export function editMemory(dir: string, expected: string, value: string) {
  return change(dir, 'edit', current => { checkVersion(current, expected); return value; });
}
export function addFact(dir: string, fact: string, source: 'proposal' | 'cli') {
  if (!fact.trim() || /[\r\n]/.test(fact)) throw new Error('記憶は1行で指定してください。');
  return change(dir, source, current => {
    const eol = current.includes('\r\n') ? '\r\n' : '\n';
    const lines = current.split(/\r?\n/);
    const date = source === 'cli' ? new Date().toISOString().slice(0, 10) + ' ' : '';
    const entry = '- ' + date + fact.trim();
    // Only compact Dolphin's flat list. Never interpret nested lists, examples or free-form Markdown.
    const flat = lines[0] === '# Memory' && lines.slice(1).every(line => !line || /^- \S/.test(line));
    if (!flat) {
      if (lines.includes(entry)) return current;
      return current + (current && !current.endsWith('\n') ? eol : '') + entry + eol;
    }
    const seen = new Set<string>();
    const compact = lines.filter(line => {
      if (!line.startsWith('- ')) return true;
      const key = line.trimEnd().normalize('NFC');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(eol);
    if (seen.has(entry.normalize('NFC'))) return compact;
    return compact + (compact.endsWith('\n') ? '' : eol) + entry + eol;
  });
}
