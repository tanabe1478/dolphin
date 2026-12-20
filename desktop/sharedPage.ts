export const html=`<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<title>Dolphin Mobile</title><link rel="stylesheet" href="/chat.css">
<header><div><small>DOLPHIN · MOBILE</small><h1 id="label">チャット</h1></div><button id="retry">接続中…</button></header>
<main id="log" aria-label="会話履歴"></main><footer><div id="info" role="status"></div>
<form><textarea maxlength="8000" rows="1" aria-label="メッセージ" placeholder="メッセージを入力"></textarea><button id="send" disabled>送信</button></form>
<small>PC と同じ会話・ツール権限 · 承認画面は PC に表示</small></footer><script src="/chat.js"></script></html>`;
export const css=`*{box-sizing:border-box}body{margin:auto;background:#111b23;color:#eff5f7;font:16px/1.55 system-ui;display:flex;flex-direction:column;height:100dvh;max-width:720px}
header,form{display:flex;align-items:center;gap:10px;justify-content:space-between}header,footer{padding:14px 16px;background:#16232f}header div{min-width:0}h1{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0}
small{font-size:12px;color:#9db5c7}header small{color:#67e8cc;letter-spacing:.12em}main{overflow:auto;flex:1;padding:16px;overflow-wrap:anywhere}
article{white-space:pre-wrap;margin:6px 0 18px;max-width:96%}.user{background:#22494c;border-radius:18px 18px 3px 18px;margin-left:auto;width:fit-content;padding:10px 14px}.user small{color:#a9e4d8}article small{display:block;margin-bottom:3px}
textarea,button{font:inherit;color:inherit;border:1px solid #436077;background:#14212c;padding:10px;border-radius:14px}button{flex:none;min-height:44px}textarea{width:100%;resize:none;field-sizing:content;max-height:24dvh}#send{background:#67e8cc;color:#102530;font-weight:bold;padding-inline:16px}#retry{font-size:13px;color:#67e8cc}button:disabled{opacity:.45}footer{padding-bottom:max(14px,env(safe-area-inset-bottom))}#info{font-size:13px;color:#ffd68a;margin-bottom:4px}`;
// No URL token after initial load, persistent storage, HTML interpretation, or automatic message retries.
export const script=`
const el=id=>document.getElementById(id), log=el('log'), draft=document.querySelector('textarea');
let ticket=location.hash.slice(1), socket, timer, retries=0, ready=false, busy=true, pending, error='', suspended=false;
history.replaceState(null,'','/');
function buttons(){el('send').disabled=!ready||busy||!!pending||!draft.value.trim();}
function row(role,text,who){
  const a=document.createElement('article'), b=document.createElement('small');
  a.className=role; b.textContent=who; a.append(b,document.createTextNode(text));return a;
}
function render(view){
  const bottom=log.scrollHeight-log.clientHeight-log.scrollTop<90;
  el('label').textContent=view.label;
  const nodes=view.rows.map(r=>row(r.role,r.text,r.role==='user'?(r.mobile?'あなた · スマホ':'あなた · PC'):'Dolphin'));
  if(pending && view.rows.some(r=>r.id==='chat:'+pending.key)) pending=undefined;
  if(pending) nodes.push(row('user',pending.text,'あなた · 送信確認中'));
  if(view.partial) nodes.push(row('assistant',view.partial,'Dolphin'));
  busy=view.busy||view.waiting;
  el('info').textContent=error||(view.waiting?'PC での確認待ち':busy?'応答中…':'');
  log.replaceChildren(...nodes);if(bottom) log.scrollTop=log.scrollHeight;buttons();
}
function reset(){
  clearTimeout(timer);const old=socket;socket=undefined;ready=false;buttons();if(old)old.close();
}
function lost(ws){
  if(ws!==socket)return;reset();
  el('retry').textContent='再接続中…';timer=setTimeout(connect,Math.min(30000,1000*2**Math.min(retries++,5)));
}
function connect(){
  reset();
  if(!ticket){el('retry').textContent='共有終了';el('info').textContent='PC で新しい共有用 QR コードを発行してください。';return;}
  if(suspended||document.hidden||!navigator.onLine){el('retry').textContent='一時停止';return;}
  el('retry').textContent='接続中…';
  const ws=socket=new WebSocket('wss://'+location.host+'/chat');
  timer=setTimeout(()=>lost(ws),10000);
  ws.onopen=()=>{if(ws===socket)ws.send(JSON.stringify({type:'join',ticket}));};
  ws.onclose=e=>{
    if(ws!==socket)return;
    if(e.code===4003){ticket='';reset();log.replaceChildren();connect();}else lost(ws);
  };
  function heartbeat(){
    clearTimeout(timer);timer=setTimeout(()=>{
      if(socket!==ws)return;if(ws.readyState!==1)return lost(ws);
      ws.send(JSON.stringify('ping'));timer=setTimeout(()=>lost(ws),8000);
    },5000);
  }
  ws.onmessage=e=>{
    if(ws!==socket)return;
    const data=JSON.parse(e.data);
    if(data==='pong'){heartbeat();return;}
    if(data.type==='joined'){
      ticket=data.ticket; retries=0; el('retry').textContent='接続済み';heartbeat();return;
    }
    if(data.type==='restart'){
      pending=undefined;error='PC に再起動の確認カードを表示しました。';el('info').textContent=error;buttons();return;
    }
    if(data.type==='error'){
      if(pending && !draft.value)draft.value=pending.text;
      pending=undefined;error=data.text;el('info').textContent=error;buttons();return;
    }
    if(data.type==='view'){
      if(pending && !data.busy && !data.rows.some(r=>r.id==='chat:'+pending.key)){
        if(!draft.value)draft.value=pending.text;pending=undefined;error='送信未確認です。履歴を確認してください。';
      }
      ready=true;render(data);
    }
  };
}
document.querySelector('form').onsubmit=e=>{
  e.preventDefault();if(el('send').disabled||socket?.readyState!==1)return;
  const text=draft.value.trim(), key=crypto.randomUUID();
  socket.send(JSON.stringify({type:'send',key,text}));pending={key,text};draft.value='';error='';
  log.append(row('user',text,'あなた · 送信確認中'));log.scrollTop=log.scrollHeight;el('info').textContent='送信中…';buttons();
};
draft.oninput=buttons;el('retry').onclick=connect;
window.addEventListener('online',connect);window.addEventListener('offline',connect);
document.addEventListener('visibilitychange',connect);
window.addEventListener('pagehide',()=>{suspended=true;reset();});
window.addEventListener('pageshow',e=>{if(e.persisted){suspended=false;connect();}});connect();`;
