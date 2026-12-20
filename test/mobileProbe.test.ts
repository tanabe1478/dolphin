import { once } from 'node:events';
import { request } from 'node:http';
import { WebSocket } from 'ws';
import { expect,test } from 'vitest';
import { startProbe } from '../desktop/mobileProbe.ts';

const origin='https://pc.demo-test.ts.net';
const host=new URL(origin).host;
test('probe accepts only a heartbeat and exposes no application or login routes',async()=>{
  const service=await startProbe(origin,0);
  try {
    const address=service.server.address();
    if(!address || typeof address==='string') throw Error();
    expect(address.address).toBe('127.0.0.1');
    const {port}=address;
    function status(path:string,method='GET',headers:Record<string,string>={}) {
      return new Promise<number>((resolve,reject)=>{
        const req=request({host:'127.0.0.1',port,path,method,headers:{host,...headers}},res=>{res.resume();resolve(res.statusCode!);});
        req.on('error',reject);req.end();
      });
    }
    expect(await status('/')).toBe(200);
    expect(await status('/','GET',{'tailscale-funnel-request':'1'})).toBe(403);
    expect(await status('/','GET',{host:'other'})).toBe(403);
    expect(await status('/','POST')).toBe(403);
    for(const path of ['/chat','/login','/status','/files','/mcp','/auth.sqlite']) expect(await status(path)).toBe(404);
    const dial=(site=origin)=>new WebSocket(`ws://127.0.0.1:${port}/probe`,{headers:{host},origin:site});
    await expect(once(dial('https://other.example'),'open')).rejects.toThrow();
    const ws=dial();await once(ws,'open');
    const reply=once(ws,'message');ws.send('ping');expect((await reply)[0].toString()).toBe('pong');
    const closed=once(ws,'close');ws.send('chat');await closed;
    expect(service.state().replies).toBe(1);
  } finally {service.stop();}
});
