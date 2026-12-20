import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {ActivityCard,ActivityRequest,Operation} from '../desktop/mobileActivity.ts';
import './mobileActivity.css';

type Response={type:'activity';cards:ActivityCard[];applied:boolean}|{type:'activityError';message:string};
type Tab='chat'|'inbox'|'jobs';
const label:Record<Operation,string>={approve:'承認',reject:'却下',read:'確認済みにする',pause:'一時停止',resume:'再開',guide:'追加指示を送る',cancel:'タスクをキャンセル'};
function Card({item,disabled,run}:{item:ActivityCard;disabled:boolean;run:(request:ActivityRequest)=>void}){
  const [text,set]=useState('');
  const [confirm,choose]=useState<Operation|null>(null);
  const editing=item.actions.includes('guide')||item.actions.includes('resume');
  const answer=text.trim();
  function act(op:Operation){
    const input=op==='guide'||op==='resume'?answer:undefined;
    run({type:'act',op,token:item.token,...input?{answer:input}:{}});choose(null);
  }
  return <section className="phone-card">
    <small>{item.title} · {new Date(item.at).toLocaleString('ja-JP')}</small>
    <strong>{item.status}{item.progress?' · '+item.progress:''}</strong>
    <p>{item.text}</p>
    {item.detail && <details open={item.attention}><summary>内容を確認</summary><p>{item.detail}</p></details>}
    {editing && !confirm && <textarea aria-label="回答・追加指示" maxLength={2000} disabled={disabled} value={text} onChange={e=>set(e.target.value)}
      placeholder={item.question?'回答を入力してください':'追加指示（任意）'} />}
    {confirm ? <div className="phone-confirm" role="group" aria-label="操作の確認">
      <strong>「{label[confirm]}」を実行しますか？</strong>
      {(confirm==='guide'||confirm==='resume')&&answer&&<p>{answer}</p>}
      {confirm==='cancel'&&<p>実行済みの外部操作は取り消されません。</p>}
      {confirm==='resume'&&<p>実行状況と外部操作の結果を照合してから再開してください。</p>}
      <button disabled={disabled} onClick={()=>choose(null)}>戻る</button>
      <button disabled={disabled} onClick={()=>act(confirm)}>確定：{label[confirm]}</button>
    </div> : item.actions.map(op=><button key={op} disabled={disabled||(!answer&&(op==='guide'||op==='resume'&&item.question))}
      onClick={()=>op==='read'?act(op):choose(op)}>{label[op]}</button>)}
  </section>;
}
export function activity(node:HTMLElement,send:(input:ActivityRequest)=>boolean){
  const root=createRoot(node);
  let online=false,busy=false,changing=false,waiting=false,message='',cards:ActivityCard[]=[],tab:Tab='chat';
  let timer:ReturnType<typeof setTimeout>|undefined;
  function request(input:ActivityRequest){
    if(!online||busy)return;
    if(!send(input)){message='再接続してください。';render();return;}
    busy=true;changing=input.type==='act';message='';render();
    timer=setTimeout(()=>{busy=false;cards=[];message='応答を確認できません。更新して結果を確認してください。';render();},20000);
  }
  function select(next:Tab){
    tab=next;document.body.classList.toggle('phone-panel',tab!=='chat');
    if(next!=='chat'&&!busy){cards=[];request({type:'activity'});}
    render();
  }
  function render(){
    const visible=cards.filter(c=>c.section===tab);
    root.render(<>
      <nav aria-label="画面切替">{(['chat','inbox','jobs'] as const).map(id=><button key={id} aria-pressed={tab===id} onClick={()=>select(id)}>
        {id==='chat'?'チャット':id==='jobs'?'タスク':waiting?'Inbox •':'Inbox'}</button>)}</nav>
      {tab!=='chat'&&<div className="phone-feed" key={tab}>
        <button disabled={busy||!online} onClick={()=>request({type:'activity'})}>更新</button>
        <span role="status">{!online?'再接続待ち':busy?'処理中…':message||`${visible.length} 件`}</span>
        <small>{tab==='inbox'?'承認待ち・未読の定期実行報告':'判断が必要なタスクを優先して表示'} · 一部のみ表示。全件は PC で確認</small>
        {!busy&&online&&!message&&!visible.length&&<p>{tab==='inbox'?'表示する承認待ち・未読報告はありません。':'表示するタスクはありません。'}</p>}
        {visible.map(item=><Card key={item.token} item={item} disabled={busy||!online} run={request}/>)}
      </div>}
    </>);
  }
  render();
  return {
    online(){online=true;if(tab!=='chat')request({type:'activity'});render();},
    offline(){clearTimeout(timer);online=false;busy=false;cards=[];if(changing)message='操作結果を更新して確認してください。';changing=false;render();},
    waiting(value:boolean){if(waiting!==value){waiting=value;render();}},
    receive(data:Response){
      clearTimeout(timer);busy=false;changing=false;
      if(data.type==='activity'){cards=data.cards;message=data.applied?'操作を受け付けました。':'';}
      else{cards=[];message=data.message;}
      render();
    },
  };
}
