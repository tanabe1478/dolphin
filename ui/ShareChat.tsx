import React,{useEffect,useRef,useState} from 'react';
import type { ChatCommand } from '../desktop/chatControl.ts';
const api=window.dolphin;
export function ShareChat(){
  const [state,setState]=useState<Awaited<ReturnType<typeof api.sharedChat>>>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const seq=useRef(0);
  async function run(cmd:ChatCommand){
    const request=++seq.current;
    if(cmd.action!=='state'){setBusy(true);setError('');}
    try {const value=await api.sharedChat(cmd);if(request===seq.current)setState(value);}
    catch(e){if(request===seq.current)setError(String(e));}
    finally{if(cmd.action!=='state')setBusy(false);}
  }
  useEffect(()=>{
    if(busy)return;
    void run({action:'state'});
    const timer=setInterval(()=>void run({action:'state'}),2000);
    return ()=>clearInterval(timer);
  },[busy]);
  return <div className="mobile-settings">
    <h2>Dolphin Mobile · 端末登録</h2>
    {state ? <>
      <strong>{state.invalid?'登録情報を確認できません':state.offline?'登録済み · 接続待ち':state.connected?'スマホ接続中':state.paired?'登録済み · 再接続待ち':'QR 読み取り待ち'}</strong>
      {state.qr && <><img src={state.qr} alt="端末登録用QRコード"/><p>自分のスマホの Chrome で読み取ってください。初回のみ5分有効。第三者に見せないでください。</p></>}
      {state.paired && <p>解除するまで有効。Dolphin 起動時に再接続を受け付けます。スマホの Chrome でホーム画面に追加してください。</p>}
      {state.offline && !state.invalid && <button disabled={busy} onClick={()=>void run({action:'start'})}>再接続</button>}
      <button disabled={busy} className="danger" onClick={()=>void run({action:'stop'})}>{state.paired||state.invalid?'端末登録を解除':'登録を中止'}</button>
    </> : <>
      <p>スマホから全 Bot のホーム・個別会話を選択し、PC と同じ権限で依頼できます。確認操作は PC に表示されます。</p>
      <button disabled={busy} onClick={()=>void run({action:'start'})}>端末登録用QRを発行</button>
    </>}
    <div role="alert">{error}</div>
  </div>;
}
