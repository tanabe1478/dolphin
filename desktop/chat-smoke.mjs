import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
import { shareChat } from './sharedChat.ts';

// In-process fake Serve proxy for an isolated Chrome profile. No actual tailnet changes.
const origin='https://pc.demo-test.ts.net';
const host=new URL(origin).host;
const rows=[{id:'1',role:'user',text:'PCで開始'}];
let calls=0;
const service=await shareChat(origin,{bot:'demo'},'PC / 会話',{
  label:async()=>'demo',read:async()=>({rows,partial:'',running:false,waiting:false}),
  send:async(t,id,text)=>{calls++;rows.push({id:'chat:'+id,role:'user',text,mobile:true},{id:'2',role:'assistant',text:'回答です'});},
},0);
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
  let current;
  await page.routeWebSocket('wss://'+host+'/chat',route=>{
    const ws=current=new WebSocket(`ws://127.0.0.1:${port}/chat`,{headers:{host},origin});
    route.onMessage(data=>{
      if(ws.readyState===WebSocket.OPEN) ws.send(data);
      else ws.once('open',()=>ws.send(data));
    });
    route.onClose(()=>ws.close());
    ws.on('message',data=>{route.send(data.toString());});
    ws.on('close',()=>void route.close());
  });
  await page.goto(service.url);
  await page.getByText('PCで開始').waitFor();
  assert.equal(page.url(),origin+'/');
  await page.getByLabel('メッセージ').fill('<b>スマホから</b>');
  await page.getByRole('button',{name:'送信'}).click();
  await page.getByText('回答です').waitFor();
  assert.equal(await page.getByText('<b>スマホから</b>').count(),1);
  assert.equal(await page.locator('article b').count(),0);
  current.terminate();
  await page.getByText('再接続中…').waitFor();
  rows.push({id:'3',role:'user',text:'PCで続行'});
  await page.getByText('PCで続行').waitFor();
  assert.equal(calls,1);
  console.log('Shared mobile chat: PC history, phone reply and reconnect passed');
} finally {await browser?.close();service.stop();}
