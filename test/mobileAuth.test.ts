import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { expect,test,vi } from 'vitest';
import { mobileConfig,openMobileAuth,authorize } from '../src/mobileAuth.ts';
import { startMobile } from '../desktop/mobileServer.ts';
const config={origin:'https://pc.demo-test.ts.net',login:'test@example.invalid'};

test('only pinned tailnet HTTPS origins and connection status are allowed',()=>{
  for(const origin of ['https://pc.demo-test.ts.net/path','http://pc.demo-test.ts.net','https://localhost','https://pc.demo-test.ts.net.example.com']) {
    expect(mobileConfig.safeParse({...config,origin}).success).toBe(false);
  }
  const principal={subject:config.login,device:'demo'};
  expect(()=>authorize(principal,'connection.status')).not.toThrow();
  for(const action of ['chat','approval','restart','shell','settings','mcp','connection.status.delete']) expect(()=>authorize(principal,action)).toThrow();
});

test('invites are single-use, expire, and cannot be exchanged after cancellation',async()=>{
  const base=await mkdtemp(join(tmpdir(),'dolphin-auth-'));
  const auth=openMobileAuth(base,config);
  const clock=vi.spyOn(Date,'now').mockReturnValue(1000);
  try {
    const invite=()=>new URL(auth.invite().url).hash.slice(1);
    const expired=invite();
    clock.mockReturnValue(301000);
    await expect(auth.register(expired)).rejects.toThrow();
    const cancelled=invite(); auth.cancel();
    await expect(auth.register(cancelled)).rejects.toThrow();
    const code=invite();
    const {browser,options}=await auth.register(code);
    expect(options.authenticatorSelection?.userVerification).toBe('required');
    await expect(auth.register(code)).rejects.toThrow();
    await expect(auth.login(browser)).rejects.toThrow();
    expect(()=>auth.approve('missing')).toThrow();
    expect(()=>auth.authenticate(browser,'')).toThrow();
    expect(auth.state().devices).toEqual([]);
  } finally {clock.mockRestore();auth.close();await rm(base,{recursive:true,force:true});}
});

test('gateway binds loopback, checks identity and Origin, and has no desktop or pairing management routes',async()=>{
  const base=await mkdtemp(join(tmpdir(),'dolphin-auth-'));
  const host=await startMobile(base,config,0);
  try {
    const address=host.server.address();
    if(!address || typeof address==='string') throw Error();
    expect(address.address).toBe('127.0.0.1');
    const send=(path:string,extra:Record<string,string>={},method='POST',body={})=>new Promise<number>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port:address.port,path,method,headers:{host:new URL(config.origin).host,
        'tailscale-user-login':config.login,origin:config.origin,'content-type':'application/json',...extra}},res=>{
        res.resume();res.on('end',()=>resolve(res.statusCode!));
      });
      req.on('error',reject);req.end(method==='GET'?undefined:JSON.stringify(body));
    });
    expect(await send('/',{},'GET')).toBe(200);
    expect(await send('/',{'tailscale-user-login':'other'},'GET')).toBe(403);
    expect(await send('/',{host:'other'},'GET')).toBe(403);
    expect(await send('/logout',{origin:'https://elsewhere.example'})).toBe(403);
    expect(await send('/logout',{'content-type':'text/plain'})).toBe(403);
    for(const path of ['/approve','/revoke','/invite','/chat','/status','/login','/settings','/mcp']) expect(await send(path)).toBe(403);
    const secret=new URL(host.auth.invite().url).hash.slice(1);
    expect(await send('/register',{origin:'https://elsewhere.example'},'POST',{secret})).toBe(403);
    expect(await send('/register',{},'POST',{secret})).toBe(200);
  } finally {host.stop();await rm(base,{recursive:true,force:true});}
});
