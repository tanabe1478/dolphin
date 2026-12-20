import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { probeOrigin } from './mobileProbe.ts';

// Only the installed Tailscale CLI, no shell, user-provided executable or background route.
const cli = 'C:\\Program Files\\Tailscale\\tailscale.exe';
async function read(args:string[]) {
  const {stdout}=await promisify(execFile)(cli,args,{windowsHide:true,timeout:6000,maxBuffer:4*1024*1024});
  return JSON.parse(stdout);
}
export async function shareOrigin() {
  if(process.platform!=='win32') throw Error('Windows only');
  const status=await read(['status','--json']);
  if(status.BackendState!=='Running' || !status.Self?.DNSName) throw Error('Offline');
  const origin=probeOrigin.parse('https://'+status.Self.DNSName.replace(/\.$/,''));
  if(Object.keys(await read(['serve','status','--json'])).length) throw Error('Existing Serve');
  return origin;
}
export async function routeChat(origin:string, onExit:()=>void) {
  if(await shareOrigin()!==origin) throw Error('Endpoint changed');
  const target='http://127.0.0.1:47633';
  const child=spawn(cli,['serve','--https=443',target],{stdio:['ignore','pipe','ignore'],windowsHide:true});
  let ended=false;
  const stop=()=>{ if(!ended){ended=true;child.kill();} };
  try {
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Serve timeout')),12000);
      let output='';
      child.stdout.on('data',buf=>{
        output=(output+buf.toString()).slice(-4096);
        if(output.includes(origin+'/') && output.includes(target)){clearTimeout(timer);resolve();}
      });
      const gone=()=>{clearTimeout(timer);reject(Error('Serve ended'));if(!ended){ended=true;onExit();}};
      child.once('error',gone);child.once('exit',gone);
    });
    return stop;
  } catch(e){stop();throw e;}
}
