import type { EffortInfo } from '../src/effort.ts';
import {activityRequest,type ActivityCard,type ActivityRequest} from './mobileActivity.ts';
import {verifyPhone,type Device} from './mobileDevice.ts';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { probeOrigin } from './mobileProbe.ts';
import { html, css, script } from './sharedPage.ts';
import type { Line } from '../src/activity.ts';

export type Target = { bot:string; thread?:string };
type Room=Target & {label:string;inference?:EffortInfo;pending?:number;analysis?:string;approval?:ActivityCard};
export type SharedActions = {
  effort?(target:Target,info:EffortInfo,value:string,active:()=>boolean):Promise<void>;
  activity?(input:ActivityRequest,active:()=>boolean):Promise<ActivityCard[]>;
  rooms():Promise<Room[]>;
  read(target:Target):Promise<{rows:Line[];partial:string;running:boolean;waiting:boolean}>;
  send(target:Target,key:string,text:string,active:()=>boolean,image?:string):Promise<void|'restart'>;
};
const key = () => randomBytes(32).toString('base64url');
const message = z.strictObject({ type:z.literal('send'),key:z.uuid(),room:z.string().length(64),text:z.string().trim().max(8000),image:z.boolean().optional() });
const effort=z.strictObject({type:z.literal('effort'),room:z.string().length(64),model:z.string().max(1000),previous:z.string().max(12),value:z.string().max(12)});
const review=z.strictObject({type:z.literal('review'),room:z.string().length(64),token:z.string().regex(/^[a-f0-9]{64}$/),op:z.enum(['approve','reject'])});
const select=z.strictObject({type:z.literal('select'),room:z.string().length(64)});
const roomId=(t:Target)=>createHash('sha256').update(JSON.stringify([t.bot,t.thread])).digest('hex');
export async function shareChat(origin:string,target:Target,label:string,actions:SharedActions,port=47633,device?:Device,register?:(d:Device)=>void) {
  const host=new URL(probeOrigin.parse(origin)).host;
  const root=resolve(import.meta.dirname,import.meta.filename.endsWith('.ts')?'..':'../..');
  const files=new Map<string,[string,string]>([
    ['/mobile.js',['text/javascript','dist/mobile/mobile.js']],['/mobile.css',['text/css','dist/mobile/mobile.css']],
    ...([192,512] as const).map(n=>[`/icon-${n}.png`,['image/png',`assets/icon/dolphin-${n}.png`]] as [string,[string,string]]),
  ]);
  const manifest={name:'Dolphin Mobile',short_name:'Dolphin',start_url:'/',display:'standalone',theme_color:'#16232f',background_color:'#111b23',
    icons:[192,512].map(n=>({src:`/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png'}))};
  // Only previews belonging to the current history window can be requested.
  let previews=new Map<string,string>();
  const prefix='data:image/png;base64,';

  const allowed=(req:IncomingMessage)=>req.method==='GET' && req.headers.host===host && !('tailscale-funnel-request' in req.headers);
  const server=createServer({headersTimeout:10000,requestTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',`default-src 'none'; connect-src 'self' wss://${host}; manifest-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    if(req.method==='POST' && req.url==='/preview' && req.headers.host===host && req.headers.origin===origin && !('tailscale-funnel-request' in req.headers)
        && phone?.readyState===WebSocket.OPEN && !stopped && req.headers['x-dolphin-session']===resume){
      const id=req.headers['x-preview'];
      const data=typeof id==='string' && previews.get(id);
      if(!data){res.writeHead(404).end();return;}
      res.writeHead(200,{'Content-Type':'image/png'}).end(Buffer.from(data.slice(prefix.length),'base64'));return;
    }
    if (!allowed(req)) { res.writeHead(403).end();return; }
    const file=files.get(req.url??'');
    if(file){
      void readFile(resolve(root,file[1])).then(bytes=>res.writeHead(200,{'Content-Type':file[0]}).end(bytes),()=>res.writeHead(404).end());return;
    }
    if(req.url==='/manifest.webmanifest')res.writeHead(200,{'Content-Type':'application/manifest+json'}).end(JSON.stringify(manifest));
    else if (req.url==='/') res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
    else if (req.url==='/chat.css') res.writeHead(200,{'Content-Type':'text/css'}).end(css);
    else if (req.url==='/chat.js') res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(script);
    else res.writeHead(404).end();
  });
  server.maxConnections=20;
  const sockets=new WebSocketServer({noServer:true,maxPayload:49152,perMessageDeflate:false});
  const ticket=key(), expires=Date.now()+5*60000;
  let resume='',revision=0;
  let catalog=new Map<string,Room>();
  let paired=!!device, stopped=false, sending=false, loading=false, refreshAgain=false;
  let phone:WebSocket|undefined;
  let previous='', last=0;
  let inline:{room:string;token:string;until:number}|undefined;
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
      const version=revision;
      const rooms=await actions.rooms();
      if(stopped||version!==revision)return;
      catalog=new Map(rooms.map(room=>[roomId(room),room]));
      const room=roomId(target);
      const selected=catalog.get(room);
      if(!selected)throw Error('選択した会話がありません');
      label=selected.label;
      const view=await actions.read(selected);
      if(stopped||version!==revision)return;
      let remaining=100000;
      const rows=[];
      const available=new Map<string,string>();
      for(const row of view.rows.slice().reverse()) {
        if(row.role!=='user' && row.role!=='assistant') continue;
        const text=row.text.trimEnd().slice(0,32000);
        if(rows.length>=60 || text.length>remaining) break;
        remaining-=text.length;
        const images=[];
        if(row.role==='user')for(const src of row.images??[]){
          if(!src.startsWith(prefix))continue;
          const id=createHash('sha256').update(src).digest('hex');
          available.set(id,src);images.push(id);
        }
        rows.push({id:row.id,role:row.role,text,mobile:!!row.mobile,images});
      }
      previews=available;
      const snapshot={type:'view',room,inference:selected.inference,approval:selected.approval,analysis:selected.analysis,
        rooms:rooms.map(r=>({id:roomId(r),label:r.label,pending:r.pending??0})),label,rows:rows.reverse(),partial:view.partial.slice(0,32000),busy:sending||view.running,waiting:view.waiting};
      const data=JSON.stringify(snapshot);
      if(previous!==data){
        previous=data;
        inline=selected.approval?{room,token:selected.approval.token,until:Date.now()+300000}:undefined;
        publish(snapshot);
      }
    } catch {publish({type:'error',text:'履歴の更新に失敗しました。再接続してください。'});}
    finally {loading=false;if(refreshAgain){refreshAgain=false;void refresh();}}
  }
  server.on('upgrade',(req,stream,head)=>{
    if(stopped || !allowed(req) || req.url!=='/chat' || req.headers.origin!==origin || sockets.clients.size>=6){stream.destroy();return;}
    sockets.handleUpgrade(req,stream,head,ws=>{
      const nonce=key();
      ws.send(JSON.stringify({type:'challenge',nonce}));
      let timeout=setTimeout(()=>ws.terminate(),7000);
      let lastPing=0, image='';
      const active=()=>!stopped&&phone===ws&&ws.readyState===WebSocket.OPEN;
      function previousView(){previous='';void refresh();}
      let changing=false;
      let updating=false,shown:ActivityCard[]=[],until=0;
      async function decide(input:z.infer<typeof review>){
        if(!active()||!actions.activity||updating)return;
        const version=revision;
        const current=()=>active()&&revision===version&&roomId(target)===input.room;
        updating=true;
        let applied=false;
        try{
          if(!current()||!inline||inline.room!==input.room||inline.token!==input.token||Date.now()>=inline.until)return;
          inline=undefined;
          await actions.activity({type:'act',token:input.token,op:input.op},current);
          applied=true;
        }catch{/* Never retry a decision automatically. Refresh from Core instead. */}
        finally{
          updating=false;
          if(active()){
            publish({type:'reviewResult',room:input.room,token:input.token,applied});
            previousView();
          }
        }
      }
      async function activity(input:ActivityRequest){
        if(!active()||!actions.activity)return;
        if(updating){publish({type:'activityError',message:'更新中です。少し待ってから再確認してください。'});return;}
        updating=true;
        let applied=false;
        try{
          if(input.type==='act'){
            if(Date.now()>=until||!shown.some(card=>card.token===input.token&&card.actions.includes(input.op)))throw Error('stale');
            shown=[];
            await actions.activity(input,active);applied=true;void refresh();
            if(!active())return;
          }
          const cards=await actions.activity({type:'activity'},active);
          if(!active())return;
          shown=cards;until=Date.now()+300000;
          publish({type:'activity',cards,applied});
        }catch{
          if(active())publish({type:'activityError',message:applied?'操作を受け付けました。最新の状況を再取得してください。':input.type==='act'?'結果を確認できません。更新してから状態を確認してください。':'読み込めませんでした。更新してください。'});
        }finally{updating=false;}
      }
      ws.on('error',()=>ws.terminate());
      ws.on('close',()=>{clearTimeout(timeout);if(phone===ws)phone=undefined;});
      ws.on('message',(bytes,binary)=>{
        if(binary || stopped || ws.readyState!==WebSocket.OPEN){ws.terminate();return;}
        let data:unknown;
        try {data=JSON.parse(bytes.toString());} catch {ws.terminate();return;}
        if(ws!==phone){
          const verified=verifyPhone(data,origin,nonce,device,Date.now()<expires?ticket:undefined);
          if(!verified){ws.close(4003);return;}
          if(!device){
            try{register?.(verified);device=verified;}catch{ws.close(4003);return;}
          }
          phone?.close(4004);phone=ws;paired=true;inline=undefined;previous='';revision++;resume=key();
          publish({type:'joined',ticket:resume});void refresh();
        } else if(data==='ping') {
          if(Date.now()-lastPing<500){ws.terminate();return;}
          lastPing=Date.now();publish('pong');
        } else if(typeof data==='string' && data.startsWith('png:')){
          const part=data.slice(4);
          if(part.length<4 || image.length+part.length>1398104 || !/^[a-zA-Z0-9+/=]+$/.test(part)){ws.close(4003);return;}
          image+=part;
        } else {
          const decision=review.safeParse(data);
          if(decision.success&&actions.activity&&!image){
            if(updating)publish({type:'reviewResult',room:decision.data.room,token:decision.data.token,applied:false});
            else void decide(decision.data);
            return;
          }
          const setting=effort.safeParse(data);
          if(setting.success){
            const {room,model,previous,value}=setting.data;
            const info=catalog.get(room)?.inference;
            if(changing||image||sending||!actions.effort||room!==roomId(target)||!info||info.model!==model||info.value!==previous||!info.options.some(v=>v===value)){
              publish({type:'effortResult',ok:false});previousView();return;
            }
            changing=true;
            void actions.effort(target,info,value,active).then(()=>{if(active())publish({type:'effortResult',ok:true});},()=>{
              if(active())publish({type:'effortResult',ok:false});
            }).finally(()=>{changing=false;if(active())previousView();});return;
          }
          const work=activityRequest.safeParse(data);
          if(work.success && !image && actions.activity){void activity(work.data);return;}
          const choice=select.safeParse(data);
          if(choice.success){
            const next=catalog.get(choice.data.room);
            if(!next||image){ws.close(4003);return;}
            target=next;inline=undefined;revision++;previous='';previews.clear();void refresh();return;
          }
          const parsed=message.safeParse(data);
          if(!parsed.success||parsed.data.room!==roomId(target)||!catalog.has(parsed.data.room)){ws.close(4003);return;}
          const {key:id,text}=parsed.data;
          const png=image||undefined;image='';
          if(!!parsed.data.image!==!!png || (!text && !png)){ws.close(4003);return;}
          if(seen.has(id)){void refresh();return;}
          if(sending || Date.now()-last<1000){publish({type:'error',text:'送信できません。処理中または共有の上限です。'});return;}
          if(seen.size>=500)seen.delete(seen.values().next().value!);
          const destination=roomId(target);
          sending=true;seen.add(id);last=Date.now();
          void actions.send(target,id,text,()=>!stopped,png).then(result=>{
            if(destination===roomId(target)&&result==='restart') publish({type:'restart'});
          }).catch(()=>{
            if(destination===roomId(target))publish({type:'error',text:'送信結果を確認できません。履歴を確認してください。'});
          }).finally(()=>{sending=false;void refresh();});
        }
        clearTimeout(timeout);timeout=setTimeout(()=>ws.terminate(),24000);
      });
    });
  });
  server.listen(port,'127.0.0.1');await once(server,'listening');
  return {server, url:origin+'/#'+ticket,refresh,
    state:()=>({label,paired,connected:phone?.readyState===WebSocket.OPEN,expires}),
    stop(revoke=false){if(stopped)return;stopped=true;server.close();server.closeAllConnections();for(const ws of sockets.clients){ws.close(revoke?4003:1012);setTimeout(()=>ws.terminate(),1000).unref();}sockets.close();},
  };
}
