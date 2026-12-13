import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Bridge } from '../desktop/preload.cts';
import type { Progress } from '../src/dolphin.ts';
import { Inbox, Startup, type Items } from './Inbox.tsx';
import { BotSettings } from './Settings.tsx';
import { Connections, Rules } from './Connections.tsx';
import './style.css';

declare global { interface Window { dolphin: Bridge } }
const api = window.dolphin;
type Data<K extends keyof Bridge> = Awaited<ReturnType<Bridge[K]>>;

function App() {
  const [bots, setBots] = useState<Data<'list'>>([]);
  const [models, setModels] = useState<string[]>([]);
  const [view, setView] = useState('');
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState('チャット');
  const [progress, setProgress] = useState<Progress>();
  const [messages, setMessages] = useState<Data<'history'>>([]);
  const [items, setItems] = useState<Items>([]);
  const [runs, setRuns] = useState<Data<'runs'>>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const bot = bots.find(b => b.id === view);
  const log = useRef<HTMLOListElement>(null);
  const draft = drafts[view] ?? '';
  const edit = (value: string) => setDrafts(previous => ({ ...previous, [view]: value }));
  function select(id: string) {
    if (id !== view) { setPanel('チャット'); setMessages([]); setError(''); setView(id); }
  }
  useEffect(() => {
    api.models().then(setModels).catch(e => setError(String(e)));
    return api.onTick(message => { setWarning(message); refresh(n => n + 1); });
  }, []);
  useEffect(() => {
    let stale = false;
    async function load() {
      if (busy) return;
      const [list, inbox] = await Promise.all([api.list(), api.inbox()]);
      if (stale) return;
      setBots(list); setItems(inbox);
      if (!view) setView(list[0]?.id ?? ':new');
      else if (view === ':runs' || view === ':inbox') {
        const items = await api.runs();
        if (!stale) setRuns(items);
      } else if (!view.startsWith(':') && panel === 'チャット') {
        const history = await api.history(view);
        if (!stale) setMessages(history);
      }
    }
    load().catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [view, revision, panel, busy]);
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [view, panel, messages.length, messages.at(-1)?.text, progress, busy]);
  const nameFor = (id: string) => bots.find(b => b.id === id)?.displayName ?? id;
  const title = bot?.displayName ?? (view === ':inbox' ? 'Inbox' : view === ':app' ? 'アプリ設定' : view === ':runs' ? '自動実行の履歴' : 'Bot を作成');
  async function delegate() {
    if (!bot || !draft.trim() || busy) return;
    setBusy(true); setError('');
    try { await api.worker(bot.id, draft); edit(''); select(':inbox'); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { document.title = `${title} · Dolphin`; }, [title]);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      if (bot) {
        if (!draft.trim()) throw new Error('メッセージを入力してください。');
        const answer = await api.chat(bot.id, draft, setProgress);
        setMessages(previous => [...previous, { role: 'user', text: draft }, { role: 'assistant', text: answer }]);
        edit('');
      } else {
        const data = new FormData(event.currentTarget);
        const id = await api.create(String(data.get('displayName')), String(data.get('model')), String(data.get('purpose')));
        select(id);
      }
      refresh(n => n + 1);
    } catch (e) { setError(String(e)); }
    finally { setProgress(undefined); setBusy(false); }
  }
  const nav = (id: string, label: string) => <button type="button" disabled={busy} aria-current={id === view ? 'page' : undefined} onClick={() => select(id)}>{label}</button>;
  return <>
    <nav aria-label="ワークスペース">
      <strong><span aria-hidden="true">◒</span> Dolphin</strong>
      {nav(':inbox', `Inbox · 承認待ち ${items.filter(i => i.status === 'pending').length}`)}
      {nav(':runs', '自動実行の履歴')}
      <div className="cap">BOTS</div>
      <ul>{bots.map(b => <li key={b.id}>{nav(b.id, b.displayName)}</li>)}</ul>
      {nav(':new', '＋ Bot を作成')}
      {nav(':app', 'アプリ設定')}
      <small>ウィンドウを閉じても実行を続けます。終了はトレイから。</small>
    </nav>
    <main>
      <header><h1>{title}</h1>{bot && <small>{bot.provider} / {bot.modelId}</small>}</header>
      {bot && <div className="switch" role="group" aria-label="Bot の表示">
        {['チャット', '自動実行', 'MCP', '設定'].map(name => <button key={name} type="button" disabled={busy}
          aria-pressed={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
      </div>}
      <div role="alert">{error || warning}</div>
      {bot && panel === '自動実行' && <Rules key={bot.id} bot={bot.id} revision={revision}/>}
      {bot && panel === '設定' && <BotSettings key={bot.id} bot={bot.id} models={models} refresh={() => refresh(n => n + 1)}/>}
      {bot && panel === 'MCP' && <Connections key={bot.id} bot={bot.id} nameFor={nameFor}/>}
      {view === ':inbox' && <Inbox items={items} runs={runs} nameFor={nameFor} refresh={() => refresh(n => n + 1)}/>}
      {view === ':app' && <Startup/>}
      {view === ':new' && <form className="new" onSubmit={submit} method="post">
        <p>Bot ごとに会話と記憶を保存します。すべて必須です。</p>
        <label htmlFor="displayName">表示名</label>
        <input id="displayName" name="displayName" placeholder="例：秘書のあおい 🐬" maxLength={100} required/>
        <label htmlFor="model">モデル</label>
        <select name="model" id="model" required defaultValue=""><option value="">Pi で認証済みのモデルを選択</option>{models.map(m => <option key={m}>{m}</option>)}</select>
        <label htmlFor="purpose">役割</label><textarea name="purpose" id="purpose" required rows={4} placeholder="例：予定や連絡事項を整理する秘書"/>
        <button disabled={busy} type="submit">Bot を作成</button>
      </form>}
      {view === ':runs' && <ol>{!runs.length && <li>自動実行の履歴はまだありません。</li>}{runs.map(r => <li key={r.submission}>
        <b>{nameFor(r.bot)} / {r.rule}</b><small>{new Date(r.at).toLocaleString()} · {r.status}</small><p>{r.text ?? String(r.reason ?? '')}</p>
      </li>)}</ol>}
      {bot && panel === 'チャット' && <>
        <ol ref={log} aria-label="会話履歴">{!messages.length && !busy && <li>まずは {bot.displayName} に話しかけてみましょう。</li>}
          {messages.map((m, i) => <li key={i} className={m.role}><b>{m.role === 'user' ? '入力' : bot.displayName}</b><p>{m.text}</p></li>)}
          {busy && <><li className="user"><b>入力</b><p>{draft}</p></li>
            <li><b>{bot.displayName}</b><p>{progress?.text}</p><small role="status">{progress?.retryAt
              ? `再試行待ち · ${new Date(progress.retryAt).toLocaleTimeString()}`
              : progress?.tools.length ? `ツール実行中 · ${progress.tools.join(', ')}` : '応答を生成中…'}</small></li></>}
        </ol>
        <form className="chat" method="post" onSubmit={submit}>
          <label htmlFor="message">メッセージ</label><small id="keys">Ctrl + Enter で送信</small>
          <textarea id="message" name="message" rows={3} required aria-describedby="keys" value={draft} readOnly={busy} onChange={e => edit(e.target.value)} onKeyDown={e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }}/>
          <button type="button" className="worker" disabled={busy || !draft.trim()} onClick={delegate}>別の会話でバックグラウンド実行</button>
          <button type="submit" disabled={busy}>{busy ? '応答待ち…' : '送信 ↑'}</button>
        </form>
      </>}
    </main>
  </>;
}
createRoot(document.getElementById('root')!).render(<App/>);
