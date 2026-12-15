import {App, applyDocumentTheme, applyHostStyleVariables} from '@modelcontextprotocol/ext-apps';
import {ChevronDown, RefreshCw, CircleCheck, CircleAlert, Loader, CircleSlash, MessagesSquare} from 'lucide';
import {el,icon,settings,requestInfo,commandStats,timeline,tickTimeline,files,tokens,historyChart,seconds} from './metrics.js';

const $ = id => document.getElementById(id);
const app=new App({name:'Codex 进度',version:'1.2.0'}, {}, {autoResize:false});
const labels={
  running:['执行中',Loader], done:['已返回',CircleCheck], failed:['失败',CircleAlert],
  cancelled:['已取消',CircleSlash], interrupted:['已中断',CircleAlert]
};
const stamp=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
let canPoll=false,reading=false,timer,latest;
$('refresh').prepend(icon(RefreshCw));

function tick(){
  if(document.hidden||!latest)return;
  const byId=new Map(latest.runs.map(r=>[r.id,r]));
  for(const node of document.querySelectorAll('time[data-running]')){
    const row=byId.get(node.dataset.running);
    if(!row)continue;
    node.textContent=seconds(Math.max(0,Date.now()-row.start));
    const details=node.closest('details');
    if(details.open)tickTimeline(details,row);
  }
}
function makeRow(row,open){
  const details=el('details');
  details.dataset.id=row.id;
  details.open=open;
  const summary=el('summary');
  const top=el('div','','top');
  const project=el('strong',row.project||'未命名任务');
  project.title=project.textContent;
  const [name,shape]=labels[row.status];
  const tag=el('span',name,'tag '+row.status);
  tag.prepend(icon(shape));
  top.append(project,tag,icon(ChevronDown,'twist'));
  const meta=el('div','','meta');
  meta.append(stamp.format(new Date(row.start)));
  if(row.status==='running'||row.end){
    const time=el('time',seconds((row.end||Date.now())-row.start));
    if(row.status==='running')time.dataset.running=row.id;
    meta.append(' · ',time);
  }
  if(Number.isSafeInteger(row.usage?.total))meta.append(' · '+row.usage.total.toLocaleString('en-US')+' tokens');
  summary.append(top,settings(row),meta);
  const content=el('div','','body');
  const build=()=>{
    if(content.childElementCount)return;
    requestInfo(row,content);
    content.append(commandStats(row),timeline(row));
    if(row.files?.length)content.append(files(row));
    if(row.usage)content.append(tokens(row.usage));
    if(row.truncated)content.append(el('p','这条历史记录的明细已精简。','note'));
    if(row.status==='done')content.append(el('p','Codex 已返回。请在对话中查看 Gemini 的核验结果。','resultnote'));
    else if(row.status!=='running')content.append(el('p','任务未完成。重试前请核对已有改动。','resultnote issue'));
  };
  if(open)build();
  details.ontoggle=()=>{if(details.open)build();};
  details.append(summary,content);
  return details;
}
function render(data) {
  if(!data||data.initial||!Array.isArray(data.runs))return;
  $('warning').textContent=data.warning?'部分执行记录无法读取。':data.ready===false?'没有找到本机 Codex 程序。':'';
  const old=latest;latest=data;
  if(old&&JSON.stringify(old.runs)===JSON.stringify(data.runs))return;
  const rows=[...data.runs].sort((a,b)=>Number(b.status==='running')-Number(a.status==='running')||b.start-a.start);
  const n=rows.filter(r=>r.status==='running').length;
  $('state').textContent=n?n+' 项任务执行中':'';
  $('privacy').hidden=!rows.length;
  const target=$('runs');
  const previous=new Map([...target.querySelectorAll('details')].map(d=>[d.dataset.id,d]));
  const focused=document.activeElement?.closest('details')?.dataset.id;
  const logFocus=document.activeElement?.classList.contains('logtoggle');
  const fragment=document.createDocumentFragment();
  const choose=id=>{
    const d=[...target.querySelectorAll('details')].find(node=>node.dataset.id===id);
    if(!d)return;
    d.open=true;d.querySelector('summary').focus({preventScroll:true});d.scrollIntoView({block:'start'});
  };
  if(!rows.length){
    const empty=el('div','','empty');
    empty.append(icon(MessagesSquare),el('b','还没有执行记录'),el('p','在聊天里输入 /codex 或说“让 Codex 做”。模型、强度与进度会显示在这里。'));
    fragment.append(empty);
  }
  rows.forEach((row,i)=>{
    if(i===0&&!n)fragment.append(el('h2','最近一次'));
    if(i===(n||1))fragment.append(historyChart(rows,choose),el('h2','更早的任务'));
    const prior=previous.get(row.id);
    const details=makeRow(row,prior?.open??(i===0||row.status==='running'));
    if(prior){
      const oldLog=prior.querySelector('.log'),newLog=details.querySelector('.log');
      if(oldLog&&newLog&&oldLog.scrollTop)requestAnimationFrame(()=>{newLog.scrollTop=oldLog.scrollTop;});
    }
    fragment.append(details);
  });
  target.replaceChildren(fragment);
  if(focused)[...target.querySelectorAll('details')].find(d=>d.dataset.id===focused)?.querySelector(logFocus?'.logtoggle':'summary')?.focus({preventScroll:true});
}
function schedule() {
  clearTimeout(timer);
  if(canPoll&&!document.hidden)timer=setTimeout(refresh,latest?.runs.some(r=>r.status==='running')?1800:4500);
}
async function refresh(){
  if(reading||!canPoll||document.hidden)return;
  reading=true;$('refresh').disabled=true;
  try{
    const response=await app.callServerTool({name:'panel_status',arguments:{}},{timeout:9000});
    if(response.isError||!response.structuredContent)throw new Error();
    render(response.structuredContent);
  }catch{
    $('warning').textContent='暂时无法刷新，记录可能已过时。';
    if(!latest)$('state').textContent='';
  }finally{reading=false;$('refresh').disabled=false;schedule();}
}
function theme(ctx){
  if(ctx?.theme){applyDocumentTheme(ctx.theme);document.documentElement.dataset.theme=ctx.theme;}
  if(ctx?.styles?.variables)applyHostStyleVariables(ctx.styles.variables);
}
app.ontoolresult=result=>{render(result.structuredContent);if(result.structuredContent?.initial)refresh();};
app.onhostcontextchanged=theme;
$('refresh').onclick=refresh;
document.addEventListener('visibilitychange',()=>document.hidden?clearTimeout(timer):refresh());
setInterval(tick,1000);
app.connect(undefined,{timeout:10000}).then(()=>{
  theme(app.getHostContext());
  canPoll=!!app.getHostCapabilities()?.serverTools;
  $('refresh').disabled=!canPoll;
  if(!canPoll){$('warning').textContent='当前视图不支持刷新。';$('state').textContent='';}
  refresh();
}).catch(()=>{
  $('state').textContent='';
  $('warning').textContent='未连接 Antigravity，请重新打开进度栏。';
});
