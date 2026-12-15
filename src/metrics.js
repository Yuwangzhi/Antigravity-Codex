import {createElement, Cpu, Globe, Terminal, Files, Wrench, ChartNoAxesColumn, Activity,
        ArrowDownLeft, ArrowUpRight, FileCode2, Timer, ChevronDown} from 'lucide';

export function el(tag,text='',name='') {
  const n=document.createElement(tag);
  if(name)n.className=name;
  if(text!=='' && text!=null)n.textContent=text;
  return n;
}
export function icon(shape,cls=''){
  const i=el('i','',cls);
  i.setAttribute('aria-hidden','true');
  i.append(createElement(shape));return i;
}
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const num=n=>valid(n)?n.toLocaleString('en-US'):'—';
const ratio=(n,d)=>valid(n)&&valid(d)&&d>0?Math.min(n/d,1):null;
const percentage=f=>f===null?'—':Math.round(f*1000)/10+'%';
const theme={command:'命令',search:'搜索',file:'补丁',answer:'答复',tool:'工具',compact:'压缩',route:'模型切换'};
const speed=tier=>tier==='default'?'Fast 关':(tier==='priority'||tier==='fast')?'Fast 开':'速度 '+(tier||'未确认');
export function seconds(ms) {
  if(!valid(ms))return '—';
  if(ms<1000)return ms+' 毫秒';
  if(ms<60000)return (ms/1000).toFixed(1).replace(/\.0$/,'')+' 秒';
  const s=Math.floor(ms/1000);
  return (s>=3600?Math.floor(s/3600)+' 时 ':'')+Math.floor(s/60)%60+' 分 '+s%60+' 秒';
}
function clock(ms){
  const s=Math.max(0,Math.floor(ms/1000));
  return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
}
function heading(text,glyph,right='') {
  const h=el('h3',text);
  h.prepend(icon(glyph));
  if(right)h.append(el('span',right));
  return h;
}
function track(parts,description) {
  const bar=el('div','','meter');
  bar.setAttribute('role','img');bar.setAttribute('aria-label',description);bar.title=description;
  for(const [portion,name] of parts) {
    if(!(portion>0))continue;
    const fill=el('span','',name);
    fill.style.width=(Math.min(portion,1)*100)+'%';
    bar.append(fill);
  }
  return bar;
}

