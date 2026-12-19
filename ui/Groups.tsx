import React, { useEffect, useRef, useState } from 'react';
import { Message } from './Chat.tsx';
import { MarkdownText } from './Markdown.tsx';
import type { Bridge } from '../desktop/preload.cts';

type Bots = Awaited<ReturnType<Bridge['list']>>;
type Room = Awaited<ReturnType<Bridge['groups']>>[number];
const api = window.dolphin;

export function NewGroup({ bots, created }: { bots: Bots; created: (id: string) => void }) {
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  async function create(data: FormData) {
    setSending(true); setError('');
    try { created(await api.createGroup(String(data.get('title')), data.getAll('member').map(String))); }
    catch (e) { setError(String(e)); }
    finally { setSending(false); }
  }
  return <form className="new" onSubmit={e => { e.preventDefault(); void create(new FormData(e.currentTarget)); }}>
    <label>グループ名<input name="title" required maxLength={80}/></label>
    <fieldset><legend>参加する Bot（2〜8人）</legend>
      {bots.map(bot => <label className="member" key={bot.id}><input type="checkbox" name="member" value={bot.id}/>{bot.displayName}</label>)}
    </fieldset>
    <small>発言と返信は参加者のモデルに共有されます。個別チャット・長期記憶・外部ツールは共有しません。</small>
    <div role="alert">{error}</div><button type="submit" disabled={sending}>グループを作成</button>
  </form>;
}

export function GroupChat({ room, bots, visible, revision, refresh }: {
  room: Room; bots: Bots; visible: boolean; revision: number; refresh: () => void;
}) {
  const [turns, setTurns] = useState<Awaited<ReturnType<Bridge['groupHistory']>>>([]);
  const [error, setError] = useState('');
  const [draft, edit] = useState('');
  const [targets, setTargets] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const log = useRef<HTMLOListElement>(null);
  const follow = useRef(true);
  const members = bots.filter(b => room.members.includes(b.id));
  useEffect(() => {
    if (!visible) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const history = await api.groupHistory(room.id);
      if (stale) return;
      setTurns(history);
      if (history.at(-1)?.replies.some(r => !r.result && !r.failed)) timer = setTimeout(read, 1500);
      else if (room.busy) refresh();
    }
    function read() { load().catch(e => { if (!stale) setError(String(e)); }); }
    read();
    return () => { stale = true; clearTimeout(timer); };
  }, [visible, room.id, revision, room.busy, refresh]);
  useEffect(() => { if (follow.current && log.current) log.current.scrollTop = log.current.scrollHeight; }, [turns]);
  if (!visible) return null;
  const busy = sending || room.busy || turns.at(-1)?.replies.some(r => !r.result && !r.failed);
  // Resolve leading mentions to immutable IDs; never parse model output or silently broadcast a typo.
  const addressed = new Set(targets);
  let body = draft.trim().normalize('NFC');
  while (body.startsWith('@')) {
    const match = members.filter(b => body.startsWith(`@${b.displayName}`) && /^(?:\s|$)/.test(body.slice(b.displayName.length + 1)))
      .sort((a, b) => b.displayName.length - a.displayName.length)[0];
    if (!match) break;
    addressed.add(match.id); body = body.slice(match.displayName.length + 1).trimStart();
  }
  const invalid = body.startsWith('@');
  async function send() {
    if (invalid || !body || busy) return;
    setSending(true); setError(''); follow.current = true;
    try { await api.postGroup(room.id, body, [...addressed], crypto.randomUUID()); edit(''); setTargets([]); refresh(); }
    catch (e) { setError(String(e)); }
    finally { setSending(false); }
  }
  return <div className="thread">
    <ol className="conversation" ref={log} aria-label="グループの履歴" onScroll={e => {
      const el = e.currentTarget; follow.current = el.scrollHeight - el.clientHeight < 60;
    }}>
      {!turns.length && <li>全員に相談するか、@で返信するBotを選んでください。発言はグループ内で共有されます。</li>}
      {turns.map(turn => <React.Fragment key={turn.id}>
        <Message at={turn.at}><small>{turn.replies.map(r => `@${bots.find(b => b.id === r.bot)?.displayName}`).join(' ')}</small><p>{turn.text}</p></Message>
        {turn.replies.map(r => <Message key={r.bot} bot={bots.find(b => b.id === r.bot)}><MarkdownText>{r.result ?? (r.failed ? '応答できませんでした。認証とモデル設定を確認してください。' : '応答待ち…')}</MarkdownText></Message>)}
      </React.Fragment>)}
    </ol>
    <div role="alert">{error}</div>
    <form className="chat" onSubmit={e => { e.preventDefault(); void send(); }}>
      <div className="mentions">{members.map(b => <button type="button" key={b.id} aria-pressed={addressed.has(b.id)}
        disabled={sending || (addressed.has(b.id) && !targets.includes(b.id))}
        onClick={() => setTargets(targets.includes(b.id) ? targets.filter(t => t !== b.id) : [...targets, b.id])}>@{b.displayName}</button>)}</div>
      <textarea rows={1} required aria-label="グループへのメッセージ" maxLength={16000} placeholder="@名前 で返信先を指定" value={draft} readOnly={sending} onChange={e => edit(e.target.value)}
        onKeyDown={e => { if (e.ctrlKey && e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}/>
      <small role="status">{invalid ? '参加者の名前の後に空白を入れてください。' : busy ? '応答待ち' : addressed.size ? `${addressed.size}人が返信 · 全員に共有` : '全員が返信'}</small>
      <button type="submit" disabled={invalid || busy || !body}>送信 ↑</button>
    </form>
  </div>;
}
