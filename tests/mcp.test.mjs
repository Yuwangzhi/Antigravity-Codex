import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

async function panel(t) {
  const home=await mkdtemp(join(tmpdir(),'codex-companion-mcp-'));
  const runs=join(home,'Library/Application Support/Antigravity Codex/runs');
  await mkdir(runs,{recursive:true});
  const client=new Client({name:'test',version:'1.0'});
  t.after(async()=>{
    try {await client.close();} finally {await rm(home,{recursive:true,force:true});}
  });
  await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('plugin/bin/progress.cjs')],env:{HOME:home}}));
  const save=async row=>writeFile(join(runs,row.id+'.json'),JSON.stringify(row));
  const read=async()=> (await client.callTool({name:'panel_status',arguments:{}})).structuredContent;
  return {runs,client,save,read};
}

test('MCP offers only the optional Antigravity side pane and supports pre-telemetry rows',async t=>{
  const {runs,client}=await panel(t);
  const row={id:randomUUID(),pid:0,mode:'edit',project:'/private/demo',start:Date.now(),end:null,files:['a.py','/private/other','../x'],commands:1,status:'running',prompt:'NEVER RETURN THIS',raw:'tool transcript'};
  const fixture=join(runs,row.id+'.json');
  await writeFile(fixture,JSON.stringify(row));
  await symlink(fixture,join(runs,randomUUID()+'.json'));
  await writeFile(join(runs,randomUUID()+'.json'),'{');
  const {tools}=await client.listTools();
  assert.deepEqual(tools.map(t=>t.name),['open_panel','panel_status']);
  assert.deepEqual(tools[1]._meta.ui.visibility,['app']);
  assert.deepEqual(tools[0]._meta['com.google.antigravity/ui'].entrypoints.map(e=>e.type),['aux_pane']);
  const uri=tools[0]._meta.ui.resourceUri;
  assert.equal((await client.listResources()).resources[0].uri,uri);
  const {contents}=await client.readResource({uri});
  assert.equal(contents[0].mimeType,'text/html;profile=mcp-app');
  assert.match(contents[0].text,/Codex 进度/);
  assert.ok(Buffer.byteLength(contents[0].text)<10*1024*1024);
  assert.doesNotMatch(contents[0].text,/<script[^>]+src=|<link[^>]+href=/);
  const opened=await client.callTool({name:'open_panel',arguments:{}});
  assert.deepEqual(opened.structuredContent.runs,[]);
  const {structuredContent:data}=await client.callTool({name:'panel_status',arguments:{}});
  assert.equal(data.ready,false);
  assert.equal(data.warning,true);
  assert.equal(data.runs.length,1);
  assert.equal(data.runs[0].status,'interrupted');
  assert.equal(data.runs[0].project,'demo');
  assert.deepEqual(data.runs[0].files,['a.py']);
  for(const key of ['requested','runtime','usage','unknown','tools'])assert.equal(data.runs[0][key],null);
  for(const key of ['events','changes','reroutes'])assert.deepEqual(data.runs[0][key],[]);
  assert.doesNotMatch(JSON.stringify(data),/NEVER RETURN|transcript|private|pid/);
  await assert.rejects(client.readResource({uri:'file:///etc/hosts'}));
  await assert.rejects(client.callTool({name:'open_panel',arguments:{task:'do not run'}}));
});

