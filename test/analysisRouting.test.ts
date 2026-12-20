import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage as reply, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { cheaperModel } from '../src/analysisRouting.ts';
import { mobileRooms, mobileActivity } from '../desktop/mobileActivity.ts';

const model = (id:string, input:number, output:number) => ({id,contextWindow:65536,maxTokens:8192,cost:{input,output,cacheRead:0,cacheWrite:0}});
const setup = () => fauxProvider({models:[model('main',3,9),model('cheap',1,3),model('free',0,0),model('mixed',0.1,9.1)]});

test('economy requires reliable prices, compatible context and unchanged endpoint',()=>{
  const {models:[main,cheap,free,mixed]}=setup();
  expect(cheaperModel(main,[free,mixed,{...cheap,contextWindow:4096},{...cheap,provider:'other'},
    {...cheap,api:'other'},{...cheap,baseUrl:'https://other.invalid/'}])).toBeUndefined();
  expect(cheaperModel(free,[cheap])).toBeUndefined();
  expect(cheaperModel(main,[main,free,mixed,cheap])?.id).toBe('cheap');
});

test('one approval pins economy workers, keeps the main model for synthesis and preserves settings across restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'economy-'));
  const models=createModels(),faux=setup();models.setProvider(faux.provider);
  const open=()=>openDolphin(dir,models,'desktop');let app=await open();
  try {
    const base=`${faux.getModel().provider}/main`;
    await app.create('alpha',base,'demo');
    faux.setResponses([reply([fauxToolCall('propose',{kind:'worker',text:'compare',perspectives:['availability','latency'],economy:true})],{stopReason:'toolUse'})]);
    await app.chat('alpha','economy please','request');
    const [{approval}]=await mobileRooms(app);
    expect(approval?.detail).toContain('/cheap'); expect(approval?.detail).toContain('/main');
    await mobileActivity(app,{type:'act',token:approval!.token,op:'approve'},()=>true);
    await app.close();app=await open();
    const seen:string[]=[];
    const respond=(r:{messages:readonly unknown[]},_o:unknown,_s:unknown,m:{id:string})=>{
      const p=JSON.stringify(r.messages);
      if(p.includes('独立分析担当')||p.includes('統合担当'))seen.push(m.id);
      return reply('OK\nresponse');
    };
    faux.setResponses([respond,respond,respond,respond]);
    await app.tick();await app.tick();
    expect(seen).toEqual(['cheap','cheap','main']);
    expect((await app.settings('alpha')).model).toBe(base);
    expect((await app.inbox())[0].status).toBe('completed');
  } finally {await app.close();await rm(dir,{recursive:true,force:true});}
});

async function expertFixture() {
  const dir=await mkdtemp(join(tmpdir(),'experts-'));
  const models=createModels(),faux=setup();models.setProvider(faux.provider);
  const open=()=>openDolphin(dir,models,'desktop');let app=await open();
  const provider=faux.getModel().provider;
  await app.create('alpha',`${provider}/main`,'private-owner');
  await app.create('tester',`${provider}/cheap`,'private-tester','QA');
  await app.create('other',`${provider}/cheap`,'private-other');
  await app.remember('tester','private-memory');
  await app.saveSetting('tester','specialty','','TypeScript、テスト');
  await app.saveSetting('tester','expertBrief','','look for missing edge cases');
  await app.saveSetting('other','specialty','','運用');
  await app.approvalMode('alpha','both');
  const propose=async()=>{
    faux.setResponses([reply([fauxToolCall('propose',{kind:'worker',text:'compare',perspectives:['テスト','運用'],specialists:true})],{stopReason:'toolUse'})]);
    await app.chat('alpha','専門Botを含めて分担','one');
    return (await mobileRooms(app)).find(r=>r.bot==='alpha')!.approval!;
  };
  return {get app(){return app;},faux,propose,async restart(){await app.close();app=await open();},async close(){await app.close();await rm(dir,{recursive:true,force:true});}};
}

test('an opted-in specialist contributes only its public profile, not history, identity or tools',async()=>{
  const f=await expertFixture();
  try {
    const approval=await f.propose();
    expect(approval.detail).toContain('専門Bot「QA」');expect(approval.detail).toContain('look for missing edge cases');
    expect(approval.detail).not.toContain('private-');
    await f.restart();
    await mobileActivity(f.app,{type:'act',token:approval.token,op:'approve'},()=>true);
    const seen:Record<string,string>={};
    const respond=(r:{messages:readonly unknown[]},_o:unknown,_s:unknown,m:{id:string})=>{
      const p=JSON.stringify(r.messages);
      if(p.includes('独立分析担当'))seen[m.id]=p;
      return reply('OK\nresponse');
    };
    f.faux.setResponses([respond,respond,respond,respond]);await f.app.tick();await f.app.tick();
    expect(seen.cheap).toContain('look for missing edge cases');expect(seen.main).not.toContain('look for missing edge cases');
    expect(seen.cheap).not.toMatch(/private-|mcp_call|job_status|propose/);
    expect((await f.app.timeline('tester')).rows).toHaveLength(0);
    expect((await f.app.inbox())[0].status).toBe('completed');
  } finally {await f.close();}
});

test('revocation invalidates outstanding specialist approvals without launching a partial team',async()=>{
  const f=await expertFixture();
  try {
    const approval=await f.propose();
    await f.app.saveSetting('tester','expertBrief','look for missing edge cases','');
    await expect(mobileActivity(f.app,{type:'act',token:approval.token,op:'approve'},()=>true)).rejects.toThrow('参加設定');
    const [pending]=await f.app.inbox();expect(pending.status).toBe('pending');expect(pending.conversation).toBeUndefined();
    await f.app.decide('alpha',pending.id,false);
  } finally {await f.close();}
});

test('ambiguous opt-ins do not cause accidental delegation',async()=>{
  const f=await expertFixture();
  try {
    await f.app.saveSetting('other','specialty','運用','テスト');
    await f.app.saveSetting('other','expertBrief','','other perspective');
    const card=await f.propose();
    expect(card.detail).toContain('依頼元のBotだけ');expect(card.detail).not.toContain('/cheap');
  } finally {await f.close();}
});
