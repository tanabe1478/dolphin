import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse,
  verifyAuthenticationResponse, type RegistrationResponseJSON, type AuthenticationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';

export const mobileConfig = z.strictObject({
  origin: z.string().max(255).regex(/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net$/),
  login: z.string().min(1).max(254).regex(/^[A-Za-z0-9.@_+\-]+$/),
});
export type MobileConfig = z.infer<typeof mobileConfig>;
const token = () => randomBytes(32).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const minute = 60000;
function deny(): never { throw new Error('Mobile access denied'); }

type Device = { id:string; proof:string; credential:string; publicKey:Uint8Array; counter:number; created:number };
type Ceremony = { challenge:string; expires:number; kind:'register'|'login' };
export type Principal = { subject: string; device:string };
export interface SessionProvider {
  authenticate(browser:string, session:string): Principal;
}
// Phase one grants only a connection check. This is not a generic Electron IPC bridge.
export function authorize(user: Principal, action: string) {
  if (!user.subject || !user.device || action !== 'connection.status') deny();
}

export function openMobileAuth(base:string, input:MobileConfig) {
  const {origin,login} = mobileConfig.parse(input);
  const rpID = new URL(origin).hostname;
  const scope = digest(JSON.stringify([origin,login]));
  const db = new DatabaseSync(join(base,'auth.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, scope TEXT NOT NULL, proof TEXT UNIQUE NOT NULL,
    credential TEXT UNIQUE NOT NULL, publicKey BLOB NOT NULL, counter INTEGER NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (at INTEGER NOT NULL, action TEXT NOT NULL, device TEXT)`);
  const audit = (action:string, device?:string) => db.prepare('INSERT INTO audit VALUES (?,?,?)').run(Date.now(),action,device ?? null);
  const ceremonies = new Map<string,Ceremony>();
  const sessions = new Map<string,{device:string; idle:number; until:number}>();
  let offer: {hash:string; expires:number} | undefined;
  let pending: {device:Device; expires:number; code:string} | undefined;
  let closed = false;
  let generation = 0;
  function lookup(browser:string):Device {
    if (!browser || closed) deny();
    const device = db.prepare('SELECT * FROM devices WHERE proof=? AND scope=?').get(digest(browser),scope);
    if (!device) deny();
    return device as Device;
  }
  function consume(browser:string, kind:Ceremony['kind']) {
    const hash = digest(browser);
    const c = ceremonies.get(hash);
    ceremonies.delete(hash);
    if (!c || c.kind !== kind || c.expires <= Date.now() || closed) deny();
    return { expectedChallenge:c.challenge, expectedOrigin:origin, expectedRPID:rpID, requireUserVerification:true };
  }
  function cancel() {
    generation++; offer = undefined; pending = undefined;
    for (const [key,c] of ceremonies) if (c.kind === 'register') ceremonies.delete(key);
  }
  return {
    // The following management methods are desktop-only; never expose these on the HTTP router.
    invite() {
      cancel();
      const secret = token();
      offer = {hash:digest(secret), expires:Date.now()+5*minute};
      audit('invite');
      return { url:origin+'/#'+secret, expires:offer.expires };
    },
    cancel,
    state() {
      if (pending && pending.expires <= Date.now()) pending = undefined;
      const devices = db.prepare('SELECT id,created FROM devices ORDER BY created DESC').all() as {id:string;created:number}[];
      return {devices, pending:pending && { id:pending.device.id, code:pending.code, expires:pending.expires },
        inviting:!!offer && offer.expires > Date.now()};
    },
    approve(id:string) {
      if (!pending || pending.device.id !== id || pending.expires <= Date.now()) deny();
      const d = pending.device;
      cancel();
      db.prepare('INSERT INTO devices VALUES (?,?,?,?,?,?,?)').run(id,scope,d.proof,d.credential,d.publicKey,d.counter,Date.now());
      audit('approve',id);
    },
    revoke(id:string) {
      db.prepare('DELETE FROM devices WHERE id=?').run(id);
      for (const [key,s] of sessions) if (s.device === id) sessions.delete(key);
      audit('revoke',id);
    },
    async register(secret:string) {
      if (!offer || offer.expires <= Date.now() || offer.hash !== digest(secret)) deny();
      offer = undefined;
      const version = generation;
      const browser = token();
      const options = await generateRegistrationOptions({rpID,rpName:'Dolphin',userName:'Dolphin '+randomUUID().slice(0,8),
        attestationType:'none', timeout:120000, authenticatorSelection:{userVerification:'required',residentKey:'required'}});
      if (version !== generation || closed) deny();
      ceremonies.set(digest(browser),{challenge:options.challenge,expires:Date.now()+2*minute,kind:'register'});
      return {browser,options};
    },
    async finishRegistration(browser:string,response:RegistrationResponseJSON) {
      const version = generation;
      const checks = consume(browser,'register');
      const result = await verifyRegistrationResponse({response,...checks});
      if (!result.verified || version !== generation || closed) deny();
      const {credential} = result.registrationInfo;
      const code = randomBytes(4).toString('hex').toUpperCase();
      pending = { code, expires:Date.now()+3*minute, device:{ id:randomUUID(), proof:digest(browser), credential:credential.id,
        publicKey:credential.publicKey,counter:credential.counter,created:Date.now() } };
      return {code};
    },
    async login(browser:string) {
      const d = lookup(browser);
      const options = await generateAuthenticationOptions({rpID, userVerification:'required',timeout:120000,allowCredentials:[{id:d.credential}]});
      if (lookup(browser).id !== d.id) deny();
      ceremonies.set(d.proof,{challenge:options.challenge,expires:Date.now()+2*minute,kind:'login'});
      return options;
    },
    async finishLogin(browser:string,response:AuthenticationResponseJSON) {
      const d = lookup(browser);
      const checks = consume(browser,'login');
      if (response.id !== d.credential) deny();
      const result = await verifyAuthenticationResponse({response,...checks,credential:{id:d.credential,publicKey:Buffer.from(d.publicKey),counter:d.counter}});
      if (!result.verified || closed || lookup(browser).id !== d.id) deny();
      const updated = db.prepare('UPDATE devices SET counter=? WHERE id=? AND counter=?').run(result.authenticationInfo.newCounter,d.id,d.counter);
      if (!updated.changes) deny();
      for (const [key,s] of sessions) if (s.device === d.id || s.idle <= Date.now()) sessions.delete(key);
      const session = token();
      sessions.set(digest(session),{device:d.id,idle:Date.now()+15*minute,until:Date.now()+8*60*minute});
      audit('login',d.id);
      return session;
    },
    authenticate(browser:string,session:string):Principal {
      const s = sessions.get(digest(session));
      if (!s || s.idle <= Date.now() || s.until <= Date.now() || lookup(browser).id !== s.device) deny();
      s.idle = Date.now()+15*minute;
      return {subject:login,device:s.device};
    },
    logout(session:string) { sessions.delete(digest(session)); },
    close() { closed = true; cancel(); ceremonies.clear(); sessions.clear(); db.close(); },
  };
}
