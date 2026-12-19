import React, { useEffect, useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';

type Settings = Awaited<ReturnType<Bridge['workspaceSettings']>>;
type Policy = NonNullable<Settings['policy']>;
type Mode = Policy['mode'] | 'off';
const modes = {
  off: '無効', 'read-only': '読み取りのみ', workspace: 'フォルダ内の読み書き',
  custom: 'ツールを個別に選ぶ', 'full-access': 'フルアクセス',
} satisfies Record<Mode, string>;
const tools = { ls: '一覧', find: 'ファイル検索', grep: '本文検索', read: '読み取り', write: '作成・上書き', edit: '部分編集' };
const api = window.dolphin;

export function Workspace({ bot }: { bot: string }) {
  const [saved, setSaved] = useState<Settings>();
  const [mode, setMode] = useState<Mode>('off');
  const [roots, setRoots] = useState<Policy['roots']>([]);
  const [selected, setSelected] = useState<NonNullable<Policy['tools']>>([]);
  const [background, setBackground] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  function load(value: Settings) {
    setSaved(value); setMode(value.policy?.mode ?? 'off'); setRoots(value.policy?.roots ?? []);
    setSelected(value.policy?.tools ?? []); setBackground(value.policy?.background === 'read-only');
  }
  useEffect(() => { api.workspaceSettings(bot).then(load).catch(e => setError(String(e))); }, [bot]);
  const canRead = mode !== 'off' && mode !== 'full-access' && (mode !== 'custom' || selected.some(t => t !== 'edit' && t !== 'write'));
  async function choose() {
    setBusy(true); setError(''); setStatus('');
    try {
      const paths = await api.chooseWorkspace();
      if (paths.length) setRoots(current => [...new Set([...current, ...paths])]);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!saved || busy) return;
    setStatus(''); setError('');
    if (mode !== 'off' && !roots.length) return setError('作業フォルダを1つ以上選択してください。');
    if (mode === 'custom' && !selected.length) return setError('ツールを1つ以上選択してください。');
    setBusy(true);
    try {
      const policy: Policy | null = mode === 'off' ? null : {
        mode, roots, background: canRead && background ? 'read-only' : 'off',
        ...(mode === 'custom' ? { tools: selected } : {}),
      };
      if (!await api.changeWorkspace(bot, { version: saved.version, policy })) return setStatus('保存をキャンセルしました。');
      load(await api.workspaceSettings(bot));
      setStatus('作業権限を保存しました。次の実行から反映されます。');
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <form className="workspace" method="post" aria-labelledby="workspace-title" onChange={() => { setStatus(''); setError(''); }}
    onSubmit={e => { e.preventDefault(); void save(); }}>
    <h2 id="workspace-title">作業フォルダと権限</h2>
    {saved && <small>保存済み：{modes[saved.policy?.mode ?? 'off']}{saved.unavailable && '（フォルダを利用できないため停止中。選び直すか無効にしてください）'}</small>}
    <fieldset disabled={busy || !saved}><legend>チャットで許可する操作</legend>
      {(Object.keys(modes) as Mode[]).map(key => <div key={key}>
        <input id={`mode-${key}`} type="radio" name="mode" value={key} checked={mode === key}
          onChange={() => { setMode(key); setBackground(false); }}/>
        <label htmlFor={`mode-${key}`}>{modes[key]}</label>
      </div>)}
    </fieldset>
    {mode !== 'off' && <>
      {mode === 'full-access' && <strong role="alert">フォルダ外のファイル操作・削除やシェル実行も許可します。作業フォルダは開始位置にすぎません。</strong>}
      <section className="folders" aria-labelledby="workspace-folders">
        <h3 id="workspace-folders">作業フォルダ（1つ以上）</h3>
        <button type="button" disabled={busy} onClick={choose}>作業フォルダを追加</button>
        {roots.length ? <ul aria-label="選択した作業フォルダ">{roots.map(root => <li key={root}>
          <output>{root}</output>
          <button type="button" className="remove-folder" disabled={busy}
            aria-label={`${root} を削除`} onClick={() => setRoots(current => current.filter(value => value !== root))}>削除</button>
        </li>)}</ul> : <small>未選択（必須）</small>}
      </section>
      {mode === 'custom' && <fieldset disabled={busy}><legend>許可するツール（1つ以上）</legend>
        {(Object.keys(tools) as (keyof typeof tools)[]).map(key => <div key={key}>
          <input type="checkbox" name="tools" id={`tool-${key}`} value={key} checked={selected.includes(key)}
            onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(t => t !== key))}/>
          <label htmlFor={`tool-${key}`}>{tools[key]} ({key})</label>
        </div>)}
      </fieldset>}
      {canRead ? <div><input id="workspace-bg" type="checkbox" name="background" checked={background} disabled={busy} onChange={e => setBackground(e.target.checked)}/>
        <label htmlFor="workspace-bg">自動実行・ジョブにも選択した読み取り操作を許可</label></div> : <small>自動実行・ジョブでは利用できません。</small>}
      <small>操作ごとの確認はありません。ファイルの内容や実行結果は会話に残り、モデルに送信されます。</small>
    </>}
    <div role="alert">{error}</div><div role="status">{status}</div>
    <button type="submit" disabled={busy || !saved}>{busy ? '処理中…' : '作業権限を保存'}</button>
  </form>;
}
