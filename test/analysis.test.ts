import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels, fauxAssistantMessage as reply, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { plan } from '../src/analysis.ts';
import { mobileActivity, mobileRooms } from '../desktop/mobileActivity.ts';

const focuses = ['cost-review', 'quality-review'];
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'dolphin-panel-'));
  const models = createModels(), faux = fauxProvider(); models.setProvider(faux.provider);
  const open = () => openDolphin(dir, models, 'desktop');
  let app = await open();
  await app.create('alpha', `${faux.getModel().provider}/${faux.getModel().id}`, 'private-soul');
  await app.remember('alpha', 'private-memory');
  await app.approvalMode('alpha', 'research');
  const thread = await app.createThread('alpha', 'analysis');
  faux.setResponses([reply([fauxToolCall('propose', { kind:'worker', text:'shared-question', perspectives:focuses })], { stopReason:'toolUse' })]);
  await app.chat('alpha', 'private-history', 'request', undefined, 'followUp', thread);
  const [item] = await app.inbox();
  return { get app(){ return app; }, faux, item, thread,
    async restart(){ await app.close(); app = await open(); },
    async close(){ await app.close(); await rm(dir, { recursive:true, force:true }); } };
}

test('bounded, distinct temporary perspectives only', () => {
  for (const input of [['A'], ['A','ａ！'], ['a','b','c','d','e'], ['a',' '], ['a','b\nc'], ['a','b'.repeat(241)]]) expect(() => plan(input)).toThrow();
  expect(plan([' a ', 'b', 'c', 'd'])).toHaveLength(4);
});

test('one approval dispatches concurrent isolated sessions; exactly one synthesis survives reopen and returns to the thread', async () => {
  const f = await fixture();
  const gate = Promise.withResolvers<void>();
  try {
    expect(f.item).toMatchObject({ status:'pending', research:true, parts:focuses.map(focus => ({focus})) });
    await f.restart();
    const rooms = await mobileRooms(f.app);
    const card = rooms.find(r=>r.thread===f.thread)!.approval!;
    expect(card.detail).toContain('quality-review');
    expect(rooms.find(r=>!r.thread)?.approval).toBeUndefined();
    await mobileActivity(f.app, {type:'act',token:card.token,op:'approve'}, ()=>true);
    await expect(f.app.decide('alpha', f.item.id, true)).rejects.toThrow();
    const seen: string[] = [];
    const respond = async (request:{messages: readonly unknown[]}) => {
      const body = JSON.stringify(request.messages);
      if (!body.includes('独立分析担当')) return reply('queued');
      seen.push(body);
      if (seen.length === 2) gate.resolve();
      await gate.promise;
      return reply('OK\n' + (body.includes(focuses[0]) ? 'finding A' : 'finding B'));
    };
    f.faux.setResponses([respond,respond,respond]);
    await f.app.tick();
    expect(seen).toHaveLength(2);
    for (const prompt of seen) {
      expect(prompt).toContain('shared-question');
      expect(prompt).not.toMatch(/private-|job_update|mcp_call|job_status|propose/);
      expect(focuses.filter(focus => prompt.includes(focus))).toHaveLength(1);
    }
    expect((await f.app.inbox())[0]).toMatchObject({ status:'running', parts:[{state:'done'}, {state:'done'}] });
    await f.restart();
    let merge = '';
    f.faux.setResponses([request => { merge=JSON.stringify(request.messages); return reply('OK\nfinal synthesis'); }]);
    await f.app.tick(); await f.restart(); await f.app.tick();
    expect(merge).toContain('finding A'); expect(merge).toContain('finding B');
    expect(merge).not.toMatch(/private-|job_update|mcp_call|job_status|propose/);
    const jobs=await f.app.inbox(); expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({status:'completed',result:'final synthesis',batch:1});
    expect((await f.app.timeline('alpha',f.thread)).rows.filter(r=>r.role==='assistant'&&r.job===f.item.id&&r.text.includes('final synthesis'))).toHaveLength(1);
    expect((await f.app.timeline('alpha')).rows).toHaveLength(0);
  } finally { gate.resolve(); await f.close(); }
});

