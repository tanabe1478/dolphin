import { once } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { WebSocketServer } from 'ws';
import { z } from 'zod';

export const probeOrigin = z.string().max(255).regex(/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net$/);
const page = `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Dolphin · 接続テスト</title>
<link rel="stylesheet" href="/probe.css"><main><small>DOLPHIN · MOBILE</small>
<h1 id="state" role="status">接続中…</h1><p>往復時間　<b id="rtt">—</b></p>
<p>最終応答　<b id="last">—</b></p><p>再接続成功　<b id="count">0</b> 回</p>
<button id="retry">今すぐ再接続</button><p>通信テスト専用です。会話や PC の操作には接続していません。</p></main>
<script src="/probe.js"></script></html>`;
const css = `body{background:#101923;color:#eef6ff;font:17px/1.65 system-ui;margin:0}
main{max-width:420px;margin:10vh auto;padding:24px}small,b{color:#67e8cc}p{border-top:1px solid #384d61;padding-top:12px}
button{font:inherit;background:#67e8cc;color:#101923;width:100%;padding:14px;border:0;border-radius:14px}`;
const script = `
const el = id => document.getElementById(id);
let socket, timer, failures=0, successes=0, suspended=false;
function reset() {
  clearTimeout(timer);
  const old=socket; socket=undefined;
  if(old) old.close();
  el('rtt').textContent='—';
}
function disconnected(ws) {
  if(socket!==ws) return;
  reset();
  const seconds=Math.min(30,2**Math.min(failures++,5));
  el('state').textContent='切断 · '+seconds+'秒後に再接続';
  timer=setTimeout(connect,seconds*1000);
}
function connect() {
  reset();
  if(suspended || document.hidden) {el('state').textContent='一時停止';return;}
  if(!navigator.onLine) {el('state').textContent='オフライン';return;}
  el('state').textContent='接続中…';
  const ws=socket=new WebSocket('wss://'+location.host+'/probe');
  let first=true, sent;
  timer=setTimeout(()=>disconnected(ws),10000);
  function ping() {
    if(socket!==ws) return;
    clearTimeout(timer);
    if(ws.readyState!==WebSocket.OPEN) return disconnected(ws);
    sent=performance.now(); ws.send('ping');
    timer=setTimeout(()=>disconnected(ws),8000);
  }
  ws.onopen=ping;
  ws.onclose=ws.onerror=()=>disconnected(ws);
  ws.onmessage=e=>{
    if(socket!==ws || e.data!=='pong') return;
    clearTimeout(timer);
    if(first) { first=false; el('count').textContent=String(successes++); }
    failures=0; el('state').textContent='接続中 · 正常';
    el('rtt').textContent=Math.round(performance.now()-sent)+' ms';
    el('last').textContent=new Date().toLocaleTimeString('ja-JP');
    timer=setTimeout(ping,5000);
  };
}
el('retry').onclick=connect;
window.addEventListener('online',connect);
window.addEventListener('offline',connect);
document.addEventListener('visibilitychange',connect);
window.addEventListener('pagehide',()=>{suspended=true;reset();});
window.addEventListener('pageshow',e=>{if(e.persisted){suspended=false;connect();}});
connect();`;

// Separate listener and fixed protocol: no database, account, user message, RPC or desktop bridge.
export async function startProbe(input:string, port=47632) {
  const origin=probeOrigin.parse(input);
  const host=new URL(origin).host;
  const allowed=(req:IncomingMessage)=>req.method==='GET' && req.headers.host===host && !('tailscale-funnel-request' in req.headers);
  const server=createServer({headersTimeout:10000,requestTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',`default-src 'none'; connect-src wss://${host}; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    if (!allowed(req)) { res.writeHead(403).end(); return; }
    if (req.url==='/') res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page);
    else if (req.url==='/probe.css') res.writeHead(200,{'Content-Type':'text/css'}).end(css);
    else if (req.url==='/probe.js') res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(script);
    else res.writeHead(404).end();
  });
  server.maxConnections=24;
  const sockets=new WebSocketServer({noServer:true,maxPayload:16,perMessageDeflate:false});
  let replies=0, last:number|undefined;
  server.on('upgrade',(req,stream,head)=>{
    if(!allowed(req) || req.url!=='/probe' || req.headers.origin!==origin || sockets.clients.size>=8) {stream.destroy();return;}
    sockets.handleUpgrade(req,stream,head,ws=>{
      let previous=0;
      const timeout=()=>setTimeout(()=>ws.terminate(),20000);
      let idle=timeout();
      ws.on('error',()=>ws.terminate());
      ws.on('close',()=>clearTimeout(idle));
      ws.on('message',(data,binary)=>{
        const now=Date.now();
        if(binary || data.toString()!=='ping' || now-previous<500) { ws.terminate();return; }
        previous=last=now; replies++; clearTimeout(idle);idle=timeout();ws.send('pong');
      });
    });
  });
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return {server, state:()=>({origin,connections:sockets.clients.size,replies,last}),stop(){
    server.close();server.closeAllConnections();for(const ws of sockets.clients) ws.terminate();sockets.close();
  }};
}
