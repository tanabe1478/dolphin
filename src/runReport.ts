// A completed model turn is not evidence that the requested business operation succeeded.
export function runLabel(status?: string, text?: string) {
  if (status === 'placed' || status === 'queued') return '実行中';
  if (status !== 'done') return status ? '失敗' : '状態不明';
  if (!text?.trim()) return '結果なし';
  return /^【(成功|保留|失敗)】/.exec(text.trim())?.[1] ?? '結果要確認';
}
export function delayText(at: number, due?: number) {
  if (due === undefined || at - due < 60000) return '';
  const minutes = Math.floor((at-due)/60000);
  return minutes < 60 ? `${minutes}分遅れ` : `${Math.floor(minutes/60)}時間${minutes%60}分遅れ`;
}
