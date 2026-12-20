import type { Offer } from '../desktop/restart.ts';
import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Bridge } from '../desktop/preload.cts';
import { GroupChat, NewGroup } from './Groups.tsx';
import { Avatar, Chat } from './Chat.tsx';
import { Inbox, Startup, type Items } from './Inbox.tsx';
import { headline, group, needsHelp, tally } from './work.ts';
import { BotSettings, ModelOptions } from './Settings.tsx';
import { Connections, Rules } from './Connections.tsx';
import './style.css';

declare global { interface Window { dolphin: Bridge } }
const api = window.dolphin;
type Data<K extends keyof Bridge> = Awaited<ReturnType<Bridge[K]>>;

function App() {
  const [rooms, setRooms] = useState<Data<'groups'>>([]);
  const [bots, setBots] = useState<Data<'list'>>([]);
  const [models, setModels] = useState<string[]>([]);
  const [offer, setOffer] = useState<Offer>();
  const [closing, setClosing] = useState(false);
  useEffect(() => api.onRestartOffer(setOffer), []);
  useEffect(() => {
    if (!offer) return;
    const timer = setTimeout(() => setOffer(undefined), 300000);
    return () => clearTimeout(timer);
  }, [offer]);
  async function decideRestart(approve: boolean) {
    if (!offer) return;
    setOffer(undefined);
    try {
      if (await api.decideRestart(offer.key, approve)) setClosing(true);
      else if (approve) setError('確認期限が切れました。再度依頼してください。');
    } catch { setError('再起動の確認に失敗しました。'); }
  }
  const [view, setView] = useState('');
  const [revision, update] = useState(0);
  const refresh = useCallback(() => update(n => n + 1), []);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [creating, setCreating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picture, setPicture] = useState<Data<'chooseDraftAvatar'>>();
  const [threads, setThreads] = useState<Record<string, string | undefined>>({});
  const [naming, setNaming] = useState(false);
  const [activity, setActivity] = useState(false);
  const [panel, setPanel] = useState('チャット');
  const [items, setItems] = useState<Items>([]);
  const [runs, setRuns] = useState<Data<'runs'>>([]);
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const setActive = useCallback((id: string, value: boolean) => setRunning(old => old[id] === value ? old : { ...old, [id]: value }), []);
  const bot = bots.find(b => b.id === view);
  const selected = bot?.threads?.find(t => t.key === threads[bot.id]);
  function openThread(id: string, key?: string) {
    setThreads(previous => ({ ...previous, [id]: key }));
    setPanel('チャット'); setActivity(false); select(id);
  }
  async function addThread(id: string, form: HTMLFormElement) {
    setNaming(true); setError('');
    try {
      const key = await api.createThread(id, String(new FormData(form).get('title')));
      const list = await api.list();
      setBots(list);
      if (form.isConnected) { openThread(id, key); form.reset(); (form.parentElement as HTMLDetailsElement).open = false; }
    } catch (e) { setError(String(e)); }
    finally { setNaming(false); }
  }
  const counts = new Map<string, number>();
  for (const i of items) if (i.status === 'pending') counts.set(i.bot, (counts.get(i.bot) ?? 0) + 1);
  function select(id: string) {
    if (id !== view) { setActivity(false); setPicture(undefined); setPanel('チャット'); setError(''); setView(id); }
  }
  useEffect(() => {
    if (view !== ':new' && panel !== '設定') return;
    let stale = false;
    setModels([]);
    api.models().then(list => { if (!stale) setModels(list); }).catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [view, panel]);
  useEffect(() => {
    return api.onTick(message => { setWarning(message); refresh(); });
  }, [refresh]);
  useEffect(() => {
    let stale = false;
    async function load() {
      const [list, inbox, groups] = await Promise.all([api.list(), api.inbox(), api.groups()]);
      if (stale) return;
      setBots(list); setItems(inbox); setRooms(groups);
      if (!view) setView(list[0]?.id ?? ':new');
      const history = await api.runs(view === ':inbox' ? 'all' : 'unread');
      if (!stale) setRuns(history);
    }
    load().catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [view, revision, panel]);
  useEffect(() => api.onOpenInbox(() => {
    setActivity(false); setPanel('チャット'); setView(':inbox'); refresh();
  }), [refresh]);
  const unread = runs.filter(r => r.unread);
  const elsewhere=items.filter(i=>i.status==='pending'&&(i.bot!==bot?.id||(i.origin??bot?.home)!==(selected?.home??bot?.home)));
  const nextApproval=elsewhere[0];
  const source=bots.find(b=>b.id===nextApproval?.bot);
  const sourceThread=source?.threads?.find(t=>t.home===nextApproval?.origin);
  const attention = items.filter(i => i.bot === view && needsHelp(i)).length;
  const working = items.some(i => i.status === 'running');
  useEffect(() => {
    if (!working) return;
    let stale = false;
    const timer = setInterval(() => void api.inbox().then(next => { if (!stale) setItems(next); }).catch(() => {}), 4000);
    return () => { stale = true; clearInterval(timer); };
  }, [working, revision]);
  const nameFor = (id: string) => bots.find(b => b.id === id)?.displayName ?? id;
  const title = bot?.displayName ?? rooms.find(r => `:room:${r.id}` === view)?.title ?? (view === ':group' ? '新しいグループ' : view.startsWith(':room:') ? 'グループ' : view === ':inbox' ? 'Inbox' : view === ':app' ? 'アプリ設定' : 'Bot を作成');
  useEffect(() => { document.title = `${title} · Dolphin`; }, [title]);
  async function choosePicture() {
    setPicking(true); setError('');
    try {
      const selected = await api.chooseDraftAvatar();
      if (selected) setPicture(selected);
    } catch (e) { setError(String(e)); }
    finally { setPicking(false); }
  }
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || picking || !models.length) return;
    setError(''); setCreating(true);
    try {
      const data = new FormData(event.currentTarget);
      const id = await api.create(String(data.get('displayName')), String(data.get('model')), String(data.get('purpose')), picture?.token);
      select(id); refresh();
    } catch (e) { setError(String(e)); }
    finally { setCreating(false); }
  }
  const nav = (id: string, label: React.ReactNode, compact?: string) => <button type="button" aria-label={compact && typeof label === 'string' ? label : undefined} data-compact={compact} disabled={creating} aria-current={id === view ? 'page' : undefined} onClick={() => select(id)}>{label}</button>;
  return <>
    <div className="window-titlebar" aria-hidden="true"><span>Dolphin</span></div>
    <nav aria-label="ワークスペース">
      <strong><img className="brand-mark" src={new URL('../assets/dolphin-icon.svg', import.meta.url).href} alt=""/><span className="brand-name">Dolphin</span></strong>
      <button type="button" disabled={creating} aria-current={view === ':inbox' ? 'page' : undefined}
        aria-label={'Inbox' + (counts.size ? ` · 承認待ち ${items.filter(i => i.status === 'pending').length}` : '') + (unread.length ? ` · 未確認 ${unread.length}` : '')}
        data-compact={unread.length ? `Inbox (${unread.length})` : 'Inbox'} onClick={() => select(':inbox')}>
        Inbox{counts.size ? ` · 承認待ち ${items.filter(i => i.status === 'pending').length}` : ''}
        {!!unread.length && <span className="run-count">未確認 {unread.length}</span>}
      </button>
      {bot&&panel==='チャット'&&source&&<button type="button" className="approval-link" onClick={()=>openThread(source.id,sourceThread?.key)}>
        承認待ち {elsewhere.length} 件 · {source.displayName} / {sourceThread?.title??'ホーム'} を開く →
      </button>}
      <div className="cap">BOTS</div>
      <ul>{bots.map(b => {
        const work = items.filter(i => i.bot === b.id && i.conversation && group(i) !== '終了');
        const job = headline(work);
        return <li key={b.id} className={counts.has(b.id) || (job && needsHelp(job)) ? 'attention' : undefined}>{nav(b.id, <span className="bot-row" title={b.displayName}><Avatar bot={b}/><span>{b.displayName}
          {job && <small className={needsHelp(job) ? 'attention' : ''}>{needsHelp(job) ? '◆' : '●'} {group(job)} · {tally(job)}{work.length > 1 && ` ほか${work.length - 1}件`}</small>}
          {(running[b.id] || b.threads?.some(t => running[t.key])) && <small>● 応答中</small>}
        </span>{counts.has(b.id) && <span className="count" aria-label={`承認待ち ${counts.get(b.id)} 件`}>{counts.get(b.id)}</span>}</span>)}
        {b.id === view && <div className="thread-picker">
          {!!b.threads?.length && [{ key: '', title: 'ホーム', home: b.home }, ...b.threads].map(t => <button type="button" key={t.key}
            aria-current={(selected?.key ?? '') === t.key ? 'page' : undefined} onClick={() => openThread(b.id, t.key || undefined)}>
            {t.title}{running[t.key || b.id] && ' ●'}{items.some(i => i.bot === b.id && (i.requestedBy ? b.home : i.origin ?? b.home) === t.home && needsHelp(i)) && ' · 要確認'}
          </button>)}
          <details><summary>＋ 新しい会話</summary>
            <form onSubmit={e => { e.preventDefault(); void addThread(b.id, e.currentTarget); }}>
              <input name="title" aria-label="会話名" required maxLength={80} placeholder="会話名"/>
              <button type="submit" disabled={naming}>会話を作成</button>
            </form>
          </details>
        </div>}</li>;
      })}</ul>
      {bots.length > 1 && <><div className="cap">グループ</div>
        {rooms.map(r => <React.Fragment key={r.id}>{nav(`:room:${r.id}`, r.title + (r.busy ? ' · 応答中' : ''))}</React.Fragment>)}
        {nav(':group', '＋ グループ')}</>}
      {nav(':new', '＋ Bot を作成', '＋ Bot')}
      <footer>{nav(':app', 'アプリ設定', '設定')}
        <small>閉じても実行を続けます</small>
      </footer>
    </nav>
    <main>
      <header><h1 title={title}>{bot && <Avatar bot={bot}/>}{title}{selected && panel === 'チャット' && ` / ${selected.title}`}</h1>
      {bot && panel === 'チャット' && <button type="button" className={attention ? 'attention' : 'activity-trigger'} aria-expanded={activity && panel === 'チャット'} onClick={() => { setPanel('チャット'); setActivity(panel !== 'チャット' || !activity); }}>タスク{attention ? ` · 要確認 ${attention}` : ''}</button>}
      {bot && <div className="switch" role="group" aria-label="Bot の表示">
        {(panel === 'チャット' ? ['設定'] : ['チャット', '自動実行', 'MCP', '設定']).map(name => <button key={name} type="button"
          aria-pressed={panel === name} onClick={() => { setActivity(false); setPanel(name); }}>{name}</button>)}
      </div>}</header>
      <div role="alert">{closing ? '処理が終わり次第、Dolphin を終了します…' : error || warning}</div>
      {bot && panel === '自動実行' && <Rules key={bot.id} bot={bot.id} revision={revision}/>}
      {bot && panel === '設定' && <BotSettings key={bot.id} inference={bot.inference} bot={bot.id} avatar={bot.avatar} models={models} refresh={refresh}/>}
      {bot && panel === 'MCP' && <Connections key={bot.id} bot={bot.id} nameFor={nameFor}/>}
      {view === ':inbox' && <Inbox bots={bots} refresh={refresh} open={item => {
        const origin = item.requestedBy ? undefined : item.origin;
        openThread(item.bot, bots.find(b => b.id === item.bot)?.threads?.find(t => t.home === origin)?.key);
        if (item.conversation) setActivity(true);
      }} items={items} runs={runs} nameFor={nameFor}/>}
      {view === ':app' && <Startup/>}
      {view === ':group' && <NewGroup bots={bots} created={id => select(`:room:${id}`)}/>}
      {rooms.map(room => <GroupChat key={room.id} room={room} bots={bots} visible={view === `:room:${room.id}`} revision={revision} refresh={refresh}/>)}
      {view === ':new' && <form className="new" onSubmit={create} method="post">
        <div className="avatar-picker">
          {picture && <img className="avatar" src={picture.preview} alt="作成する Bot のアイコン"/>}
          <button type="button" disabled={creating || picking} onClick={() => void choosePicture()}>{picture ? 'アイコンを変更' : 'アイコンを選択'}</button>
          {picture && <button type="button" disabled={creating || picking} onClick={() => setPicture(undefined)}>選択を取り消す</button>}
          <small>任意 · PNG・JPEG、8 MB 以下。未設定なら表示名の先頭文字を使います。</small>
        </div>
        <label htmlFor="displayName">表示名</label>
        <input id="displayName" name="displayName" placeholder="例：秘書のあおい 🐬" maxLength={100} required/>
        <label htmlFor="model">モデル</label>
        <select name="model" id="model" required disabled={!models.length} defaultValue=""><ModelOptions models={models}/></select>
        <label htmlFor="purpose">役割</label><textarea name="purpose" id="purpose" required rows={4} placeholder="例：予定や連絡事項を整理する秘書"/>
        <button disabled={creating || picking || !models.length} type="submit">Bot を作成</button>
      </form>}
      {bots.flatMap(b => [undefined, ...b.threads ?? []].map(t => <Chat key={`${b.id}:${t?.key ?? ''}`} bot={b} thread={t}
        restartCard={offer && offer.bot === b.id && offer.thread === t?.key && <section className="run-reports" aria-label="Dolphin の再起動確認">
          <strong>{offer.mode === 'restart' ? 'Dolphin を再起動しますか？' : '更新のため Dolphin を終了しますか？'}</strong>
          <p>処理が終わるまで待ちます。未送信の下書きは失われます。確認期限は5分です。
            {offer.mode === 'exitForUpdate' && ' 再起動は別の更新プログラムに任せます。更新待機中でなければ終了のみです。'}</p>
          <button type="button" className="secondary" onClick={() => void decideRestart(false)}>キャンセル</button>{' '}
          <button type="button" onClick={() => void decideRestart(true)}>{offer.mode === 'restart' ? 'Dolphin を再起動' : '更新のため終了'}</button>
        </section>}
        reports={unread.filter(r => r.bot === b.id)} visible={b.id === view && panel === 'チャット' && t?.key === selected?.key} items={items} revision={revision}
        bots={bots} showOwner={id => { openThread(id); setActivity(true); }} openThread={key => openThread(b.id, key)} setActive={setActive} refresh={refresh} activity={activity} setActivity={setActivity}/>))}
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);
