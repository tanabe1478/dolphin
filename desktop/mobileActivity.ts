import {partLabel,panelNotice,panelProgress,partLabels} from '../src/analysisLabel.ts';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {jobRevision,unfinished,type Item} from '../src/jobs.ts';
import type {openDolphin} from '../src/dolphin.ts';

type Core=Awaited<ReturnType<typeof openDolphin>>;
const operation=z.enum(['approve','reject','pause','resume','cancel','guide','read']);
export type Operation=z.infer<typeof operation>;
export const activityRequest=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('activity')}),
  z.strictObject({type:z.literal('act'),token:z.string().regex(/^[a-f0-9]{64}$/),op:operation,answer:z.string().trim().max(2000).optional()}),
]);
export type ActivityRequest=z.infer<typeof activityRequest>;
export type ActivityCard={token:string;section:'inbox'|'jobs';title:string;status:string;at:number;text:string;detail:string;
  actions:Operation[];attention:boolean;question?:boolean;progress?:string};
const labels:Record<string,string>={pending:'承認待ち',queued:'順番待ち',running:'実行中',partial:'一部完了',retry:'再試行待ち',
  paused:'一時停止',blocked:'保留・要確認',unverified:'成果未確認',failed:'失敗',cancelled:'キャンセル済み',completed:'完了'};
const rules:Record<string,string>={'aria-to-linear':'Aria → Linear','morning-briefing':'朝のブリーフィング','weekly-tech-pick':'技術検証の選定'};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

function proposal(item:Item,entries:Item[],displayName:string):Omit<ActivityCard,'token'>{
  const {bot,text}=item;
  const memory=item.kind==='memory';
  const conflict=!memory&&entries.some(other=>unfinished(other,bot)||!!item.delegateTo&&unfinished(other,item.delegateTo));
  const effect=item.parts?[panelNotice(item.parts),...item.parts.map((p,i)=>`${i+1}. ${partLabel(p)}`)].join('\n'):memory?'保存すると今後の会話でモデルに送られます。':item.delegateTo?
    `「${item.delegateName}」に依頼文を共有し、依頼先のモデル・記憶・権限で実行します。`:item.research?'読み取り専用の調査です。':'許可済みの外部操作を実行する場合があります。';
  return {section:'inbox',title:`${displayName} · ${item.parts?'分担分析':memory?'長期記憶':'タスクの開始'}`,at:item.at,text,status:'承認待ち',attention:true,
    actions:conflict?['reject']:['approve','reject'],detail:effect+(conflict?' 未完了のタスクがあります。別の依頼として開始するには PC で確認してください。':'')};
}

// Only the source conversation receives the proposal. Other rooms expose counts, not text.
export async function mobileRooms(core:Core){
  const [bots,entries]=await Promise.all([core.list(),core.approvalContext()]);
  return bots.flatMap(bot=>[undefined,...bot.threads??[]].map(thread=>{
    const local=entries.filter(i=>i.bot===bot.id&&(i.origin??bot.home)===(thread?.home??bot.home));
    const pending=local.filter(i=>i.state==='pending');
    const panel=local.find(i=>i.parts&&i.phase==='running');
    const item=pending.find(i=>i.approvalTask)??pending[0];
    const card=item&&proposal(item,entries,bot.displayName);
    return {bot:bot.id,thread:thread?.key,label:`${bot.displayName} / ${thread?.title??'ホーム'}`,inference:bot.inference,
      analysis:panel?(panel.submission?'結果を統合中':panel.review?.submission&&!panel.review.state?'独立レビュー中':`分担分析中 · ${panel.parts!.length} 担当`):undefined,pending:pending.length,approval:card?{...card,token:digest([item.id,item.bot,card])}:undefined};
  }));
}

