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
