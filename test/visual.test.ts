import { expect, test } from 'vitest';
import { readVisual } from '../src/visual.ts';

const block = (views: unknown[]) => '```dolphin-viz\n' + JSON.stringify({ title: 'サンプル', views }) + '\n```';
const title = '比較';
const line = { type: 'line', title, items: [['A', -1], ['B', 0]] };
test('visualizations accept closed JSON with typed views and Windows newlines', () => {
  const views = [line, { type: 'donut', title, items: [['A',0],['B',3]] },
    ...['flow','timeline'].map(type => ({ type, title, items: [['開始', '確認する']] })),
    { type: 'table', title, columns: ['項目','件数'], rows: [['テスト',1]] }];
  expect(readVisual(block(views).replaceAll('\n','\r\n'))?.views).toEqual(views);
});
test('incomplete or untrusted input falls back to text', () => {
  const valid = block([line]);
  for (const source of [valid.slice(0,-1), valid+'x', valid.replace('dolphin-viz','libre-ui'),
    '```dolphin-viz\nalert(1)\n```', block([{ ...line, onClick: 'run' }]), block([{ ...line, type: 'html' }]),
    block([{ ...line, type: 'donut' }]), block([{ ...line, type: 'donut', items: [['A',0]] }]),
    block([{ type: 'table', title, columns: ['項目'], rows: [[1,2]] }]), block(Array(7).fill(line)),
    block([{ ...line, items: Array(61).fill(['A',1]) }]), valid.replace('比較','x'.repeat(32000))]) {
    expect(readVisual(source)).toBeUndefined();
  }
});
