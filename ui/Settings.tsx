import {effortNames,type EffortInfo} from '../src/effort.ts';
import React, { useEffect, useState } from 'react';
import type { Bridge } from '../desktop/preload.cts';

import { Workspace } from './Workspace.tsx';

const api = window.dolphin;
type Settings = Awaited<ReturnType<Bridge['settings']>>;
type Servers = Awaited<ReturnType<Bridge['mcpSettings']>>;
const labels = { expertBrief: '分担用の役割', specialty: '得意分野', displayName: '表示名', model: 'モデル', soul: '人格 · SOUL.md', memory: '長期記憶 · MEMORY.md' };

export function ModelOptions({ models, unavailable = false }: { models: string[]; unavailable?: boolean }) {
  const groups = Map.groupBy(models, model => model.split('/')[0]);
  return <>
    <option value="" disabled>{!models.length ? '認証済みモデルなし · Pi のログイン設定を確認' : unavailable ? '現在のモデルは利用できません。選び直してください' : '認証済みのモデルを選択'}</option>
    {[...groups].map(([provider, entries]) => <optgroup key={provider} label={provider}>
      {entries.map(model => <option key={model} value={model}>{model}</option>)}
    </optgroup>)}
  </>;
}

function EffortPicker({bot,info,locked,refresh}:{bot:string;info?:EffortInfo;locked:boolean;refresh:()=>void}){
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  if(!info)return null;
  const supported=info.options.length>1;
  async function choose(value:string){
    if(!info||locked||saving||info.value===value)return;
    setSaving(true);setError('');
    try{await api.setEffort(bot,info.model,info.value,value);refresh();}
    catch(e){setError(String(e));}
    finally{setSaving(false);}
  }
  return <div className="effort-picker">
    <label>エフォート（推論の強さ）
      <select aria-label="エフォート" disabled={locked||saving||!supported} value={info.value} onChange={e=>void choose(e.target.value)}>
        {info.options.map(level=><option key={level} value={level}>{effortNames[level]}</option>)}
      </select>
    </label>
    <small>{supported?'選択するとこの Bot の全会話に保存されます。高いほど応答時間や費用が増える場合があります。':'このモデルでは推論の強さを指定できません。'}</small>
    {error&&<p role="alert">{error}</p>}
  </div>;
}

