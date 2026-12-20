import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels,fauxAssistantMessage,fauxProvider,fauxToolCall} from '@earendil-works/pi-ai';
import {expect,test} from 'vitest';
import {openDolphin} from '../src/dolphin.ts';
import {mobileActivity,mobileRooms,activityRequest,type Operation} from '../desktop/mobileActivity.ts';
import {jobRevision} from '../src/jobs.ts';

async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),'phone-activity-'));
  const models=createModels(),faux=fauxProvider();models.setProvider(faux.provider);
  const app=await openDolphin(dir,models,'desktop');
  await app.create('alpha',`${faux.getModel().provider}/${faux.getModel().id}`,'demo');
  const read=()=>mobileActivity(app,{type:'activity'},()=>true);
  const act=(token:string,op:Operation,answer?:string)=>mobileActivity(app,{type:'act',token,op,answer},()=>true);
  const propose=async(kind:'memory'|'worker',text:string,thread?:string)=>{
    faux.setResponses([fauxAssistantMessage([fauxToolCall('propose',{kind,text})],{stopReason:'toolUse'}),fauxAssistantMessage('ok')]);
    await app.chat('alpha',text,crypto.randomUUID(),undefined,'followUp',thread);
    return (await read()).find(card=>card.text===text)!;
  };
  return {app,read,act,propose,async close(){await app.close();await rm(dir,{recursive:true,force:true});}};
}

test('phone approval and PC decision can only settle a pending proposal once',async()=>{
  const {app,read,act,propose,close}=await fixture();
  try{
    const item=await propose('memory','tea preferred');
    expect(item.actions).toEqual(['approve','reject']);
    expect(item).not.toHaveProperty('approvalTask');
    const [pending]=await app.inbox();
    const results=await Promise.allSettled([act(item.token,'approve'),app.decide('alpha',pending.id,true)]);
    expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
    expect((await app.settings('alpha')).memory.match(/tea preferred/g)).toHaveLength(1);
    await expect(act(item.token,'reject')).rejects.toThrow();
    expect(await read()).toEqual([]);
  }finally{await close();}
});

test('phone can start a worker, guide it, pause it, resume it and cancel; stale controls fail',async()=>{
  const {app,read,act,propose,close}=await fixture();
  try{
    const proposal=await propose('worker','compare options');
    await expect(mobileActivity(app,{type:'act',token:proposal.token,op:'approve'},()=>false)).rejects.toThrow();
    await act(proposal.token,'approve');
    const [job]=await read();const [entry]=await app.inbox();
    expect(job.actions).toContain('guide');
    await act(job.token,'guide','only two');
    await expect(act(job.token,'guide','only two')).rejects.toThrow();
    await expect(app.controlJob('alpha',entry.id,'pause',undefined,jobRevision(entry))).rejects.toThrow('更新');
    expect((await app.inbox())[0].guidance).toEqual(['only two']);
    await act((await read())[0].token,'pause');
    const [paused]=await read();expect(paused.status).toBe('一時停止');
    await act(paused.token,'resume','go');
    await act((await read())[0].token,'cancel');
    expect((await read())[0].actions).toEqual([]);
  }finally{await close();}
});

test('phone cannot add routing fields, override other work or change approval policy',()=>{
  for(const input of [{type:'activity',bot:'alpha'},{type:'act',token:'a'.repeat(64),op:'approve',separate:['job']},{type:'act',token:'a'.repeat(64),op:'allow'}]){
    expect(activityRequest.safeParse(input).success).toBe(false);
  }
});

test('pending approval is scoped to the origin thread and removed after a PC decision',async()=>{
  const {app,propose,act,close}=await fixture();
  try{
    const thread=await app.createThread('alpha','private');
    const other=await app.createThread('alpha','other');
    const card=await propose('memory','only in source',thread);
    const rooms=await mobileRooms(app);
    expect(rooms.find(r=>r.thread===thread)).toMatchObject({pending:1,approval:card});
    expect(rooms.find(r=>!r.thread)?.approval).toBeUndefined();
    expect(rooms.find(r=>r.thread===other)?.pending).toBe(0);
    const [item]=await app.inbox();await app.decide('alpha',item.id,false);
    expect((await mobileRooms(app)).every(r=>!r.approval)).toBe(true);
    await expect(act(card.token,'approve')).rejects.toThrow();
    expect((await app.settings('alpha')).memory).not.toContain('only in source');
  }finally{await close();}
});
