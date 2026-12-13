import React, { useEffect, useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';

const api = window.dolphin;
export type Items = Awaited<ReturnType<Bridge['inbox']>>;
const labels: Record<string, string> = {
  pending: '承認待ち', saved: '保存済み', rejected: '却下', queued: '受付済み', placed: '実行中',
  done: '完了', unanswered: '応答なし', aborted: '中断',
};

export function Inbox({ items, runs, refresh, nameFor }: {
  nameFor: (id: string) => string;
  items: Items; runs: Awaited<ReturnType<Bridge['runs']>>; refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function decide(id: string, approve: boolean) {
    setError(''); setBusy(true);
    try { await api.decide(id, approve); refresh(); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  const pending = items.filter(i => i.status === 'pending');
  const history = [
    ...items.filter(i => i.status !== 'pending').map(i => ({ key: i.id, at: i.at, status: i.status,
      title: `${nameFor(i.bot)} · ${i.kind === 'memory' ? '長期記憶' : 'Worker'}`, text: i.text, result: i.result })),
    ...runs.map(r => ({ key: String(r.submission), at: r.at, status: r.status ?? '', title: `${nameFor(r.bot)} · ${r.rule}`,
      text: '', result: r.text ?? String(r.reason ?? '') })),
  ].sort((a, b) => b.at - a.at);
  return <section className="panel">
    <h2>承認待ち · {pending.length}</h2>
    <div role="alert">{error}</div>
    <ul>{pending.map(i => <li key={i.id}>
      <b>{nameFor(i.bot)} · {i.kind === 'memory' ? '長期記憶への追加' : 'バックグラウンド作業'}</b>
      <p>{i.text}</p>
      <small>{i.kind === 'memory' ? '保存後は今後の会話でモデルに送信されます。' : '独立した会話で、この Bot に許可した MCP ツールを利用できます。'}</small>
      <button type="button" disabled={busy} onClick={() => decide(i.id, true)}>{i.kind === 'memory' ? '記憶に保存' : '作業を開始'}</button>{' '}
      <button type="button" className="danger" disabled={busy} onClick={() => decide(i.id, false)}>却下</button>
    </li>)}</ul>
    <h2>作業と自動実行</h2>
    {!history.length && <p>まだ履歴はありません。</p>}
    <ul>{history.map(i => <li key={i.key}><b>{i.title}</b>
      <small>{new Date(i.at).toLocaleString()} · {labels[i.status] ?? i.status}</small>
      {i.text && <p>{i.text}</p>}{i.result && <p>{i.result}</p>}
    </li>)}</ul>
  </section>;
}

export function Startup() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.startup().then(setEnabled).catch(e => setError(String(e))); }, []);
  return <section className="panel">
    <h2>Windows 起動時</h2>
    <p>ログイン時に Dolphin をトレイで起動し、予約と監視を再開します。</p>
    {enabled === null ? <p>Windows のインストール版で変更できます。</p> : <>
      <input type="checkbox" id="startup" checked={enabled} onChange={e => {
        setError(''); api.startup(e.target.checked).then(setEnabled).catch(error => setError(String(error)));
      }}/><label htmlFor="startup">ログイン時に自動起動</label>
    </>}
    <div role="alert">{error}</div>
  </section>;
}