// Only return display fields. For mutations, rebuild the allowed actions from the current Core state.
export async function mobileActivity(core:Core,request:ActivityRequest,active:()=>boolean){
  if(!active())throw Error('disconnected');
  const bots=await core.list();
  const name=(id:string)=>bots.find(b=>b.id===id)?.displayName??id;
  const entries=await core.inbox();
  const runs=await core.runs('unread');
  const rows:ActivityCard[]=[];
  let execute:(()=>Promise<unknown>)|undefined;
  function add(id:string,version:string,card:Omit<ActivityCard,'token'>,apply:(op:Operation,answer?:string)=>Promise<unknown>){
    const token=digest([id,version,card]);
    rows.push({...card,token});
    if(request.type==='act' && token===request.token && card.actions.includes(request.op)){
      const {op,answer}=request;
      if((op==='guide'||op==='resume'&&card.question)&&!answer)return;
      if(answer!==undefined&&op!=='guide'&&op!=='resume')return;
      execute=()=>apply(op,answer);
    }
  }
  for(const item of entries){
    if(item.mergedInto)continue;
    const {id,bot,text}=item;
    if(item.state==='pending'){
      const card=proposal(item,entries,name(bot));
      add(id,bot,card,op=>core.decide(bot,id,op==='approve'));
    }else if(item.kind==='worker'&&item.conversation){
      const revision=jobRevision(item);
      const receipts=item.receipts??[];
      const questions=receipts.filter(r=>r.decision==='question');
      const question=!!questions.length||receipts.some(r=>r.decision==='deferred');
      const held=['paused','blocked','unverified','failed'].includes(item.status);
      const working=['running','queued','partial','retry'].includes(item.status);
      const inPanel=!!item.parts&&item.phase==='running';
      const actions:Operation[]=item.stop?[]:held?['resume','cancel']:inPanel?['pause','cancel']:working?['guide','pause','cancel']:[];
      const perspectives=item.parts && [...item.parts,...(item.review?[item.review]:[])].map(p=>{
        const status=p.state?partLabels[p.state]:inPanel&&p.submission?'処理中':'待機中';
        const excerpt=p.result&&p.result.length>300?p.result.slice(0,300)+'…（全文は PC）':p.result;
        return `${partLabel(p)} · ${status}`+(excerpt?'\n'+excerpt:'');
      }).join('\n');
      const detail=[perspectives,item.parts&&held?'再開すると全担当が再分析します。追加のモデル利用が発生します。':'',...questions.map(q=>`回答待ち：${q.note}`),item.pendingCall?'未照合の外部操作があります。再開前に PC で確認してください。':'',item.note,item.result].filter(Boolean).join('\n');
      add(id,revision,{section:'jobs',title:`${name(bot)} · ${item.parts?'分担分析':item.research?'調査':'タスク'}`,text,at:item.updated??item.at,
        status:item.stop?'停止処理中':labels[item.status]??item.status,attention:held,question,
        progress:item.parts?panelProgress(item):`確認済み ${receipts.filter(r=>r.done).length}${item.total?' / '+item.total:''} 件`,
        actions:detail.length>16000?[]:item.pendingCall?actions.filter(a=>a!=='resume'):actions,detail:detail.length>16000?detail.slice(0,16000)+'… 続きと操作は PC で確認してください。':detail},
        (op,answer)=>{
          if(op==='guide'&&answer)return core.guideJob(bot,id,answer,revision);
          if(op==='resume'||op==='pause'||op==='cancel')return core.controlJob(bot,id,op,answer?{batch:item.batch??0,answer}:undefined,revision);
          throw Error('invalid action');
        });
    }
  }
  for(const run of runs){
    if(!run.unread)continue;
    const detail=run.text??String(run.reason??'');
    add('run:'+run.submission,run.bot,{section:'inbox',title:`${name(run.bot)} · 自動実行`,at:run.at,status:run.label,
      attention:true,text:rules[run.rule]??run.rule,detail:detail.length>16000?detail.slice(0,16000)+'… 続きは PC で確認してください。':detail,actions:['read']},
      ()=>core.acknowledgeRun(run.submission));
  }
  if(request.type==='act'){
    if(!execute||!active())throw Error('stale');
    await execute();return [];
  }
  rows.sort((a,b)=>Number(b.attention)-Number(a.attention)||b.at-a.at);
  const budgets={inbox:70000,jobs:70000};
  const visible:ActivityCard[]=[];
  for(const row of rows){
    const length=JSON.stringify(row).length;
    if(length>budgets[row.section])continue;
    visible.push(row);budgets[row.section]-=length;
  }
  return visible;
}
