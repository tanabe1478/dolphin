import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startMobile } from './mobileServer.ts';

// Isolated browser, synthetic identity, virtual platform authenticator. No real Serve or credentials.
const base=await mkdtemp(join(tmpdir(),'dolphin-passkey-'));
const config={origin:'https://pc.demo-test.ts.net',login:'test@example.invalid'};
let host, browser;
try {
  host=await startMobile(base,config,0);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(7500);
  const cdp=await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==config.origin) return route.abort();
    const headers=await req.allHeaders();
    const h={host:url.host,'tailscale-user-login':config.login};
    for(const key of ['cookie','origin','content-type']) if(headers[key]) h[key]=headers[key];
    const {status,body,reply}=await new Promise((resolve,reject)=>{
      const proxied=request({host:'127.0.0.1',port:host.server.address().port,path:url.pathname,method:req.method(),headers:h},res=>{
        const parts=[];
        res.on('data',p=>parts.push(p));
        res.on('end',()=>resolve({status:res.statusCode,reply:res.headers,body:Buffer.concat(parts)}));
      });
      proxied.on('error',reject);proxied.end(req.postDataBuffer());
    });
    if(reply['set-cookie']) reply['set-cookie']=reply['set-cookie'][0];
    delete reply['transfer-encoding'];
    await route.fulfill({status,headers:reply,body});
  });
  const invite=host.auth.invite();
  await page.goto(invite.url);
  assert.equal(page.url(),config.origin+'/');
  const post=path=>page.evaluate(async p=>(await fetch('/'+p,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,path);
  await page.getByText('パスキーを作成',{exact:true}).click();
  await page.getByText(/この番号をPC/).waitFor();
  const pending=host.auth.state().pending;
  assert.equal(await page.locator('#code').textContent(),pending.code);
  assert.equal(await post('login'),403);
  assert.equal(await post('status'),403);
  host.auth.approve(pending.id);
  await page.locator('#action').click();
  await page.getByText(/認証に成功/).waitFor();
  assert.equal(await post('status'),200);
  assert.equal(await post('chat'),403);
  await page.locator('#action').click();
  await page.getByText('パスキーでログイン',{exact:true}).waitFor();
  assert.equal(await post('status'),403);
  await page.locator('#action').click();await page.getByText(/認証に成功/).waitFor();
  host.stop();host=await startMobile(base,config,0);
  assert.equal(await post('status'),403);
  await page.reload();await page.locator('#action').click();
  await page.getByText(/認証に成功/).waitFor();
  host.auth.revoke(pending.id);
  assert.equal(await post('status'),403);
  assert.equal(await post('login'),403);
  console.log('Mobile passkey smoke passed');
} finally {host?.stop();await browser?.close();await rm(base,{recursive:true,force:true,maxRetries:5});}
