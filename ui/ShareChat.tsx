import React,{useEffect,useRef,useState} from 'react';
import type { ChatCommand } from '../desktop/chatControl.ts';
const api=window.dolphin;
export function ShareChat(){
  const [state,setState]=useState<Awaited<ReturnType<typeof api.sharedChat>>>();
  const [choices,setChoices]=useState<{key:string;bot:string;thread?:string;label:string}[]>([]);
  const [choice,select]=useState('');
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
    void api.list().then(bots=>setChoices(bots.flatMap(b=>[
      {key:b.id,bot:b.id,label:b.displayName+' / ホーム'},
      ...(b.threads??[]).map(t=>({key:b.id+':'+t.key,bot:b.id,thread:t.key,label:b.displayName+' / '+t.title})),
    ]))).catch(e=>setError(String(e)));
  },[]);
  useEffect(()=>{
    if(busy)return;
    void run({action:'state'});
    const timer=setInterval(()=>void run({action:'state'}),2000);
    return ()=>clearInterval(timer);
  },[busy]);
  const selected=choices.find(c=>c.key===choice);
  return <div className="mobile-settings">
    <h2>スマホと会話を共有</h2>
    {state ? <>
      <strong>{state.label} · {state.connected?'接続中':state.paired?'再接続待ち':'読み取り待ち'}</strong>
      {state.qr && <><img src={state.qr} alt="会話共有用QRコード"/><p>自分のスマホで読み取ってください。5分間・1回限り。第三者に見せないでください。</p></>}
      {!state.paired && !state.qr && <p>QRの期限が切れました。停止して再度共有してください。</p>}
      <p>終了予定 {new Date(state.until).toLocaleString()} · 停止しても受付済みの処理は継続します。</p>
      <button disabled={busy} className="danger" onClick={()=>void run({action:'stop'})}>会話の共有を停止</button>
    </> : <>
      <p>Android から同じ Bot に同じ権限で依頼できます。PC での確認が必要な操作は PC に表示されます。</p>
      <label>共有する会話<select value={choice} disabled={busy} onChange={e=>select(e.target.value)}>
        <option value="">会話を選択</option>{choices.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
      </select></label>
      <button disabled={busy||!selected} onClick={()=>selected && void run({action:'start',bot:selected.bot,thread:selected.thread})}>共有用QRを発行</button>
    </>}
    <div role="alert">{error}</div>
  </div>;
}