export function settings(row) {
  const box=el('div','','settings');
  const m=row.runtime;
  if(!m){
    const text=!row.requested?'本次模型与强度未记录':row.status==='running'?'等待 Codex 确认设置':'本次设置未确认';
    box.append(el('span',text,'pending'));return box;
  }
  const model=el('span',m.model||'模型未确认','model');
  model.prepend(icon(Cpu));model.title='Codex 返回的会话模型';
  const effort=el('span','推理 '+(m.effort||'未确认'),'effort');
  effort.title='推理强度';effort.setAttribute('aria-label','推理强度 '+(m.effort||'未确认'));
  const tier=el('span',speed(m.tier),'speed'+(m.tier==='priority'?' fast':''));
  tier.title='服务层 '+(m.tier||'未确认');
  box.append(model,effort,tier);
  return box;
}
export function requestInfo(row,box) {
  const req=row.requested;
  if(row.reroutes?.length)box.append(el('p','模型切换　'+row.reroutes.join(' → '),'notice'));
  if(req && ['model','effort','tier'].some(k=>req[k]&&req[k]!==row.runtime?.[k])){
    box.append(el('p','请求值　'+(req.model||'跟随本机')+' · '+(req.effort||'—')+' · '+speed(req.tier),'notice'));
  }
  const context=el('div','','context');
  context.append(el('span',row.mode==='edit'?'工作区可写':'只读'));
  if(typeof row.live==='boolean')context.append(el('span',row.live?'实时检索开启':'实时检索关闭'));
  if(row.runtime)context.append(el('span','会话已确认','verified'));
  box.append(context);
}
export function commandStats(row){
  const section=el('section','','activity');
  const counters=el('div','','stats');
  const files=row.files||[];
  const items=[[row.commands,'命令',Terminal],[row.searches,'搜索',Globe],
    [row.truncated&&!files.length?null:files.length,'文件',Files]];
  if(row.tools>0)items.push([row.tools,'其他工具',Wrench]);
  for(const [n,label,glyph] of items){
    const cell=el('div'),text=el('span',label);
    text.prepend(icon(glyph));cell.append(el('b',num(n)),text);counters.append(cell);
  }
  section.append(counters);
  if(row.commands>0 && valid(row.failures)) {
    const missing=valid(row.unknown)?row.unknown:null;
    const ok=missing===null?null:Math.max(0,row.commands-row.failures-missing);
    const line=el('div','','labels');
    if(ok!==null)line.append(el('span','退出码 0 · '+num(ok),'positive'));
    line.append(el('span','非零 · '+num(row.failures),row.failures?'negative':''));
    if(missing)line.append(el('span','未知 · '+missing));
    if(missing===null)line.append(el('span','旧记录，其他退出码未知'));
    section.append(line,track([[ratio(ok,row.commands),'green'],[ratio(row.failures,row.commands),'red']],line.innerText||line.textContent));
  }
  return section;
}
export function files(row){
  const section=el('section','','changes');
  const changes=row.changes||[];
  const byPath=new Map(changes.map(c=>[c.path,c]));
  const counts=changes.filter(c=>valid(c.added)&&valid(c.removed));
  const sums=counts.reduce(([a,d],c)=>[a+c.added,d+c.removed],[0,0]);
  const title=heading('文件变更',FileCode2);
  if(counts.length){
    const total=el('span','','diff');
    if(counts.length<row.files.length)total.append('已统计 ');
    total.append(el('b','+'+num(sums[0]),'positive'),el('b','−'+num(sums[1]),'negative'));
    title.append(total);
  }
  section.append(title);
  const max=Math.max(1,...counts.map(c=>c.added+c.removed));
  for(const path of row.files){
    const change=byPath.get(path);
    const line=el('div','','file');
    if(change)line.append(el('span',({add:'新增',update:'修改',delete:'删除'})[change.kind],'op '+change.kind));
    const code=el('code',path);line.append(code);
    if(change&&valid(change.added)&&valid(change.removed)){
      const diff=el('div','','diff');
      diff.append(el('b','+'+num(change.added),'positive'),el('b','−'+num(change.removed),'negative'));
      diff.append(track([[change.added/max,'green'],[change.removed/max,'red']],'累计补丁行数'));
      line.append(diff);
    }
    section.append(line);
  }
  section.append(el('p','按补丁事件累计，可能遗漏终端直接写入的内容。','note'));
  return section;
}

