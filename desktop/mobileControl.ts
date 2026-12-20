import { probeOrigin, startProbe } from './mobileProbe.ts';
import QRCode from 'qrcode';
import { z } from 'zod';
import { mobileConfig } from '../src/mobileAuth.ts';
import { startMobile } from './mobileServer.ts';

const command = z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('probe'),origin:probeOrigin}),
  z.strictObject({action:z.literal('start'),config:mobileConfig}),
  z.strictObject({action:z.enum(['state','invite','cancel','stop'])}),
  z.strictObject({action:z.enum(['approve','revoke']),id:z.uuid()}),
]);
export type MobileCommand = z.infer<typeof command>;
export function mobileControl(base:string, confirm:(message:string)=>Promise<boolean>) {
  let host: Awaited<ReturnType<typeof startMobile>> | undefined;
  let probe:Awaited<ReturnType<typeof startProbe>>|undefined;
  let probeQR:string|undefined;
  let busy=false;
  const stop = () => {host?.stop();host=undefined;probe?.stop();probe=undefined;probeQR=undefined;};
  let ended=false;
  return {
    close() { ended=true; stop(); },
    async handle(input:unknown) {
      if (ended || busy) throw Error('操作中です。');
      const parsed=command.safeParse(input);
      if (!parsed.success) throw Error('HTTPSの端末名とTailscaleログイン名を確認してください。');
      const cmd=parsed.data;
      let qr:string|undefined;
      busy=true;
      try {
        if(cmd.action==='probe') {
          if(!host && !probe && await confirm(`通信テスト専用に 127.0.0.1:47632 で待ち受けます。\n${cmd.origin}\nログイン不要。会話・PC操作は提供しません。Tailscale設定は変更しません。`) && !ended) {
            const image=await QRCode.toDataURL(cmd.origin,{width:260,margin:4});
            const next=await startProbe(cmd.origin);
            if(ended) next.stop(); else {probe=next;probeQR=image;}
          }
        } else if (cmd.action==='start' && !probe) {
          if (!host && await confirm(`認証テスト用に 127.0.0.1:47631 で待ち受けます。\n${cmd.config.origin}\n${cmd.config.login}\nTailscaleの設定は変更しません。`) && !ended) {
            const next = await startMobile(base,cmd.config);
            if (ended) next.stop(); else host=next;
          }
        } else if (cmd.action==='stop') stop();
        else if (host && cmd.action==='invite') {
          const offer=host.auth.invite();
          qr=await QRCode.toDataURL(offer.url,{width:280,margin:4});
        } else if (cmd.action==='cancel') host?.auth.cancel();
        else if (host && cmd.action==='approve') {
          const pending=host.auth.state().pending;
          if (pending && pending.id===cmd.id && await confirm(`スマホと同じ番号ですか？\n${pending.code}\n一致する場合のみ、このブラウザの登録を許可してください。`)) host?.auth.approve(cmd.id);
        } else if (host && cmd.action==='revoke' && await confirm('このブラウザの登録とセッションを失効させますか？')) host?.auth.revoke(cmd.id);
        return {state:host?.auth.state(),qr,probe:probe && {...probe.state(),qr:probeQR}};
      } catch { throw Error('モバイル接続の操作に失敗しました。ポートや登録期限を確認してください。'); }
      finally {busy=false;}
    },
  };
}
