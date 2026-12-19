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

const tree = { title, type: 'mindmap', nodes: [['A','root'],['B','child'],['C','leaf']], edges: [['B','C','次'],['A','B','先']] };
test('diagrams enforce referential integrity and rooted trees but allow architecture cycles', () => {
  const cycle = [['C','B','戻る'],['B','C','進む']];
  expect(readVisual(block([tree, { ...tree, type: 'architecture', edges: cycle }, { ...tree, type: 'flowchart' }]))?.views).toHaveLength(3);
  for (const edges of [cycle, [['A','B','同じ'],['A','B','重複']], [['A','X','不明'],['A','C','既知']], [['A','A','自己']]]) {
    expect(readVisual(block([{ ...tree, edges }]))).toBeUndefined();
  }
  expect(readVisual(block([{ ...tree, nodes: [['A','a'],['A','b']] }]))).toBeUndefined();
});

test('advanced chart bounds, calendar dates and matrix dimensions', () => {
  const radar = { type: 'radar', title, max: 5, items: [['a',0],['b',2],['c',5]] };
  const heat = { type: 'heatmap', title, columns: ['A','B'], labels: ['row'], values: [[-1,1]] };
  const gantt = { type: 'gantt', title, items: [['test','2024-02-29','2024-02-29']] };
  const scatter = { type: 'scatter', title, x: 'x', y: 'y', items: [['a',0,0]] };
  expect(readVisual(block([radar,heat,gantt,scatter]))?.views).toHaveLength(4);
  for (const invalid of [{ ...radar, max: 4 }, { ...heat, values: [[1]] }, { ...heat, labels: [] },
    { ...gantt, items: [['a','2024-02-29','2024-02-27']] }, { ...gantt, items: [['a','2025-02-29','2025-03-01']] },
    { ...scatter, items: [['a',1]] }]) expect(readVisual(block([invalid]))).toBeUndefined();
});

test('planner accepts only plain task names and calendar dates, with trusted theme and icon keys', () => {
  const planner = { title, type: 'planner', items: [['試作',''],['確認','2028-02-29']] };
  const source = block([planner]).replace('{','{"theme":"violet","icon":"list",');
  expect(readVisual(source)).toMatchObject({ theme: 'violet', icon: 'list', views: [planner] });
  for (const s of [source.replace('list','<svg>'),source.replace('violet','url(x)'),source.replace('2028','2027'),
    source.replace('試作','a\\nb'),block([{ ...planner, items: Array(21).fill(['項目','']) }]),
    block([{ ...planner, submit: 'send' }])]) expect(readVisual(s)).toBeUndefined();
});
