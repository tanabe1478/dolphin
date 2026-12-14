import React, { useEffect, useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';

import { Workspace } from './Workspace.tsx';

const api = window.dolphin;
type Settings = Awaited<ReturnType<Bridge['settings']>>;
type Servers = Awaited<ReturnType<Bridge['mcpSettings']>>;
const labels = { displayName: '表示名', model: 'モデル', soul: '人格 · SOUL.md', memory: '長期記憶 · MEMORY.md' };

export function ModelOptions({ models, unavailable = false }: { models: string[]; unavailable?: boolean }) {
  const groups = Map.groupBy(models, model => model.split('/')[0]);
  return <>
    <option value="" disabled>{!models.length ? '認証済みモデルなし · Pi のログイン設定を確認' : unavailable ? '現在のモデルは利用できません。選び直してください' : '認証済みのモデルを選択'}</option>
    {[...groups].map(([provider, entries]) => <optgroup key={provider} label={provider}>
      {entries.map(model => <option key={model} value={model}>{model}</option>)}
    </optgroup>)}
  </>;
}

export function ModelPicker({ bot, current, locked, refresh }: {
  bot: string; current: string; locked: boolean; refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<string[]>();
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const popup = React.useRef<HTMLDivElement>(null);
  const search = React.useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    setQuery(''); setModels(undefined); setError(''); search.current?.focus();
    api.models().then(list => { if (!stale) setModels(list); }).catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [open]);
  async function choose(model: string) {
    if (saving || locked || model === current) return;
    setSaving(true); setError('');
    try {
      await api.saveSetting(bot, 'model', current, model);
      popup.current?.hidePopover();
      refresh();
    } catch (e) { setError(String(e)); }
    finally { setSaving(false); }
  }
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = models?.filter(m => terms.every(term => m.toLowerCase().includes(term))) ?? [];
  return <>
    <button type="button" className="model-trigger" popoverTarget="model-menu" aria-label={`モデルを変更：${current}`}>
      {saving ? 'モデルを変更中…' : current} ▾
    </button>
    <div id="model-menu" popover="auto" ref={popup} onToggle={e => setOpen(e.newState === 'open')}>
      <label>モデルを検索<input type="search" ref={search} value={query} onChange={e => setQuery(e.target.value)} placeholder="プロバイダー名・モデル名"/></label>
      <small role="status">{locked ? '応答・承認が終わってから変更できます。' : '選んだモデルは、この Bot の次の返信から使います。'}</small>
      {error && <p role="alert">{error}</p>}
      {!matches.length && !error && <p>{!models ? '読み込み中…' : !models.length ? 'Pi の認証設定を確認してください。' : '一致するモデルはありません。'}</p>}
      {[...Map.groupBy(matches, m => m.split('/')[0])].map(([provider, entries]) => <section key={provider}>
        <b>{provider}</b>
        {entries.map(m => <button key={m} type="button" aria-label={m} aria-pressed={m === current}
          disabled={locked || saving || m === current} onClick={() => void choose(m)}>
          {m.slice(provider.length + 1)}{m === current && ' ✓'}
        </button>)}
      </section>)}
    </div>
  </>;
}

export function BotSettings({ bot, avatar, models, refresh }: { bot: string; avatar?: string; models: string[]; refresh: () => void }) {
  const [saved, setSaved] = useState<Settings>();
  const [draft, setDraft] = useState<Settings>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => {
    api.settings(bot).then(data => { setSaved(data); setDraft(data); }).catch(e => setError(String(e)));
  }, [bot]);
  async function changeAvatar(reset: boolean) {
    setPending(true); setError(''); setStatus('');
    try {
      if (await api.avatar(bot, reset)) {
        refresh();
        setStatus(reset ? 'アイコンを初期状態に戻しました。' : 'アイコンを保存しました。');
      }
    } catch (e) { setError(String(e)); }
    finally { setPending(false); }
  }
  async function save(field: keyof Settings) {
    if (!saved || !draft || pending) return;
    setPending(true); setError(''); setStatus('');
    try {
      const value = field === 'displayName' ? draft[field].trim().normalize('NFC') : draft[field];
      await api.saveSetting(bot, field, saved[field], value);
      setSaved({ ...saved, [field]: value });
      setDraft({ ...draft, [field]: value });
      setStatus(`${labels[field]} を保存しました。`);
      if (field === 'model' || field === 'displayName') refresh();
    } catch (e) { setError(String(e)); }
    finally { setPending(false); }
  }
  return <section className="panel">
    <h2>Bot 設定</h2>
    <p>保存した項目は次の実行から反映されます。会話履歴は残ります。人格と長期記憶はモデルに送信されるため、秘密情報を入力しないでください。</p>
    <div role="alert">{error}</div><div role="status">{status}</div>
    <div className="avatar-picker">
      {avatar && <img className="avatar" src={avatar} alt="現在のアイコン"/>}
      <button type="button" disabled={pending} onClick={() => void changeAvatar(false)}>アイコンを選択</button>
      {avatar && <button type="button" disabled={pending} onClick={() => void changeAvatar(true)}>初期状態に戻す</button>}
      <small>PNG・JPEG、8 MB 以下。中央を正方形に切り抜いてこの端末に保存します。</small>
    </div>
    <Workspace key={bot} bot={bot}/>
    {draft && (['displayName', 'model', 'soul', 'memory'] as const).map(field => {
      const props = { name: field, id: field, value: draft[field], disabled: pending,
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
          setDraft({ ...draft, [field]: e.target.value }); setStatus('');
        } };
      return <form key={field} aria-labelledby={`${field}-label`} method="post" onSubmit={e => { e.preventDefault(); void save(field); }}>
        <label id={`${field}-label`} htmlFor={field}>{labels[field]}</label>
        {field === 'displayName' ? <input {...props} maxLength={100} required/> : field === 'model' ? <select {...props} required value={models.includes(draft.model) ? draft.model : ''} disabled={pending || !models.length}>
          <ModelOptions models={models} unavailable={!models.includes(draft.model)}/>
        </select> : <textarea {...props} rows={7} required={field === 'soul'}/>}
        <button type="submit" disabled={pending || draft[field] === saved?.[field] || (field === 'model' && !models.includes(draft.model))}>{labels[field]} を保存</button>
      </form>;
    })}
  </section>;
}

