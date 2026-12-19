import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { readMini, type Mini } from '../src/mini.ts';
import { compute } from '../src/miniMath.ts';
import { miniStore } from '../desktop/miniStore.ts';

const app: Mini = { title: '試算', columns: 2, inputs: [['n','人数',1,10,1,4]], steps: [['price','mul','n',200]],
  cards: [{ type: 'metric', label: '費用', value: 'price', unit: '円' }] };
const block = (data: unknown) => '```dolphin-app\n'+JSON.stringify(data)+'\n```';

test('mini apps are bounded data, not scripts or recursive programs', () => {
  expect(readMini(block(app))).toEqual(app);
  expect(readMini(block(app).slice(0,-1))).toBeUndefined();
  for (const fields of [{ html: '<script>' }, { columns: 9 }, { steps: [['price','eval',1,2]] },
    { steps: [['price','add','price',2]] }, { steps: [] }, { inputs: [['t','予約',0,1,1,0]] },
    { inputs: [['n','刻み',0,1,0,0]] }, { cards: [{type:'canvas',label:'x',shapes:[['circle',1,1,1,1,'url()']]}] },
    { cards: Array(13).fill(app.cards[0]) }]) expect(readMini(block({ ...app,...fields }))).toBeUndefined();
});
test('numeric runner handles time and rejects invalid arithmetic', () => {
  expect(compute({ inputs: [['n',4]], time: 2, steps: [...app.steps,['sum','add','price','t']] })?.get('sum')).toBe(802);
  expect(compute({ inputs: [], time: 0, steps: [['v','div',1,0]] })).toBeNull();
  expect(compute({ inputs: [], time: 0, steps: [['v','pow',100,100]] })).toBeNull();
});
test('local versions deduplicate, survive reload and never overwrite broken data', async () => {
  const dir = await mkdtemp(join(tmpdir(),'mini-'));
  try {
    const [first] = await miniStore(dir,'save',app);
    expect(await miniStore(dir,'save',app)).toEqual([first]);
    const [second] = await miniStore(dir,'save',{ ...app, title: '新版' });
    expect(await miniStore(dir,'list')).toEqual([second,first]);
    await expect(miniStore(dir,'remove','../')).rejects.toThrow();
    expect(await miniStore(dir,'remove',first.id)).toEqual([second]);
    const path = join(dir,'mini-apps.json');
    await writeFile(path,'broken');
    await expect(miniStore(dir,'save',app)).rejects.toThrow('読み込めません');
    expect(await readFile(path,'utf8')).toBe('broken');
  } finally { await rm(dir,{ recursive:true,force:true }); }
});