export function ModelPicker({ bot, current, locked, refresh, inference }: {
  inference?:EffortInfo;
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
      {saving ? 'モデルを変更中…' : <><span>{current}</span>{inference && inference.value!=='default' && <b> · {inference.value}</b>}</>} ▾
    </button>
    <div id="model-menu" popover="auto" ref={popup} onToggle={e => setOpen(e.newState === 'open')}>
      <label>モデルを検索<input type="search" ref={search} value={query} onChange={e => setQuery(e.target.value)} placeholder="プロバイダー名・モデル名"/></label>
      <EffortPicker bot={bot} info={inference} locked={locked||saving} refresh={refresh}/>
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

function MemoryHistory({ bot, dirty, restore }: { bot: string; dirty: boolean; restore: (text: string) => void }) {
  const [history, setHistory] = useState<Awaited<ReturnType<Bridge['memoryHistory']>>>();
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let stale = false;
    api.memoryHistory(bot).then(items => { if (!stale) setHistory(items); }).catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [bot, open]);
  const sources = { cli: 'CLI追加前', proposal: '提案の保存前', edit: '手動編集前' };
  return <details onToggle={e => {
    setOpen(e.currentTarget.open);
    if (!e.currentTarget.open) { setHistory(undefined); setError(''); }
  }}>
    <summary>記憶の変更履歴（直近20件）</summary>
    <p>削除した内容も履歴に残ります。下書きに戻した後、保存すると反映されます。</p>
    {dirty && <p>編集中の内容を保存するか元に戻してください。</p>}
    {error && <p role="alert">{error}</p>}
    {history?.length === 0 && <p>まだ変更履歴はありません。</p>}
    {history?.map((entry, index) => <details key={entry.at + ':' + index}>
      <summary>{new Date(entry.at).toLocaleString()} · {sources[entry.source]}</summary>
      <pre style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{entry.text || '（空の記憶）'}</pre>
      <button type="button" disabled={dirty} onClick={() => restore(entry.text)}>この版を下書きに戻す</button>
    </details>)}
  </details>;
}

export function BotSettings({ bot, avatar, models, refresh, inference }: { inference?:EffortInfo; bot: string; avatar?: string; models: string[]; refresh: () => void }) {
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
  const profile = (['displayName', 'specialty', 'expertBrief', 'model', 'soul'] as const).filter(key => draft?.[key] !== saved?.[key]);
  async function save(fields: (keyof Settings)[]) {
    if (!saved || !draft || pending || !fields.length) return;
    setPending(true); setError(''); setStatus('');
    const applied: string[] = [];
    try {
      for (const field of fields) {
        const value = field === 'displayName' ? draft[field].trim().normalize('NFC') : draft[field];
        await api.saveSetting(bot, field, saved[field], value);
        // Each field has its own conflict check. Keep successful writes if a later field fails.
        setSaved(previous => previous && { ...previous, [field]: value });
        setDraft(previous => previous && { ...previous, [field]: value });
        applied.push(labels[field]);
        if (field !== 'soul' && field !== 'memory') refresh();
      }
    } catch (e) { setError(String(e)); }
    finally {
      if (applied.length) setStatus(`${applied.join('・')} を保存しました。`);
      setPending(false);
    }
  }
  function update(field: keyof Settings, value: string) {
    setDraft(previous => previous && { ...previous, [field]: value });
    setStatus('');
  }
  return <section className="panel columns">
    <div className="settings-card profile">
    <h2>Bot 設定</h2>
    <div className="avatar-picker">
      {avatar ? <img className="avatar" src={avatar} alt="現在のアイコン"/> : <span className="avatar" aria-hidden="true">{Array.from(draft?.displayName ?? '')[0]}</span>}
      <button type="button" disabled={pending} onClick={() => void changeAvatar(false)}>アイコンを選択</button>
      {avatar && <button type="button" disabled={pending} onClick={() => void changeAvatar(true)}>初期状態に戻す</button>}
      <small>PNG・JPEG、8 MB 以下。中央を正方形に切り抜いてこの端末に保存します。</small>
    </div>
    <p>保存した項目は次の実行から反映されます。人格と長期記憶はモデルに送信されるため、秘密情報を入力しないでください。</p>
    {draft && <form method="post" onSubmit={e => { e.preventDefault(); void save(profile); }}>
      <label htmlFor="displayName">表示名</label>
      <input id="displayName" maxLength={100} required disabled={pending} value={draft.displayName} onChange={e => update('displayName', e.target.value)}/>
      <label htmlFor="specialty">得意分野（チーム調査用）</label>
      <input id="specialty" maxLength={200} placeholder="例：TypeScript、テスト、設計" disabled={pending} value={draft.specialty ?? ''} onChange={e => update('specialty', e.target.value)}/>
      <small>カンマ区切りで入力。担当候補の推薦に使います。秘密情報は入力しないでください。</small>
      <details><summary>専門Botとして分担に参加（任意）</summary>
        <label htmlFor="expertBrief">分担用の役割</label>
        <input id="expertBrief" maxLength={500} placeholder="例：テストの抜け・境界値を確認する" disabled={pending} value={draft.expertBrief ?? ''} onChange={e => update('expertBrief', e.target.value)}/>
        <small>役割と得意分野の両方を登録すると、分担の候補になります。役割は依頼側の承認画面と分担用モデルに共有されます。個別の会話・記憶・ツール権限は共有しません。空欄で参加を解除します。</small>
      </details>
      <label htmlFor="model">モデル</label>
      <select id="model" value={models.includes(draft.model) ? draft.model : ''} disabled={pending || !models.length} onChange={e => update('model', e.target.value)}>
        <ModelOptions models={models} unavailable={!models.includes(draft.model)}/>
      </select>
      {draft.model===inference?.model?<EffortPicker bot={bot} info={inference} locked={pending} refresh={refresh}/>:<small>モデルを保存すると対応するエフォートを選べます。</small>}
      <label htmlFor="soul">役割・人格</label>
      <textarea id="soul" rows={3} required={profile.includes('soul')} disabled={pending} value={draft.soul} onChange={e => update('soul', e.target.value)}/>
      <button type="submit" disabled={pending || !profile.length || (profile.includes('model') && !models.includes(draft.model))}>設定を保存</button>
    </form>}
    <div role="alert">{error}</div><div role="status">{status}</div>
    {draft && <details><summary>詳細設定 · 長期記憶（MEMORY.md）</summary>
      <form method="post" onSubmit={e => { e.preventDefault(); void save(['memory']); }}>
        <label htmlFor="memory">{labels.memory}</label>
        <textarea id="memory" rows={5} disabled={pending} value={draft.memory} onChange={e => update('memory', e.target.value)}/>
        <button type="submit" disabled={pending || draft.memory === saved?.memory}>{labels.memory} を保存</button>
        {saved && draft.memory !== saved.memory && <button type="button" className="secondary" disabled={pending} onClick={() => update('memory', saved.memory)}>編集を取り消す</button>}
      </form>
      <MemoryHistory key={bot + ':' + String(pending)} bot={bot} dirty={pending || draft.memory !== saved?.memory} restore={text => update('memory', text)}/>
    </details>}
    </div>
    <Workspace key={bot} bot={bot}/>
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
