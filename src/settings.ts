import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';

// Callers hold Dolphin's writer lease. Publish complete files, never partial JSON or Markdown.
export async function replaceFile(path: string, text: string | Buffer) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } finally { await rm(temp, { force: true }); }
}

export function checkVersion(actual: string, expected: string) {
  if (actual !== expected) throw new Error('設定が別の操作で変更されました。入力を退避してから画面を開き直してください。');
}
