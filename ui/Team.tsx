import React, { useState } from 'react';
import { matches, suggest, type Specialist } from '../src/team.ts';
import type { Items } from './Inbox.tsx';
import { jobLabel } from './Jobs.tsx';
import { byPriority, group, needsHelp, tally } from './work.ts';

export function Team({ bots, items, open, refresh }: {
  bots: Specialist[]; items: Items; open: (item: Items[number]) => void; refresh: () => void;
}) {
  const [owner, setOwner] = useState('');
  const [text, setText] = useState('');
  const [choices, setChoices] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const names = new Map(bots.map(b => [b.id, b.displayName]));
  const jobs = items.filter(i => i.kind === 'worker' && !i.mergedInto && (i.conversation || i.status === 'pending'));
  const active = jobs.filter(i => group(i) !== '終了').sort(byPriority);
  const blocked = new Set(active.flatMap(i => [i.bot, i.requestedBy, i.delegateTo]));
  const visible = active.filter(i => !filter || i.bot === filter || i.requestedBy === filter || i.delegateTo === filter);
  const available = bots.filter(b => !blocked.has(b.id));
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const invalid = lines.length > 4 || lines.some(line => line.length > 2000);
  const ready = !sending && !!owner && !blocked.has(owner) && !invalid && !!lines.length && choices.length === lines.length &&
    new Set(choices).size === lines.length && choices.every(id => names.has(id) && !blocked.has(id));
  async function start() {
    if (!ready) return;
    setSending(true); setError(''); setMessage('');
    try {
      const assignments = lines.map((task, i) => ({ bot: choices[i], name: names.get(choices[i])!, text: task }));
      if (await window.dolphin.startTeam({ id: crypto.randomUUID(), owner, ownerName: names.get(owner)!, assignments })) {
        setMessage(`${assignments.length}件を受け付けました。結果は${names.get(owner)}のホームに届きます。`);
        setText(''); setChoices([]); setFilter(''); refresh();
      }
    } catch (e) { setError(String(e)); }
    finally { setSending(false); }
  }
  return <section className="team-board" aria-label="チームの状況">
    <div className="team-metrics">
      <span>実行中 <b>{active.filter(i => i.status === 'running').length}</b></span>
      <span>要確認 <b>{active.filter(needsHelp).length}</b></span>
      <span>待機・停止中 <b>{active.filter(i => i.status !== 'running' && !needsHelp(i)).length}</b></span>
      <span>完了 <b>{jobs.filter(i => i.status === 'completed').length}</b></span>
    </div>
    <details className="settings-card">
      <summary>チーム調査を依頼</summary>
      <p>1行につき1件、最大4件。得意分野のキーワードで担当を推薦します。未完了のタスクがあるBotは選べません。</p>
      <label>報告先のホーム<select disabled={sending} value={owner} onChange={e => setOwner(e.target.value)}>
        <option value="">報告先を選択</option>
        {available.map(b => <option key={b.id} value={b.id}>{b.displayName}</option>)}
      </select></label>
      <label>調査内容<textarea rows={3} maxLength={8003} disabled={sending} value={text} onChange={e => { setText(e.target.value); setChoices([]); setMessage(''); setError(''); }}/></label>
      {invalid && <p role="alert">4行以内、1行2,000文字以内で入力してください。</p>}
      <button type="button" className="secondary" disabled={sending || !lines.length || invalid} onClick={() => setChoices(suggest(lines, available))}>担当を推薦</button>
      {choices.length > 0 && <>
        <p>推薦のない行は手動で選択してください。各Botには担当する1行だけを渡します。外部サービス・シェル・書き込みは使いません。</p>
        {lines.map((line, i) => {
          const current = available.find(b => b.id === choices[i]);
          const tags = current && matches(line, current);
          return <div key={i} className="team-task">
            <span>{i + 1}. {line}</span>
            <select aria-label={`${i + 1}件目の担当`} disabled={sending} value={choices[i]} onChange={e => setChoices(choices.map((value, j) => j === i ? e.target.value : value))}>
              <option value="">担当を選択</option>
              {available.map(b => <option key={b.id} value={b.id} disabled={b.id !== choices[i] && choices.includes(b.id)}>{b.displayName}</option>)}
            </select>
            {!!tags?.length && <small>一致：{tags.join('、')}</small>}
          </div>;
        })}
        {available.length < lines.length && <p role="alert">担当できるBotが足りません。調査件数を減らしてください。</p>}
        <button type="button" disabled={!ready} onClick={() => void start()}>共有内容を確認</button>
      </>}
      <div role="alert">{error}</div><div role="status">{message}</div>
    </details>
    <details className="settings-card">
      <summary>全Botの未完了のタスク · {active.length}件</summary>
      <label>担当・依頼元<select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">すべてのBot</option>{bots.map(b => <option key={b.id} value={b.id}>{b.displayName}</option>)}
      </select></label>
      {!visible.length && <p>該当するタスクはありません。</p>}
      {visible.map(i => <div className="team-task" key={i.id}>
        <b>{i.requestedBy && `${names.get(i.requestedBy)} → `}{names.get(i.bot)}{i.delegateName && ` → ${i.delegateName}`}</b>
        <span>{i.status === 'pending' ? '承認待ち' : jobLabel(i)} · {tally(i)}</span>
        <span>{i.text.slice(0, 100)}</span><button type="button" className="secondary" onClick={() => open(i)}>開く</button>
      </div>)}
    </details>
  </section>;
}
