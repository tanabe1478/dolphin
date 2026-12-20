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

type ReviewView={room:string;approval?:ActivityCard;rooms:{id:string;label:string;pending:number}[]};
type Review={type:'review';room:string;token:string;op:'approve'|'reject'};
// A sibling of the transcript: streaming updates cannot remove the confirmation being reviewed.
export function inlineReview(node:HTMLElement,send:(input:Review)=>boolean,jump:(room:string)=>void,reload:()=>void){
  const root=createRoot(node);
  let view:ReviewView|undefined,submitted:Review|undefined,notice='',uncertain=false;
  let timeout:ReturnType<typeof setTimeout>|undefined;
  function clear(){clearTimeout(timeout);submitted=undefined;notice='';uncertain=false;}
  function run(input:ActivityRequest){
    if(submitted||!view||input.type!=='act'||input.token!==view.approval?.token||!(input.op==='approve'||input.op==='reject'))return;
    const decision:Review={type:'review',room:view.room,token:input.token,op:input.op};
    if(!send(decision)){uncertain=true;notice='再接続して最新の状態を確認してください。';render();return;}
    submitted=decision;notice='処理中…';render();
    timeout=setTimeout(()=>{uncertain=true;notice='操作結果を確認できません。再取得してください。';render();},20000);
  }
  function render(){
    if(!view){root.render(null);return;}
    const {room,rooms,approval}=view;
    const count=rooms.find(r=>r.id===room)?.pending??0;
    const others=rooms.filter(r=>r.id!==room&&r.pending>0);
    const next=others[0];
    root.render(<>
      {notice&&<div role="status" className="review-status">{notice}
        {uncertain?<button onClick={reload}>再取得</button>:!submitted&&<button onClick={()=>{notice='';render();}}>閉じる</button>}
      </div>}
      {approval&&<div role="region" aria-label="この会話の承認待ち">
        {count>1&&<small>この会話で承認待ち {count} 件 · 1件ずつ確認</small>}
        <Card key={approval.token} item={approval} disabled={!!submitted||uncertain} run={run}/>
      </div>}
      {!approval&&next&&<button className="review-jump" onClick={()=>jump(next.id)}>
        承認待ち {others.reduce((n,r)=>n+r.pending,0)} 件 · {next.label} を開く →
      </button>}
    </>);
  }
  return {
    reset(){clear();view=undefined;render();},
    update(next:ReviewView){
      if(view?.room!==next.room)clear();
      else if(view.approval?.token!==next.approval?.token && !submitted && next.approval)notice='';
      view=next;render();
    },
    result(data:{room:string;token:string;applied:boolean}){
      if(!submitted||submitted.room!==data.room||submitted.token!==data.token)return;
      notice=data.applied?(submitted.op==='approve'?'承認しました。':'却下しました。'):'最新の状態を再確認してください。';
      if(data.applied&&view?.approval?.token===submitted.token)view={...view,approval:undefined};
      clearTimeout(timeout);submitted=undefined;uncertain=false;render();
    },
  };
}
