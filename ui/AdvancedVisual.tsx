import React, { useState } from 'react';
import type { View } from '../src/visual.ts';

type Kind<T extends View['type']> = Extract<View, { type: T }>;
const scale = (n: number, min: number, max: number) => min === max ? .5 : (n-min)/(max-min);
const short = (s: string) => Array.from(s).length > 18 ? Array.from(s).slice(0,17).join('') + '…' : s;

export function Plot({ view }: { view: Kind<'scatter'|'radar'> }) {
  const [active, pick] = useState(0);
  const xs = view.items.map(p => p[1]);
  const ys = view.items.map(p => p[2] ?? 0);
  const left = Math.min(...xs), right = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys);
  function radial(i: number, fraction: number) {
    const angle = i * Math.PI * 2 / xs.length;
    return [160 + Math.sin(angle)*112*fraction, 144 - Math.cos(angle)*112*fraction];
  }
  const points = xs.map((n,i) => view.type === 'radar' ? radial(i, n/view.max) :
    [24 + 272*scale(n,left,right), 258 - 232*scale(ys[i],bottom,top)]);
  const caption = (i: number) => view.type === 'radar' ? `${xs[i]} / ${view.max}` : `${xs[i]}, ${ys[i]}`;
  return <div className="viz-chart"><div>
    <div aria-live="polite">{view.items[active][0]} · {caption(active)}</div>
    <svg role="img" aria-label={view.title} viewBox="0 0 320 290">
      {view.type === 'radar' ? <>
        {[.25,.5,.75,1].map(f => <polygon key={f} points={xs.map((_,i) => radial(i,f).join(',')).join(' ')} fill="none" stroke="var(--border-strong)"/>)}
        {xs.map((_,i) => <g key={i}><path d={`M160 144 L${radial(i,1).join(' ')}`} stroke="var(--border)"/>
          <text x={radial(i,1.15)[0]} y={radial(i,1.15)[1]+5} fill="currentColor" textAnchor="middle">{i+1}</text></g>)}
        <polygon points={points.map(p => p.join(',')).join(' ')} fill="#66d9ef30" stroke="var(--cyan)" strokeWidth="2"/>
      </> : <>
        {[0,1,2,3,4].map(i => <path key={i} d={`M24 ${26+i*58} h272 M${24+i*68} 26 v232`} stroke="var(--border)"/>)}
        <path d="M12 14 V270 H308" fill="none" stroke="currentColor"/>
      </>}
      {points.map(([x,y],i) => <circle key={i} cx={x} cy={y} r={i === active ? 8 : 5} stroke="var(--canvas)" fill={i === active ? 'var(--yellow)' : 'var(--cyan)'} onClick={() => pick(i)} onMouseEnter={() => pick(i)}>
        <title>{view.items[i][0]} · {caption(i)}</title></circle>)}
    </svg>
    <small>{view.type === 'radar' ? `中心 0 · 外周 ${view.max}` : `横軸：${view.x} ${left} → ${right} ／ 縦軸：${view.y} ${bottom} → ${top}`}</small>
  </div><div className="viz-legend">{view.items.map(([label],i) => <button key={i} type="button" aria-pressed={active === i} onClick={() => pick(i)}>
    <small>{i+1}</small><span>{label}</span><b>{caption(i)}</b></button>)}</div></div>;
}

export function Heatmap({ view }: { view: Kind<'heatmap'> }) {
  const [cell, pick] = useState([0,0]);
  const [r,c] = cell;
  const data = view.values.flat();
  const min = Math.min(...data), max = Math.max(...data);
  return <><div aria-live="polite">{view.labels[r]} · {view.columns[c]}：{view.values[r][c]}</div>
    <div className="table-scroll"><table className="viz-heat" aria-label={view.title}>
      <thead><tr><th scope="col">項目</th>{view.columns.map((name,i) => <th key={i} scope="col">{name}</th>)}</tr></thead>
      <tbody>{view.values.map((row,i) => <tr key={i}><th scope="row">{view.labels[i]}</th>{row.map((n,j) => <td key={j}>
        <button type="button" aria-pressed={r === i && c === j} aria-label={`${view.labels[i]} ${view.columns[j]} ${n}`} data-level={Math.round(scale(n,min,max)*4)} onClick={() => pick([i,j])}>{n}</button>
      </td>)}</tr>)}</tbody>
    </table></div><small>暗い色：{min} → 明るい色：{max}</small></>;
}

