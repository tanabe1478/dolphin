import { randomUUID,generateKeyPairSync,sign,createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect,test,vi } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { shareChat,type SharedActions } from '../desktop/sharedChat.ts';

const origin='https://pc.demo-test.ts.net';
function connect(service:Awaited<ReturnType<typeof shareChat>>,site=origin){
  const address=service.server.address();if(!address || typeof address==='string')throw Error();
  return new WebSocket(`ws://127.0.0.1:${address.port}/chat`,{headers:{host:new URL(origin).host},origin:site});
}
const phone=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const first=phone();
const route=(thread?:string)=>createHash('sha256').update(JSON.stringify(['alpha',thread])).digest('hex');
function enter(ws:WebSocket,ticket:string,pair=first){
  ws.once('message',raw=>{
    const {nonce}=JSON.parse(raw.toString());
    const publicKey=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
    const signature=sign('sha256',Buffer.from(`Dolphin Mobile v1|${origin}|${nonce}`),{key:pair.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
    ws.send(JSON.stringify({type:'prove',ticket,publicKey,signature}));
  });
}
const actions:SharedActions={rooms:async()=>[{bot:'alpha',label:'demo'}],read:async()=>({rows:[],partial:'',running:false,waiting:false}),send:async()=>{}};

test('shared QR admits once, reconnects by device proof, rejects other origins and routing fields',async()=>{
  const send=vi.fn(async()=>{});
  const service=await shareChat(origin,{bot:'alpha'},'alpha',{...actions,send},0);
  const ticket=service.url.split('#')[1];
  try {
    await expect(once(connect(service,'https://wrong.example'),'open')).rejects.toThrow();
    const stranger=connect(service);
    enter(stranger,'A'.repeat(43));expect((await once(stranger,'close'))[0]).toBe(4003);
    const ws=connect(service);enter(ws,ticket);
    await vi.waitFor(()=>expect(service.state().paired).toBe(true));
    const duplicate=connect(service);enter(duplicate,ticket,phone());
    expect((await once(duplicate,'close'))[0]).toBe(4003);
    const restored=connect(service);enter(restored,'');
    await once(restored,'message');await once(restored,'message');
    const data={type:'send',room:route(),key:randomUUID(),text:'hello'};
    restored.send(JSON.stringify(data));restored.send(JSON.stringify(data));
    restored.send(JSON.stringify({...data,bot:'other'}));await once(restored,'close');
    expect(send).toHaveBeenCalledTimes(1);
  } finally {service.stop();}
});

test('PC and phone use one durable conversation with identical MCP approval behavior',async()=>{
  const base=await mkdtemp(join(tmpdir(),'dolphin-shared-'));
  const models=createModels(), faux=fauxProvider();models.setProvider(faux.provider);
  await writeFile(join(base,'mcp.json'),JSON.stringify({mcpServers:{demo:{command:process.execPath,
    args:[fileURLToPath(new URL('./fixtures/mcp.mjs',import.meta.url))],allow:{alpha:['lookup']}}}}));
  const decisions:string[]=[], results:string[]=[];
  const app=await openDolphin(base,models,'desktop',undefined,async req=>{decisions.push(req.input);return decisions.length===1;});
  let service:Awaited<ReturnType<typeof shareChat>>|undefined;
  try {
    await app.create('alpha',`${faux.getModel().provider}/${faux.getModel().id}`,'test');
    const thread=await app.createThread('alpha','selected');
    await app.changeToolRule('alpha',{server:'demo',tool:'lookup',mode:'ask'},'allow');
    faux.setResponses(['pc','phone','phone2'].flatMap(query=>[
      fauxAssistantMessage([fauxToolCall('mcp_call',{server:'demo',name:'lookup',arguments:{query}})],{stopReason:'toolUse'}),
      req=>{results.push(JSON.stringify(req.messages.at(-1)));return fauxAssistantMessage('answer '+query);},
    ]));
    await app.chat('alpha','pc input',randomUUID(),undefined,'followUp',thread);
    service=await shareChat(origin,{bot:'alpha',thread},'selected',{
      ...actions,rooms:async()=>[{bot:'alpha',thread,label:'selected'}], read:t=>app.timeline(t.bot,t.thread),
      send:async(t,id,text)=>{await app.chat(t.bot,text,randomUUID(),undefined,'followUp',t.thread,[],id,true);},
    },0);
    const ws=connect(service);const messages:string[]=[];ws.on('message',data=>messages.push(data.toString()));
    enter(ws,service.url.split('#')[1]);
    await vi.waitFor(()=>expect(messages.at(-1)).toContain('answer pc'));
    ws.send(JSON.stringify({type:'send',room:route(thread),key:randomUUID(),text:'phone input'}));
    await vi.waitFor(()=>expect(messages.at(-1)).toContain('answer phone'),{timeout:7000});
    expect(decisions.map(s=>JSON.parse(s).query)).toEqual(['pc','phone']);
    expect(results[0]).toContain('found:pc');expect(results[1]).toContain('declined');
    expect(messages.join('')).not.toContain('found:pc');
    expect((await app.timeline('alpha',thread)).rows.filter(r=>r.role==='user')).toMatchObject([{text:'pc input'},{text:'phone input',mobile:true}]);
    expect((await app.timeline('alpha')).rows).toHaveLength(0);
    await app.changeToolRule('alpha',{server:'demo',tool:'lookup',mode:'allow'},'ask');
    await app.chat('alpha','allowed',randomUUID(),undefined,'followUp',thread,[],randomUUID(),true);
    expect(results[2]).toContain('found:phone2');expect(decisions).toHaveLength(2);
  } finally {service?.stop();await app.close();await rm(base,{recursive:true,force:true});}
},15000);

test('unregistered device and oversized uploads are rejected before chat admission',async()=>{
  const send=vi.fn(async()=>{});
  const service=await shareChat(origin,{bot:'alpha'},'alpha',{...actions,send},0);
  try {
    const ws=connect(service);enter(ws,service.url.split('#')[1]);
    await vi.waitFor(()=>expect(service.state().paired).toBe(true));
    const anonymous=connect(service);enter(anonymous,'',phone());
    expect((await once(anonymous,'close'))[0]).toBe(4003);
    const closed=once(ws,'close');
    for(let i=0;i<43;i++)ws.send(JSON.stringify('png:'+'A'.repeat(32768)));
    expect((await closed)[0]).toBe(4003);
    expect(send).not.toHaveBeenCalled();
  } finally {service.stop();}
});

test('device registration survives service restart, but manual removal invalidates old enrollment',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'mobile-device-test-'));
  const {deviceStore}=await import('../desktop/mobileDevice.ts');
  const start=()=>shareChat(origin,{bot:'alpha'},'demo',actions,0,deviceStore(dir).read(),deviceStore(dir).save);
  let service=await start();
  try{
    const ticket=service.url.split('#')[1];
    const ws=connect(service);enter(ws,ticket);
    await vi.waitFor(()=>expect(deviceStore(dir).read()?.origin).toBe(origin));
    service.stop();service=await start();
    const resumed=connect(service);enter(resumed,'');
    await vi.waitFor(()=>expect(service.state().connected).toBe(true));
    const closed=once(resumed,'close');
    deviceStore(dir).revoke();service.stop(true);
    expect((await closed)[0]).toBe(4003);
    service=await start();
    const revoked=connect(service);enter(revoked,ticket);
    expect((await once(revoked,'close'))[0]).toBe(4003);
    expect(deviceStore(dir).read()).toBeUndefined();
  }finally{service.stop();await rm(dir,{recursive:true,force:true});}
});

