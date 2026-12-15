// Read-only MCP App. The CLI is launched exclusively by the skill, never here.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema,
         ListResourcesRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { constants, accessSync, readFileSync, readdirSync, openSync, fstatSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const history = join(homedir(), 'Library/Application Support/Antigravity Codex/runs');
const uri = 'ui://codex-companion/progress.html';
const title = 'Codex 进度';
const mimeType = 'text/html;profile=mcp-app';
const schema = { type:'object', properties:{}, additionalProperties:false };
const annotations = {readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false};
const meta = {
  ui: {resourceUri:uri},
  'com.google.antigravity/ui': {entrypoints:[
    {type:'aux_pane', title}
  ]}
};
const tools = [
  {name:'open_panel', title, description:'仅当用户明确请求查看 Codex 进度时打开右侧进度栏。此工具只读，不执行委托。', inputSchema:schema, annotations, _meta:meta},
  {name:'panel_status', title:'刷新进度', description:'只供进度栏显示本机执行统计，不执行任务。', inputSchema:schema, annotations, _meta:{ui:{visibility:['app']}}}
];
const server = new Server({name:'codex-companion',version:'1.2.0'}, {capabilities:{tools:{},resources:{}}});

function available() {
  try { accessSync(join(homedir(),'.local/bin/codex'),constants.X_OK); return true; }
  catch { return false; }
}
function running(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid,0); return true; } catch (err) {return err.code==='EPERM';}
}
// Reconstruct the nested values from an allowlist, even for locally stored rows.
// Missing telemetry must stay distinguishable from an observed zero or Fast off.
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = x => Array.isArray(x) ? x : [];
const count = n => Number.isSafeInteger(n) && n>=0 ? n : null;
const stamp = n => Number.isSafeInteger(n) && n>0 && n<=8.64e15 ? n : null;
const slug = s => typeof s==='string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(s) ? s : null;
const shortSlug = s => slug(s) && s.length<=32 ? s : null;
const controls = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const cleanName = s => typeof s==='string' && !controls.test(s) ? s.slice(0,240) : null;
function relativePath(path) {
  if (!cleanName(path) || path.includes('\\') || /^(?:~|[a-z][a-z0-9+.-]*:)/i.test(path)) return null;
  if (path.split('/').some(part=>!part || part==='.' || part==='..')) return null;
  return cleanName(path);
}
function settings(value) {
  if (!object(value)) return null;
  const model=slug(value.model), effort=shortSlug(value.effort), tier=shortSlug(value.tier);
  return model || effort || tier ? {model,effort,tier} : null;
}
function usage(value) {
  if (!object(value)) return null;
  const fields=['input','cached','output','reasoning','total','context','window'];
  const result=Object.fromEntries(fields.map(k=>[k,count(value[k])]));
  return fields.some(k=>result[k]!==null) ? result : null;
}
function event(value) {
  if (!object(value) || !stamp(value.start) ||
      !['command','search','file','tool','compact','answer','route'].includes(value.kind) ||
      !['running','ok','error','unknown'].includes(value.status)) return null;
  const {kind,start,status}=value;
  const end=stamp(value.end);
  return {kind,start,end:end>=start?end:null,status,exit:Number.isSafeInteger(value.exit)?value.exit:null};
}
function change(value) {
  if (!object(value) || !['add','update','delete'].includes(value.kind)) return null;
  const path=relativePath(value.path);
  return path ? {path,kind:value.kind,added:count(value.added),removed:count(value.removed)} : null;
}
function sanitize(row) {
  const project=typeof row.project==='string' ? cleanName(row.project.split(/[\\/]/).pop()) : null;
  return {
    id:row.id, project, mode:row.mode, live:typeof row.live==='boolean'?row.live:null,
    status:row.status==='running' && !running(row.pid)?'interrupted':row.status,
    start:row.start, end:stamp(row.end), commands:count(row.commands), failures:count(row.failures),
    searches:count(row.searches), files:list(row.files).map(relativePath).filter(Boolean).slice(0,30),
    requested:settings(row.requested), runtime:settings(row.runtime),
    reroutes:list(row.reroutes).map(slug).filter(Boolean).slice(-8),
    usage:usage(row.usage), unknown:count(row.unknown), tools:count(row.tools),
    events:list(row.events).map(event).filter(Boolean).slice(-80),
    changes:list(row.changes).map(change).filter(Boolean).slice(0,30)
  };
}

// Leave enough room below 1 MiB for the host's JSON-RPC envelope. Shed old
// details first. Keep the newest/active task, all model records and counters.
const budget=768*1024;
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
function fit(data) {
  let size=bytes(data);
  for (const field of ['events','changes','files']) {
    for (let i=data.runs.length-1;i>0 && size>budget;i--) {
      const row=data.runs[i];
      if (!row[field].length) continue;
      size-=bytes(row[field])-2;
      row[field]=[];
      if (!row.truncated) {
        row.truncated=true;
        size+=Buffer.byteLength(',"truncated":true');
      }
    }
  }
  return data;
}

function snapshot() {
  const data = {ready:available(), runs:[], warning:false};
  let entries;
  try { entries = readdirSync(history,{withFileTypes:true}); }
  catch(err) { data.warning=err.code!=='ENOENT'; return data; }
  for (const file of entries) {
    if (!file.isFile() || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.json$/.test(file.name)) continue;
    try {
      const fd=openSync(join(history,file.name),constants.O_RDONLY|constants.O_NOFOLLOW);
      let row;
      try {
        const stat=fstatSync(fd);
        if (!stat.isFile() || stat.size>256*1024) {data.warning=true;continue;}
        row=JSON.parse(readFileSync(fd,'utf8'));
      } finally {closeSync(fd);}
      if (!object(row) || typeof row.id!=='string' || file.name!==row.id+'.json' || !stamp(row.start) ||
          !['inspect','edit','research'].includes(row.mode) ||
          !['done','failed','cancelled','running'].includes(row.status)) continue;
      data.runs.push(sanitize(row));
    } catch { data.warning=true; }
  }
  data.runs.sort((a,b)=>Number(b.status==='running')-Number(a.status==='running')||b.start-a.start);
  data.runs=data.runs.slice(0,30);
  return fit(data);
}
server.setRequestHandler(ListToolsRequestSchema, async()=>({tools}));
server.setRequestHandler(ListResourcesRequestSchema, async()=>({resources:[
  {uri,name:title,mimeType,_meta:{ui:{prefersBorder:false}}}
]}));
server.setRequestHandler(ReadResourceRequestSchema, async({params})=>{
  if(params.uri!==uri) throw new Error('Unknown resource');
  return {contents:[{uri,mimeType,text:readFileSync(join(__dirname,'panel.html'),'utf8'),_meta:{ui:{prefersBorder:false}}}]};
});
server.setRequestHandler(CallToolRequestSchema, async({params})=>{
  if(Object.keys(params.arguments||{}).length) throw new Error('This tool accepts no arguments');
  if(params.name==='open_panel') return {
    content:[{type:'text',text:'已请求显示 Codex 进度。打开面板不会执行委托。'}],
    structuredContent:{ready:available(),runs:[],initial:true}
  };
  if(params.name==='panel_status') return {content:[{type:'text',text:'已读取本地执行统计。'}],structuredContent:snapshot()};
  throw new Error('Unknown tool');
});
server.connect(new StdioServerTransport()).catch(()=>{process.exitCode=1;});
