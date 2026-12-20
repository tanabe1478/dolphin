import type { Item } from './jobs.ts';
import type { Part } from './analysis.ts';

export const partLabels = { done: '報告済み', blocked: '保留', failed: '失敗', unverified: '要確認' };
export function partLabel(p: Part) {
  const source = p.source;
  return p.focus + (source ? ` · ${source.type}: ${source.target} ${source.argsJson ?? ''}` : '');
}
export const panelNotice = (parts: Part[]) => `一時的なサブエージェント ${parts.length} 人で分担し、結果を1つにまとめます。各担当には共通の依頼文・追加指示と自分の観点を渡します。${parts.some(p=>p.source)?'承認後に表示した資料を読み取り、該当の担当に渡します。':''}長期記憶や操作ツールは渡しません。分析と統合で追加のモデル利用が発生します。`;
export function panelProgress(item: Item) {
  const parts = item.parts!;
  if (item.submission && item.phase === 'running') return '結果を統合中';
  const received = parts.filter(p => p.state === 'done').length;
  return `分担分析 · 報告 ${received} / ${parts.length}`;
}
