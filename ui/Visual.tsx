import { Planner } from './Planner.tsx';
import { Plot, Diagram, Heatmap, Gantt } from './AdvancedVisual.tsx';
import React, { useState } from 'react';
import type { Visual, View } from '../src/visual.ts';
import './visual.css';

const palette = ['#66d9ef', '#fd971f', '#ae81ff', '#a6e22e', '#ff6188', '#e6db74', '#70e1be', '#eeaaff'];
const format = new Intl.NumberFormat('ja-JP', { maximumSignificantDigits: 12 });
const collator = new Intl.Collator('ja-JP', { numeric: true });
function DataTable({ view }: { view: Extract<View, { type: 'table' }> }) {
  const [query, search] = useState('');
  const [order, sort] = useState({ column: -1, direction: 1 });
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim();
  const term = normalize(query);
  const rows = view.rows.map((cells, id) => ({ cells, id })).filter(r => r.cells.some(c => normalize(String(c)).includes(term)));
  if (order.column >= 0) rows.sort((a, b) => {
    const x = a.cells[order.column], y = b.cells[order.column];
    return order.direction * (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)));
  });
  return <>
    <div className="viz-strip"><input type="search" aria-label="表を検索" placeholder="表を検索" maxLength={100} value={query} onChange={e => search(e.target.value)}/>
      <small role="status">{rows.length} / {view.rows.length} 件</small></div>
    <div className="table-scroll"><table aria-label={view.title}><thead><tr>{view.columns.map((label, i) =>
      <th key={i} aria-sort={order.column !== i ? 'none' : order.direction === 1 ? 'ascending' : 'descending'}>
        <button type="button" onClick={() => sort({ column: i, direction: order.column === i ? -order.direction : 1 })}>{label} {order.column !== i ? '↕' : order.direction === 1 ? '↑' : '↓'}</button>
      </th>)}</tr></thead><tbody>{rows.map(r => <tr key={r.id}>{r.cells.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>
    {!rows.length && <p>一致する行はありません。</p>}
  </>;
}

function Chart({ view }: { view: Extract<View, { type: 'line' | 'donut' }> }) {
  const { items, unit = '' } = view;
  const line = view.type === 'line';
  const [selected, pick] = useState(line ? items.length - 1 : items.findIndex(([, v]) => v > 0));
  const values = items.map(([, v]) => v);
  const total = values.reduce((a, b) => a + b, 0);
  const low = Math.min(...values), high = Math.max(...values);
  const x = (i: number) => 16 + 408 * i / (items.length - 1);
  const y = (v: number) => high === low ? 91 : 158 - 134 * ((v - low) / (high - low));
  const percent = (n: number) => (n / total) * 100;
  return <div className="viz-chart">
    <div>
      <small>{items[selected][0]}</small>
      <div className="viz-value" aria-live="polite">{format.format(values[selected])} {unit}{!line && ` · ${percent(values[selected]).toFixed(1)}%`}</div>
      {line ? <svg viewBox="0 0 440 185" aria-label={view.title} role="img">
        {[24,91,158].map(h => <path key={h} d={`M16 ${h} H424`} stroke="var(--border)" strokeDasharray="4 5"/>)}
        <polyline fill="none" stroke="var(--cyan)" strokeWidth="3" strokeLinejoin="round" points={values.map((v,i) => `${x(i)},${y(v)}`).join(' ')}/>
        <path d={`M${x(selected)} 12 V170`} stroke="var(--text-soft)" strokeDasharray="3 3"/>
        {items.map(([label,n], i) => <g key={i} onMouseEnter={() => pick(i)} onClick={() => pick(i)}>
          <circle cx={x(i)} cy={y(n)} r={selected === i ? 6 : 3} fill={selected === i ? 'white' : 'var(--cyan)'}/>
          <rect x={x(i)-Math.min(16,204/(items.length-1))} width={Math.min(32,408/(items.length-1))} height="185" fill="transparent"><title>{label} · {n}{unit}</title></rect>
        </g>)}
      </svg> : <svg viewBox="0 0 200 200" className="viz-ring" aria-label={view.title} role="img">
        {items.map(([label,n], i) => n > 0 && <circle key={i} cx="100" cy="100" r="75" pathLength="100" transform="rotate(-90 100 100)" fill="none"
          stroke={palette[i]} strokeWidth={selected === i ? 32 : 23} strokeDasharray={`${percent(n)} ${100-percent(n)}`}
          strokeDashoffset={-percent(values.slice(0,i).reduce((a,b) => a+b, 0))} onClick={() => pick(i)} onMouseEnter={() => pick(i)}><title>{label} · {n}{unit}</title></circle>)}
        <text x="100" y="106" textAnchor="middle" fill="currentColor">{percent(values[selected]).toFixed(1)}%</text>
      </svg>}
      <small>{line ? `最小 ${format.format(low)} · 最大 ${format.format(high)} ${unit}` : `合計 ${format.format(total)} ${unit}`}</small>
    </div>
    <div className="viz-legend">{items.map(([label,n], i) => <button type="button" key={i} aria-pressed={selected === i} onClick={() => pick(i)}>
      <svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="5" fill={line ? 'var(--cyan)' : palette[i]}/></svg>
      <span>{label}</span><b>{format.format(n)} {unit}</b></button>)}</div>
  </div>;
}

function Panel({ view }: { view: View }) {
  if (view.type === 'planner') return <Planner view={view}/>;
  if ("nodes" in view) return <Diagram view={view}/>;
  if (view.type === "heatmap") return <Heatmap view={view}/>;
  if (view.type === "gantt") return <Gantt view={view}/>;
  if (view.type === "scatter" || view.type === "radar") return <Plot view={view}/>;
  if (view.type === 'table') return <DataTable view={view}/>;
  if (view.type === 'line' || view.type === 'donut') return <Chart view={view}/>;
  return <div className={'viz-' + view.type}>{view.items.map(([label, detail], i) => <details key={i} open={i === 0}>
    <summary>{view.type === 'flow' && `${i+1}. `}{label}</summary><p>{detail}</p>
  </details>)}</div>;
}

const icons = {
  chart: 'M3 3v18h18 M7 16l5-7 4 3 5-8',
  calendar: 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4 M8 15h2 M14 15h2',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  compass: 'M12 2a10 10 0 1 0 .01 0 M16 8l-2 6-6 2 2-6z',
  list: 'M3 6l1 1 2-3 M10 6h11 M3 12l1 1 2-3 M10 12h11 M3 18l1 1 2-3 M10 18h11',
  idea: 'M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9z M10 21h4',
};
const themes = { ocean: '海', forest: '森', sunset: '夕暮れ', violet: 'すみれ' };
export function VisualCard({ data }: { data: Visual }) {
  const [active, select] = useState(0);
  const [theme, setTheme] = useState(data.theme ?? 'ocean');
  const [expanded, expand] = useState(false);
  const frame = React.useRef<HTMLDialogElement>(null);
  const icon = data.icon ?? (data.views[active].type === 'planner' ? 'calendar' : 'chart');
  // Keep the same subtree in the top layer so switching modes preserves local edits and focus.
  return <dialog className="viz-frame" ref={frame} role={expanded ? 'dialog' : 'presentation'}
    aria-label={expanded ? '全画面表示' : undefined} onClose={e => { if (e.target === e.currentTarget) expand(false); }}>
    <section className="viz" aria-label={data.title} data-theme={theme}>
      <div className="viz-heading">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><path d={icons[icon]} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>
        <strong>{data.title}</strong>
        <select aria-label="配色テーマ" value={theme} onChange={e => setTheme(e.target.value as keyof typeof themes)}>
          {Object.entries(themes).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <button type="button" onClick={() => {
          if (frame.current?.open) frame.current.close();
          else { frame.current?.showModal(); expand(true); }
        }}>{expanded ? '元のサイズに戻す' : '全画面表示'}</button>
      </div>
      <div className="viz-strip" role="group" aria-label="表示切り替え">{data.views.map((v,i) =>
        <button type="button" key={i} aria-pressed={i === active} onClick={() => select(i)}>{v.title}</button>)}</div>
      {data.views.map((view, i) => <div key={i} hidden={active !== i}><Panel view={view}/></div>)}
    </section>
  </dialog>;
}
