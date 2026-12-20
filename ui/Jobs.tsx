import { partLabel, panelProgress, partLabels } from '../src/analysisLabel.ts';
import React, { useState } from 'react';
import { byPriority, group, needsHelp, reason, tally, verified, type Work } from './work.ts';
import type { Items } from './Inbox.tsx';

const api = window.dolphin;
export const jobLabels: Record<string, string> = {
  running: '実行中', completed: '完了', partial: '一部完了・続行予定', paused: '一時停止',
  cancelled: 'キャンセル済み', failed: '失敗', blocked: '保留・要確認', retry: '再試行待ち',
  unverified: '終了・成果未確認', queued: '順番待ち',
};
const waits = { decision: '回答待ち', permission: '承認待ち', connection: '接続待ち・手動再開', external: '外部待ち・手動再開', auth: '再ログインが必要', uncertain: '外部操作の照合が必要' };
export const jobLabel = (item: Work) => item.stop ? '停止処理中' : item.status === 'blocked' && item.waitReason ? waits[item.waitReason] : jobLabels[item.status] ?? item.status;
const time = (at: number) => new Date(at).toLocaleString();

export function Perspectives({ item }: { item: Work }) {
  if (!item.parts) return null;
  return <details className="perspectives">
    <summary>{panelProgress(item)} · 内訳</summary>
    {[...item.parts, ...(item.review ? [item.review] : [])].map((p,index) => <div key={index}>
      <b>{partLabel(p)}</b> · {p.state ? partLabels[p.state] : p.submission && item.status === 'running' ? '処理中' : '待機中'}
      {p.result && (p.file ? <pre><code>{p.result}</code></pre> : <p>{p.result}</p>)}
    </div>)}
  </details>;
}

export function JobCard({ item, open, avatar }: { item: Work; open: () => void; avatar?: React.ReactNode }) {
  const held = needsHelp(item);
  return <div className={`work-card${held ? ' attention' : ''}`}>
    <span className="work-title">{avatar}{item.text}</span>
    <span role="status">{jobLabel(item)} · {item.parts ? panelProgress(item) : `${tally(item)}確認済み`}</span>
    {item.total && <progress aria-label="確認済みの件数" max={item.total} value={verified(item)}/>}
    <span className="work-note">{held ? reason(item) : item.status === 'completed' ? item.result : item.parts ? item.parts.map(p => p.focus).join('・') : item.note || `最終更新 ${time(item.updated ?? item.at)}`}</span>
    <button type="button" aria-label={`${held ? '確認する' : '詳細'}：${item.text.slice(0, 64)}`} onClick={open}>{held ? '確認する' : '詳細'} →</button>
  </div>;
}

