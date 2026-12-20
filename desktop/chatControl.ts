import { z } from 'zod';
import QRCode from 'qrcode';
import { shareChat,type SharedActions } from './sharedChat.ts';
import { routeChat,shareOrigin } from './shareRoute.ts';
import {deviceStore} from './mobileDevice.ts';

const command=z.strictObject({action:z.enum(['state','stop','start'])});
export type ChatCommand=z.infer<typeof command>;
export function chatControl(base:string,actions:SharedActions,confirm:(detail:string)=>Promise<boolean>) {
  const store=deviceStore(base);
  let current:{host:Awaited<ReturnType<typeof shareChat>>;stopRoute:()=>void;qr:string}|undefined;
  let starting=false,closed=false,retry:NodeJS.Timeout|undefined,expiry:NodeJS.Timeout|undefined;
  let registered=false,invalid=false;
  try{registered=!!store.read();}catch{invalid=true;}
  function stop(revoke=false){
    clearTimeout(retry);clearTimeout(expiry);
    const old=current;current=undefined;
    if(old){old.stopRoute();old.host.stop(revoke);}
  }
  function state(){
    if(!current)return registered||invalid?{paired:registered,connected:false,offline:true,invalid,qr:undefined}:undefined;
    const summary=current.host.state();
    return {...summary,offline:false,invalid:false,qr:!summary.paired && Date.now()<summary.expires ? current.qr : undefined};
  }
  function schedule(){
    clearTimeout(retry);
    if(!closed && registered && !current)retry=setTimeout(()=>void start(false).catch(()=>{}),30000);
  }
  async function start(manual:boolean){
    if(starting||closed||current)return;
    starting=true;
    try{
      const device=store.read();
      if(!manual&&!device)return;
      const origin=await shareOrigin().catch(()=>{throw Error('Tailscale の起動と既存の Serve 転送を確認してください。');});
      if(device && device.origin!==origin)throw Error('接続先が変わりました。端末登録を解除して再登録してください。');
      if(!device && !await confirm(`この PC の Dolphin にスマホを1台登録します。\n${origin}\n\nすべての Bot のホーム・個別会話を閲覧し、PC と同じ権限で依頼できます。許可済み操作は再確認なしで動く場合があります。手動解除まで登録が続き、Dolphin 起動時に Tailscale 内の転送を再開します。QR は自分の端末だけで読み取ってください。`))return;
      if(closed)return;
      const first=(await actions.rooms())[0];if(!first)throw Error('先に Bot を作成してください。');
      if(closed)return;
      const host=await shareChat(origin,first,first.label,actions,47633,device,next=>{
        if(current?.host!==host||closed)throw Error();
        store.save(next);registered=true;clearTimeout(expiry);current.qr='';
      });
      let end:(()=>void)|undefined,lost=false;
      try{
        const qr=device?'':await QRCode.toDataURL(host.url,{width:296,margin:4});
        if(closed)throw Error();
        end=await routeChat(origin,()=>{lost=true;if(current?.host===host){stop();schedule();}});
        if(lost||closed)throw Error();
        current={host,qr,stopRoute:end};
        if(!device)expiry=setTimeout(()=>{if(!registered)stop();},Math.max(0,host.state().expires-Date.now()));
      }catch{end?.();host.stop();throw Error('転送を開始できませんでした。Tailscale を確認してください。');}
    }finally{starting=false;schedule();}
  }
  if(registered)void start(false).catch(()=>{});
  return {
    refresh(){void current?.host.refresh();},
    close(){closed=true;stop();},
    async handle(input:unknown){
      const cmd=command.parse(input);
      if(cmd.action==='state')return state();
      if(closed||starting)throw Error('接続処理中です。少し待って再試行してください。');
      if(cmd.action==='stop'){
        clearTimeout(retry);
        starting=true;
        try{if((registered||invalid)&&!await confirm('登録を解除し、スマホからの接続を停止しますか？受付済みの処理は続きます。'))return state();
        store.revoke();registered=false;invalid=false;stop(true);return;}finally{starting=false;schedule();}
      }
      await start(true);return state();
    },
  };
}
