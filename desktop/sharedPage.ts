export const html=`<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="theme-color" content="#16232f"><link rel="manifest" href="/manifest.webmanifest">
<title>Dolphin Mobile</title><link rel="stylesheet" href="/mobile.css"><link rel="stylesheet" href="/chat.css">
<header><div><small>DOLPHIN · MOBILE</small><h1 id="label">チャット</h1></div><button id="retry">接続中…</button></header>
<div id="activity"></div><div id="selectors"><select id="rooms" aria-label="Bot と会話" disabled><option>会話を読み込み中…</option></select><select hidden id="effort" aria-label="エフォート" disabled></select></div>
<main id="log" aria-label="会話履歴"></main><div id="review"></div><footer><div id="info" role="status"></div>
<div id="preview" hidden><img alt="送信前の画像"><button id="remove" type="button">削除</button><small>送信するとモデルに共有し、履歴に保存します。</small></div>
<input hidden id="file" type="file" accept="image/png,image/jpeg,image/webp">
<form><button type="button" id="attach" aria-label="画像を添付">＋</button><textarea maxlength="8000" rows="1" aria-label="メッセージ" placeholder="メッセージを入力"></textarea><button id="send" disabled>送信</button></form>
<small>PC と同じ会話・ツール権限 · 承認はこの会話に表示</small></footer><script src="/mobile.js"></script><script src="/chat.js"></script></html>`;
export const css=`*{box-sizing:border-box}body{margin:auto;background:#111b23;color:#eff5f7;font:16px/1.55 system-ui;display:flex;flex-direction:column;height:100dvh;max-width:720px}
#selectors{display:flex;gap:5px;margin:6px 14px}.phone-panel #selectors{display:none}#rooms{flex:1}#effort{max-width:46%}#rooms,#effort{margin:0;padding:10px;color:inherit;background:#16232f;border:1px solid #436077;border-radius:10px;font:inherit;min-width:0}header,form{display:flex;align-items:center;gap:10px;justify-content:space-between}header,footer{padding:14px 16px;background:#16232f}header div{min-width:0}h1{font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin:0}
small{font-size:12px;color:#9db5c7}header small{color:#67e8cc;letter-spacing:.12em}main{overflow:auto;flex:1;padding:16px;overflow-wrap:anywhere}
article{white-space:pre-wrap;margin:6px 0 18px;max-width:96%}.user{background:#22494c;border-radius:18px 18px 3px 18px;margin-left:auto;width:fit-content;padding:10px 14px}.user small{color:#a9e4d8}article small{display:block;margin-bottom:3px}
textarea,button{font:inherit;color:inherit;border:1px solid #436077;background:#14212c;padding:10px;border-radius:14px}button{flex:none;min-height:44px}textarea{width:100%;resize:none;field-sizing:content;max-height:24dvh}#send{background:#67e8cc;color:#102530;font-weight:bold;padding-inline:16px}#retry{font-size:13px;color:#67e8cc}button:disabled{opacity:.45}footer{padding-bottom:max(14px,env(safe-area-inset-bottom))}#info{font-size:13px;color:#ffd68a;margin-bottom:4px}
:root{--border:#365062;--border-strong:#436077;--canvas:#111b23;--canvas-deep:#10161e;--cyan:#67e8cc;--green:#88da87;--muted:#9db5c7;--purple:#cab2ff;--surface:#16232f;--surface-raised:#203447;--surface-soft:#182735;--text:#eff5f7;--text-soft:#b7cdda;--yellow:#ffd68a;--radius-lg:16px;--radius-sm:8px}
article img{display:block;width:min(240px,65vw);height:180px;object-fit:contain;border-radius:10px;margin:6px 0;background:#10212b}#preview img{max-height:85px;max-width:60%;vertical-align:middle;border-radius:8px;margin-right:12px}#preview small{display:block}details{padding:6px 16px;font-size:13px;background:#1b3040}details p{margin:5px 0}details label{display:block;margin:8px 0}summary{color:#b8d5ea}.markdown{white-space:normal;overflow:auto}.table-scroll{overflow:auto}td,th{padding:6px}textarea{min-width:0}main{min-height:0}article .viz small{display:inline}`;
// No URL token after initial load, automatic persistence, HTML interpretation, or automatic message retries.
export const script=`
const el=id=>document.getElementById(id), log=el('log'), draft=document.querySelector('textarea');
let invite=location.hash.slice(1),ticket='',room='',desired='', socket, timer, retries=0, ready=false, busy=true, pending, error='', suspended=false;
history.replaceState(null,'','/');
let image='', converting=false, expired=false;
const activity=DolphinMobile.activity(el('activity'),value=>{
  if(!socket||socket.readyState!==1||!ticket)return false;
  socket.send(JSON.stringify(value));return true;
});
const rooms=el('rooms'),drafts=new Map(),effort=el('effort');
const review=DolphinMobile.inlineReview(el('review'),value=>{
  if(!ready||room!==value.room||socket?.readyState!==1||!ticket)return false;
  socket.send(JSON.stringify(value));return true;
},id=>{if(!rooms.disabled)choose(id);},()=>connect());
let inference,changing=false;
effort.onchange=()=>{
  const value=effort.value;effort.value=inference.value;
  if(!ready||busy||changing||socket?.readyState!==1||value===inference.value)return;
  if(!confirm(inference.model+' のエフォートを「'+DolphinMobile.effortNames[value]+'」に変更しますか？この Bot の全会話に適用されます。'))return;
  changing=true;buttons();
  socket.send(JSON.stringify({type:'effort',model:inference.model,previous:inference.value,value,room}));
};
function showEffort(info){
  if(JSON.stringify(inference)===JSON.stringify(info))return;
  inference=info;effort.hidden=!info||info.options.length<2;
  if(!info)return;
  effort.replaceChildren(...info.options.map(v=>new Option('推論: '+DolphinMobile.effortNames[v],v)));
  effort.value=info.value;
}
try{desired=localStorage.getItem('dolphin.lastRoom')||'';}catch{}
function choose(id){
  if(room)drafts.set(room,{text:draft.value,image});
  review.reset();desired=id;ready=false;buttons();
  socket.send(JSON.stringify({type:'select',room:id}));
}
rooms.onchange=()=>{if(ready)choose(rooms.value);};
function buttons(){
  effort.disabled=!ready||changing||busy||!!pending;
  rooms.disabled=!ready||changing||!!pending||converting;draft.disabled=!ready;
  el('send').disabled=!ready||changing||busy||!!pending||converting||!(draft.value.trim()||image);
  el('attach').disabled=!ready||!!pending||converting;
}
function preview(value){
  image=value;el('preview').hidden=!value;
  const img=el('preview').querySelector('img');
  if(value)img.src='data:image/png;base64,'+value;else img.removeAttribute('src');buttons();
}
el('attach').onclick=()=>el('file').click();el('remove').onclick=()=>preview('');
el('file').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  converting=true;buttons();el('info').textContent='画像を準備中…';
  try{const value=await DolphinMobile.convert(file);if(!expired)preview(value);el('info').textContent='';}
  catch(e){el('info').textContent=e.message;}
  finally{converting=false;buttons();}
};
function restore(){if(pending){if(!draft.value)draft.value=pending.text;if(pending.image)preview(pending.image);pending=undefined;}}

// Fetch only visible thumbnails, never a model-supplied URL or a filesystem path.
const visible=new IntersectionObserver(entries=>{
  for(const entry of entries){
    const img=entry.target;
    if(entry.isIntersecting && img.isConnected && ready && !img.loadingPreview)void loadPreview(img);
  }
},{root:log,rootMargin:'200px'});
async function loadPreview(img){
  img.loadingPreview=true;
  try{
    const response=await fetch('/preview',{method:'POST',headers:{'X-Dolphin-Session':ticket,'X-Preview':img.dataset.preview}});
    if(!response.ok)throw Error();
    const blob=await response.blob();if(!img.isConnected)return;
    const url=URL.createObjectURL(blob);
    try{img.src=url;await img.decode();}finally{URL.revokeObjectURL(url);}
    visible.unobserve(img);delete img.dataset.preview;
  }catch{img.alt='画像を読み込めません。再接続してください';}
  finally{img.loadingPreview=false;}
}
function row(role,text,who,id,images=[],local){
  const a=document.createElement('article'), b=document.createElement('small');
  a.className=role; b.textContent=who; a.append(b);
  for(const key of images){
    const img=document.createElement('img');img.alt='添付画像';img.dataset.preview=key;a.append(img);
  }
  if(local){const img=document.createElement('img');img.alt='送信中の画像';img.src='data:image/png;base64,'+local;a.append(img);}
  a.append(role==='assistant'&&id?DolphinMobile.answer(id,text):document.createTextNode(text));return a;
}
function render(view){
  const bottom=log.scrollHeight-log.clientHeight-log.scrollTop<90;
  el('label').textContent=view.label;
  DolphinMobile.retain(view.rows.map(r=>r.id));
  visible.disconnect();
  const nodes=view.rows.map((r,i)=>{
    const existing=log.children[i];
    if(existing?.rowId===r.id && existing.content===r.text && existing.images===String(r.images))return existing;
    const next=row(r.role,r.text,r.role==='user'?(r.mobile?'あなた · スマホ':'あなた · PC'):'Dolphin',r.id,r.images);
    next.rowId=r.id;next.content=r.text;next.images=String(r.images);return next;
  });
  if(pending && view.rows.some(r=>r.id==='chat:'+pending.key)) pending=undefined;
  if(pending) nodes.push(row('user',pending.text,'あなた · 送信確認中',null,[],pending.image));
  if(view.partial) nodes.push(row('assistant',view.partial,'Dolphin'));
  busy=view.busy||view.waiting;
  el('info').textContent=error||(view.waiting?'承認内容を確認中…':busy?'応答中…':view.analysis||'');
  nodes.forEach((node,i)=>{
    const old=log.children[i];if(!old)log.append(node);else if(node!==old)old.replaceWith(node);
  });
  while(log.children.length>nodes.length)log.lastChild.remove();
  log.querySelectorAll('img[data-preview]').forEach(img=>visible.observe(img));
  if(bottom){log.scrollTop=log.scrollHeight;requestAnimationFrame(()=>log.scrollTop=log.scrollHeight);}
  buttons();
}
function reset(){
  changing=false;review.reset();activity.offline();ticket='';clearTimeout(timer);const old=socket;socket=undefined;ready=false;buttons();if(old)old.close();
}
function lost(ws){
  if(ws!==socket)return;reset();
  el('retry').textContent='再接続中…';timer=setTimeout(connect,Math.min(30000,1000*2**Math.min(retries++,5)));
}
function connect(){
  reset();
  if(expired){el('retry').textContent='未登録';el('info').textContent='PC の端末登録用 QR を Chrome で読み取ってください。';return;}
  if(suspended||document.hidden||!navigator.onLine){el('retry').textContent='一時停止';return;}
  el('retry').textContent='接続中…';
  const ws=socket=new WebSocket('wss://'+location.host+'/chat');
  timer=setTimeout(()=>lost(ws),10000);
  ws.onclose=e=>{
    if(ws!==socket)return;
    if(e.code===4004){reset();el('retry').textContent='ここで再開';return;}
    if(e.code===4003){expired=true;visible.disconnect();ticket='';rooms.replaceChildren();drafts.clear();draft.value='';pending=undefined;el('label').textContent='Dolphin';reset();DolphinMobile.retain([]);log.replaceChildren();preview('');connect();}else lost(ws);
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
    if(data.type==='activity'||data.type==='activityError'){activity.receive(data);return;}
    if(data.type==='challenge'){
      DolphinMobile.prove(data.nonce,invite).then(proof=>{if(ws===socket&&ws.readyState===1)ws.send(JSON.stringify(proof));})
        .catch(()=>{if(ws===socket){expired=true;connect();}});return;
    }
    if(data.type==='joined'){
      invite='';ticket=data.ticket;activity.online(); retries=0; el('retry').textContent='接続済み';heartbeat();return;
    }
    if(data.type==='restart'){
      pending=undefined;error='PC に再起動の確認カードを表示しました。';el('info').textContent=error;buttons();return;
    }
    if(data.type==='error'){
      restore();error=data.text;el('info').textContent=error;buttons();return;
    }
    if(data.type==='reviewResult'){review.result(data);return;}
    if(data.type==='effortResult'){
      changing=false;error=data.ok?'':'変更できませんでした。ほかの会話の応答・承認が終わってから再確認してください。';
      el('info').textContent=error;buttons();return;
    }
    if(data.type==='view'){
      activity.waiting(data.waiting);
      if(desired && desired!==data.room && data.rooms.some(r=>r.id===desired)){choose(desired);return;}
      if(room!==data.room){
        if(room){const saved=drafts.get(data.room);draft.value=saved?.text||'';preview(saved?.image||'');error='';}
        room=data.room;desired=room;log.replaceChildren();DolphinMobile.retain([]);
        try{localStorage.setItem('dolphin.lastRoom',room);}catch{}
      }
      const options=JSON.stringify(data.rooms);
      if(rooms.catalog!==options){rooms.catalog=options;rooms.replaceChildren(...data.rooms.map(r=>new Option(r.label+(r.pending?' · 承認待ち '+r.pending+'件':''),r.id)));}
      rooms.value=room;showEffort(data.inference);
      if(pending && !data.busy && !data.rows.some(r=>r.id==='chat:'+pending.key)){
        restore();error='送信未確認です。履歴を確認してください。';
      }
      ready=true;render(data);review.update(data);
    }
  };
}
document.querySelector('form').onsubmit=e=>{
  e.preventDefault();if(el('send').disabled||socket?.readyState!==1)return;
  const text=draft.value.trim(), key=crypto.randomUUID();
  for(let i=0;i<image.length;i+=32768)socket.send(JSON.stringify('png:'+image.slice(i,i+32768)));
  socket.send(JSON.stringify({type:'send',room,key,text,image:!!image}));pending={key,text,image};preview('');draft.value='';error='';
  log.append(row('user',text,'あなた · 送信確認中',null,[],pending.image));log.scrollTop=log.scrollHeight;el('info').textContent='送信中…';buttons();
};
draft.oninput=buttons;el('retry').onclick=connect;
window.addEventListener('online',connect);window.addEventListener('offline',connect);
document.addEventListener('visibilitychange',connect);
window.addEventListener('pagehide',()=>{suspended=true;reset();});
window.addEventListener('pageshow',e=>{if(e.persisted){suspended=false;connect();}});connect();`;