test('a missing perspective prevents successful completion even if the synthesis claims success', async () => {
  const f=await fixture();
  try {
    await f.app.decide('alpha',f.item.id,true);
    const answer = (req:{messages: readonly unknown[]}) => {
      const body=JSON.stringify(req.messages);
      return reply(!body.includes('独立分析担当')?'queued':body.includes(focuses[0])?'OK\nanswer':'BLOCKED\nneed details');
    };
    f.faux.setResponses([answer,answer,answer,reply('OK\nmerge')]);
    await f.app.tick(); await f.app.tick();
    const [job]=await f.app.inbox();
    expect(job.status).toBe('blocked'); expect(job.result).toContain('quality-review');
    await f.app.controlJob('alpha',job.id,'resume',{batch:1,answer:'new facts'});
    expect((await f.app.inbox())[0].parts?.every(p=>!p.result&&!p.submission)).toBe(true);
    f.faux.setResponses([reply('oops'),reply('oops')]);
    await f.app.tick();
    expect((await f.app.inbox())[0].status).not.toBe('completed');
  } finally { await f.close(); }
});

test('rejection settles the one plan without any analyst or synthesis submissions', async () => {
  const f=await fixture();
  try {
    const [approval]=await mobileActivity(f.app,{type:'activity'},()=>true);
    expect(approval.detail).toContain('cost-review'); expect(approval.detail).toContain('quality-review');
    expect(approval.detail).toContain('追加のモデル利用');
    await f.app.decide('alpha',f.item.id,false);
    f.faux.setResponses([reply('rejected')]); await f.app.tick();
    const [item]=await f.app.inbox();
    expect(item.status).toBe('rejected'); expect(item.conversation).toBeUndefined();
    expect(item.parts?.some(p=>p.conversation)).toBe(false);
  } finally { await f.close(); }
});

test('pause aborts every active analyst; a stale phone operation cannot cancel a fresh round', async () => {
  const f=await fixture(); const entered=Promise.withResolvers<void>(), release=Promise.withResolvers<void>();
  let running=0, aborted=0;
  try {
    await f.app.decide('alpha',f.item.id,true);
    const answer=async (req:{messages: readonly unknown[]}, options?:{signal?:AbortSignal})=>{
      if (!JSON.stringify(req.messages).includes('独立分析担当')) return reply('queued');
      options?.signal?.addEventListener('abort',()=>{ if (++aborted===2) release.resolve(); },{once:true});
      if (++running===2) entered.resolve();
      await release.promise; return reply('OK\ninterrupted');
    };
    f.faux.setResponses([answer,answer,answer]);
    const tick=f.app.tick(); await entered.promise;
    const [card]=await mobileActivity(f.app,{type:'activity'},()=>true);
    expect(card.actions).toEqual(['pause','cancel']);
    await mobileActivity(f.app,{type:'act',op:'pause',token:card.token},()=>true);
    await tick; expect(aborted).toBe(2);
    expect((await f.app.inbox())[0].status).toBe('paused');
    await f.restart();
    await f.app.controlJob('alpha',f.item.id,'resume');
    await expect(mobileActivity(f.app,{type:'act',op:'cancel',token:card.token},()=>true)).rejects.toThrow();
    f.faux.setResponses([reply('OK\nfirst'),reply('OK\nsecond')]);
    await f.app.tick(); await f.app.controlJob('alpha',f.item.id,'cancel');
    await f.restart(); await f.app.tick();
    expect((await f.app.inbox())[0]).toMatchObject({status:'cancelled',batch:2});
    await expect(f.app.controlJob('alpha',f.item.id,'resume')).rejects.toThrow();
  } finally { release.resolve(); await f.close(); }
});

test('progress is visible before the slowest analyst finishes and only the source room sees it', async () => {
  const f=await fixture(); const release=Promise.withResolvers<void>();
  try {
    await f.app.decide('alpha',f.item.id,true);
    const respond = async (req:{messages: readonly unknown[]}) => {
      const prompt=JSON.stringify(req.messages);
      if(!prompt.includes('独立分析担当'))return reply('queued');
      if(prompt.includes(focuses[0]))await release.promise;
      return reply('OK\nquality checked');
    };
    f.faux.setResponses([respond,respond,respond]);
    const tick=f.app.tick();
    try {
      await expect.poll(async()=> (await f.app.inbox())[0].parts?.[1].state).toBe('done');
      const rooms=await mobileRooms(f.app);
      expect(rooms.find(r=>r.thread===f.thread)?.analysis).toContain('分担分析');
      expect(rooms.find(r=>!r.thread)?.analysis).toBeUndefined();
      expect((await mobileActivity(f.app,{type:'activity'},()=>true))[0].progress).toContain('1 / 2');
    } finally { release.resolve(); await tick; }
  } finally { await f.close(); }
});

