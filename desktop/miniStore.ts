import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { miniSchema } from '../src/mini.ts';
import { replaceFile } from '../src/settings.ts';

const library = z.array(z.strictObject({ id: z.uuid(), at: z.int(), app: miniSchema })).max(40);
// All writes run in the main process writer queue, never in the generated app.
export async function miniStore(base: string, action: 'list'|'save'|'remove', input?: unknown) {
  const path = join(base, 'mini-apps.json');
  const text = await readFile(path,'utf8').catch(e => { if (e.code === 'ENOENT') return '[]'; throw e; });
  const entries = (() => {
    try { return library.parse(JSON.parse(text)); }
    catch { throw new Error('ミニアプリの保存データを読み込めません。ファイルは変更していません。'); }
  })();
  if (action === 'list') return entries;
  if (action === 'save') {
    const app = miniSchema.parse(input);
    if (JSON.stringify(app).length > 24000) throw new Error('アプリが大きすぎます。');
    if (entries.some(e => JSON.stringify(e.app) === JSON.stringify(app))) return entries;
    if (entries.length >= 40) throw new Error('上限は40件です。不要な版を削除してください。');
    entries.unshift({ id: randomUUID(), at: Date.now(), app });
  } else {
    const id = z.uuid().parse(input);
    const i = entries.findIndex(entry => entry.id === id);
    if (i < 0) throw new Error('削除済みです。一覧を開き直してください。');
    entries.splice(i,1);
  }
  await replaceFile(path,JSON.stringify(entries));
  return entries;
}
