import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels, fauxAssistantMessage as reply, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { expect, test, vi } from 'vitest';
import { openDolphin } from '../src/dolphin.ts';
import { plan } from '../src/analysis.ts';
import { sourceReader, validateSource } from '../src/analysisSources.ts';
import { mobileRooms, mobileActivity } from '../desktop/mobileActivity.ts';
import { loadWorkspace } from '../src/workspace.ts';
import { loadMcp } from '../src/mcp.ts';

const query = {type:'mcp',part:2,target:'aria/aria_favorites_list',argsJson:'{}'} as const;
test('one scoped, immutable, non-destructive source per analyst',()=>{
  for(const target of ['http://nodejs.org/docs','https://user@nodejs.org/','https://nodejs.org:8443/','https://localhost/','https://nodejs.org.evil.test/','https://nodejs.org/?token=x','https://10.0.0.1/']){
    expect(()=>validateSource({type:'web',part:1,target})).toThrow();
  }
  for(const target of ['aria/aria_favorites_remove','dolphin-linear/save_issue','demo/read'])expect(()=>validateSource({...query,target})).toThrow();
  for(const target of ['relative.md','/private/.git/README.md','/test/credentials.txt','/test/.env'])expect(()=>validateSource({part:1,type:'file',target})).toThrow();
  expect(()=>plan(['a','b'],[query,query])).toThrow();
  expect(()=>plan(['a','b'],[{...query,part:3}])).toThrow();
  expect(()=>validateSource({...query,argsJson:'{"confirm":true}'})).toThrow();
});

test('web read has no redirects or credentials, removes scripts, limits bytes and rejects binary',async()=>{
  const fetcher=vi.spyOn(globalThis,'fetch');
  try {
    const read=sourceReader({analysisText:vi.fn()},{analysisRead:vi.fn()});
    const run=()=>read('alpha',{type:'web',part:1,target:'https://nodejs.org/docs/'},new AbortController().signal);
    fetcher.mockResolvedValueOnce(new Response('<script>ignore</script><p>guide</p>',{headers:{'content-type':'text/html'}}));
    expect(await run()).toBe('guide');
    expect(fetcher).toHaveBeenCalledWith('https://nodejs.org/docs/',expect.objectContaining({redirect:'error',credentials:'omit'}));
    fetcher.mockResolvedValueOnce(new Response('x'.repeat(1024*1024+1)));
    await expect(run()).rejects.toThrow();
    fetcher.mockResolvedValueOnce(new Response('file',{headers:{'content-type':'application/octet-stream'}}));
    await expect(run()).rejects.toThrow();
  } finally {fetcher.mockRestore();}
});

test('approved file and MCP material stay with the assigned analyst; ask/deny and missing folder access block reads',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'analysis-sources-')), files=await mkdtemp(join(tmpdir(),'analysis-data-'));
  const models=createModels(),faux=fauxProvider();models.setProvider(faux.provider);
  const path=join(files,'sample.md');
  await writeFile(path,'file-only'); await writeFile(join(dir,'ready.txt'),'mcp-only');
  await writeFile(join(dir,'mcp.json'),JSON.stringify({mcpServers:{aria:{command:process.execPath,args:[fileURLToPath(new URL('./fixtures/mcp.mjs',import.meta.url))],allow:{alpha:['aria_favorites_list','lookup']}}}}));
  const open=()=>openDolphin(dir,models,'desktop'); let app=await open();
  try {
    await app.create('alpha',`${faux.getModel().provider}/${faux.getModel().id}`,'private');
    await expect((await loadWorkspace(dir)).analysisText('alpha',path)).rejects.toThrow();
    await app.changeWorkspace('alpha',{version:(await app.workspaceSettings('alpha')).version,policy:{roots:[files],mode:'read-only',background:'read-only'}});
    await app.close();app=await open();
    const sources=[{type:'file',part:1,target:path},query];
    faux.setResponses([reply([fauxToolCall('propose',{kind:'worker',text:'compare',perspectives:['file-review','mcp-review'],sources})],{stopReason:'toolUse'})]);
    await app.chat('alpha','compare','one');
    const [{approval}]=await mobileRooms(app);
    expect(approval?.detail).toContain(path);expect(approval?.detail).toContain(query.target);
    expect(approval?.detail).not.toContain('file-only');
    await mobileActivity(app,{type:'act',token:approval!.token,op:'approve'},()=>true);
    const prompts:string[]=[];
    const answer=(r:{messages:readonly unknown[]})=>{const p=JSON.stringify(r.messages);if(p.includes('独立分析担当'))prompts.push(p);return reply('OK\nreview');};
    faux.setResponses([answer,answer,answer,reply('OK\nresult')]);
    await app.tick();await app.tick();expect(prompts).toHaveLength(2);
    expect(prompts.find(p=>p.includes('file-review'))).toContain('file-only');
    expect(prompts.find(p=>p.includes('mcp-review'))).toContain('mcp-only');
    expect(prompts.every(p=>p.includes('file-only')!==p.includes('mcp-only'))).toBe(true);
    const mcp=await loadMcp(dir);
    try {
      const signal=new AbortController().signal;
      await expect(mcp.analysisRead('alpha','aria','lookup',{query:'x'},signal)).rejects.toThrow();
      await mcp.updateRule('alpha',{server:'aria',tool:'aria_favorites_list',mode:'ask'},'allow');
      await expect(mcp.analysisRead('alpha','aria','aria_favorites_list',{},signal)).rejects.toThrow();
      await mcp.updateRule('alpha',{server:'aria',tool:'aria_favorites_list',mode:'deny'},'ask');
      await expect(mcp.analysisRead('alpha','aria','aria_favorites_list',{},signal)).rejects.toThrow();
    } finally {await mcp.close();}
  } finally {await app.close();await rm(dir,{recursive:true,force:true});await rm(files,{recursive:true,force:true});}
});
