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
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { api.connections(bot).then(setConnections).catch(e => setError(String(e))); }, [bot]);
  async function connect(action: Parameters<Bridge['connect']>[1]) {
    if (busy) return;
    setBusy(true); setError('');
    setStatus(action.kind === 'google' ? 'JSON を選択し、ブラウザで Google にログインしてください。' : '処理中…');
    try {
      const ok = await api.connect(bot, action);
      if (!ok) { setStatus('キャンセルしました。'); return; }
      changed();
      setConnections(await api.connections(bot));
      setStatus(action.kind === 'disconnect' ? 'この Bot の接続情報を削除しました。' : '接続しました。');
    } catch (e) { setStatus(''); setError(String(e)); }
    finally { setBusy(false); }
  }
  const { google, linear } = connections ?? {};
  return <>
    <h2>サービス連携</h2>
    <p>{name} のチャット・自動実行・Worker に適用されます。取得した情報はモデルにも送信されます。</p>
    <div role="status">{status}</div><div role="alert">{error}</div>
    {connections && <div className="services">
      <details>
        <summary>Google Workspace <small>{google?.email ?? '未接続'}</small></summary>
        <form key={JSON.stringify(google)} method="post" aria-label="Google Workspace 連携" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const access = Object.fromEntries(options.map(([key]) => [key, data.get(key)]).filter(([, value]) => value));
          void connect({ kind: 'google', access });
        }}>
          <p>Google Cloud で使用する API を有効にし、デスクトップアプリ用 OAuth クライアントの JSON を用意します。変更時は再認証してください。</p>
          {options.map(([key, label]) => <div className="permission" key={key}>
            <label htmlFor={`google-${key}`}>{label}</label>
            <select disabled={busy} name={key} id={`google-${key}`} defaultValue={google?.access[key] ?? ''}>
              <option value="">利用しない</option><option value="read">{key === 'drive' ? 'ファイル情報の検索' : '読み取り'}</option>
              {writes[key] && <option value="write">読み取り ＋ {writes[key]}</option>}
            </select>
          </div>)}
          <button type="submit" disabled={busy}>JSON を選択して Google に接続</button>
          {google && <button type="button" className="danger" disabled={busy} onClick={() => connect({ kind: 'disconnect', service: 'google' })}>Google を解除</button>}
        </form>
      </details>
      <details>
        <summary>Linear <small>{linear ? `${linear.write ? '書き込み可' : '読み取り専用'} · ${linear.tools.length} ツール` : '未接続'}</small></summary>
        <form method="post" aria-label="Linear 連携" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          event.currentTarget.reset();
          void connect({ kind: 'linear', key: String(data.get('key')), write: data.has('write') });
        }}>
          <label htmlFor="linear-key">Linear API キー（必須）</label>
          <small id="linear-help">Linear の Settings → Security & access から発行してください。キーは OS の暗号化機能で保存します。</small>
          <input type="password" id="linear-key" name="key" autoComplete="off" aria-describedby="linear-help" required disabled={busy}/>
          <div><input type="checkbox" id="linear-write" name="write" disabled={busy}/><label htmlFor="linear-write">書き込みを含む公式 MCP ツールを許可</label></div>
          <button type="submit" disabled={busy}>Linear に接続</button>
          {linear && <button type="button" className="danger" disabled={busy} onClick={() => connect({ kind: 'disconnect', service: 'linear' })}>Linear を解除</button>}
        </form>
      </details>
    </div>}
  </>;
}