export function ServerSettings({ bot, changed, nameFor }: { bot: string; changed: () => void; nameFor: (id: string) => string }) {
  const [config, setConfig] = useState<Servers>();
  const [selected, select] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const current = config?.servers.find(s => s.name === selected);
  useEffect(() => { api.mcpSettings(bot).then(setConfig).catch(e => setError(String(e))); }, [bot]);
  async function save(data: FormData | null) {
    if (!config || busy) return;
    setBusy(true); setError(''); setStatus('');
    try {
      const name = current?.name ?? String(data?.get('name')).trim();
      if (!current && config.servers.some(s => s.name === name)) throw new Error('登録済みです。一覧から選択してください。');
      const lines = (key: string) => String(data?.get(key)).split(/\r?\n/).filter(line => line.trim());
      const unchangedArgs = current && current.args.join('\n').replace(/\r\n?/g, '\n') === data?.get('args');
      const ok = await api.changeMcp(bot, { name, version: config.version, server: data && {
        command: String(data.get('command')), args: unchangedArgs ? current.args : lines('args'), tools: lines('tools'),
      } });
      if (!ok) return;
      changed();
      setConfig(await api.mcpSettings(bot));
      select(data ? name : ''); setStatus(`${name} を${data ? '保存' : '削除'}しました。`);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  return <>
    <h2>サーバー管理</h2>
    <p>起動設定は全 Bot 共通です。許可するツールは {nameFor(bot)} だけに反映されます。環境変数は mcp.json で管理します。</p>
    <label htmlFor="server">編集するサーバー</label>
    <select id="server" value={selected} disabled={!config || busy} onChange={e => { select(e.target.value); setStatus(''); setError(''); }}>
      <option value="">＋ 新規登録</option>
      {config?.servers.map(s => <option key={s.name}>{s.name}</option>)}
    </select>
    {config && <form key={selected + config.version} method="post" aria-label="MCP サーバー設定" onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
      {current && <small>ほかに利用を許可している Bot: {current.others.map(nameFor).join(', ') || 'なし'}</small>}
      <label htmlFor="name">サーバー名（必須）</label>
      <input id="name" name="name" required maxLength={128} readOnly={!!current} defaultValue={current?.name}/>
      <label htmlFor="command">起動コマンド（必須）</label>
      <input id="command" name="command" required defaultValue={current?.command} placeholder="node"/>
      <label htmlFor="args">引数（1行に1つ、引用符不要）</label>
      <textarea id="args" name="args" defaultValue={current?.args.join('\n')} placeholder="C:/tools/server.mjs"/>
      <label htmlFor="tools">{nameFor(bot)} に許可するツール名（1行に1つ、空欄で許可なし）</label>
      <textarea id="tools" name="tools" defaultValue={current?.tools.join('\n')}/>
      <button disabled={busy} type="submit">サーバーを保存</button>
      {current && <button className="danger" disabled={busy} type="button" onClick={() => save(null)}>全 Bot から削除</button>}
    </form>}
    <div role="alert">{error}</div><div role="status">{status}</div>
  </>;
}
