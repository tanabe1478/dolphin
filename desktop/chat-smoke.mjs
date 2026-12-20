import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chromium } from 'playwright-core';
import { WebSocket } from 'ws';
const { shareChat }=await import(process.argv.includes('--built')?'../dist/desktop/sharedChat.js':'./sharedChat.ts');

// In-process fake Serve proxy for an isolated Chrome profile. No actual tailnet changes.
const origin='https://pc.demo-test.ts.net';
const host=new URL(origin).host;
const rows=[{id:'1',role:'user',text:'PCで開始'}];
let calls=0, received;
rows.push({id:'chart',role:'assistant',text:'```dolphin-viz\n{"title":"スマホ図表","views":[{"type":"table","title":"検証","columns":["項目"],"rows":[["みかん"],["りんご"]]}]}\n```'});
let device,inline,analysis;
const otherRows=[{id:'4',role:'user',text:'別の会話'}];
const inference={model:'demo/think',value:'default',options:['default','low','high']};
const decisions=[];
const sample=[{section:'inbox',token:'a'.repeat(64),title:'テスト · 長期記憶',at:1,text:'短い回答',detail:'記憶に保存',status:'承認待ち',attention:true,actions:['approve','reject']},
  {section:'jobs',token:'b'.repeat(64),title:'テスト · タスク',at:2,text:'調査を再開',detail:'対象は？',status:'保留',attention:true,actions:['resume'],question:true}];