const day = (s: string) => Date.parse(s)/86400000;
export function Gantt({ view }: { view: Kind<'gantt'> }) {
  const [active, pick] = useState(0);
  const dates = view.items.map(([,start,end]) => [day(start), day(end)+1]);
  const min = Math.min(...dates.map(d => d[0])), max = Math.max(...dates.map(d => d[1]));
  const pct = (n: number) => 100*n/(max-min) + '%';
  const [label,start,end] = view.items[active];
  return <><div aria-live="polite">{label} · {start} 〜 {end}（{dates[active][1]-dates[active][0]}日間）</div>
    <div className="viz-period"><small>{new Date(min*86400000).toISOString().slice(0,10)}</small><small>{new Date((max-1)*86400000).toISOString().slice(0,10)}</small></div>
    {dates.map(([a,b],i) => <button className="viz-task" key={i} type="button" aria-pressed={active === i} onClick={() => pick(i)}>
      <span>{view.items[i][0]}</span><svg width="100%" height="22" aria-hidden="true">
        <rect width="100%" height="22" rx="4" fill="var(--canvas-deep)"/>
        <rect x={pct(a-min)} width={pct(b-a)} height="22" rx="3" fill={active === i ? 'var(--cyan)' : 'var(--purple)'}/>
        <rect x={pct(a-min)} width="1" height="22" fill="currentColor"/>
      </svg></button>)}
  </>;
}

type Graph = Extract<View, { nodes: unknown }>;
export function Diagram({ view }: { view: Graph }) {
  const { nodes, edges } = view;
  const [selected, pick] = useState(nodes[0][0]);
  const focus = nodes.find(([name]) => selected === name)!;
  const index = (name: string) => nodes.findIndex(([n]) => n === name);
  const connected = edges.filter(([a,b]) => a === selected || b === selected);
  function branch(name: string, relation?: string): React.ReactNode {
    const children = edges.filter(([from]) => from === name);
    return <div className="viz-branch" key={name}>
      <button type="button" onClick={() => pick(name)} aria-pressed={selected === name}>{relation && <small>{relation} → </small>}{name}</button>
      {!!children.length && <div>{children.map(([,to,label]) => branch(to,label))}</div>}
    </div>;
  }
  const y = (name: string) => 30 + 52*index(name);
  return <>
    <div className="viz-focus" aria-live="polite"><b>{focus[0]}</b> · {focus[1]}
      {connected.map(([a,b,label],i) => <div key={i}>{a} → {b}：{label}</div>)}
    </div>
    {view.type === 'mindmap' ? <div className="viz-tree">{branch(nodes[0][0])}</div> : <div className="viz-network">
      <svg width={70+edges.length*7} height={nodes.length*52} aria-hidden="true">
        {edges.map(([a,b,label],i) => {
          const x = 70 + edges.length*7, lane = 8 + i*7;
          const forward = index(a) < index(b);
          const from = y(a)+(forward ? 6 : -6), to = y(b)+(forward ? -6 : 6);
          const highlight = selected === a || selected === b;
          return <g key={i} stroke={highlight ? 'var(--cyan)' : 'var(--border-strong)'} fill="none" strokeWidth={highlight ? 2 : 1}>
            <path d={`M${x} ${from} H${lane} V${to} H${x-3} m-6 -4 l6 4 -6 4`}/>
            <title>{a} → {b}：{label}</title></g>;
        })}
      </svg>
      <div>{nodes.map(([name],i) => <button key={name} type="button" title={name} aria-pressed={selected === name} onClick={() => pick(name)}>
        {view.type === 'architecture' ? '▣' : i+1} {short(name)}</button>)}</div>
    </div>}
  </>;
}
