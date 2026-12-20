import { expect, test } from 'vitest';
import { delayText, runLabel } from '../src/runReport.ts';

test('notifications never infer a successful operation just from a completed reply', () => {
  expect(runLabel('placed')).toBe('実行中');
  expect(runLabel('queued')).toBe('実行中');
  expect(runLabel('done','処理失敗・保留あり')).toBe('結果要確認');
  expect(runLabel('done','【保留】3件')).toBe('保留');
  expect(runLabel('done','【失敗】')).toBe('失敗');
  expect(runLabel('done','【成功】')).toBe('成功');
  expect(runLabel('aborted','【成功】')).toBe('失敗');
  expect(runLabel('done','')).toBe('結果なし');
  expect(delayText(10000,0)).toBe('');
  expect(delayText(316*60000,0)).toBe('5時間16分遅れ');
});
