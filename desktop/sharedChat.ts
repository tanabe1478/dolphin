import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { probeOrigin } from './mobileProbe.ts';
import { html, css, script } from './sharedPage.ts';
import type { Line } from '../src/activity.ts';

export type Target = { bot:string; thread?:string };
export type SharedActions = {
  label(target:Target): Promise<string>;
  read(target:Target):Promise<{rows:Line[];partial:string;running:boolean;waiting:boolean}>;
  send(target:Target,key:string,text:string,active:()=>boolean):Promise<void|'restart'>;
};
const key = () => randomBytes(32).toString('base64url');
const message = z.strictObject({ type:z.literal('send'),key:z.uuid(),text:z.string().trim().min(1).max(8000) });
const login = z.strictObject({type:z.literal('join'),ticket:z.string().length(43)});

// Only the PC selects the conversation. Never accept a remote bot, thread or IPC method.
export async function shareChat(origin:string,target:Target,label:string,actions:SharedActions,port=47633) {
  const host=new URL(probeOrigin.parse(origin)).host;
  const allowed=(req:IncomingMessage)=>req.method==='GET' && req.headers.host===host && !('tailscale-funnel-request' in req.headers);
  const server=createServer({headersTimeout:10000,requestTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',`default-src 'none'; connect-src wss://${host}; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    if (!allowed(req)) { res.writeHead(403).end();return; }
    if (req.url==='/') res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
    else if (req.url==='/chat.css') res.writeHead(200,{'Content-Type':'text/css'}).end(css);
    else if (req.url==='/chat.js') res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(script);
    else res.writeHead(404).end();
  });
  server.maxConnections=20;
  const sockets=new WebSocketServer({noServer:true,maxPayload:49152,perMessageDeflate:false});
  const ticket=key(), resume=key(), expires=Date.now()+5*60000;
  let paired=false, stopped=false, sending=false, loading=false, refreshAgain=false;
  let phone:WebSocket|undefined;
  let previous='', last=0;
  const seen=new Set<string>();
  function publish(value:unknown) {
    if(stopped || phone?.readyState!==WebSocket.OPEN) return;
    if(phone.bufferedAmount>1024*1024) {phone.terminate();return;}
    phone.send(JSON.stringify(value));
  }
  async function refresh() {
    if(stopped || !phone) return;
    if(loading){refreshAgain=true;return;}
    loading=true;
    try {
      const view=await actions.read(target);
      let remaining=100000;
      const rows=[];
      for(const row of view.rows.slice().reverse()) {
        if(row.role!=='user' && row.role!=='assistant') continue;
        const text=(row.text || '［画像］').slice(0,32000);
        if(rows.length>=60 || text.length>remaining) break;
        remaining-=text.length;
        rows.push({id:row.id,role:row.role,text,mobile:!!row.mobile});
      }
      const snapshot={type:'view',label,rows:rows.reverse(),partial:view.partial.slice(0,32000),busy:sending||view.running,waiting:view.waiting};
      const data=JSON.stringify(snapshot);
      if(previous!==data){previous=data;publish(snapshot);}
    } catch {publish({type:'error',text:'履歴の更新に失敗しました。再接続してください。'});}
    finally {loading=false;if(refreshAgain){refreshAgain=false;void refresh();}}
  }
  server.on('upgrade',(req,stream,head)=>{
    if(stopped || !allowed(req) || req.url!=='/chat' || req.headers.origin!==origin || sockets.clients.size>=6){stream.destroy();return;}
    sockets.handleUpgrade(req,stream,head,ws=>{
      let timeout=setTimeout(()=>ws.terminate(),7000);
      let lastPing=0;
      ws.on('error',()=>ws.terminate());
      ws.on('close',()=>{clearTimeout(timeout);if(phone===ws)phone=undefined;});
      ws.on('message',(bytes,binary)=>{
        if(binary || stopped){ws.terminate();return;}
        let data:unknown;
        try {data=JSON.parse(bytes.toString());} catch {ws.terminate();return;}
        if(ws!==phone){
          const parsed=login.safeParse(data);
          if(!parsed.success || (paired ? parsed.data.ticket!==resume : Date.now()>=expires || parsed.data.ticket!==ticket)) {
            ws.close(4003);return;
          }
          phone?.terminate();phone=ws;paired=true;previous='';
          publish({type:'joined',ticket:resume});void refresh();
        } else if(data==='ping') {
          if(Date.now()-lastPing<500){ws.terminate();return;}
          lastPing=Date.now();publish('pong');
        } else {
          const parsed=message.safeParse(data);
          if(!parsed.success){ws.close(4003);return;}
          const {key:id,text}=parsed.data;
          if(seen.has(id)){void refresh();return;}
          if(sending || Date.now()-last<1000 || seen.size>=500){publish({type:'error',text:'送信できません。処理中または共有の上限です。'});return;}
          sending=true;seen.add(id);last=Date.now();
          void actions.send(target,id,text,()=>!stopped).then(result=>{
            if(result==='restart') publish({type:'restart'});
          }).catch(()=>{
            publish({type:'error',text:'送信結果を確認できません。履歴を確認してください。'});
          }).finally(()=>{sending=false;void refresh();});
        }
        clearTimeout(timeout);timeout=setTimeout(()=>ws.terminate(),24000);
      });
    });
  });
  server.listen(port,'127.0.0.1');await once(server,'listening');
  return {server, url:origin+'/#'+ticket,refresh,
    state:()=>({label,paired,connected:phone?.readyState===WebSocket.OPEN,expires}),
    stop(){if(stopped)return;stopped=true;server.close();server.closeAllConnections();for(const ws of sockets.clients){ws.close(4003);setTimeout(()=>ws.terminate(),1000).unref();}sockets.close();},
  };
}
