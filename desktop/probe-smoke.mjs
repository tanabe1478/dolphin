import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
import { startProbe } from './mobileProbe.ts';

// In-process fake Serve proxy for an isolated Chrome profile. No actual tailnet changes.
const origin='https://pc.demo-test.ts.net';
const host=new URL(origin).host;
const service=await startProbe(origin,0);
const port=service.server.address().port;
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(15000);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    const response=await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path:url.pathname,headers:{host}},res=>{
        const parts=[];res.on('data',chunk=>parts.push(chunk));res.on('end',()=>resolve({status:res.statusCode,
          headers:{'content-type':res.headers['content-type'],'content-security-policy':res.headers['content-security-policy']},body:Buffer.concat(parts)}));
      });req.on('error',reject);req.end();
    });
    await route.fulfill(response);
  });
  let current,drop=false;
  await page.routeWebSocket('wss://'+host+'/probe',route=>{
    const ws=current=new WebSocket(`ws://127.0.0.1:${port}/probe`,{headers:{host},origin});
    route.onMessage(data=>{
      if(ws.readyState===WebSocket.OPEN) ws.send(data);
      else ws.once('open',()=>ws.send(data));
    });
    route.onClose(()=>ws.close());
    ws.on('message',data=>{if(!drop) route.send(data.toString());});
    ws.on('close',()=>void route.close());
  });
  await page.goto(origin);
  await page.getByText('接続中 · 正常').waitFor();
  assert.equal(await page.locator('#count').innerText(),'0');
  current.terminate();
  await page.locator('main').getByText('1',{exact:true}).waitFor();
  drop=true;
  await page.getByText(/切断/).waitFor();
  drop=false;
  await page.locator('main').getByText('2',{exact:true}).waitFor();
  await page.getByText('今すぐ再接続').click();
  await page.locator('main').getByText('3',{exact:true}).waitFor();
  assert.equal(service.state().connections,1);
  console.log('Mobile probe: disconnect, heartbeat timeout and manual reconnect passed');
} finally {await browser?.close();service.stop();}
