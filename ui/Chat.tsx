import { maxImages, pngPrefix } from '../src/screenshots.ts';
import { screenshot, Screenshots, type Shot } from './Screenshots.tsx';
import { RunReports, type Runs } from './RunReports.tsx';
import { MiniLibrary, Revise } from './MiniApp.tsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';
import type { Line, Operation } from '../src/activity.ts';
import type { Progress } from '../src/dolphin.ts';
import type { Items } from './Inbox.tsx';
import { Jobs, JobCard, Perspectives } from './Jobs.tsx';
import { ModelPicker } from './Settings.tsx';
import { Rules } from './Connections.tsx';
import { activeWork, byPriority, headline } from './work.ts';
import { Approval, ApprovalPicker } from './Approval.tsx';
import { MarkdownText } from './Markdown.tsx';

const api = window.dolphin;
type Bot = Awaited<ReturnType<Bridge['list']>>[number];
const graphemes = new Intl.Segmenter('ja', { granularity: 'grapheme' });
export function Avatar({ bot }: { bot: Bot }) {
  return bot.avatar ? <img className="avatar" src={bot.avatar} alt=""/> :
    <span className="avatar" aria-hidden="true">{graphemes.segment(bot.displayName).containing(0)?.segment}</span>;
}

const clock = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit' });
export function Message({ bot, at, children }: { bot?: Bot; at?: number; children: React.ReactNode }) {
  return <li className={`message ${bot ? 'assistant' : 'user'}`}>
    {bot && <Avatar bot={bot}/>}
    <div className="message-body">
      <div className="message-meta">
        {bot ? <b>{bot.displayName}</b> : <span>あなた</span>}
        {at !== undefined && <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('ja-JP')}>{clock.format(at)}</time>}
      </div>
      <div className="bubble">{children}</div>
    </div>
  </li>;
}

