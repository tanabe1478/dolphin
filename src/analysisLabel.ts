import type { Engine } from './analysisRouting.ts';
import type { Item } from './jobs.ts';
import type { Part } from './analysis.ts';

export const partLabels = { done: '報告済み', blocked: '保留', failed: '失敗', unverified: '要確認' };
const modelName = (e: Engine) => `${e.provider}/${e.modelId} · ${e.effort ?? '既定'}`;
export function partLabel(p: Part) {
  const source = p.source;
  const specialist = p.expert ? `専門Bot「${p.expert.name}」 · ${p.expert.brief} · ` : '';
  return specialist + (p.file ? `[${p.file}] ` : '') + p.focus + (p.engine ? ` · ${modelName(p.engine)}` : '') + (source ? ` · ${source.type}: ${source.target} ${source.argsJson ?? ''}` : '');
}
export function panelNotice(item: Item) {
  const parts = item.parts!;
  const coordinator = item.coordinator;
  const cheaper = coordinator?.economy && parts.some(p => p.engine?.modelId !== coordinator.modelId);
  return [
    `${parts.length} 担当で分担し、結果を1つにまとめます。`,
    parts[0]?.file && 'ファイル別に実装案を作成し、別の担当が静的レビューします。ファイル保存やコード実行はしません。',
    '各担当には共通の依頼文・追加指示と自分の観点を渡します。',
    parts.some(p=>p.source) && '承認後に表示した資料を読み取り、該当の担当に渡します。',
    '長期記憶や操作ツールは渡しません。',
    coordinator?.specialists && (parts.some(p=>p.expert) ? '表示した専門Botの分担用の役割・モデルを使用します。指定のない担当は依頼元のBotが受け持ちます。' : '一致する専門Botがないため依頼元のBotだけで分担します。'),
    coordinator?.economy && (cheaper ? '節約優先：担当には単価の低いモデルを選びました。総額の保証はありません。' : '節約優先：条件に合う候補がないためモデルは変更しません。'),
    coordinator && `${item.review?'レビュー・':''}統合：${modelName(coordinator)}。`,
    `追加のモデル利用：最大 ${parts.length + (item.review ? 2 : 1)} 担当分（再開・通信再試行を除く）。`,
  ].filter(Boolean).join(' ');
}
export function panelProgress(item: Item) {
  const parts = item.parts!;
  if (item.submission && item.phase === 'running') return '結果を統合中';
  if (item.review?.submission && !item.review.state && item.phase === 'running') return '独立レビュー中';
  const received = parts.filter(p => p.state === 'done').length;
  return `分担分析 · 報告 ${received} / ${parts.length}` + (item.panelTokens ? ` · ${item.panelTokens.toLocaleString('ja-JP')} トークン（報告値）` : '');
}