export function Jobs({ bot, bots, items, refresh, trace, onGuide }: { bot: string; bots: { id: string; displayName: string }[]; items: Items; refresh: () => void;
  trace: (item: Work, batch: number) => React.ReactNode; onGuide: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const jobs = items.filter(i => i.bot === bot && i.kind === 'worker' && i.conversation && !i.mergedInto).sort(byPriority);
  const running = jobs.some(i => ['running', 'partial', 'queued', 'retry'].includes(i.status));
  async function control(id: string, action: 'pause' | 'resume' | 'cancel', decision?: Parameters<typeof api.controlJob>[3]) {
    setBusy(true); setError(''); setMessage('');
    try {
      await api.controlJob(bot, id, action, decision);
      setMessage(action === 'cancel' ? 'キャンセルしました。' : action === 'pause' ? '一時停止しました。' : '再開を受け付けました。');
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); refresh(); }
  }
  async function transfer(item: Work, target: string) {
    setBusy(true); setError(''); setMessage('');
    try {
      await api.handoff(bot, item.id, target, item.batch ?? 0);
      setMessage(`${bots.find(b => b.id === target)?.displayName} に引き継ぎました。`);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); refresh(); }
  }
  return <section className="panel jobs">
    <small>停止しても実行済みの外部変更は戻りません。再開前に結果を確認してください。</small>
    <div role="alert">{error}</div><div role="status">{message}</div>
    {!jobs.length && <p>まだタスクはありません。</p>}
    {[...Map.groupBy(jobs, group)].map(([section, entries]) => <section key={section}><h3>{section} · {entries.length}</h3>
    <ul>{entries.map(i => {
      const count = verified(i);
      const resumable = ['paused', 'blocked', 'failed', 'unverified'].includes(i.status);
      const ended = ['cancelled', 'completed'].includes(i.status);
      const question = i.receipts?.find(r => r.decision === 'question');
      const deferred = i.receipts?.filter(r => r.decision === 'deferred') ?? [];
      const batch = i.batch ?? 0;
      return <li key={i.id} id={`work-${i.id}`}>
        {i.requestedBy && <small>依頼元：{bots.find(b => b.id === i.requestedBy)?.displayName}</small>}
        {needsHelp(i) && <p className="attention">{reason(i)}</p>}
        <b>{jobLabel(i)}</b>{i.parts ? ' · 分担分析' : i.research && ' · 読み取り専用の調査'} · {time(i.at)} · 第 {i.batch ?? (i.submission ? 1 : 0)} 回
        <details><summary>{i.text.slice(0, 64)}{i.text.length > 64 && '…'}</summary><p>{i.text}</p></details>
        {i.total && <progress aria-label="確認済みの件数" max={i.total} value={count}/>}
        {i.parts ? <Perspectives item={i}/> : <small>確認済み {count}{i.total ? ` / ${i.total}` : ''} 件 {i.due && ` · 次回予定 ${time(i.due)}`}</small>}
        <small>更新 {time(i.updated ?? i.at)}</small>
        {i.note && i.note !== i.result && !needsHelp(i) && <p>{i.note}</p>}
        {i.parts && resumable && <p>再開時は全担当が再分析します。追加のモデル利用が発生します。</p>}
        {i.parts && i.phase === 'running' && <small>指示を追加するには一時停止し、再開時に入力してください。</small>}
        {!resumable && !ended && !i.stop && !(i.parts && i.phase === 'running') && <button type="button" onClick={() => onGuide(i.id)}>このタスクに追加指示</button>}
        {i.result && (!needsHelp(i) || i.result !== reason(i)) && <p>{i.status === 'running' && '前回の報告：'}{i.result}</p>}
        {!!i.receipts?.length && <details><summary>項目別の進捗</summary>{i.receipts.map(r => <p key={r.key}>{r.done ? '確認済み' : r.decision === 'deferred' ? '保留中' : '途中'} · {r.key} ｜ {r.note}</p>)}</details>}
        {!!i.log?.length && <details><summary>実行履歴 · {i.log.length} 件</summary>{i.log.map(l => <div key={l.batch}><p>{time(l.at)} · {jobLabels[l.phase]}<br/>{l.note}</p>{l.conversation && trace(i, l.batch)}</div>)}</details>}
        {i.mergedCount && <details><summary>統合した旧履歴 · {i.mergedCount} 件（再開不可）</summary>
          {items.filter(old => old.mergedInto === i.id).map(old => <details key={old.id}><summary>{time(old.at)} · {old.text.slice(0, 50)}</summary>
            {old.log?.map(l => <p key={l.batch}>{time(l.at)} · {l.note}</p>)}
          </details>)}
        </details>}
        {i.status === 'blocked' && i.waitReason === 'connection' && <p>接続が復旧したら、直前の処理結果を照合して再開してください。</p>}
        {i.status === 'blocked' && i.waitReason === 'permission' && <p>必要な許可を確認してください。再開しても権限は変わりません。</p>}
        {resumable && running && <small>別のタスクが実行中・待機中のため再開できません。</small>}
        {resumable && !running && !i.stop && <form key={batch} onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const answer = String(values.get('answer')).trim();
          void control(i.id, 'resume', answer ? { batch, answer, releaseKey: String(values.get('release') || '') || undefined } : undefined);
        }}>
          {!question && deferred.length > 0 && <label>保留中の項目<select name="release"><option value="">保留を維持</option>
            {deferred.map(r => <option key={r.key} value={r.key}>{r.key} を再開 · {r.note}</option>)}
          </select></label>}
          <label>{question ? '回答・追加指示' : '再開時の追加指示（任意）'}<textarea name="answer" required={!!question || !!deferred.length} rows={2} maxLength={2000}/></label>
          <button disabled={busy} type="submit">{question || deferred.length ? '回答して再開' : '照合して再開'}</button>
          {question && i.status === 'blocked' && <button disabled={busy} type="button" onClick={() => void control(i.id, 'resume', {
            batch, deferKey: question.key, answer: '今回の判断対象は保留し、独立した残りの項目だけ続行してください。',
          })}>この項目を保留して残りを続行</button>}
        </form>}
        {!!i.guidance?.length && <details><summary>回答・追加指示の履歴</summary>{i.guidance.map((g, n) => <p key={n}>{g}</p>)}</details>}
        {!ended && !i.stop && <div className="job-actions">
          {!resumable && <button type="button" disabled={busy} onClick={() => void control(i.id, 'pause')}>一時停止</button>}
          {!i.parts && bots.length > 1 && ['paused', 'blocked'].includes(i.status) && !i.receipts?.some(r => !r.done) && i.waitReason !== 'uncertain' && !(i.pendingCall ?? i.called) && <details><summary>別の Bot に引き継ぐ</summary>
            <form onSubmit={e => { e.preventDefault(); void transfer(i, String(new FormData(e.currentTarget).get('recipient'))); }}>
              <small>依頼内容・進捗・過去の報告・追加指示を引き継ぎます。元の担当は実行せず、選んだ Bot のモデル・記憶・MCP 権限で続行します。未照合の項目がある場合は移せません。</small>
              <label>引き継ぎ先<select name="recipient" required defaultValue=""><option value="" disabled>担当を選択</option>
                {bots.filter(b => b.id !== bot).map(b => <option key={b.id} value={b.id}>{b.displayName}</option>)}
              </select></label>
              <button type="submit" disabled={busy}>引き継いで再開</button>
            </form>
          </details>}
          <details><summary>キャンセル</summary><p>このタスクは再開できなくなります。定期実行の設定は変わりません。</p>
            <button type="button" className="danger" disabled={busy} onClick={() => void control(i.id, 'cancel')}>タスクをキャンセルする</button>
          </details>
        </div>}
      </li>;
    })}</ul></section>)}
  </section>;
}
