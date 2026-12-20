import React, { useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';
import { delayText } from '../src/runReport.ts';

export type Runs = Awaited<ReturnType<Bridge['runs']>>;
const titles = new Map([['aria-to-linear','Aria → Linear'],['morning-briefing','朝のブリーフィング'],['weekly-tech-pick','技術検証の選定']]);
export const runName = (rule: string) => titles.get(rule) ?? rule;
export function runTime(r: Runs[number]) {
  const late = delayText(r.at,r.scheduledAt);
  return (r.scheduledAt !== undefined ? `予定 ${new Date(r.scheduledAt).toLocaleString()} · ` : '') +
    `受付 ${new Date(r.at).toLocaleString()}` + (late ? `（${late}）` : '');
}
export function RunReports({ runs, refresh, nameFor }: { runs: Runs; refresh: () => void; nameFor?: (id: string) => string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function acknowledge(id: number) {
    setPending(true); setError('');
    try { await window.dolphin.acknowledgeRun(id); refresh(); }
    catch { setError('確認済みにできませんでした。開き直してください。'); }
    finally { setPending(false); }
  }
  if (!runs.length) return null;
  return <section className="run-reports" aria-label="未確認の自動実行結果">
    <strong>自動実行 · 未確認 {runs.length}件</strong>
    {error && <p role="alert">{error}</p>}
    {runs.map(r => <details key={r.submission}>
      <summary><span className={r.label === '成功' ? 'badge' : 'attention'}>{r.label}</span> {nameFor && `${nameFor(r.bot)} · `}{runName(r.rule)}
        <small>{runTime(r)}</small></summary>
      <p>{r.text?.trim() || '報告本文がありません。実行状況を確認してください。'}</p>
      <button disabled={pending} type="button" onClick={() => void acknowledge(r.submission)}>この報告を確認済みにする</button>
    </details>)}
  </section>;
}