test('a stale send cannot be redirected after switching conversations',async()=>{
  const send=vi.fn(async()=>{});
  const service=await shareChat(origin,{bot:'alpha'},'home',{...actions,send,
    rooms:async()=>[{bot:'alpha',label:'home'},{bot:'alpha',thread:'two',label:'other'}]},0);
  try{
    const ws=connect(service);const views:string[]=[];
    ws.on('message',raw=>{const item=JSON.parse(raw.toString());if(item.type==='view')views.push(item.room);});
    enter(ws,service.url.split('#')[1]);
    await vi.waitFor(()=>expect(views).toEqual([route()]));
    ws.send(JSON.stringify({type:'select',room:route('two')}));
    await vi.waitFor(()=>expect(views.at(-1)).toBe(route('two')));
    ws.send(JSON.stringify({type:'send',room:route(),key:randomUUID(),text:'old draft'}));
    expect((await once(ws,'close'))[0]).toBe(4003);expect(send).not.toHaveBeenCalled();
  }finally{service.stop();}
});

test('inline decision requires the presented card and its original room; another room only exposes a count',async()=>{
  const token='a'.repeat(64);
  const activity=vi.fn(async()=>[]);
  const service=await shareChat(origin,{bot:'alpha'},'home',{...actions,activity,
    rooms:async()=>[{bot:'alpha',label:'home'},{bot:'alpha',thread:'two',label:'thread',pending:1,
      approval:{token,at:1,title:'demo',section:'inbox',text:'private proposal',detail:'review',status:'承認待ち',attention:true,actions:['approve','reject']}}]},0);
  try{
    const ws=connect(service);const messages:string[]=[];
    ws.on('message',data=>messages.push(data.toString()));enter(ws,service.url.split('#')[1]);
    await vi.waitFor(()=>expect(messages.at(-1)).toContain('"pending":1'));
    expect(messages.join('')).not.toContain('private proposal');
    const review={type:'review',room:route('two'),token,op:'approve'};
    ws.send(JSON.stringify(review));
    await vi.waitFor(()=>expect(messages.some(m=>m.includes('"applied":false'))).toBe(true));
    expect(activity).not.toHaveBeenCalled();
    ws.send(JSON.stringify({type:'select',room:route('two')}));
    await vi.waitFor(()=>expect(messages.at(-1)).toContain('private proposal'));
    ws.send(JSON.stringify(review));
    await vi.waitFor(()=>expect(activity).toHaveBeenCalledTimes(1));
  }finally{service.stop();}
});
