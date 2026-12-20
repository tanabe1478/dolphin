import { nativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { maxImages, maxPngBytes, maxSide, pngPrefix } from '../src/screenshots.ts';

// Accept only bounded PNG pixels. Never interpret paths or fetch URLs supplied by the renderer.
export function readScreenshots(input: unknown): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maxImages) throw new Error('画像は4枚までです。');
  return input.map(data => {
    const invalid = new Error('貼り付けた画像を読み込めません。');
    if (typeof data !== 'string' || data.length > maxPngBytes * 4 / 3 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid;
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length < 33 || bytes.toString('hex',0,8) !== '89504e470d0a1a0a' || bytes.toString('ascii',12,16) !== 'IHDR') throw invalid;
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (!width || !height || Math.max(width,height) > maxSide) throw invalid;
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty() || image.getSize().width !== width || image.getSize().height !== height) throw invalid;
    return bytes.toString('base64');
  });
}

// History refreshes during streaming. Do not transfer all full-size originals for each refresh.
const thumbnails = new Map<string,string>();
export function thumbnail(data: string) {
  const key = createHash('sha256').update(data).digest('hex');
  const cached = thumbnails.get(key);
  if (cached) return cached;
  const image = nativeImage.createFromBuffer(Buffer.from(data,'base64'));
  const {width,height} = image.getSize();
  const thumb = Math.max(width,height) <= 320 ? image : image.resize(width > height ? {width:320} : {height:320});
  const url = pngPrefix + thumb.toPNG().toString('base64');
  if (thumbnails.size >= 64) thumbnails.delete(thumbnails.keys().next().value!);
  thumbnails.set(key,url);
  return url;
}
