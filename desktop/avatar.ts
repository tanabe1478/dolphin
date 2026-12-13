import { dialog, nativeImage, type BrowserWindow } from 'electron';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { replaceFile } from '../src/settings.ts';

// Only call with a Bot ID from the catalog. Keep pictures out of model context and chat history.
const file = (base: string, bot: string) => join(base, 'bots', bot, 'avatar.png');

export async function avatar(base: string, bot: string) {
  try {
    const data = await readFile(file(base, bot));
    if (data.length <= 128 * 1024) return `data:image/png;base64,${data.toString('base64')}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Bot のアイコンを読み込めませんでした。');
  }
}

export async function chooseAvatar(win: BrowserWindow) {
  const choice = await dialog.showOpenDialog(win, { title: 'Bot のアイコンを選択', properties: ['openFile'],
    filters: [{ name: '画像', extensions: ['png', 'jpg', 'jpeg'] }] });
  if (choice.canceled || !choice.filePaths.length) return;
  const path = choice.filePaths[0];
  const info = await stat(path);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw new Error('8 MB 以下の画像を選択してください。');
  const image = nativeImage.createFromBuffer(await readFile(path));
  if (image.isEmpty()) throw new Error('画像を読み込めません。PNG または JPEG を選択してください。');
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  return image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
    .resize({ width: 96, height: 96, quality: 'best' }).toPNG();
}

export async function saveAvatar(base: string, bot: string, data: Buffer | null) {
  if (data) await replaceFile(file(base, bot), data);
  else await rm(file(base, bot), { force: true });
}
