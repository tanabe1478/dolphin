import React from 'react';
import { createRoot } from 'react-dom/client';
import { readVisual } from '../src/visual.ts';
import { VisualCard } from './Visual.tsx';
import { screenshot } from './Screenshots.tsx';

// The phone only renders schema-validated chart blocks; never evaluate answer text.
const cards = new Map<string,{text:string;node:HTMLElement;dispose:()=>void}>();
export function answer(id:string,text:string) {
  const cached=cards.get(id);
  if(cached?.text===text)return cached.node;
  cached?.dispose();cards.delete(id);
  const node=document.createElement('div');
  const cleanup:(()=>void)[]=[];
  let offset=0;
  for(const match of text.matchAll(/^```dolphin-viz[ \t]*\r?\n[\s\S]*?\r?\n```[ \t]*$/gm)) {
    const data=readVisual(match[0]);
    if(!data)continue;
    const mount=document.createElement('div');mount.className='markdown';
    node.append(document.createTextNode(text.slice(offset,match.index)),mount);
    const root=createRoot(mount);root.render(<VisualCard data={data}/>);
    cleanup.push(()=>root.unmount());offset=match.index+match[0].length;
    if(cleanup.length>=4)break;
  }
  node.append(document.createTextNode(text.slice(offset)));
  if(cleanup.length)cards.set(id,{text,node,dispose:()=>cleanup.forEach(fn=>fn())});
  return node;
}
export function retain(ids:string[]){
  for(const [id,value] of cards)if(!ids.includes(id)){value.dispose();cards.delete(id);}
}
export async function convert(file:File){return (await screenshot(file,1024*1024)).data;}

// A browser-profile key, not a transferable login URL. The browser owns the private key.
async function deviceKeys(enroll:boolean){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('dolphin-mobile-v1',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('device');
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
  });
  try{
    const stored=await new Promise<CryptoKeyPair|undefined>((resolve,reject)=>{
      const get=db.transaction('device').objectStore('device').get('pair');
      get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);
    });
    if(stored)return stored;
    if(!enroll)throw Error('端末未登録');
    const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('device','readwrite');tx.objectStore('device').add(pair,'pair');
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
    });
    return pair;
  }finally{db.close();}
}
export async function prove(nonce:string,ticket:string){
  const keys=await deviceKeys(!!ticket);
  const bytes=new TextEncoder().encode(`Dolphin Mobile v1|${location.origin}|${nonce}`);
  const encode=(value:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(value)));
  const signature=encode(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,bytes));
  return {type:'prove',ticket,signature,publicKey:encode(await crypto.subtle.exportKey('spki',keys.publicKey))};
}
export {activity,inlineReview} from './MobileActivity.tsx';

export {effortNames} from '../src/effort.ts';
