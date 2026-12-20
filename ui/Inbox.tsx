import { ShareChat } from './ShareChat.tsx';
import { MobileSettings } from './MobileSettings.tsx';
import { RunReports, runName, runTime } from './RunReports.tsx';
import React, { useEffect, useState } from 'react';
import { needsHelp, reason, tally, verified } from './work.ts';
import { Team } from './Team.tsx';
import type { Specialist } from '../src/team.ts';
import { jobLabel, jobLabels } from './Jobs.tsx';
import type { Bridge } from '../desktop/preload.cts';

const api = window.dolphin;
export type Items = Awaited<ReturnType<Bridge['inbox']>>;
const labels: Record<string, string> = {
  pending: '承認待ち', saved: '保存済み', rejected: '却下', queued: '受付済み', placed: '実行中',
  ...jobLabels, done: '実行終了', unanswered: '応答なし', aborted: '中断',
};

export function Inbox({ items, runs, nameFor, open, bots, refresh }: {
  bots: Specialist[]; refresh: () => void;
  open: (item: Items[number]) => void; nameFor: (id: string) => string;
  items: Items; runs: Awaited<ReturnType<Bridge['runs']>>;
}) {
  const pending = items.filter(i => i.status === 'pending');
  const decisions = items.filter(i => i.conversation && needsHelp(i));
  const history = [
    ...items.filter(i => i.status !== 'pending' && !i.mergedInto).map(i => ({ key: i.id, at: i.at, status: i.status, item: i,
      title: `${i.requestedBy ? nameFor(i.requestedBy) + ' → ' : ''}${nameFor(i.bot)} · ${i.teamId ? 'チーム調査' : i.kind === 'memory' ? '長期記憶' : 'Worker'}`, text: i.text, result: i.result })),
    ...runs.filter(r => !r.unread).map(r => ({ key: String(r.submission), at: r.at, status: r.label, timing: runTime(r), title: `${nameFor(r.bot)} · ${runName(r.rule)}`,
      text: '', result: r.text ?? String(r.reason ?? '') })),
  ].sort((a, b) => b.at - a.at);
  return <section className="panel inbox">
    <RunReports runs={runs.filter(r => r.unread)} refresh={refresh} nameFor={nameFor}/>
    <Team items={items} bots={bots} open={open} refresh={refresh}/>
    {!!decisions.length && <h2>判断が必要</h2>}
    {decisions.map(i => <div className="decision" key={i.id}>
      <div><span className="badge">{jobLabel(i)}</span> <strong>{nameFor(i.bot)} · {i.text}</strong>
        <p>{reason(i)} · {tally(i)}</p></div>
      <button type="button" aria-label={`${nameFor(i.bot)} · 判断が必要 · ${tally(i)}を確認する`} onClick={() => open(i)}>確認する</button>
    </div>)}
    <h2>承認待ち · {pending.length}</h2>
    {!pending.length && <p>承認待ちはありません。</p>}
    <ul>{[...Map.groupBy(pending, i => i.bot)].map(([id, group]) => <li key={id}>
      <b>{nameFor(id)} · 承認待ち {group.length} 件を確認</b>
      <button className="secondary" type="button" aria-label={`${nameFor(id)} · 承認待ち ${group.length} 件を確認 · 開く`} onClick={() => open(group[0])}>開く</button>
    </li>)}</ul>
    <h2>作業と自動実行</h2>
    {!history.length && <p>まだ履歴はありません。</p>}
    <ul className="history">{history.map(i => <li key={i.key} data-state={i.status}>
      <span className="badge">{'item' in i && i.status === 'blocked' ? jobLabel(i.item) : labels[i.status] ?? i.status}</span><strong>{i.title}</strong>
      <small>{'timing' in i ? i.timing : new Date(i.at).toLocaleString()}{i.text && ` · ${i.text}`}</small>
      {'item' in i && !!i.item.total && <><progress aria-label="確認済みの件数" max={i.item.total} value={verified(i.item)}/>
        <small>確認済み {tally(i.item)}</small></>}
      {i.result && <p>{i.result}</p>}
    </li>)}</ul>
    <small>履歴は新しい順に表示 · 承認待ちは Bot ごとにまとめられます</small>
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
  return <section className="panel startup">
    <h2>Windows 起動時</h2>
    <p>ログイン時に Dolphin をトレイで起動し、予約と監視を再開します。</p>
    {state === 'unsupported' ? <p>Windows の配布版で変更できます。</p> : state && <>
      <div className="startup-row" data-state={state}>
        <input type="checkbox" id="startup" checked={state === 'on'} disabled={busy} aria-describedby="startup-status"
          onChange={e => void change(e.target.checked)}/>
        <label htmlFor="startup">ログイン時に自動起動</label>
        <small id="startup-status" role="status">{busy ? '保存中…' : state === 'otherVersion'
        ? '別の場所の Dolphin が登録されています。チェックを入れると、この版に切り替わります。'
        : state === 'disabled' ? 'Windows 側で無効になっています。チェックを入れると再度有効になります。'
        : state === 'on' ? 'この版の自動起動は有効です。' : '自動起動はオフです。'}</small>
      </div>
      {(state === 'otherVersion' || state === 'disabled') && <button disabled={busy} onClick={() => void change(false)}>自動起動の登録を解除</button>}
    </>}
    <div role="alert">{error}</div>
    <aside>ウィンドウを閉じてもトレイで実行を続けます。終了するにはトレイの Dolphin メニューから「終了」を選んでください。</aside>
    <ShareChat/>
    <MobileSettings/>
  </section>;
}