test('a new panel cannot be smuggled into a memory proposal or delegated to another bot', async () => {
  const f=await fixture();
  try {
    await f.app.approvalMode('alpha','both');
    await f.app.create('beta',(await f.app.settings('alpha')).model,'demo');
    const requests:Record<string,string>[]=[{kind:'memory'},{kind:'worker',delegateTo:'beta'}];
    for (const request of requests) {
      f.faux.setResponses([reply([fauxToolCall('propose',{...request,text:'invalid',perspectives:focuses})],{stopReason:'toolUse'}),reply('not allowed')]);
      await f.app.chat('alpha','invalid',crypto.randomUUID());
    }
    expect(await f.app.inbox()).toHaveLength(1);
    expect((await f.app.settings('alpha')).memory).not.toContain('invalid');
  } finally { await f.close(); }
});

test('a truncated synthesis is never marked complete even when its first line says OK', async()=>{
  const f=await fixture();
  try {
    await f.app.decide('alpha',f.item.id,true);
    f.faux.setResponses([reply('OK\na'),reply('OK\nb'),reply('OK\nc'),reply('OK\npartial',{stopReason:'length'})]);
    await f.app.tick(); await f.app.tick();
    expect((await f.app.inbox())[0].status).not.toBe('completed');
  } finally { await f.close(); }
});

test.each(['OK','BLOCKED'])('implementation candidates are reviewed together in a fresh session and review %s gates completion',async verdict=>{
  const dir=await mkdtemp(join(tmpdir(),'code-panel-'));
  const models=createModels(),faux=fauxProvider();models.setProvider(faux.provider);
  const open=()=>openDolphin(dir,models,'desktop');let app=await open();
  try {
    for(const files of [['a.ts','A.ts'],['/root.ts','ok.ts'],['../outside.ts','ok.ts'],['only.ts']])expect(()=>plan(focuses,undefined,files)).toThrow();
    await app.create('alpha',`${faux.getModel().provider}/${faux.getModel().id}`,'private-soul');
    const files=['lib/calc.ts','test/calc.test.ts'];
    faux.setResponses([reply([fauxToolCall('propose',{kind:'worker',text:'sum',perspectives:['implement','tests'],files})],{stopReason:'toolUse'})]);
    await app.chat('alpha','draft code','request');
    const card=(await mobileRooms(app))[0].approval!;
    expect(card.detail).toContain(files[0]);expect(card.detail).toContain('静的レビュー');
    await mobileActivity(app,{type:'act',token:card.token,op:'approve'},()=>true);
    const responses:string[]=[];
    const run=(r:{messages:readonly unknown[]})=>{
      const p=JSON.stringify(r.messages);
      if(!p.includes('並列実装担当'))return reply('queued');
      responses.push(p);return reply(p.includes('implement')?'OK\nexport const sum = (a,b)=>a+b;':'OK\nassert.equal(sum(1,2),3);');
    };
    let review='',merge='';
    faux.setResponses([run,run,run,r=>{review=JSON.stringify(r.messages);return reply(verdict+'\nreview note');},
      r=>{merge=JSON.stringify(r.messages);return reply('OK\nend');}]);
    await app.tick();await app.close();app=await open();await app.tick();
    expect(responses).toHaveLength(2);expect(responses.every(p=>!p.includes('private-soul'))).toBe(true);
    expect(review).toContain('独立レビュー担当');expect(review).toContain('export const sum');expect(review).toContain('assert.equal');
    expect(review).not.toMatch(/private-soul|mcp_call|job_update/);
    await app.close();app=await open();await app.tick();await app.tick();
    expect(merge).toContain('review note');
    const [job]=await app.inbox();expect(job.status).toBe(verdict==='OK'?'completed':'blocked');
    expect(job.result).toContain('未適用・未実行');expect(job.log).toHaveLength(1);
    expect(job.parts?.map(p=>p.file)).toEqual(files);
    expect((await app.timeline('alpha')).rows.filter(r=>r.job)).toHaveLength(1);
  } finally {await app.close();await rm(dir,{recursive:true,force:true});}
});
