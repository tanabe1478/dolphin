import React from 'react';
import { maxPngBytes, maxSide, pngPrefix } from '../src/screenshots.ts';

export type Shot = { id: string; data: string };
export async function screenshot(file: File, limit = maxPngBytes): Promise<Shot> {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type)) throw Error('PNG・JPEG・WebP の画像を貼り付けてください。');
  if (file.size > 32*1024*1024) throw Error('元画像は32MB以下にしてください。');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, maxSide/Math.max(bitmap.width,bitmap.height));
    for (let pass=0; pass<8; pass++,scale*=0.8) {
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const url = canvas.toDataURL('image/png');
      if (url.startsWith(pngPrefix) && url.length - pngPrefix.length <= limit*4/3) {
        return { id: crypto.randomUUID(), data: url.slice(pngPrefix.length) };
      }
    }
    throw Error('画像が大きすぎます。範囲を絞って貼り付けてください。');
  } finally { bitmap.close(); }
}

export function Screenshots({ shots, remove }: { shots: Shot[]; remove: (id:string) => void }) {
  return <div className="shots" role="group" aria-label="送信前の画像">
    {shots.map((shot,i) => <div key={shot.id}>
      <img src={pngPrefix+shot.data} alt={`添付画像 ${i+1}`}/>
      <button type="button" aria-label={`画像 ${i+1} を削除`} onClick={() => remove(shot.id)}>×</button>
    </div>)}
    <small>送信するとモデルに共有し、会話履歴に保存します。</small>
  </div>;
}
