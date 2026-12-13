import React, { useEffect, useState } from 'react';
import { needsHelp, reason, tally } from './work.ts';
import { jobLabels } from './Jobs.tsx';
import type { Bridge } from '../desktop/preload.cts';

const api = window.dolphin;
export type Items = Awaited<ReturnType<Bridge['inbox']>>;
const labels: Record<string, string> = {
  pending: '承認待ち', saved: '保存済み', rejected: '却下', queued: '受付済み', placed: '実行中',
  ...jobLabels, done: '実行終了', unanswered: '応答なし', aborted: '中断',
};

export function Inbox({ items, runs, nameFor, open }: {
  open: (item: Items[number]) => void; nameFor: (id: string) => string;
  items: Items; runs: Awaited<ReturnType<Bridge['runs']>>;
}) {
  const pending = items.filter(i => i.status === 'pending');
  const history = [
    ...items.filter(i => i.status !== 'pending' && !i.mergedInto).map(i => ({ key: i.id, at: i.at, status: i.status,
      title: `${nameFor(i.bot)} · ${i.kind === 'memory' ? '長期記憶' : 'Worker'}`, text: i.text, result: i.result })),
    ...runs.map(r => ({ key: String(r.submission), at: r.at, status: r.status ?? '', title: `${nameFor(r.bot)} · ${r.rule}`,
      text: '', result: r.text ?? String(r.reason ?? '') })),
  ].sort((a, b) => b.at - a.at);
  return <section className="panel">
    {items.filter(i => i.conversation && needsHelp(i)).map(i => <div key={i.id}>
      <button type="button" onClick={() => open(i)}>{nameFor(i.bot)} · 判断が必要 · {tally(i)}</button>
      <p>{reason(i)}</p>
    </div>)}
    <h2>承認待ち · {pending.length}</h2>
    {!pending.length && <p>承認待ちはありません。</p>}
    <ul>{[...Map.groupBy(pending, i => i.bot)].map(([id, group]) => <li key={id}>
      <button type="button" onClick={() => open(group[0])}>{nameFor(id)} · 承認待ち {group.length} 件を確認</button>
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
  const [state, setState] = useState<Awaited<ReturnType<typeof api.startup>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api.startup().then(setState).catch(e => setError(String(e))); }, []);
  async function change(enabled: boolean) {
    setBusy(true); setError('');
    try { setState(await api.startup(enabled)); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <h2>Windows 起動時</h2>
    <p>ログイン時に Dolphin をトレイで起動し、予約と監視を再開します。</p>
    {state === 'unsupported' ? <p>Windows の配布版で変更できます。</p> : state && <>
      <input type="checkbox" id="startup" checked={state === 'on'} disabled={busy}
        onChange={e => void change(e.target.checked)}/><label htmlFor="startup">ログイン時に自動起動</label>
      <p role="status">{busy ? '保存中…' : state === 'otherVersion'
        ? '別の場所の Dolphin が登録されています。チェックを入れると、この版に切り替わります。'
        : state === 'disabled' ? 'Windows 側で無効になっています。チェックを入れると再度有効になります。'
        : state === 'on' ? 'この版の自動起動は有効です。' : '自動起動はオフです。'}</p>
      {(state === 'otherVersion' || state === 'disabled') && <button disabled={busy} onClick={() => void change(false)}>自動起動の登録を解除</button>}
    </>}
    <div role="alert">{error}</div>
  </section>;
}
