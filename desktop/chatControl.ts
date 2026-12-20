import { z } from 'zod';
import QRCode from 'qrcode';
import { shareChat,type SharedActions } from './sharedChat.ts';
import { routeChat,shareOrigin } from './shareRoute.ts';

const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.enum(['state','stop'])}),
  z.strictObject({action:z.literal('start'),bot:z.string().min(1).max(48),thread:z.uuid().optional()}),
]);
export type ChatCommand=z.infer<typeof command>;
export function chatControl(actions:SharedActions,confirm:(detail:string)=>Promise<boolean>) {
  let current:{host:Awaited<ReturnType<typeof shareChat>>;stopRoute:()=>void;qr:string;until:number;timeout:NodeJS.Timeout}|undefined;
  let starting=false,closed=false;
  function stop(){
    const old=current;current=undefined;
    if(old){clearTimeout(old.timeout);old.stopRoute();old.host.stop();}
  }
  function state(){
    if(!current)return undefined;
    const summary=current.host.state();
    return {...summary,until:current.until,qr:!summary.paired && Date.now()<summary.expires ? current.qr : undefined};
  }
  return {
    refresh(){void current?.host.refresh();},
    close(){closed=true;stop();},
    async handle(input:unknown) {
      const cmd=command.parse(input);
      if(cmd.action==='state')return state();
      if(closed || starting) throw Error('共有の開始処理中または終了中です。');
      if(cmd.action==='stop'){stop();return;}
      if(cmd.action!=='start'||current)throw Error('先に現在の共有を停止してください。');
      starting=true;
      const target={bot:cmd.bot,thread:cmd.thread};
      try {
        const label=await actions.label(target);
        const origin=await shareOrigin().catch(()=>{throw Error('Tailscale の起動と既存の Serve 転送を確認してください。既存の転送は変更しません。');});
        if(!await confirm(`「${label}」を最大8時間共有します。\n${origin}\n\nQR を読み取ると履歴が見え、PC と同じ Bot 権限でファイル操作・外部サービスへの変更なども依頼できます。許可済み操作は再確認なしで動くことがあります。自分のスマホだけで読み取ってください。\n\n共有中のみ Tailscale Serve を起動します。公開インターネットへの転送は行いません。`) || closed)return;
        const host=await shareChat(origin,target,label,actions);
        let end: (()=>void)|undefined;
        let lost=false;
        try {
          const qr=await QRCode.toDataURL(host.url,{width:296,margin:4});
          if(closed)throw Error();
          end=await routeChat(origin,()=>{lost=true;if(current?.host===host)stop();});
          if(lost||closed)throw Error();
          const ttl=8*3600000;
          current={host,qr,stopRoute:end,until:Date.now()+ttl,timeout:setTimeout(stop,ttl)};
          return state();
        } catch {end?.();host.stop();throw Error('一時転送を開始できませんでした。Tailscale を確認してください。');}
      } finally {starting=false;}
    },
  };
}