const start=()=>shareChat(origin,{bot:'demo'},'PC / 会話',{
  activity:async input=>{
    if(input.type==='act'){decisions.push(input);if(input.token===inline?.token)inline=undefined;return [];}
    return sample.filter(card=>!decisions.some(d=>d.token===card.token));
  },
  effort:async(target,info,value)=>{assert.equal(target.bot,'demo');inference.value=value;},
  rooms:async()=>[{bot:'demo',inference,label:'ホーム'},{bot:'another',label:'別のBot',pending:inline?1:0,approval:inline,analysis}],read:async t=>({rows:t.bot==='demo'?rows:otherRows,partial:'',running:false,waiting:false}),
  send:async(t,id,text,active,image)=>{calls++;received=image;rows.push({id:'chat:'+id,role:'user',text,mobile:true,images:image?['data:image/png;base64,'+image]:[]},{id:'reply'+id,role:'assistant',text:'回答です'});},
},0,device,d=>{device=d;});
let service=await start();
let port=service.server.address().port;
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    const headers={host};
    for(const [name,value] of Object.entries(route.request().headers())) if(['origin','x-dolphin-session','x-remember','x-preview'].includes(name))headers[name]=value;
    const response=await new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path:url.pathname,method:route.request().method(),headers},res=>{
        const parts=[];res.on('data',chunk=>parts.push(chunk));res.on('end',()=>resolve({status:res.statusCode,
          headers:{...res.headers,'set-cookie':res.headers['set-cookie']?.[0]??''},body:Buffer.concat(parts)}));
      });req.on('error',reject);req.end();
    });
    if(!response.headers['set-cookie'])delete response.headers['set-cookie'];
    await route.fulfill(response);
  });
  let current;
  await page.routeWebSocket('wss://'+host+'/chat',async route=>{
    const cookie=(await page.context().cookies(origin)).map(c=>c.name+'='+c.value).join('; ');
    const ws=current=new WebSocket(`ws://127.0.0.1:${port}/chat`,{headers:{host,cookie},origin});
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
  const icons=await page.evaluate(async()=>{
    const manifest=await (await fetch('/manifest.webmanifest')).json();
    return Promise.all(manifest.icons.map(async icon=>{const img=new Image();img.src=icon.src;await img.decode();return img.width;}));
  });
  assert.deepEqual(icons,[192,512]);
  await page.getByText('スマホ図表').waitFor();
  await page.getByLabel('表を検索').fill('みかん');
  assert.equal(await page.getByText('りんご').count(),0);
  page.once('dialog',dialog=>dialog.accept());
  await page.getByLabel('エフォート').selectOption('high');
  await page.waitForFunction(()=>document.querySelector('#effort').value==='high');
  await page.getByLabel('メッセージ').fill('ホームの下書き');
  await page.locator('#rooms').selectOption({index:1});
  await page.getByText('別の会話').waitFor();
  assert.equal(await page.getByText('PCで開始').count(),0);
  assert.ok(await page.locator('#effort').isHidden());
  assert.equal(await page.getByLabel('メッセージ').inputValue(),'');
  await page.locator('#rooms').selectOption({index:0});
  await page.getByText('PCで開始').waitFor();
  assert.equal(await page.getByLabel('メッセージ').inputValue(),'ホームの下書き');
  await page.locator('#rooms').selectOption({index:1});
  await page.getByText('別の会話').waitFor();
  service.stop();service=await start();port=service.server.address().port;
  await page.reload();await page.getByText('別の会話').waitFor();
  await page.locator('#rooms').selectOption({index:0});
  await page.getByText('PCで開始').waitFor();
  await page.reload();await page.getByText('PCで開始').waitFor();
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
  await page.locator('#file').setInputFiles('assets/icon/dolphin-256.png');
  await page.locator('#preview img').waitFor();
  await page.locator('#remove').click();
  assert.ok(await page.locator('#send').isDisabled());
  await page.locator('#file').setInputFiles('assets/icon/dolphin-512.png');
  await page.locator('#send').click();
  await page.getByText('回答です').nth(1).waitFor();
  assert.ok(received?.startsWith('iVBOR') && received.length<=1398104);
  await page.waitForFunction(()=>document.querySelector('article img')?.naturalWidth>0);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('article img')?.naturalWidth>0);
  await page.getByRole('button',{name:'Inbox'}).click();
  await page.getByRole('button',{name:'承認',exact:true}).click();
  assert.equal(decisions.length,0);
  await page.getByRole('button',{name:'確定：承認'}).click();
  await page.getByText('操作を受け付けました。').waitFor();
  await page.getByRole('button',{name:'タスク',exact:true}).click();
  await page.getByText('調査を再開').waitFor();
  assert.ok(await page.getByRole('button',{name:'再開',exact:true}).isDisabled());
  await page.getByLabel('回答・追加指示').fill('先月のみ');
  await page.getByRole('button',{name:'再開',exact:true}).click();
  await page.getByRole('button',{name:'確定：再開'}).click();
  await page.getByText('操作を受け付けました。').waitFor();
  assert.deepEqual(decisions.map(d=>d.op),['approve','resume']);assert.equal(decisions[1].answer,'先月のみ');
  await page.getByRole('button',{name:'チャット'}).click();
  await page.getByText('PCで開始').waitFor();
  await page.getByLabel('メッセージ').fill('未送信の下書き');
  inline={...sample[0],token:'c'.repeat(64),text:'別会話の承認内容',title:'別のBot · 分担分析',detail:'1. コストの評価、2. 運用性の評価'};
  await service.refresh();
  const jump=page.getByRole('button',{name:/承認待ち 1 件 · 別のBot を開く/});
  await jump.waitFor();
  assert.equal(await page.getByText(inline.text).count(),0);
  await jump.click();
  const card=page.getByRole('region',{name:'この会話の承認待ち'});
  await card.getByText(inline.text).waitFor();
  await card.getByText(/コストの評価/).waitFor();
  await card.getByRole('button',{name:'承認',exact:true}).click();
  assert.equal(decisions.length,2);
  await card.getByRole('button',{name:'確定：承認'}).click();
  await page.getByText('承認しました。').waitFor();
  await card.waitFor({state:'detached'});
  assert.equal(decisions.length,3);
  analysis='結果を統合中';await service.refresh();
  await page.locator('#info').getByText(analysis).waitFor();
  analysis=undefined;otherRows.push({role:'assistant',id:'combined',text:'分担分析の結論'});
  await service.refresh();await page.getByText('分担分析の結論').waitFor();
  await page.locator('#rooms').selectOption({index:0});
  await page.getByText('PCで開始').waitFor();
  assert.equal(await page.getByLabel('メッセージ').inputValue(),'未送信の下書き');
  assert.equal(await page.getByText('分担分析の結論').count(),0);
  assert.equal(calls,2);assert.deepEqual(errors,[]);
  console.log('Device pairing, switching, server restart, reconnect, charts, image previews, Inbox, in-chat approval, draft preservation and jobs passed');
} finally {await browser?.close();service.stop();}
