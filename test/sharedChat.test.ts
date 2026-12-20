import { randomUUID } from 'node:crypto';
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
const enter=(ws:WebSocket,ticket:string)=>ws.send(JSON.stringify({type:'join',ticket}));
const actions:SharedActions={label:async()=>'demo',read:async()=>({rows:[],partial:'',running:false,waiting:false}),send:async()=>{}};

test('shared QR admits once, reconnects by session ticket, rejects other origins and routing fields',async()=>{
  const send=vi.fn(async()=>{});
  const service=await shareChat(origin,{bot:'alpha'},'alpha',{...actions,send},0);
  const ticket=service.url.split('#')[1];
  try {
    await expect(once(connect(service,'https://wrong.example'),'open')).rejects.toThrow();
    const stranger=connect(service);await once(stranger,'open');
    enter(stranger,'A'.repeat(43));expect((await once(stranger,'close'))[0]).toBe(4003);
    const ws=connect(service);await once(ws,'open');enter(ws,ticket);
    const resume=JSON.parse((await once(ws,'message'))[0].toString()).ticket;
    const duplicate=connect(service);await once(duplicate,'open');enter(duplicate,ticket);
    expect((await once(duplicate,'close'))[0]).toBe(4003);
    const restored=connect(service);await once(restored,'open');enter(restored,resume);
    await once(restored,'message');
    const data={type:'send',key:randomUUID(),text:'hello'};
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
      ...actions, read:t=>app.timeline(t.bot,t.thread),
      send:async(t,id,text)=>{await app.chat(t.bot,text,randomUUID(),undefined,'followUp',t.thread,[],id,true);},
    },0);
    const ws=connect(service);const messages:string[]=[];ws.on('message',data=>messages.push(data.toString()));
    await once(ws,'open');enter(ws,service.url.split('#')[1]);
    await vi.waitFor(()=>expect(messages.at(-1)).toContain('answer pc'));
    ws.send(JSON.stringify({type:'send',key:randomUUID(),text:'phone input'}));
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

test('resume without opt-in and oversized uploads are rejected before chat admission',async()=>{
  const send=vi.fn(async()=>{});
  const service=await shareChat(origin,{bot:'alpha'},'alpha',{...actions,send},0);
  try {
    const ws=connect(service);await once(ws,'open');enter(ws,service.url.split('#')[1]);
    await once(ws,'message');
    const anonymous=connect(service);await once(anonymous,'open');enter(anonymous,'');
    expect((await once(anonymous,'close'))[0]).toBe(4003);
    const closed=once(ws,'close');
    for(let i=0;i<43;i++)ws.send(JSON.stringify('png:'+'A'.repeat(32768)));
    expect((await closed)[0]).toBe(4003);
    expect(send).not.toHaveBeenCalled();
  } finally {service.stop();}
});
