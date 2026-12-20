import { partLabel, panelNotice } from '../src/analysisLabel.ts';
import React, { useEffect, useState } from 'react';
import type { ApprovalMode } from '../src/inbox.ts';
import type { Items } from './Inbox.tsx';

const api = window.dolphin;
const modes = { ask: '毎回確認', memory: '記憶のみ自動', research: '調査のみ自動', memoryResearch: '記憶と調査を自動', worker: 'タスクのみ自動', both: '両方とも自動' } as const;

export function ApprovalPicker({ bot }: { bot: string }) {
  const [mode, setMode] = useState<ApprovalMode>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { api.approvalMode(bot).then(setMode).catch(e => setError(String(e))); }, [bot]);
  async function change(value: ApprovalMode) {
    setSaving(true); setError('');
    try { setMode(await api.approvalMode(bot, value)); }
    catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  const research = mode === 'research' || mode === 'memoryResearch';
  return <div className="approval-mode">
    <label htmlFor="approval-mode">提案の承認</label>
    <select id="approval-mode" disabled={!mode || saving} value={mode ?? 'ask'} onChange={e => void change(e.target.value as ApprovalMode)}>
      {Object.entries(modes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    {mode && mode !== 'ask' && <small role="status">この Bot の新しい提案に適用。{(mode === 'memory' || mode === 'both' || mode === 'memoryResearch') && '記憶を自動保存。'}{research ? '必要に応じて読み取り専用の調査を自動開始。その他のタスクは確認します。' : mode !== 'memory' && '許可済みの外部操作を含むタスクを自動開始。'}分担分析は毎回確認します。</small>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function Approval({ item, count, refresh, existing }: { item: Items[number]; count: number; refresh: () => void; existing: Items }) {
  const [confirmed, setConfirmed] = useState('');
  const fingerprint = existing.map(i => i.id).sort().join(':');
  const distinct = !fingerprint || confirmed === fingerprint;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function decide(approve: boolean) {
    if (pending) return;
    setPending(true); setError('');
    try { await api.decide(item.bot, item.id, approve, approve && fingerprint && distinct ? existing.map(i => i.id) : undefined); refresh(); }
    catch (e) { setError(String(e)); setPending(false); refresh(); }
  }
  const memory = item.kind === 'memory';
  return <section className="approval" aria-label="承認待ち">
    <b role="status">{item.parts ? 'この内容で分担分析しますか？' : memory ? '長期記憶に追加しますか？' : 'このタスクを開始しますか？'}{count > 1 && `（ほか ${count - 1} 件）`}</b>
    <p>{item.text}</p>
    {item.parts && <ol>{item.parts.map(part => <li key={part.focus}>{partLabel(part)}</li>)}</ol>}
    <small>{item.parts ? panelNotice(item.parts) : item.delegateTo ? `「${item.delegateName}」に上の依頼を共有し、依頼先のモデル・記憶・MCP権限で実行します。結果はこの会話に戻ります。` : item.research ? '読み取り専用の調査です。外部サービスやコマンドは使いません。' : memory ? '今後の会話でモデルに送信されます。' : 'この Bot に許可済みの外部操作も実行できます。'}</small>
    <div role="alert">{error}</div>
    {!!existing.length && <div>
      <b>未完了のタスクがあります。同じ目的なら新規提案は却下し、「タスク」で既存のタスクを確認してください。</b>
      {existing.map(i => <p key={i.id}>{i.text.slice(0, 100)} · 確認済み {i.receipts?.filter(r => r.done).length ?? 0} 件</p>)}
      <label><input type="checkbox" checked={distinct} onChange={e => setConfirmed(e.target.checked ? fingerprint : '')}/>既存のタスクとは別の依頼です</label>
    </div>}
    <button type="button" disabled={pending || !distinct} onClick={() => void decide(true)}>{memory ? '記憶に保存' : existing.length ? '別のタスクとして開始' : item.parts ? '分担分析を開始' : 'タスクを開始'}</button>{' '}
    <button type="button" disabled={pending} onClick={() => void decide(false)}>却下</button>
  </section>;
}
