import React, { useEffect, useState } from 'react';
import { Services } from './Services.tsx';
import { ServerSettings } from './Settings.tsx';
import type { Bridge } from '../desktop/preload.cts';

const api = window.dolphin;
export function Rules({ bot, revision }: { bot: string; revision: number }) {
  const [rules, setRules] = useState<Awaited<ReturnType<Bridge['rules']>>>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    if (!pending) api.rules(bot).then(result => {
      if (active) setRules(result);
    }).catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [bot, revision, pending]);
  async function toggle(id: string, enabled: boolean) {
    setPending(true); setError('');
    try { await api.setEnabled(bot, id, enabled); }
    catch (error) { setError(String(error)); }
    finally { setPending(false); }
  }
  return <section className="panel">
    <h2>自動実行</h2>
    <p>作成や変更はチャットで依頼できます。ファイルの設定は読み取り専用です。</p>
    <div role="alert">{error}</div>
    {rules?.length === 0 && <p>まだ設定はありません。</p>}
    <ul>{rules?.map(rule => <li key={rule.id}>
      <b>{rule.id} · {rule.type}</b>　{rule.enabled ? '有効' : '停止中'}
      <small>{rule.schedule}</small>
      {rule.next && <small>次回（端末時刻）: {new Date(rule.next).toLocaleString()}</small>}
      <p>{rule.prompt}</p>
      {rule.editable ? <button type="button" disabled={pending} aria-label={`${rule.id} を${rule.enabled ? '一時停止' : '再開'}`}
        onClick={() => toggle(rule.id, !rule.enabled)}>{rule.enabled ? '一時停止' : '再開'}</button> : <small>automations.json</small>}
    </li>)}</ul>
  </section>;
}

export function Connections({ bot, nameFor }: { bot: string; nameFor: (id: string) => string }) {
  const [tools, setTools] = useState<Awaited<ReturnType<Bridge['mcpTools']>>>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function discover() {
    setPending(true); setError(''); setTools(undefined);
    try { setTools(await api.mcpTools(bot)); }
    catch (error) { setError(String(error)); }
    finally { setPending(false); }
  }
  return <section className="panel connections">
    <Services bot={bot} name={nameFor(bot)} changed={() => { setTools(undefined); setError(''); }}/>
    <div className="columns">
    <section className="settings-card discovery">
    <h2>MCP ツール</h2>
    <p>サービス連携とローカルサーバーのツール一覧を取得します。Google の API 権限はツール実行時に確認されます。</p>
    <button type="button" onClick={discover} disabled={pending}>{pending ? '確認中…' : '接続を確認'}</button>
    <div role="alert">{error}</div>
    <p role="status">{tools && `${tools.length} 件のツールが利用できます。`}</p>
    <ul>{tools?.map(t => <li key={JSON.stringify([t.server, t.name])}>
      <b>{t.server} / {t.name}</b><p>{t.description}</p>
      <details><summary>入力スキーマ</summary><pre>{JSON.stringify(t.inputSchema, null, 2)}</pre></details>
    </li>)}</ul>
    </section>
    <section className="settings-card">
      <ServerSettings bot={bot} nameFor={nameFor} changed={() => { setTools(undefined); setError(''); }}/>
    </section>
    </div>
  </section>;
}
