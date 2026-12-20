import React, { useEffect, useState } from 'react';
import { googleServices, type Connections, type Service } from '../src/services.ts';
import type { Bridge } from '../desktop/preload.cts';

const api = window.dolphin;
const options = Object.entries(googleServices) as [Service, string][];
const writes: Partial<Record<Service, string>> = {
  gmail: '下書き作成', calendar: '予定作成', drive: 'フォルダ作成', docs: '新規作成・末尾追記', sheets: '行追加',
};

export function Services({ bot, name, changed }: { bot: string; name: string; changed: () => void }) {
  const [connections, setConnections] = useState<Connections>();
  const [method, setMethod] = useState<'gws' | 'oauth'>('gws');
  const [linearMethod, setLinearMethod] = useState<'oauth' | 'key'>('oauth');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api.connections(bot).then(data => {
    setConnections(data); setMethod(data.google?.method ?? 'gws');
  }).catch(e => setError(String(e))); }, [bot]);
  async function connect(action: Parameters<Bridge['connect']>[1]) {
    if (busy) return;
    setBusy(true); setError('');
    setStatus(action.kind === 'linearOAuth' ? 'ブラウザで Linear のワークスペースと権限を選択し、Dolphin に戻ってください。'
      : action.kind !== 'google' ? '処理中…' : action.method === 'gws'
      ? 'gws の認証を確認中です。再ログインが必要な場合は確認画面が開きます。'
      : 'JSON を選択し、ブラウザで Google にログインしてください。');
    try {
      const ok = await api.connect(bot, action);
      if (!ok) { setStatus('キャンセルしました。'); return; }
      changed();
      setConnections(await api.connections(bot));
      setStatus(action.kind === 'disconnect' ? 'この Bot の接続情報を削除しました。' : '接続しました。');
    } catch (e) { setStatus(''); setError(String(e)); }
    finally { setBusy(false); }
  }
  async function checkLinear() {
    setBusy(true); setStatus('Linear の操作一覧を照合中…'); setError('');
    try {
      const { count, blocked } = await api.checkLinear(bot);
      setStatus(`Linear：${count} 操作を取得。` + (blocked.length ? `自動移行で使用できない操作：${blocked.join('、')}。接続範囲と操作ごとの承認を確認してください。` : '移行用の3操作を確認しました（読み書きは未実行）。'));
    } catch (e) { setStatus(''); setError(String(e)); }
    finally { setBusy(false); }
  }
  const { google, linear } = connections ?? {};
  return <>
    <h2>サービス連携</h2>
    <p>{name} のチャット・自動実行・Worker に適用されます。取得した情報はモデルにも送信されます。</p>
    <div role="status">{status}</div><div role="alert">{error}</div>
    {connections && <div className="services">
      <div className="service-card">
      <details className={google && 'connected'}>
        <summary>Google Workspace <span className="badge">{google ? '接続済み' : '未接続'}</span><small>{google ? `${google.email} · ${google.method === 'gws' ? 'gws' : 'OAuth'}` : 'Gmail · カレンダー · Drive · Docs · Sheets'}</small><span className="service-action">{google ? '権限を変更' : '接続を設定'}</span></summary>
        <form key={JSON.stringify(google)} method="post" aria-label="Google Workspace 連携" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const access = Object.fromEntries(options.map(([key]) => [key, data.get(key)]).filter(([, value]) => value));
          void connect({ kind: 'google', access, method });
        }}>
          <fieldset disabled={busy} className="auth-method">
            <legend>接続方法</legend>
            <div><input type="radio" name="method" value="gws" id="method-gws" checked={method === 'gws'} onChange={() => setMethod('gws')}/>
              <label htmlFor="method-gws">既存の Google Workspace CLI（gws）を利用</label></div>
            <div><input type="radio" name="method" value="oauth" id="method-oauth" checked={method === 'oauth'} onChange={() => setMethod('oauth')}/>
              <label htmlFor="method-oauth">OAuth クライアント JSON を利用</label></div>
          </fieldset>
          {method === 'gws' ? <p>Pi などと共有する gws のログインを使います。認証情報はコピーしません。利用するサービスと権限を選んでください。</p>
            : <p>Google Cloud で使用する API を有効にし、デスクトップアプリ用 OAuth クライアントの JSON を用意します。変更時は再認証してください。</p>}
          {options.map(([key, label]) => <div className="permission" key={key}>
            <label htmlFor={`google-${key}`}>{label}</label>
            <select disabled={busy} name={key} id={`google-${key}`} defaultValue={google?.access[key] ?? ''}>
              <option value="">利用しない</option><option value="read">{key === 'drive' ? 'ファイル情報の検索' : '読み取り'}</option>
              {writes[key] && <option value="write">読み取り ＋ {writes[key]}</option>}
            </select>
          </div>)}
          <button type="submit" disabled={busy}>{method === 'gws' ? 'gws で接続' : 'JSON を選択して Google に接続'}</button>
        </form>
      </details>
      {google && <button type="button" className="danger" aria-label="Google を解除" disabled={busy} onClick={() => connect({ kind: 'disconnect', service: 'google' })}>解除</button>}
      </div>
      <div className="service-card">
      <details className={linear && 'connected'}>
        <summary>Linear <span className="badge">{linear ? '接続済み' : '未接続'}</span><small>{linear ? `${linear.method === 'oauth' ? 'OAuth' : 'API キー'} · ${linear.write ? '書き込み可' : '読み取り専用'} · ${linear.tools.length} ツール` : '公式 MCP · OAuth / API キー'}</small><span className="service-action">{linear ? '再接続' : '接続を設定'}</span></summary>
        {linear && <button type="button" disabled={busy} onClick={() => void checkLinear()}>Linear の接続を確認</button>}
        <form method="post" aria-label="Linear 連携" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const write = data.has('write');
          event.currentTarget.reset();
          void connect(linearMethod === 'oauth' ? { kind: 'linearOAuth', write } : { kind: 'linear', key: String(data.get('key')), write });
        }}>
          <fieldset disabled={busy} className="auth-method">
            <legend>Linear の接続方法</legend>
            <div><input type="radio" name="linear-method" id="linear-oauth" value="oauth" checked={linearMethod === 'oauth'} onChange={() => setLinearMethod('oauth')}/>
              <label htmlFor="linear-oauth">ブラウザでログイン（OAuth 2.1）</label></div>
            <div><input type="radio" name="linear-method" id="linear-api" value="key" checked={linearMethod === 'key'} onChange={() => setLinearMethod('key')}/>
              <label htmlFor="linear-api">Linear API キーを利用</label></div>
          </fieldset>
          {linearMethod === 'oauth' ? <p>API キーは不要です。ブラウザでワークスペースを選択し、アクセスを許可してください。</p> : <>
            <label htmlFor="linear-key">Linear API キー（必須）</label>
            <small id="linear-help">Linear の Settings → Security & access から発行してください。キーは OS の暗号化機能で保存します。</small>
            <input type="password" id="linear-key" name="key" autoComplete="off" aria-describedby="linear-help" required disabled={busy}/>
          </>}
          <div><input type="checkbox" id="linear-write" name="write" disabled={busy}/><label htmlFor="linear-write">書き込みを含む公式 MCP ツールを許可</label></div>
          <button type="submit" disabled={busy}>{linearMethod === 'oauth' ? 'ブラウザで Linear に接続' : 'Linear に接続'}</button>
        </form>
      </details>
      {linear && <button type="button" className="danger" aria-label="Linear を解除" disabled={busy} onClick={() => connect({ kind: 'disconnect', service: 'linear' })}>解除</button>}
      </div>
    </div>}
  </>;
}
