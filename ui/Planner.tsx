import React, { useRef, useState } from 'react';
import type { View } from '../src/visual.ts';

type Plan = Extract<View, { type: 'planner' }>;
const initial = (view: Plan) => view.items.map(([text, date], id) => ({ id, text, date, done: false }));

export function Planner({ view }: { view: Plan }) {
  const [rows, setRows] = useState(() => initial(view));
  const next = useRef(rows.length);
  const dragged = useRef<number | null>(null);
  const [target, highlight] = useState<number>();
  const preview = useRef<HTMLDialogElement>(null);
  const count = rows.filter(row => row.done).length;
  const valid = rows.every(r => r.text.trim() && (!r.date || /^\d{4}-\d{2}-\d{2}$/.test(r.date)));
  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return;
    const reordered = [...rows];
    const [row] = reordered.splice(from,1);
    reordered.splice(to,0,row);
    setRows(reordered);
  }
  function clearDrag() { dragged.current = null; highlight(undefined); }
  return <div className="viz-plan">
    <small>一時編集用です。変更は保存・送信されません。秘密情報は入力しないでください。</small>
    <div className="viz-strip"><progress value={count} max={rows.length} aria-label="計画の完了数"/><span role="status">完了 {count} / {rows.length} 件</span></div>
    {rows.map((row,i) => {
      const update = (change: Partial<Omit<typeof row,'id'>>) => setRows(prev => prev.map(r => r.id === row.id ? { ...r, ...change } : r));
      const name = `${i+1}件目`;
      return <div key={row.id} className="viz-plan-row" data-over={target === row.id}
        onDragOver={e => {
          if (dragged.current === null) return;
          e.preventDefault(); e.dataTransfer.dropEffect = 'move'; highlight(row.id);
        }}
        onDrop={e => {
          e.preventDefault();
          if (dragged.current !== null) move(rows.findIndex(r => r.id === dragged.current), i);
          clearDrag();
        }}>
        <span className="viz-grip" title="ドラッグして並べ替え" draggable onDragStart={e => {
          dragged.current = row.id;
          e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-dolphin-row', String(row.id));
        }} onDragEnd={clearDrag}>⠿</span>
        <input type="checkbox" aria-label={name+'を完了'} checked={row.done} onChange={e => update({ done: e.target.checked })}/>
        <input type="text" autoComplete="off" aria-label={name+'の項目'} placeholder="項目を入力" maxLength={100} value={row.text}
          onChange={e => update({ text: e.target.value })}/>
        <input type="date" aria-label={name+'の日付'} min="0001-01-01" max="9999-12-31" value={row.date} onChange={e => update({ date: e.target.value })}/>
        <div className="viz-actions">
          <button type="button" aria-label={name+'を上へ'} disabled={!i} onClick={() => move(i,i-1)}>↑</button>
          <button type="button" aria-label={name+'を下へ'} disabled={i === rows.length-1} onClick={() => move(i,i+1)}>↓</button>
          <button type="button" aria-label={name+'を除く'} disabled={rows.length === 1} onClick={() => setRows(rows.filter(r => r !== row))}>×</button>
        </div>
      </div>;
    })}
    <div className="viz-strip">
      <button type="button" disabled={rows.length >= 20} onClick={() => setRows([...rows,{ id: next.current++, text: '', date: '', done: false }])}>＋ 項目を追加</button>
      <button type="button" disabled={!valid} onClick={() => preview.current?.showModal()}>計画をプレビュー</button>
    </div>
    {!valid && <small>項目名と日付を確認してください。日付は空欄でも構いません。</small>}
    <dialog className="viz-preview" ref={preview} aria-label="計画のプレビュー">
      <strong>{view.title}</strong>
      <ol>{rows.map(r => <li key={r.id}>{r.done ? '完了' : '未完了'} · {r.date || '日付未定'} · {r.text}</li>)}</ol>
      <button type="button" onClick={() => preview.current?.close()}>編集に戻る</button>
    </dialog>
  </div>;
}