test('MCP keeps reported settings separate from requested settings and drops nested raw data',async t=>{
  const {save,read}=await panel(t);
  const start=Date.now()-5000;
  const base={id:randomUUID(),mode:'edit',project:'demo',start,status:'done',end:start+1000};
  const requested={model:'gpt-6.3-astra',effort:'xhigh',tier:'default'};
  const runtime={model:'model:rerouted_01',effort:'high',tier:'priority'};
  const event={kind:'command',start,end:start+8,status:'error',exit:-9};
  const change={path:'src/代码 模块.py',kind:'update',added:0,removed:8};
  const raw='SECRET';
  const bad=['../SECRET','/SECRET','a/../../SECRET','a/..\n/SECRET','C:\\SECRET','~/SECRET','https://SECRET','//SECRET'];
  await save({...base,requested:{...requested,raw},runtime:{...runtime,raw},unknown:0,tools:1,
    usage:{input:20,cached:0,output:4,reasoning:-3,total:24,context:1.5,window:'invalid',raw},
    events:[{...event,command:raw,stdout:raw,query:raw},{...event,kind:raw},{...event,status:raw},null],
    files:[...bad,change.path],
    changes:[{...change,diff:raw},...bad.map(path=>({...change,path})),{...change,kind:raw}],
    reroutes:[runtime.model,'<SECRET>','SECRET\n','x'.repeat(97),{raw}]});
  const data=await read();
  const [row]=data.runs;
  assert.deepEqual(row.requested,requested);
  assert.deepEqual(row.runtime,runtime);
  assert.deepEqual(row.reroutes,[runtime.model]);
  assert.deepEqual(row.usage,{input:20,cached:0,output:4,reasoning:null,total:24,context:null,window:null});
  assert.equal(row.tools,1);
  assert.equal(row.unknown,0);
  assert.deepEqual(row.events,[event]);
  assert.deepEqual(row.changes,[change]);
  assert.deepEqual(row.files,[change.path]);
  assert.doesNotMatch(JSON.stringify(data),/SECRET|stdout|commandLine|pid/);

  await save({...base,requested:{model:null,effort:'xhigh',tier:'default'},
    runtime:{model:'invalid model',tier:'untrusted/tier',effort:'high'},
    tools:-1,unknown:'3',usage:{input:-1,output:false},
    events:[{kind:'tool',start,status:'running',exit:'0'}]});
  const [partial]=(await read()).runs;
  assert.deepEqual(partial.requested,{model:null,effort:'xhigh',tier:'default'});
  assert.deepEqual(partial.runtime,{model:null,effort:'high',tier:null});
  assert.equal(partial.usage,null);
  assert.equal(partial.tools,null);
  assert.equal(partial.unknown,null);
  assert.deepEqual(partial.events,[{kind:'tool',start,end:null,status:'running',exit:null}]);
});

test('MCP limits history by UTF-8 bytes without evicting an older active run or model data',async t=>{
  const {save,read}=await panel(t);
  const start=Date.now()-30000;
  const files=Array.from({length:35},(_,i)=>'src/'+i+'文'.repeat(225)+'.py');
  const changes=files.map(path=>({path,kind:'add',added:1,removed:0}));
  const reroutes=Array.from({length:10},(_,i)=>'model-'+i);
  const events=Array.from({length:85},(_,i)=>({kind:'search',start:start+i,end:start+i+1,status:'ok'}));
  const runtime={model:'gpt-6.3-astra',effort:'xhigh',tier:'default'};
  const active=randomUUID();
  for(let i=0;i<34;i++){
    await save({id:i?randomUUID():active,pid:process.pid,mode:'edit',project:'demo',
      start:start+i,status:i?'done':'running',end:i?start+i+300:null,files,changes,events,reroutes,runtime});
  }
  const data=await read();
  assert.ok(Buffer.byteLength(JSON.stringify(data))<=768*1024);
  assert.equal(data.runs.length,30);
  assert.equal(data.runs[0].id,active);
  assert.equal(data.runs[1].start,start+33);
  assert.equal(data.runs.at(-1).start,start+5);
  assert.equal(data.runs[0].changes.length,30);
  assert.equal(data.runs[0].files.length,30);
  assert.equal(data.runs[0].events.length,80);
  assert.equal(data.runs[0].events[0].start,start+5);
  assert.deepEqual(data.runs[0].reroutes,reroutes.slice(-8));
  assert.ok(data.runs.at(-1).truncated);
  assert.equal(data.runs.at(-1).events.length,0);
  for(const row of data.runs)assert.deepEqual(row.runtime,runtime);
});
