import React, { useEffect, useRef, useState } from 'react';
import type { MobileCommand } from '../desktop/mobileControl.ts';
const api=window.dolphin;
export function MobileSettings() {
  const [state,setState]=useState<Awaited<ReturnType<typeof api.mobile>>['state']>();
  const [probe,setProbe]=useState<Awaited<ReturnType<typeof api.mobile>>['probe']>();
  const [origin,setOrigin]=useState('');
  const [login,setLogin]=useState('');
  const [qr,setQR]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef(false);
  async function run(command:MobileCommand) {
    if(active.current) return;
    active.current=true;
    if(command.action!=='state') {setBusy(true);setError('');}
    try {
      const result=await api.mobile(command);
      setState(result.state);setProbe(result.probe);
      setQR(old=>result.state?.inviting ? result.qr ?? old : '');
    } catch(e) {setError(String(e));}
    finally {active.current=false;setBusy(false);}
  }
  useEffect(()=>{ void run({action:'state'}); },[]);
  useEffect(()=>{
    if(!state && !probe) return;
    const timer=setInterval(()=>void run({action:'state'}),2000);
    return ()=>clearInterval(timer);
  },[!!state,!!probe]);
  const pending=state?.pending;
  return <div className="mobile-settings">
    <h2>Dolphin Mobile · 接続テスト</h2>
    {!state && <>
      <p>ログイン不要。通信状態だけを確認します。専用の Tailscale Serve から 127.0.0.1:47632 への転送が必要です。</p>
      {probe ? <>
        <p>{probe.origin}</p><img src={probe.qr} alt="接続テスト用QRコード"/>
        <p role="status">接続 {probe.connections} 台 · 応答 {probe.replies} 回 · 最終応答 {probe.last ? new Date(probe.last).toLocaleTimeString() : 'なし'}</p>
        <p>停止前に専用の Serve 転送を解除してください。</p>
        <button disabled={busy} onClick={()=>void run({action:'stop'})}>通信テストを停止</button>
      </> : <form onSubmit={e=>{e.preventDefault();void run({action:'probe',origin:origin.trim().replace(/\/$/,'')});}}>
        <label>接続テスト用 HTTPS アドレス<input required type="url" placeholder="https://pc.example.ts.net" value={origin} onChange={e=>setOrigin(e.target.value)}/></label>
        <button disabled={busy}>通信テストを開始</button>
      </form>}
    </>}
    {!probe && <details open={!!state}><summary>パスキー認証のテスト（任意）</summary>
    <p>パスキー認証のみ。会話やファイルは共有しません。専用の Tailscale Serve 接続先が必要です。</p>
    {!state ? <form onSubmit={e=>{e.preventDefault();void run({action:'start',config:{origin:origin.trim(),login:login.trim()}});}}>
      <label>PC の HTTPS アドレス<input required type="url" placeholder="https://pc.example.ts.net" value={origin} onChange={e=>setOrigin(e.target.value)}/></label>
      <label>Tailscale ログイン名<input required value={login} onChange={e=>setLogin(e.target.value)}/></label>
      <button disabled={busy}>この起動中だけ有効にする</button>
    </form> : <>
      <p>認証待ち受け中 · 127.0.0.1:47631</p>
      <p>終了前に専用の Tailscale Serve 転送も解除してください。Dolphin は転送設定を変更しません。</p>
      <button disabled={busy} onClick={()=>void run({action:'stop'})}>停止して全員ログアウト</button>{' '}
      <button disabled={busy} onClick={()=>void run({action:'invite'})}>登録用QRを発行</button>
      {qr && <div><img alt="登録用QRコード" src={qr}/><p>5分間・1回限り。共有しないでください。</p></div>}
      {pending && <div><strong>スマホの番号と照合：{pending.code}</strong>{' '}
        <button disabled={busy} onClick={()=>void run({action:'approve',id:pending.id})}>照合して登録</button></div>}
      <button className="secondary" disabled={busy} onClick={()=>void run({action:'cancel'})}>進行中の登録を取り消す</button>
      <h3>登録済みブラウザ · {state.devices.length}</h3>
      {state.devices.map(d=><p key={d.id}>{new Date(d.created).toLocaleString()} · {d.id.slice(0,8)}{' '}
        <button className="danger" disabled={busy} onClick={()=>void run({action:'revoke',id:d.id})}>登録解除</button></p>)}
    </>}
    </details>}
    <div role="alert">{error}</div>
  </div>;
}
