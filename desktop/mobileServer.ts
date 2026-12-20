import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import type { RegistrationResponseJSON, AuthenticationResponseJSON } from '@simplewebauthn/server';
import { openMobileAuth, mobileConfig, authorize, type MobileConfig } from '../src/mobileAuth.ts';
import { mobilePage, mobileScript, mobileStyle } from './mobilePage.ts';

const deviceName = '__Host-dolphin-device';
const sessionName = '__Host-dolphin-session';
const cookie = (name:string, value:string, age:number) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
function readCookie(req:IncomingMessage,name:string) {
  return req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith(name+'='))?.slice(name.length+1) ?? '';
}
async function json(req:IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 65536) throw Error();
    chunks.push(chunk);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString());
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error();
  return parsed;
}

// Explicit opt-in only. Tailscale Serve is a separately configured reverse proxy.
export async function startMobile(base:string, config:MobileConfig, port=47631) {
  const {origin,login} = mobileConfig.parse(config);
  const host = new URL(origin).host;
  const bundle = readFileSync(fileURLToPath(new URL('../dist/bundle/index.umd.min.js',import.meta.resolve('@simplewebauthn/browser'))));
  const auth = openMobileAuth(base,config);
  let start = Date.now(), requests = 0;
  const server = createServer({requestTimeout:15000,headersTimeout:10000},async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Permissions-Policy','publickey-credentials-create=(self), publickey-credentials-get=(self)');
    try {
      if (req.headers.host !== host || req.headers['tailscale-user-login'] !== login || 'tailscale-funnel-request' in req.headers) throw Error();
      if (req.method === 'GET') {
        if (req.url === '/') { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(mobilePage); return; }
        if (req.url === '/mobile.css') { res.setHeader('Content-Type','text/css'); res.end(mobileStyle); return; }
        if (req.url !== '/mobile.js' && req.url !== '/passkey.js') throw Error();
        res.setHeader('Content-Type','text/javascript; charset=utf-8');
        res.end(req.url === '/mobile.js' ? mobileScript : bundle); return;
      }
      if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') throw Error();
      if (Date.now()-start >= 60000) { start=Date.now(); requests=0; }
      if (++requests > 60) throw Error();
      const body = await json(req);
      const browser = readCookie(req,deviceName), session = readCookie(req,sessionName);
      let output:unknown = {ok:true};
      switch(req.url) {
        case '/register': {
          if (typeof body.secret !== 'string') throw Error();
          const registration = await auth.register(body.secret);
          res.setHeader('Set-Cookie',cookie(deviceName,registration.browser,180*86400));
          output=registration.options; break;
        }
        case '/register-finish': output=await auth.finishRegistration(browser,body as RegistrationResponseJSON); break;
        case '/login': output=await auth.login(browser); break;
        case '/login-finish': {
          const value=await auth.finishLogin(browser,body as AuthenticationResponseJSON);
          res.setHeader('Set-Cookie',cookie(sessionName,value,28800)); break;
        }
        case '/logout': auth.logout(session); res.setHeader('Set-Cookie',cookie(sessionName,'',0)); break;
        case '/status': authorize(auth.authenticate(browser,session),'connection.status'); break;
        default: throw Error();
      }
      res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(output));
    } catch { res.writeHead(403); res.end(); }
  });
  server.maxConnections=16;
  try { server.listen(port,'127.0.0.1'); await once(server,'listening'); }
  catch (e) { auth.close(); throw e; }
  return {auth, server, stop() { server.close(); server.closeAllConnections(); auth.close(); }};
}
