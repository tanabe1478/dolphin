import { createPublicKey,verify } from 'node:crypto';
import { readFileSync,renameSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { probeOrigin } from './mobileProbe.ts';

const encoded=z.string().regex(/^[A-Za-z0-9+/]{1,200}={0,2}$/);
const record=z.strictObject({origin:probeOrigin,publicKey:encoded});
const proof=z.strictObject({type:z.literal('prove'),publicKey:encoded,signature:encoded,ticket:z.string().max(43)});
export type Device=z.infer<typeof record>;
export function verifyPhone(input:unknown,origin:string,nonce:string,stored:Device|undefined,invite:string|undefined){
  const parsed=proof.safeParse(input);
  if(!parsed.success)return;
  const {publicKey,signature,ticket}=parsed.data;
  if(stored ? stored.origin!==origin || stored.publicKey!==publicKey : !invite || ticket!==invite)return;
  try {
    const key=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
    if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return;
    if(verify('sha256',Buffer.from(`Dolphin Mobile v1|${origin}|${nonce}`),{key,dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64')))return {origin,publicKey};
  }catch{return;}
}
// Commit the public registration before granting the first socket access. No private key or QR is stored on PC.
export function deviceStore(base:string){
  const file=join(base,'mobile-device.json');
  return {
    read(){try{return record.parse(JSON.parse(readFileSync(file,'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw Error('端末登録を読み取れません。');}},
    save(device:Device){
      const temp=file+'.tmp';
      rmSync(temp,{force:true});writeFileSync(temp,JSON.stringify(record.parse(device)),{mode:0o600,flag:'wx',flush:true});renameSync(temp,file);
    },
    revoke(){rmSync(file,{force:true});},
  };
}