const expandedLogs=new Set();
export function timeline(row) {
  const events=row.events||[];
  const section=el('section','','timeline');
  if(!events.length){
    if(row.status==='running')section.append(el('p',row.runtime?'等待首条执行记录…':'正在连接本机 Codex…','note'));
    return section;
  }
  const now=row.end||Date.now();
  const eventsSorted=[...events].sort((a,b)=>a.start-b.start);
  const finish=row.status==='interrupted'&&!row.end?Math.max(row.start,...events.map(e=>e.end||e.start)):now;
  const length=Math.max(1,finish-row.start);
  const head=heading('执行时间线',Activity);
  const toggle=el('button','明细','logtoggle');
  toggle.type='button';toggle.append(icon(ChevronDown));head.append(toggle);
  section.append(head);
  const tracks=el('div','','tracks');
  const list=el('ol','','log');
  for(const kind of Object.keys(theme)){
    const matches=eventsSorted.filter(e=>e.kind===kind);
    if(!matches.length)continue;
    const group=el('div','','lane '+kind);
    const strip=el('div','','strip');
    for(const e of matches){
      const mark=el('span','','mark '+e.status);
      mark.dataset.start=e.start;
      if(e.end)mark.dataset.end=e.end;
      sizeMark(mark,row.start,length);
      mark.title=eventLabel(e,row.start);
      strip.append(mark);
    }
    group.append(el('span',theme[kind]),strip,el('b',matches.length));
    tracks.append(group);
  }
  section.append(tracks);
  const axis=el('div','','axis');
  axis.append(el('span','00:00'),el('span',clock(length),'horizon'));
  section.append(axis);
  const last=eventsSorted[eventsSorted.length-1];
  if(row.status==='running'){
    const current=eventsSorted.filter(e=>e.status==='running');
    section.append(el('p',current.length?'当前　'+current.map(e=>theme[e.kind]).join(' · '):'最近　'+eventLabel(last,row.start),'note'));
  }
  for(const e of eventsSorted.slice().reverse()){
    const li=el('li','','evt '+e.kind+' '+e.status);
    li.append(el('time',clock(e.start-row.start)),el('span',theme[e.kind]),el('span',eventResult(e)),
      el('b',e.end?seconds(e.end-e.start):'—'));list.append(li);
  }
  if(events.length>=80)list.append(el('li','保留最近 80 个事件。','note'));
  const show=on=>{
    list.hidden=!on;toggle.setAttribute('aria-expanded',String(on));
    if(on)expandedLogs.add(row.id);else expandedLogs.delete(row.id);
  };
  show(expandedLogs.has(row.id));toggle.onclick=()=>show(list.hidden);section.append(list);
  return section;
}
function eventResult(e) {
  if(e.kind==='command'&&Number.isInteger(e.exit))return '退出码 '+e.exit;
  return ({ok:'完成',running:'进行中',error:'异常',unknown:'状态未知'})[e.status];
}
function eventLabel(e,start){
  return clock(e.start-start)+' · '+theme[e.kind]+' · '+eventResult(e)+(e.end?' · '+seconds(e.end-e.start):'');
}
function sizeMark(mark,start,length) {
  const left=Math.max(0,Math.min(.999,(Number(mark.dataset.start)-start)/length));
  const right=mark.dataset.end?Math.min(1,(Number(mark.dataset.end)-start)/length):1;
  mark.style.left='min(calc(100% - 3px), '+left*100+'%)';
  mark.style.width=Math.max(0,(right-left)*100)+'%';
}
export function tickTimeline(node,row) {
  const axis=node.querySelector('.horizon');
  if(!axis)return;
  const length=Math.max(1,Date.now()-row.start);
  axis.textContent=clock(length);
  for(const mark of node.querySelectorAll('.mark'))sizeMark(mark,row.start,length);
}
export function tokens(u) {
  const section=el('section','','tokens');
  section.append(heading('Token 用量',ChartNoAxesColumn,valid(u.total)?num(u.total)+' 合计':''));
  const cache=ratio(u.cached,u.input);
  const effort=ratio(u.reasoning,u.output);
  const wrap=el('div','','breakdown');
  for(const [val,subset,rate,caption,label,style,glyph] of [
    [u.input,u.cached,cache,'输入','缓存','blue',ArrowDownLeft],
    [u.output,u.reasoning,effort,'输出','推理','violet',ArrowUpRight]
  ]){
    const cell=el('div','','token-cell '+style);
    const text=el('div','','token-total');
    text.append(icon(glyph),caption,el('b',num(val)));cell.append(text);
    if(valid(subset)){
      const note=el('div','','subline');
      note.append(el('span',label+' '+num(subset)),el('span',percentage(rate)));
      cell.append(track([[rate,style]],label+'占'+caption+'的比例 '+percentage(rate)),note);
    }
    wrap.append(cell);
  }
  section.append(wrap);
  const context=ratio(u.context,u.window);
  if(context!==null){
    const line=el('div','','window');
    const ring=el('span','','ring');
    ring.style.setProperty('--used',String(context*100)+'%');
    const title=el('span','最近一次请求 / 上下文窗口');
    title.append(el('small',num(u.context)+' / '+num(u.window)));
    line.append(ring,title,el('b',percentage(context)));section.append(line);
    line.title='最近一次模型请求的输入与输出合计占窗口上限的比例，不表示任务完成度。';
  }
  return section;
}

export function historyChart(rows,select){
  const data=rows.filter(r=>valid(r.end)&&r.end>=r.start).slice(0,10).reverse();
  const section=el('section','','history');
  if(data.length<2)return section;
  const spans=data.map(r=>r.end-r.start);
  const peak=Math.max(1,...spans);
  const avg=Math.round(spans.reduce((a,b)=>a+b,0)/data.length);
  section.append(heading('最近 '+data.length+' 次耗时',Timer,'平均 '+seconds(avg)));
  const chart=el('div','','chart');
  const hint=el('p','','note');
  data.forEach((r,i)=>{
    const bar=el('button','','bar '+r.status);
    const label=r.project+' · '+seconds(spans[i])+' · '+(r.runtime?.model||'模型未记录');
    bar.title=label;
    bar.setAttribute('aria-label','查看 '+label);
    const fill=el('span');
    fill.style.height=Math.max(3,Math.round(39*spans[i]/peak))+'px';
    bar.append(fill);bar.onclick=()=>select(r.id);
    bar.onmouseenter=bar.onfocus=()=>hint.textContent=label;
    bar.onmouseleave=bar.onblur=()=>hint.textContent='从左到右由旧到新，点柱形查看任务。';
    chart.append(bar);
  });
  hint.textContent='从左到右由旧到新，点柱形查看任务。';
  section.append(chart,hint);
  return section;
}
