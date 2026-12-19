import type { Items } from './Inbox.tsx';

export type Work = Items[number];
export const groups = ['判断が必要', '作業中', '外部待ち', '待機中', '一時停止', '終了'] as const;
export function group(i: Work) {
  if (i.stop) return '待機中';
  switch (i.status) {
    case 'blocked': return i.waitReason === 'external' || i.waitReason === 'connection' ? '外部待ち' : '判断が必要';
    case 'pending': case 'failed': case 'unverified': return '判断が必要';
    case 'running': return '作業中';
    case 'queued': case 'partial': case 'retry': return '待機中';
    case 'paused': return '一時停止';
    default: return '終了';
  }
}
export function byPriority(a: Work, b: Work) {
  return groups.indexOf(group(a)) - groups.indexOf(group(b)) || (b.updated ?? b.at) - (a.updated ?? a.at);
}
export function headline(jobs: Items) {
  // Keep legacy, unverified reports visible in Activity without hiding a new live job.
  const open = jobs.filter(i => i.conversation && group(i) !== '終了').sort(byPriority);
  return open.find(i => i.status !== 'unverified') ?? open[0];
}
export const needsHelp = (i: Work) => group(i) === '判断が必要';
export const activeWork = (i: Work) => ['作業中', '待機中'].includes(group(i));
export const verified = (i: Work) => i.receipts?.filter(r => r.done).length ?? 0;
export const tally = (i: Work) => `${verified(i)}${i.total ? ` / ${i.total}` : ''} 件`;
export const reason = (i: Work) => i.receipts?.find(r => r.decision === 'question')?.note ||
  i.receipts?.find(r => !r.done && !r.decision)?.note || i.note || i.result || '実行結果を確認してください。';