const marks = { ok: '✓ 成功', running: '● 実行中', error: '× エラー', unknown: '結果未確認' };
type OperationSource = { bot: string; source: Parameters<Bridge['operationDetail']>[2] };
function OperationBody({ bot, source, call }: OperationSource & { call: Operation }) {
  const [detail, setDetail] = useState<Awaited<ReturnType<Bridge['operationDetail']>>>();
  const [error, setError] = useState('');
  // Polling rebuilds source objects; only refetch when the actual operation changes.
  const { job, batch } = 'job' in source ? source : { job: undefined, batch: undefined };
  const thread = 'thread' in source ? source.thread : undefined;
  useEffect(() => {
    let stale = false;
    api.operationDetail(bot, call.id, job === undefined ? { thread } : { job, batch })
      .then(value => { if (!stale) setDetail(value); })
      .catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [bot, call.id, job, batch, thread]);
  if (error) return <div role="alert">{error}</div>;
  if (!detail) return <small role="status">読み込み中…</small>;
  return <>
    <small>{call.name === 'bash' && !call.server ? 'コマンド・引数' : '入力'}</small><pre>{detail.input}</pre>
    <small>{call.state === 'error' ? 'エラー出力' : '出力'}</small>
    <pre>{detail.output === undefined ? '結果はまだ記録されていません。' : detail.output || '（出力なし）'}</pre>
  </>;
}
function OperationRow({ call, bot, source, expanded }: OperationSource & { call: Operation; expanded: boolean }) {
  // Even a failed command can contain secrets. Only the user opens its body.
  const [open, setOpen] = useState(false);
  return <details className={`operation ${call.state}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{marks[call.state]}　{call.server && `${call.server} / `}{call.name}{call.ms !== undefined && ` · ${(call.ms / 1000).toFixed(2)} 秒`}</summary>
    {expanded && open && <OperationBody key={call.state} bot={bot} source={source} call={call}/>}
  </details>;
}
function Operations({ calls, bot, source }: OperationSource & { calls: Operation[] }) {
  const failed = calls.some(c => c.state === 'error');
  const current = calls.find(c => c.state === 'running');
  const [open, setOpen] = useState(failed || !!current);
  if (!calls.length) return null;
  return <details className="operations" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{calls.length} 件の操作 · {current ? `${current.name} 実行中` : failed ? 'エラーあり' : calls.at(-1)?.name}</summary>
    {calls.map(call => <OperationRow key={call.id} call={call} bot={bot} source={source} expanded={open}/>)}
  </details>;
}
function BatchTrace({ bot, job, batch }: { bot: string; job: string; batch: number }) {
  const [calls, setCalls] = useState<Operation[]>();
  const [error, setError] = useState('');
  return <details className="trace" onToggle={e => {
    if (!e.currentTarget.open) { setCalls(undefined); return; }
    if (!calls) api.jobTrace(bot, job, batch).then(setCalls).catch(e => setError(String(e)));
  }}><summary>このタスクの操作履歴</summary>
    {calls?.length ? <Operations calls={calls} bot={bot} source={{ job, batch }}/> : <small>{error || (calls ? 'ツール操作なし' : '読み込み中…')}</small>}
  </details>;
}

export function Chat({ bot, reports, restartCard, visible, items, revision, refresh, setActive, activity, setActivity, thread, openThread, bots, showOwner }: {
  bots: Bot[]; showOwner: (id: string) => void;
  thread?: NonNullable<Bot['threads']>[number]; openThread: (key?: string) => void;
  activity: boolean; setActivity: (value: boolean) => void;
  restartCard: React.ReactNode; bot: Bot; reports: Runs; visible: boolean; items: Items; revision: number; refresh: () => void;
  setActive: (id: string, active: boolean) => void;
}) {
  const [draft, edit] = useState('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [pasting, setPasting] = useState(false);
  const draftVersion = useRef(0);
  function paste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    if (target) { setError('画像は通常チャットで送信してください。'); return; }
    if (changing || pasting) { setError('処理中です。もう一度貼り付けてください。'); return; }
    if (shots.length + files.length > maxImages) { setError(`画像は一度に${maxImages}枚までです。`); return; }
    draftVersion.current++;
    setError(''); setPasting(true);
    void (async () => {
      const added: Shot[] = [];
      for (const file of files) added.push(await screenshot(file));
      setShots(old => [...old,...added]);
    })().catch(e => setError(e instanceof Error && e.name === 'Error' ? e.message : '画像を読み込めませんでした。'))
      .finally(() => setPasting(false));
  }
  const [outbox, setOutbox] = useState<Line[]>([]);
  const [showStatus, setShowStatus] = useState(false);
  const [pending, setPending] = useState(0);
  const [progress, setProgress] = useState<Progress>();
  const [feed, setFeed] = useState<Awaited<ReturnType<Bridge['timeline']>>>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [trace, setTrace] = useState<Operation[]>([]);
  const [choice, setChoice] = useState<string[]>([]);
  const [changing, setChanging] = useState(false);
  const [target, setTarget] = useState('');
  const log = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  // Keep the same keyed Message (and its DOM and Worker) when the timeline catches up.
  const [handoff, setHandoff] = useState<{ key: string; prefix: string; existing: Set<string> } | null>(null);
  const [replyKeys, setReplyKeys] = useState(() => new Map<string, string>());
  const [settling, setSettling] = useState(false);
  const partial = progress?.text || (settling ? handoff?.prefix : feed?.partial) || '';
  const saved = handoff && feed?.rows.find(r => r.role === 'assistant' && !handoff.existing.has(r.id) && r.text.startsWith(handoff.prefix));
  useLayoutEffect(() => {
    if (!visible) { setHandoff(null); return; }
    if (saved && handoff && !replyKeys.has(saved.id)) {
      // Preserve the identity of earlier replies on the next send, but bound the map to the timeline.
      const ids = new Set(feed?.rows.map(r => r.id));
      const next = new Map([...replyKeys].filter(([id]) => ids.has(id)));
      next.set(saved.id, handoff.key);
      setReplyKeys(next);
    }
    if (!partial || partial === handoff?.prefix) return;
    setHandoff(handoff && partial.startsWith(handoff.prefix)
      ? { ...handoff, prefix: partial }
      : { key: crypto.randomUUID(), prefix: partial, existing: new Set(feed?.rows.map(r => r.id)) });
  }, [visible, partial, feed, handoff, saved, replyKeys]);
  const [focusWork, setFocusWork] = useState('');
  useEffect(() => {
    if (visible && activity && focusWork) {
      document.getElementById(`work-${focusWork}`)?.scrollIntoView({ block: 'start' });
      setFocusWork('');
    }
  }, [visible, activity, focusWork]);
  const local = (i: Items[number]) => i.bot === bot.id && (i.requestedBy ? !thread : (i.origin ?? bot.home) === (thread?.home ?? bot.home));
  const outgoing = items.filter(i => i.requestedBy === bot.id && i.bot !== bot.id && i.origin === (thread?.home ?? bot.home));
  const allApprovals = items.filter(i => i.bot === bot.id && i.status === 'pending');
  const approvals = allApprovals.filter(local);
  const approval = approvals.find(i => i.approvalTask) ?? approvals[0];
  const jobs = items.filter(i => local(i) && i.conversation && !i.mergedInto).sort(byPriority);
  const job = items.find(i => i.bot === bot.id && i.id === target && activeWork(i)) ?? jobs.find(activeWork);
  const busy = !approval && !feed?.waiting && (pending > 0 || !!feed?.running);
  useEffect(() => {
    if (!busy) { setShowStatus(false); return; }
    // Let the user's bubble paint first. A fast answer needs no placeholder.
    const timer = setTimeout(() => setShowStatus(true), 160);
    return () => clearTimeout(timer);
  }, [busy]);
  const directJob = !!job && target === job.id;
  const top = headline([...jobs, ...outgoing]);
  const owner = bots.find(b => b.id === top?.bot);
  const latest = new Map(feed?.rows.filter(r => r.job).map(r => [r.job, r.id]));
  useEffect(() => {
    if (!visible) { follow.current = true; setSettling(false); if (!pending) setFeed(undefined); return; }
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const next = await api.timeline(bot.id, thread?.key);
        if (stale) return;
        setFeed(next);
        const received = new Set([...next.rows.map(r => r.id), ...(next.pending ?? []).map(r => r.displayKey)]);
        setOutbox(old => old.some(row => received.has(row.id)) ? old.filter(row => !received.has(row.id)) : old);
        setSettling(false);
        if (job && activity && job.status === 'running') {
          const calls = await api.jobTrace(bot.id, job.id);
          if (!stale) setTrace(calls);
        }
        if (!stale && next.waiting && !approval) timer = setTimeout(refresh, 1200);
        else if (!stale && (pending || (next.running && !next.waiting) || job)) timer = setTimeout(read, 1400);
      } catch (e) { if (!stale) { setSettling(false); setError(String(e)); } }
    }
    void read();
    return () => { stale = true; clearTimeout(timer); };
  }, [bot.id, revision, visible, pending, job?.id, job?.batch, job?.status, approval?.id, refresh, activity]);
  useEffect(() => { setTrace([]); }, [job?.id, job?.batch]);
  useEffect(() => { setActive(thread?.key ?? bot.id, busy); }, [busy, bot.id, thread?.key, setActive]);
  useLayoutEffect(() => {
    if (visible && follow.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [visible, feed, progress, pending, trace, showStatus, outbox]);
  if (!visible) return null;
  function showJobs(id = '') { setFocusWork(id); setActivity(true); }
  async function change(id: string, action: 'resume' | 'pause' | 'cancel') {
    setChanging(true); setError('');
    try { await api.controlJob(bot.id, id, action); setChoice([]); setNotice(''); refresh(); }
    catch (e) { setError(String(e)); }
    finally { setChanging(false); }
  }
  const canSend = !changing && !pasting && (!!draft.trim() || shots.length > 0);
  async function send(delivery: 'steer' | 'followUp') {
    const text = draft.trim();
    if (!canSend) return;
    if (target && shots.length) { setError('画像は通常チャットで送信してください。'); return; }
    follow.current = true; setError(''); setNotice(''); setChoice([]);
    if (target && !directJob) {
      setTarget(''); setError('対象のタスクの状態が変わったため、送信していません。宛先を確認してください。'); return;
    }
    if (directJob && job) {
      setChanging(true);
      try {
        await api.guideJob(bot.id, job.id, text); edit(''); setTarget(''); refresh();
        setNotice('タスクへの追加指示を記録しました。実行中の操作は取り消されません。');
      } catch (e) { setError(String(e)); }
      finally { setChanging(false); }
      return;
    }
    // Explicit, standalone commands only. Never let model output or a tool response operate this control.
    const command = /^(?:では|じゃあ|それでは)?[、\s]*(?:タスクを|仕事を|作業を)?(再開|一時停止|キャンセル)(?:して(?:ください)?)?[。！!]?$/u.exec(text)?.[1];
    if (!shots.length && command && jobs.length && !busy) {
      const action = command === '再開' ? 'resume' : command === '一時停止' ? 'pause' : 'cancel';
      const candidates = jobs.filter(i => action === 'resume' ? ['paused','blocked','failed','unverified'].includes(i.status) : ['partial','running','retry','queued'].includes(i.status));
      if (action === 'cancel') { showJobs(); return; }
      if (action === 'resume' && job) { setNotice('すでに実行中または待機中のタスクがあります。「タスク」から対象を選んでください。'); return; }
      if (candidates.length === 1) { edit(''); await change(candidates[0].id, action); return; }
      if (candidates.length && action === 'resume') { setChoice(candidates.map(i => i.id)); edit(''); return; }
      setNotice('対象のタスクを特定できません。チャットの履歴で状態を確認してください。'); return;
    }
    if (text === '/restart' && !shots.length) {
      edit('');
      try { await api.chat(bot.id, text, () => {}, delivery, thread?.key); }
      catch (e) { setError(String(e)); }
      return;
    }
    if (!busy) setHandoff(null);
    const displayId = crypto.randomUUID();
    const local: Line = { id: `chat:${displayId}`, role: 'user', text, at: Date.now(),
      images: shots.map(shot => pngPrefix + shot.data) };
    setOutbox(old => [...old, local]);
    const sentVersion = ++draftVersion.current;
    edit(''); setShots([]); setPending(n => n + 1);
    if (busy) setNotice(delivery === 'steer' ? '現在の応答に追加指示を送信中です。' : '次の応答として順番待ちです。');
    try { await api.chat(bot.id, text, setProgress, delivery, thread?.key, shots.map(s => s.data), displayId); }
    catch (e) {
      setOutbox(old => old.filter(row => row.id !== local.id));
      if (shots.length && draftVersion.current === sentVersion && /画像に対応したモデル|認証が必要|ConversationIdle|is idle/.test(String(e))) {
        setShots(shots);
        edit(current => current || text);
      }
      if (delivery === 'steer' && /ConversationIdle|is idle/.test(String(e))) {
        edit(old => old || text); setError('応答がすでに終了したため、追加指示は送信されませんでした。');
      } else setError(String(e));
    }
    finally {
      // The final timeline read is asynchronous. Do not unmount the preview in the gap.
      setSettling(true); setPending(n => n - 1); setProgress(undefined); setNotice(''); refresh();
    }
  }
  const waiting = progress?.retryAt ?? feed?.retryAt;
  const liveCall = feed?.rows.at(-1)?.calls?.find(c => c.state === 'running');
  const history = [...(feed?.rows ?? []), ...outbox];
  // A completed tool preamble can enter history while the same turn is still generating.
  const rows = (busy && showStatus) || ((busy || settling) && partial && !saved) ? [...history, null] : history;
  const revise = busy || shots.length || pasting || approval || changing || target || draft ? undefined : (text: string) => {
    draftVersion.current++; edit(text);
    requestAnimationFrame(() => { const input = document.querySelector<HTMLTextAreaElement>('#message'); input?.focus(); input?.setSelectionRange(text.length,text.length); });
  };
  return <div className="desk"><div className="thread">
    <Revise.Provider value={revise}>
    <ol className="conversation" ref={log} aria-label="会話履歴" onScroll={e => {
      const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    }}>
      {!rows.length && <li>まずは {bot.displayName} に話しかけてみましょう。</li>}
      {rows.map(m => {
        if (!m) return <Message key={saved ? 'pending' : handoff?.key ?? 'pending'} bot={bot}>
          {partial && !saved && <MarkdownText streaming>{partial}</MarkdownText>}
          {busy && showStatus && <small role="status">{waiting ? `再試行待ち · ${new Date(waiting).toLocaleTimeString()}` : liveCall ? `実行中 · ${liveCall.name}` : progress?.tools.length ? `実行中 · ${progress.tools.join(', ')}` : '応答中…'}</small>}
        </Message>;
        if (m.job) {
          if (items.some(i => i.id === m.job && i.mergedInto)) return null;
          const delegated = outgoing.find(i => i.id === m.job);
          const recipient = bots.find(b => b.id === delegated?.bot);
          if (delegated) return top === delegated || latest.get(m.job) !== m.id ? null : <li className="job-summary" key={delegated.id}>
            <small>担当：{recipient?.displayName}</small>
            <JobCard item={delegated} avatar={recipient && <Avatar bot={recipient}/>} open={() => showOwner(delegated.bot)}/>
          </li>;
          const work = jobs.find(i => i.id === m.job);
          if (work?.parts && work.batch === m.batch && work.result && !activeWork(work)) return <Message key={m.id} bot={bot}>
            <small>{m.text.split('\n')[0]}</small>
            <MarkdownText>{work.result}</MarkdownText>
            <Perspectives item={work}/>
          </Message>;
          if (work && (latest.get(m.job) !== m.id || work === top)) return null;
          if (work) return <li className="job-summary" key={work.id}><JobCard item={work} avatar={<Avatar bot={bot}/>} open={() => showJobs(work.id)}/></li>;
        }
        if (m.calls) return <li key={m.id} className="tools"><Operations calls={m.calls} bot={bot.id} source={{ thread: thread?.key }}/></li>;
        if (m.role === 'event' && !m.job && !/^(?:タスク|仕事)の報告/.test(m.text)) return <li key={m.id} className="event"><p>{m.text}</p></li>;
        return <Message key={replyKeys.get(m.id) ?? (saved === m ? handoff?.key : m.id)} bot={m.role === 'user' ? undefined : bot} at={m.at}>
          {m.role === 'user' ? <>{m.mobile && <small>スマホから送信</small>}{m.images?.map((url,i) => <img key={i} className="sent-shot" src={url} loading="lazy" alt={`送信した画像 ${i+1}`}/>)}
            {m.text && <p>{m.text}</p>}</> : <MarkdownText>{m.text}</MarkdownText>}
          {m.job && m.batch && <BatchTrace bot={bot.id} job={m.job} batch={m.batch}/>}
        </Message>;
      })}
      {feed?.pending?.map(i => <Message key={i.id}><small>{i.mode === 'steer' ? '追加指示 · 反映待ち' : '次の応答待ち'}</small><p>{i.text}</p></Message>)}
      {!!choice.length && <li>どのタスクを再開しますか？（再承認は不要です）
        {jobs.filter(i => choice.includes(i.id)).map(i => <p key={i.id}><button disabled={changing} type="button" onClick={() => void change(i.id, 'resume')}>{new Date(i.at).toLocaleString()} · {i.text.slice(0, 100)} を再開</button></p>)}
      </li>}
    </ol>
    </Revise.Provider>
    {restartCard || <RunReports runs={reports} refresh={refresh}/>}
    {top && <JobCard item={top} avatar={owner && <><Avatar bot={owner}/>{owner.id !== bot.id && `${owner.displayName} · `}</>}
      open={() => top.bot === bot.id ? showJobs(top.id) : showOwner(top.bot)}/>}
    <div role="alert">{error}</div><div className="chat-notice" role="status">{notice}</div>
    {approval && <Approval key={approval.id} item={approval} count={approvals.length} refresh={refresh}
      existing={approval.kind !== 'worker' ? [] : items.filter(i => i.conversation && !i.mergedInto && !['completed', 'cancelled'].includes(i.status) &&
        (i.bot === bot.id || i.requestedBy === bot.id || (approval.delegateTo && (i.bot === approval.delegateTo || i.requestedBy === approval.delegateTo))))}/>}
    <form className="chat" hidden={!!approval} method="post" onSubmit={e => { e.preventDefault(); void send(busy && !directJob ? 'steer' : 'followUp'); }}>
      {target && <button type="button" className="destination" onClick={() => setTarget('')}>宛先：{directJob ? job.text.slice(0, 32) : '状態が変わりました'} · 通常チャットに戻る ×</button>}
      {!!shots.length && <Screenshots shots={shots} remove={id => setShots(old => old.filter(s => s.id !== id))}/>}
      {pasting && <small role="status">画像を準備中…</small>}
      <textarea id="message" name="message" rows={1} required={!shots.length} onPaste={paste} aria-label="メッセージ" aria-keyshortcuts="Control+Enter" placeholder={directJob ? 'このタスクに追加指示…' : 'メッセージを入力…    Ctrl + V で画像を貼り付け'} value={draft} readOnly={changing} onChange={e => { draftVersion.current++; edit(e.target.value); }} onKeyDown={e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
      }}/>
      <div className="compose-tools"><ModelPicker bot={bot.id} inference={bot.inference} current={`${bot.provider}/${bot.modelId}`} locked={busy} refresh={refresh}/>
        {!busy && !directJob && <Revise.Provider value={revise}><MiniLibrary/></Revise.Provider>}
        {!busy && !directJob && <ApprovalPicker key={bot.id} bot={bot.id}/>}
        {job && top === job && !target && !busy && !job.stop && !(job.parts && job.phase === 'running') && <button className="guide-target" disabled={pasting || !!shots.length} type="button" onClick={() => {
          setTarget(job.id); document.getElementById('message')?.focus();
        }}>タスクに指示</button>}
        {busy && !directJob && <>
        <button type="button" className="danger" onClick={() => api.stopChat(bot.id, thread?.key).catch(e => setError(String(e)))}>応答を停止</button>{' '}
        <button type="button" disabled={!canSend} onClick={() => void send('followUp')}>次に送る</button>
      </>}</div>
      <button type="submit" disabled={!canSend}>{directJob ? 'タスクに指示' : busy ? '追加指示 ↑' : '送信 ↑'}</button>
    </form>
    </div>
    {activity && <aside aria-label="タスク" className="activity">
      <div className="activity-head"><b>{bot.displayName}のタスク</b><button type="button" onClick={() => setActivity(false)}>閉じる</button></div>
      {allApprovals.map(i => {
        const source = bot.threads?.find(t => t.home === i.origin);
        return <button key={i.id} type="button" onClick={() => openThread(source?.key)}>{source?.title ?? 'ホーム'}で承認を確認 · {i.text.slice(0, 32)}</button>;
      })}
      {job?.status === 'running' && <Operations key={job.id} calls={trace} bot={bot.id} source={{ job: job.id }}/>}
      {outgoing.map(i => <button type="button" key={i.id} onClick={() => showOwner(i.bot)}>依頼先：{bots.find(b => b.id === i.bot)?.displayName} · {i.text.slice(0, 30)}</button>)}
      <Jobs bot={bot.id} bots={bots} items={items} refresh={refresh} trace={(i, batch) => <BatchTrace bot={bot.id} job={i.id} batch={batch}/>}
        onGuide={id => { if (shots.length || pasting) { setError('先に画像を送信または削除してください。'); return; } setTarget(id); setActivity(false); document.getElementById('message')?.focus(); }}/>
      <details><summary>自動実行</summary><Rules bot={bot.id} revision={revision}/></details>
    </aside>}
  </div>;
}
