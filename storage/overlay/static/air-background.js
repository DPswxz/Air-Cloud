(()=>{
// Hide missing-font placeholders until the transfer icon font has loaded.
const transferIconStyle=document.createElement('style');
transferIconStyle.textContent='.air-transfer-theme-icon{visibility:hidden}html.air-transfer-icons-ready .air-transfer-theme-icon{visibility:visible}';
document.head.append(transferIconStyle);
if(document.fonts)document.fonts.load('23px air-transfer-keenicons','\uec2f\uec30\uec5e\uec5f').then(fonts=>{if(fonts.length)document.documentElement.classList.add('air-transfer-icons-ready')}).catch(()=>{});

let frame=document.getElementById('air-main-frame')||{contentWindow:window,contentDocument:document,addEventListener(){},removeEventListener(){}};let dateFormatter=new Intl.DateTimeFormat(window.AirI18n.language,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});let renderTimer,lastRender=0;let leaving=false;let owner='',config={},jobs=[],tab='active',uploading=0,downloading=0,sequence=0,batchSequence=0,minimized=true;
let resumeEngine;const resumeReady=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/static/air-download-resume.js?v=20261111-resume7';script.onload=()=>{resumeEngine=AirDownloadResume.create({translate:value=>window.AirI18n.t(value)});resolve(resumeEngine)};script.onerror=()=>reject(Error(window.AirI18n.t("无法加载断点续传组件，请刷新后重试。")));document.head.append(script)});resumeReady.catch(()=>{});
let restoredOwner='';
async function restoreDownloads(account){try{await resumeReady;const records=await resumeEngine.list(account);if(owner!==account||restoredOwner===account)return;restoredOwner=account;for(const record of records){if(jobs.some(t=>t.resumeKey===record.key))continue;const destinationKey=record.destinationKey||await downloadDestinationKey(record.sink);if(owner!==account)return;jobs.push({...record,destinationKey,resumeKey:record.key,committed:record.offset,bytes:record.offset,type:'download',id:++sequence,status:'error',error:window.AirI18n.t("下载已中断，可继续"),browserOnly:false})}if(records.length){tab='error';minimized=false;render()}}catch(error){if(owner===account)notice(error.message)}}
async function resumeDownload(task){if(!['error','paused'].includes(task.status))return;try{const permission=await task.sink.requestPermission({mode:'readwrite'});if(permission!=='granted')throw Error(window.AirI18n.t("需要下载目录写入权限才能继续。"));if(task.owner!==owner||task.removed||!['error','paused'].includes(task.status))return;task.error='';task.status='ready';task.bytes=task.committed||0;task.etaEstimate=null;task.rateSamples=[];task.rateState=null;task.currentRate=0;tab='active';minimized=false;render();pumpDownloads()}catch(error){notice(error.message)}}
function pauseDownload(task){if(task.type!=='download'||task.removed)return;if(task.status==='ready'){task.status='paused';task.error='';render();return}if(task.status!=='downloading')return;task.pauseRequested=true;task.status='pausing';task.controller?.abort();render()}
const panel=document.createElement('section');panel.className='air-task-center';panel.hidden=true;panel.innerHTML=window.AirI18n.t("<header><strong>传输列表</strong><span id=\"air-task-summary\"></span><button id=\"air-task-fold\" title=\"收起 / 展开\">−</button></header><div class=\"air-task-content\"><div id=\"air-task-notice\"></div><div id=\"air-task-rows\"></div><footer><button data-tab=\"active\">进行中 <span></span></button><button data-tab=\"done\">已完成 <span></span></button><button data-tab=\"error\" id=\"air-task-errors\" hidden>未完成 <span></span></button></footer></div>");document.body.append(panel);
const badge=document.createElement('button');badge.className='air-task-launcher';badge.hidden=true;badge.textContent=window.AirI18n.t("传输列表");document.body.append(badge);badge.onclick=()=>setTransferMinimized(!minimized);panel.querySelector('#air-task-fold').onclick=()=>setTransferMinimized(true);panel.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});
function size(n){if(!n)return '0 B';let units=['B','KB','MB','GB','TB'],i=Math.min(4,Math.floor(Math.log(n)/Math.log(1024)));return (n/1024**i).toFixed(i?1:0)+' '+units[i]}
function group(t){return t.status==='done'?'done':['error','cancelled'].includes(t.status)?'error':'active'}
function transferRate(task,now=Date.now()){
 const bytes=Number.isFinite(task.networkBytes)?task.networkBytes:task.bytes;let state=task.rateState;
 if(!state||bytes<state.bytes)state=task.rateState={at:now,bytes,lastProgress:now};
 if(task.writing){if(!(task.currentRate>0)&&bytes>state.bytes&&now>state.at)task.currentRate=(bytes-state.bytes)*1000/(now-state.at);state.holding=true;state.at=now;state.bytes=bytes;state.lastProgress=now;return task.currentRate||0}
 if(state.holding){state.holding=false;state.at=now;state.bytes=bytes;state.lastProgress=now;state.graceUntil=now+1200;return task.currentRate||0}
 if(now<(state.graceUntil||0)&&bytes===state.bytes){state.at=now;return task.currentRate||0}
 if(bytes>state.bytes)state.lastProgress=now;
 if(now-state.lastProgress>=10000){task.currentRate=0;state.at=now;state.bytes=bytes;return 0}
 const elapsed=now-state.at;if(elapsed>=500){const observed=Math.max(0,(bytes-state.bytes)*1000/elapsed),weight=1-Math.exp(-elapsed/4000);task.currentRate=task.currentRate>0?task.currentRate+(observed-task.currentRate)*weight:observed;state.at=now;state.bytes=bytes}
 return task.currentRate||0
}
function render(){const wait=200-(Date.now()-lastRender);if(wait>0){if(!renderTimer)renderTimer=setTimeout(()=>{renderTimer=null;draw()},wait);return}draw()}function draw(animateHeight=true){if(transferPointerDown){motionRedraw=true;return}if(transferMotion){motionRedraw=true;return}lastRender=Date.now();const counts={active:0,done:0,error:0};for(const t of jobs)if(!t.removed&&!t.browserOnly)counts[group(t)]++;const hasTasks=counts.active+counts.done+counts.error>0;panel.hidden=!hasTasks||minimized;badge.hidden=!hasTasks||!minimized;badge.replaceChildren();const current=jobs.find(t=>!t.removed&&!t.browserOnly&&['uploading','saving','downloading'].includes(t.status))||jobs.find(t=>!t.removed&&!t.browserOnly&&group(t)==='active');const title=document.createElement('strong'),subtitle=document.createElement('small'),track=document.createElement('span'),fill=document.createElement('i');title.textContent=current?current.name:window.AirI18n.t("传输列表");const visibleJobs=transferProgressJobs(jobs,counts.active?'active':tab),overall=transferTotals(visibleJobs);const percent=overall.total?Math.min(100,overall.bytes/overall.total*100):visibleJobs.length&&overall.done===visibleJobs.length?100:0;subtitle.textContent=current?(current.status==='saving'?window.AirI18n.t("确认保存中"):current.status==='queued'?window.AirI18n.t("等待上传"):current.status==='ready'?window.AirI18n.t("等待下载"):current.type==='upload'?window.AirI18n.t("上传"):window.AirI18n.t("下载"))+' · '+percent.toFixed(1)+'%'+" · "+window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:overall.done,total:visibleJobs.length}):(visibleJobs.length?window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:overall.done,total:visibleJobs.length}):window.AirI18n.t("暂无进行中的任务"));const unknown=visibleJobs.some(t=>t.archive&&t.status!=='done'&&!(t.total>0));if(unknown)subtitle.textContent=window.AirI18n.t("已下载 " )+size(overall.bytes)+' · '+window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:overall.done,total:visibleJobs.length});track.className='air-mini-track';setIndeterminateProgress(track,unknown&&visibleJobs.some(t=>t.archive&&t.status==='downloading'));track.hidden=!visibleJobs.length;fill.style.width=percent+'%';track.append(fill);badge.append(title,subtitle,track);badge.title=window.AirI18n.t("展开传输列表");panel.querySelectorAll('[data-tab]').forEach(b=>{b.classList.toggle('active',b.dataset.tab===tab);b.querySelector('span').textContent=counts[b.dataset.tab]});panel.querySelector('#air-task-errors').hidden=!counts.error;panel.querySelector('#air-task-summary').textContent=window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:overall.done,total:visibleJobs.length});const rows=panel.querySelector('#air-task-rows'),scrollTop=rows.scrollTop,previousHeight=rows.getBoundingClientRect().height;rows.replaceChildren();const tabJobs=transferProgressJobs(jobs,tab),tabTotals=transferTotals(tabJobs);panel.querySelector('#air-task-summary').textContent=window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:tabTotals.done,total:tabJobs.length});folderSummaries=transferFolderSummaries(tabJobs);let selected=tabJobs;if(tab==='done')selected=selected.slice().reverse();const treeBudget={remaining:100};appendTransferTree(rows,transferTree(selected),0,treeBudget);rows.scrollTop=scrollTop;if(!selected.length){const empty=document.createElement('p');empty.className='air-task-empty';empty.textContent=tab==='done'?window.AirI18n.t("暂无已完成任务"):tab==='error'?window.AirI18n.t("暂无失败任务"):window.AirI18n.t("暂无进行中的任务");rows.append(empty)}if(treeBudget.remaining===0){const more=document.createElement('p');more.className='air-task-empty';more.textContent=window.AirI18n.t("仅显示前 100 行，可收起目录查看后续任务");rows.append(more)}if(animateHeight&&!panel.hidden)animateTransferHeight(rows,previousHeight)}

let transferMotion=null,motionRedraw=false,transferPointerDown=false,folderMotionKey='';const collapsedFolders=new Set();let folderSummaries=new Map();
function setIndeterminateProgress(track,active){track.classList.toggle('air-progress-indeterminate',active);if(active)track.style.setProperty('--air-flow-delay',(-Date.now()%1600)+'ms')}
function transferTree(tasks){
 const root={children:[],folders:new Map()};
 for(const task of tasks){
  const parts=(task.relative||task.name).replace(/^\/+/, '').split('/').filter(Boolean);
  let parent=root,prefix='';
  const destination=task.type==='download'&&task.sink?(task.destinationKey||'batch-'+(task.batch||task.id||0)):'';
  if(destination){const key=JSON.stringify(['destination',destination]);let folder=root.folders.get(key);if(!folder){folder={key,name:task.sink.name+'/',path:'',children:[],folders:new Map(),tasks:[],type:task.type,sink:task.sink,destination:true};root.folders.set(key,folder);root.children.push(folder)}folder.tasks.push(task);parent=folder}

  for(const name of parts.slice(0,-1)){
   prefix+=(prefix?'/':'')+name;
   const key=JSON.stringify([destination,task.type,task.batch||0,prefix]);
   let folder=parent.folders.get(key);
   if(!folder){folder={key,name,path:prefix,children:[],folders:new Map(),tasks:[],type:task.type,sink:task.sink};parent.folders.set(key,folder);parent.children.push(folder)}
   folder.tasks.push(task);parent=folder;
  }
  parent.children.push({task});
 }
 return root;
}
function transferFolderSummaries(tasks){const summaries=new Map();function visit(node){for(const child of node.children)if(!child.task){summaries.set(child.key,child.tasks);visit(child)}}visit(transferTree(tasks));return summaries}
function transferProgressJobs(tasks,status){return tasks.filter(t=>!t.removed&&!t.browserOnly&&(t.status==='done'?'done':['error','cancelled'].includes(t.status)?'error':'active')===status)}
function transferTotals(tasks){return tasks.reduce((sum,t)=>{sum.total+=t.total||0;sum.bytes+=t.status==='done'?(t.total||0):(t.total>0?Math.min(t.bytes||0,t.total):t.bytes||0);sum.done+=t.status==='done'?1:0;sum.running+=['uploading','saving','downloading'].includes(t.status)?1:0;return sum},{total:0,bytes:0,done:0,running:0})}
function transferIcon(folder){return '<i class="air-transfer-theme-icon '+(folder?'air-transfer-folder-icon':'air-transfer-file-icon')+'" aria-hidden="true"><i class="path1"></i><i class="path2"></i></i>'}
function setTransferMinimized(value){
 if(transferMotion||value===minimized)return;
 if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){minimized=value;draw(false);return}
 if(!value){minimized=false;draw(false)}
 const animation=panel.animate(value?[{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(10px) scale(.98)'}]:[{opacity:0,transform:'translateY(10px) scale(.98)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:180,easing:'cubic-bezier(.22,1,.36,1)'});
 transferMotion=animation;animation.onfinish=()=>{transferMotion=null;minimized=value;motionRedraw=false;draw(false);if(value)badge.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:150,easing:'ease-out'})};
}
panel.addEventListener('pointerdown',()=>{transferPointerDown=true});
function releaseTransferPointer(){if(!transferPointerDown)return;setTimeout(()=>{transferPointerDown=false;if(motionRedraw){motionRedraw=false;draw(false)}},0)}
window.addEventListener('pointerup',releaseTransferPointer);
window.addEventListener('pointercancel',releaseTransferPointer);
function finishTransferMotion(){transferMotion=null;if(motionRedraw){motionRedraw=false;draw(false)}}
function animateTransferHeight(rows,before){const after=rows.getBoundingClientRect().height;if(!before||Math.abs(before-after)<1||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;const animation=rows.animate([{height:before+'px'},{height:after+'px'}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)'});transferMotion=animation;animation.onfinish=finishTransferMotion;animation.oncancel=finishTransferMotion}
function toggleTransferFolder(key,button){
 const findButton=()=>Array.from(panel.querySelectorAll('.air-task-folder-toggle')).find(el=>el.dataset.folderKey===key);
 const previous=button||findButton(),before=previous?.closest('.air-task-branch')?.querySelector(':scope > .air-task-children')?.getBoundingClientRect().height||0;
 if(transferMotion){const animation=transferMotion;transferMotion=null;animation.onfinish=null;animation.oncancel=null;animation.cancel()}
 const expanding=collapsedFolders.has(key);if(expanding)collapsedFolders.delete(key);else collapsedFolders.add(key);
 transferPointerDown=false;motionRedraw=false;folderMotionKey=key;draw(false);
 const replacement=findButton(),children=replacement?.closest('.air-task-branch')?.querySelector(':scope > .air-task-children');
 replacement?.focus({preventScroll:true});
 if(!children||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){folderMotionKey='';draw(false);return}
 const after=expanding?children.getBoundingClientRect().height:0;
 children.style.overflow='hidden';
 const animation=children.animate([{height:before+'px'},{height:after+'px'}],{duration:240,easing:'cubic-bezier(.22,1,.36,1)',fill:'forwards'});
 transferMotion=animation;
 animation.onfinish=()=>{if(transferMotion!==animation)return;transferMotion=null;folderMotionKey='';animation.onfinish=null;animation.oncancel=null;animation.cancel();motionRedraw=false;draw(false);findButton()?.focus({preventScroll:true})};
}
async function controlTransferFolder(tasks,action){
 const pending=tasks.filter(t=>!t.removed&&t.type==='download'&&t.status!=='done');
 if(action==='run'){await Promise.all(pending.filter(t=>!t.archive&&['paused','error'].includes(t.status)).map(t=>resumeDownload(t)));return}
 if(action==='pause'){for(const t of pending.filter(t=>!t.archive&&t.status==='ready'))pauseDownload(t);for(const t of pending.filter(t=>!t.archive&&t.status==='downloading'))pauseDownload(t);return}
 if(action==='cancel'){for(const t of pending.filter(t=>['ready','paused','error','cancelled'].includes(t.status)))remove(t);for(const t of pending.filter(t=>!t.removed))remove(t)}
}
function appendTransferTree(rows,tree,depth=0,budget={remaining:100}){
 for(const node of tree.children){
  if(budget.remaining<=0)break;budget.remaining--;
  if(node.task){appendTransferFile(rows,node.task,depth);continue}
  const summaryTasks=folderSummaries.get(node.key)||node.tasks,totals=transferTotals(summaryTasks),collapsed=collapsedFolders.has(node.key),progress=totals.total?Math.min(100,totals.bytes/totals.total*100):totals.done===summaryTasks.length?100:0;
  const row=document.createElement('div');row.className='air-task-row air-task-folder';row.style.setProperty('--air-task-depth',Math.min(depth,8));
  row.innerHTML='<button class="air-task-folder-toggle" type="button"><span class="air-task-chevron" aria-hidden="true">›</span><span class="air-task-file-icon"></span><span class="air-task-file"><strong></strong><small></small></span></button><span class="air-task-size"></span><div class="air-task-line"><span></span></div>';
  const button=row.querySelector('button');button.setAttribute('aria-expanded',String(!collapsed));button.setAttribute('aria-label',(collapsed?window.AirI18n.t("展开"):window.AirI18n.t("收起"))+window.AirI18n.t("文件夹 ")+node.name);row.classList.toggle('air-task-collapsed',collapsed);
  row.querySelector('.air-task-file-icon').innerHTML=transferIcon(true);row.querySelector('strong').textContent=node.name;row.querySelector('strong').title=node.path;
  row.querySelector('small').textContent=window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:totals.done,total:summaryTasks.length})+" · "+(totals.running?window.AirI18n.t("传输中 · "):'')+progress.toFixed(1)+'%';row.querySelector('.air-task-size').textContent=size(totals.total);row.querySelector('.air-task-line span').style.width=progress+'%';
  const unknown=summaryTasks.some(t=>t.archive&&t.status!=='done'&&!(t.total>0));
  if(unknown){row.querySelector('small').textContent=window.AirI18n.format("已完成 {done} 项，共 {total} 项",{done:totals.done,total:summaryTasks.length})+' · '+window.AirI18n.t("已下载 ")+size(totals.bytes);row.querySelector('.air-task-size').textContent='';setIndeterminateProgress(row.querySelector('.air-task-line'),summaryTasks.some(t=>t.archive&&t.status==='downloading'))}
  row.title=node.sink?window.AirI18n.t("保存位置：")+node.sink.name+'/'+(node.path?node.path+'/':''):node.path;
  button.onclick=()=>toggleTransferFolder(node.key,button);button.dataset.folderKey=node.key;
  if(node.type==='download'){
   const actions=document.createElement('div');actions.className='air-task-folder-actions';
   const pending=summaryTasks.filter(t=>!t.removed&&t.status!=='done');
   for(const [action,label,icon] of [['run','运行','<path d="m8 5 11 7-11 7Z"/>'],['pause','暂停','<path d="M8 5v14M16 5v14"/>'],['cancel','取消','<path d="m6 6 12 12M18 6 6 18"/>']]){
    const control=document.createElement('button');control.type='button';control.title=window.AirI18n.t(label);control.setAttribute('aria-label',control.title);control.dataset.action=action;
    control.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">'+icon+'</svg>';
    control.disabled=action==='run'?!pending.some(t=>!t.archive&&['paused','error'].includes(t.status)):action==='pause'?!pending.some(t=>!t.archive&&['ready','downloading'].includes(t.status)):!pending.length;
    control.onclick=()=>controlTransferFolder(summaryTasks,action);actions.append(control)
   }
   row.append(actions);
  }

  const branch=document.createElement('div');branch.className='air-task-branch';branch.append(row);rows.append(branch);
  if(!collapsed||folderMotionKey===node.key){const children=document.createElement('div');children.className='air-task-children';branch.append(children);appendTransferTree(children,node,depth+1,budget);}

 }
}
function downloadETA(task,rate,now=Date.now()){
 if(task.status!=='downloading')return '';if(task.total>0&&task.bytes>=task.total)return window.AirI18n.t("确认保存中");
 if(!(task.total>0)||!(rate>=0)||!Number.isFinite(rate))return window.AirI18n.t("计算中…");
 let estimate=task.etaEstimate;
 if(!estimate||task.bytes<estimate.bytes)estimate=task.etaEstimate={sampleAt:now,bytes:task.bytes,rate:rate||0,lastProgress:now,displayAt:0,seconds:null};
 const elapsed=now-estimate.sampleAt;
 if(elapsed>=2000){const moved=task.bytes-estimate.bytes,observed=Math.max(0,moved*1000/elapsed),weight=1-Math.exp(-elapsed/10000);estimate.rate=estimate.rate>0?estimate.rate+(observed-estimate.rate)*weight:observed;if(moved>0)estimate.lastProgress=now;estimate.sampleAt=now;estimate.bytes=task.bytes}
 if(!(estimate.rate>0)||now-estimate.lastProgress>=10000||(task.started&&now-task.started<2000))return window.AirI18n.t("计算中…");
 if(estimate.seconds===null||now-estimate.displayAt>=1000){let next=Math.max(1,Math.ceil((task.total-task.bytes)/estimate.rate));if(estimate.seconds!==null&&estimate.seconds>10){const limit=Math.max(2,estimate.seconds*.08);next=Math.round(Math.min(estimate.seconds+limit,Math.max(estimate.seconds-limit,next)))}estimate.seconds=next;estimate.displayAt=now}
 const seconds=estimate.seconds,hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),rest=seconds%60;
 return window.AirI18n.t("预计剩余")+' '+(hours?hours+window.AirI18n.t(" 小时 "):'')+(minutes?minutes+window.AirI18n.t(" 分 "):'')+rest+window.AirI18n.t(" 秒")
}
function appendTransferFile(rows,t,depth){
 const row=document.createElement('div');row.className='air-task-row air-task-file-row';row.style.setProperty('--air-task-depth',Math.min(depth,8));
 const progress=t.status==='done'?100:t.total?Math.min(100,t.bytes/t.total*100):0;
 row.innerHTML=window.AirI18n.t("<div class=\"air-task-file-icon\"></div><div class=\"air-task-file\"><strong></strong><small></small></div><span class=\"air-task-size\"></span><time></time><button class=\"air-task-remove\" aria-label=\"移除任务\">×</button><div class=\"air-task-line\"><span></span></div>");
 row.querySelector('.air-task-file-icon').innerHTML=transferIcon(false);row.querySelector('strong').textContent=t.name;row.querySelector('strong').title=t.sink?window.AirI18n.t("保存位置：")+t.sink.name+'/'+(t.relative||t.name):t.relative||t.name;
 const phase={packing:window.AirI18n.t("正在打包…"),queued:window.AirI18n.t("等待上传"),ready:window.AirI18n.t("等待下载"),uploading:window.AirI18n.t("上传中"),saving:window.AirI18n.t("确认保存中"),downloading:t.verifying?window.AirI18n.t("正在校验断点…"):window.AirI18n.t("下载中"),done:t.type==='upload'?window.AirI18n.t("上传完成"):window.AirI18n.t("下载完成"),error:window.AirI18n.t("失败"),paused:window.AirI18n.t("已暂停"),pausing:window.AirI18n.t("正在暂停…"),cancelled:window.AirI18n.t("已取消")}[t.status]||t.status;
 const measuring=t.verifying&&t.verificationProgress?t.verificationProgress:t;const rate=['uploading','downloading'].includes(t.status)?transferRate(measuring):0;const shownProgress=t.verifying&&measuring.total?Math.min(100,measuring.bytes/measuring.total*100):progress;
 const retryStatus=t.type==='upload'&&t.retries?(t.status==='queued'?window.AirI18n.format("连接中断，等待第 {count}/2 次重试",{count:t.retries}):t.controller?window.AirI18n.t("正在核对目标文件…"):''):'';
 row.querySelector('small').textContent=(t.error?window.AirI18n.message(t.error):retryStatus||phase)+(t.status==='uploading'||t.status==='downloading'?' · '+shownProgress.toFixed(1)+'% · '+size(rate)+'/s':'')+(t.type==='download'&&t.status==='downloading'?' · '+downloadETA(measuring,rate):'');
 if(t.verifying&&t.status==='downloading'){row.querySelector('small').textContent=window.AirI18n.format("已下载 {download}% · 校验 {verify}%",{download:progress.toFixed(1),verify:shownProgress.toFixed(1)})+' · '+size(rate)+'/s · '+downloadETA(measuring,rate).replace(window.AirI18n.t("预计剩余"),window.AirI18n.t("校验剩余"));}

 row.querySelector('.air-task-size').textContent=size(t.total);const time=row.querySelector('time'),showETA=t.type==='download'&&t.status==='downloading';time.hidden=showETA;time.textContent=t.timeLabel||(t.timeLabel=dateFormatter.format(t.created));time.title=t.timeLabel||(t.timeLabel=dateFormatter.format(t.created));row.querySelector('.air-task-line span').style.width=progress+'%';row.classList.toggle('air-task-failed',group(t)==='error');
 if(t.archive){
  row.querySelector('small').textContent=(t.error||phase)+' · '+window.AirI18n.t("已下载 ")+size(t.bytes)+(t.status==='downloading'?' · '+size(rate)+'/s':t.status==='done'?' · 100%':'');
  if(!(t.total>0))row.querySelector('.air-task-size').textContent='';
  setIndeterminateProgress(row.querySelector('.air-task-line'),t.status==='downloading'&&!(t.total>0));
 }

 const actions=document.createElement('div');actions.className='air-task-actions';
 const toggle=document.createElement('button');toggle.type='button';toggle.className='air-task-toggle';const canResume=['paused','error'].includes(t.status),canPause=['ready','downloading','pausing'].includes(t.status);toggle.hidden=t.type!=='download'||!!t.archive||!t.sink||(!canResume&&!canPause);toggle.disabled=t.status==='pausing';toggle.title=window.AirI18n.t(canResume?'继续下载':'暂停下载');toggle.setAttribute('aria-label',toggle.title);toggle.innerHTML=canResume?'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>':'<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>';toggle.onclick=()=>canResume?resumeDownload(t):pauseDownload(t);actions.append(toggle);
 if(t.type==='upload'&&t.chunk?.canResume&&t.status==='error'){
  toggle.hidden=false;toggle.disabled=false;toggle.title=window.AirI18n.t("继续上传文件");
  toggle.setAttribute('aria-label',toggle.title);toggle.onclick=()=>resumeChunkUpload(t);
 }
 const removeButton=row.querySelector('.air-task-remove');removeButton.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';actions.append(removeButton);row.append(actions);
 row.querySelector('.air-task-remove').title=t.type==='download'&&!t.sink?window.AirI18n.t("移除记录；取消下载请使用浏览器下载列表"):window.AirI18n.t("取消 / 移除任务");row.querySelector('.air-task-remove').onclick=()=>remove(t);rows.append(row);
}

function show(){minimized=false;tab='active';render()}
function notice(message){window.AirI18n.bindMessage(panel.querySelector('#air-task-notice'),message||'')}
function remove(t){if(t.resumeKey&&!t.preserveResume)resumeReady.then(()=>resumeEngine.remove(t)).catch(()=>{});t.removed=true;t.xhr?.abort();t.controller?.abort();if(t.chunk)cancelUploadChunks(t);t.releaseUploadLock?.();t.file=null;if(t.timer)clearTimeout(t.timer);if(t.status==='queued'||t.status==='ready')render();else if(t.type==='download'&&!t.sink&&t.status==='downloading'){t.complete?.();}render()}
function clear(){restoredOwner='';for(const t of jobs)t.removed=true;for(const t of jobs){t.preserveResume=true;remove(t)}jobs=[];collapsedFolders.clear();notice('');draw()}
function apiURL(name){return new URL(config.progressURL.replace(/download-progress$/,name),location.origin).href}
function validURL(value){const u=new URL(value,location.origin);if(u.origin!==location.origin||!u.pathname.includes('/web/client/'))throw Error(window.AirI18n.t("请求地址无效"));return u}
function enqueueUploads(data) {
 if(!owner||data.owner!==owner)throw Error(window.AirI18n.t("账号已变化，请重新选择文件"));
 let added=0;const batch=++batchSequence;
 for(const file of data.files){
  const relative=file.fullPath||file.webkitRelativePath||file.name;
  const target=validURL(data.uploadBase),dir=target.searchParams.get('path')||'/';
  target.searchParams.set('path',dir.replace(/\/$/,'')+'/'+relative.replace(/^\//,''));
  target.searchParams.set('mkdir_parents','true');
  const key=target.href;
  if(jobs.some(t=>!t.removed&&t.type==='upload'&&t.key===key&&['queued','uploading','saving'].includes(t.status)))continue;
  jobs.push({id:++sequence,type:'upload',batch,owner,name:file.name,relative,key,url:key,file,total:file.size,
   bytes:0,status:'queued',created:Date.now(),csrf:data.csrf||config.csrf,mtime:file.lastModified??Date.now(),retries:0});
  added++;
 }
 notice(added?window.AirI18n.t("上传在后台进行，可以继续浏览网盘。"):window.AirI18n.t("相同目标文件已在上传队列中。"));
 show();pumpUploads();return added
}
let uploadRefreshTimer,uploadRefreshBusy=false,uploadRefreshDirty=false;
function scheduleUploadRefresh(){uploadRefreshDirty=true;if(!uploadRefreshTimer&&!uploadRefreshBusy)uploadRefreshTimer=setTimeout(refreshUploadedDirectory,1200)}
function refreshUploadedDirectory(){uploadRefreshTimer=null;if(!uploadRefreshDirty||uploadRefreshBusy)return;uploadRefreshDirty=false;try{const child=frame.contentWindow;if(!child.location.pathname.endsWith('/files')||!child.jQuery?.fn.dataTable.isDataTable('#file_manager_list'))return;const table=child.jQuery('#file_manager_list').DataTable();if(table.settings()[0]?.jqXHR?.readyState<4){scheduleUploadRefresh();return}uploadRefreshBusy=true;window.AirNavigation?.cache.clear();table.ajax.reload(()=>{uploadRefreshBusy=false;if(uploadRefreshDirty)scheduleUploadRefresh()},false);const request=table.settings()[0]?.jqXHR;request?.always(()=>{uploadRefreshBusy=false;if(uploadRefreshDirty)scheduleUploadRefresh()})}catch{uploadRefreshBusy=false}}
const uploadRetryDelays=[2000,5000];
const uploadChunkSize=512*1024;
function newChunkUpload(task){
 if(task.legacyUpload||config.share||task.total<2*1024*1024||typeof task.file?.slice!=='function')return null;
 const url=new URL(task.url);
 if(!url.pathname.endsWith('/web/client/file'))return null;
 url.pathname+='/chunks';
 const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
 return {url:url.href,id,offset:0,sentThrough:0,started:false,verify:false,canResume:false};
}
function chunkURL(task,op){
 const session=task.chunk,url=new URL(session.url);
 if(op==='start')url.searchParams.set('size',String(task.total));
 else url.search='';
 url.searchParams.set('op',op);url.searchParams.set('id',session.id);
 if(op==='chunk')url.searchParams.set('offset',String(session.offset));
 return url.href;
}
function cancelUploadChunks(task){
 if(!task.chunk)return;
 const url=chunkURL(task,'cancel');
 task.chunk=null;
 fetch(url,{method:'POST',keepalive:true,redirect:'manual',headers:{'X-CSRF-TOKEN':task.csrf}}).catch(()=>{});
}
function chunkRequest(task,op,body){
 return new Promise((resolve,reject)=>{
  const xhr=task.xhr=new XMLHttpRequest();
  xhr.open('POST',chunkURL(task,op));
  xhr.responseType='json';xhr.timeout=op==='chunk'?180000:30000;
  xhr.setRequestHeader('X-CSRF-TOKEN',task.csrf);
  xhr.setRequestHeader('X-SFTPGO-MTIME',String(task.mtime));
  if(op==='chunk'&&task.chunk.sentThrough===task.total){
   xhr.upload.onload=()=>{if(uploadStillActive(task)){task.status='saving';render()}};
  }
  xhr.onload=()=>resolve({status:xhr.status,data:xhr.response,protocol:xhr.getResponseHeader('X-Air-Upload-Protocol')});
  xhr.onerror=xhr.ontimeout=()=>resolve({status:0});
  xhr.onabort=()=>reject(Error(window.AirI18n.t("已取消")));
  xhr.send(body??null);
 });
}
async function uploadChunks(task){
 const session=task.chunk;
 while(uploadStillActive(task)){
  const op=!session.started?'start':session.verify?'status':'chunk';
  let body;
  if(op==='chunk'){
   session.sentThrough=Math.min(task.total,session.offset+uploadChunkSize);
   body=task.file.slice(session.offset,session.sentThrough);
  }
  const result=await chunkRequest(task,op,body);
  if(!uploadStillActive(task))return;
  const {status,data,protocol}=result;
  if(op==='start'&&((!protocol&&[404,405].includes(status))||(protocol==='1'&&status===501))){
   return 'unsupported';
  }
  if(uploadTransient(status,true)||(op==='chunk'&&status===409)){
   session.verify=session.started;
   return status===409?0:status;
  }
  if(status===404&&session.started)throw Error(window.AirI18n.t("分段上传已过期，请重新选择文件上传。"));
  if(status!==200||protocol!=='1')throw Error(uploadFailure(status));
  // A truncated acknowledgement is ambiguous. Query the same session before
  // replaying anything. Monotonically confirmed bytes may never move backwards.
  if(!data){session.verify=session.started;return 0}
  if(typeof data.complete!=='boolean'||!Number.isSafeInteger(data.offset)||data.offset<session.offset||
     data.offset>session.sentThrough||data.complete!==(data.offset===task.total)||
     (op==='chunk'&&data.offset!==session.sentThrough)){
   throw Error(window.AirI18n.t("服务器返回的上传进度异常，请刷新目录核对文件。"));
  }
  if(data.offset>session.offset)task.retries=0;
  session.started=true;session.verify=false;session.offset=data.offset;task.bytes=data.offset;
  if(data.complete)return 201;
  task.status='uploading';render();
 }
}
function resumeChunkUpload(task){
 if(!task.chunk?.canResume||task.owner!==owner||task.removed||!task.file)return;
 if(jobs.some(other=>other!==task&&!other.removed&&other.key===task.key&&group(other)==='active')){
  notice(window.AirI18n.t("相同目标文件已在上传队列中。"));return;
 }
 task.chunk.canResume=false;task.retries=0;task.error='';task.status='queued';
 show();pumpUploads();
}
function uploadTransient(status,chunked=false){return [0,502,503,504].includes(status)||(chunked&&status===408)}
function uploadStillActive(task){
 return !leaving&&!task.removed&&owner===task.owner&&['uploading','saving'].includes(task.status);
}
function uploadFailure(status){
 if(status===200||status===401)return window.AirI18n.t("登录已失效，请重新登录");
 if(status===403)return window.AirI18n.t("权限不足、空间不足或登录已失效");
 if(!status)return window.AirI18n.t("网络中断或文件不可读取");
 return window.AirI18n.t("上传失败（HTTP ")+status+'）';
}
function sendUpload(task){
 return new Promise((resolve,reject)=>{
  const xhr=task.xhr=new XMLHttpRequest();
  xhr.open('POST',task.url);
  xhr.setRequestHeader('X-CSRF-TOKEN',task.csrf);
  xhr.setRequestHeader('X-SFTPGO-MTIME',String(task.mtime));
  xhr.upload.onprogress=event=>{
   if(!uploadStillActive(task))return;
   task.bytes=Math.min(task.total,event.loaded);
   if(task.bytes>=task.total)task.status='saving';
   render();
  };
  xhr.onload=()=>resolve(xhr.status);
  xhr.onerror=()=>resolve(0);
  xhr.onabort=()=>reject(Error(window.AirI18n.t("已取消")));
  xhr.send(task.file);
 });
}
async function checkUploadDestination(task){
 // A lost POST response may hide a completed write. Only retry when the
 // authenticated file handler confirms that the destination is missing.
 const controller=task.controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch(task.url,{method:'GET',cache:'no-store',redirect:'manual',
   signal:controller.signal,headers:{Range:'bytes=0-0','X-CSRF-TOKEN':task.csrf}});
  if(response.status===404&&response.headers.get('Content-Type')?.includes('application/json')){
   const body=await response.json();
   if(body.message==='Unable to stat the requested file')return 'missing';
  }
  await response.body?.cancel().catch(()=>{});
  if(response.ok||response.status===416)return 'exists';
  if(response.status&&uploadTransient(response.status))return 'offline';
  return 'unknown';
 }catch{return 'offline'}
 finally{clearTimeout(timeout);task.controller=null}
}
async function uploadAttempt(task){
 if(!uploadStillActive(task))return;
 if(!task.chunk)task.chunk=newChunkUpload(task);
 if(task.chunk){
  const result=await uploadChunks(task);
  if(result!=='unsupported')return result;
  task.chunk=null;task.legacyUpload=true;task.retries=0;
 }
 if(task.retries){
  const destination=await checkUploadDestination(task);
  if(!uploadStillActive(task))return;
  if(destination==='exists'){
   scheduleUploadRefresh();
   throw Error(window.AirI18n.t("目标文件已存在，请刷新目录核对后再决定是否覆盖。"));
  }
  if(destination==='unknown')throw Error(window.AirI18n.t("无法确认目标文件状态，请刷新目录核对后重试。"));
  if(destination==='offline')return 0;
 }
 return sendUpload(task);
}
function acquireUploadLock(task){
 // Keep the destination reserved across automatic backoff without occupying an
 // upload slot. Removal, page exit and terminal results all release the lock.
 return new Promise((acquired,failed)=>{
  navigator.locks.request('air-cloud-upload:'+task.owner+':'+task.key,{ifAvailable:true},lock=>{
   if(!lock)throw Error(window.AirI18n.t("另一个页面正在上传同一文件，请稍后查看目标目录。"));
   if(!uploadStillActive(task)){acquired();return}
   return new Promise(release=>{
    task.releaseUploadLock=()=>{task.releaseUploadLock=null;release()};
    acquired();
   });
  }).catch(failed);
 });
}
async function runUpload(task){
 try{
  if(navigator.locks?.request&&!task.releaseUploadLock)await acquireUploadLock(task);
  const status=await uploadAttempt(task);
  if(!uploadStillActive(task))return;
  const transient=uploadTransient(status,!!task.chunk);
  if(status===201){
   task.status='done';task.bytes=task.total;task.file=null;task.chunk=null;scheduleUploadRefresh();
  }else if(transient&&task.retries<uploadRetryDelays.length){
   const delay=uploadRetryDelays[task.retries++];
   task.status='queued';task.bytes=task.chunk?.offset||0;
   task.timer=setTimeout(()=>{task.timer=null;pumpUploads()},delay);
  }else{
   if(task.chunk&&transient){
    task.chunk.canResume=true;
    throw Error(window.AirI18n.t("连接持续中断，点击继续上传以重试。"));
   }
   const message=uploadFailure(status);
   throw Error(transient?window.AirI18n.format("{error}。请重新选择文件重试。",{error:message}):message);
  }
 }catch(error){
  if(uploadStillActive(task)){
   task.status='error';task.error=error.message||uploadFailure(0);
   if(!task.chunk?.canResume){cancelUploadChunks(task);task.file=null}
  }
 }finally{
  if(task.status!=='queued'||task.removed||leaving)task.releaseUploadLock?.();
  task.xhr=null;uploading--;render();pumpUploads();
 }
}
function pumpUploads(){
 if(leaving)return;
 while(uploading<2){
  const task=jobs.find(t=>!t.removed&&t.type==='upload'&&t.status==='queued'&&!t.timer);
  if(!task)break;
  // Long queues may receive a refreshed session token before the first attempt.
  if(!task.retries&&!task.chunk)task.csrf=config.csrf||task.csrf;
  uploading++;task.status='uploading';task.started=Date.now();task.bytes=task.chunk?.offset||0;
  task.rateState=null;task.currentRate=0;
  runUpload(task);render();
 }
}
async function manifest(data){const target=validURL(data.url),u=new URL(config.manifestURL||apiURL('download-manifest'),location.origin);u.searchParams.set('path',target.searchParams.get('path')||'/');const response=await fetch(u,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({_form_token:config.csrf||data.csrf,files:JSON.stringify(data.files)})});if(!response.ok)throw Error(window.AirI18n.t("无法读取下载清单，请检查权限或缩小选择范围"));return response.json()}
const downloadFolders=new Map();
function downloadFolderStore(mode,action){return new Promise((resolve,reject)=>{const request=indexedDB.open('air-cloud-download-settings',1);request.onupgradeneeded=()=>request.result.createObjectStore('folders');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('folders',mode),store=tx.objectStore('folders');let value;const op=action(store);op.onsuccess=()=>{value=op.result};tx.oncomplete=()=>{db.close();resolve(value)};tx.onerror=()=>{db.close();reject(tx.error)}}})}
async function savedDownloadFolder(){if(downloadFolders.has(owner))return downloadFolders.get(owner);const account=owner;try{const handle=await downloadFolderStore('readonly',store=>store.get(account));if(handle&&account===owner)downloadFolders.set(account,handle);return account===owner?handle:null}catch{return null}}
function pickDirectoryWithGuide(options){return new Promise((resolve,reject)=>{const dialog=document.createElement('dialog');dialog.className='air-folder-guide';dialog.innerHTML=window.AirI18n.t("<header><strong>选择下载位置</strong><button type=\"button\" data-close aria-label=\"关闭\">×</button></header><p>请新建并选择普通子文件夹，例如：</p><div class=\"air-folder-examples\"><span>下载 \\ AirCloud下载</span><span>桌面 \\ AirCloud下载</span></div><p class=\"air-folder-guide-note\">不要直接选择“下载”或“桌面”等等的根目录，以免触发浏览器的系统目录保护提示。</p><p><strong>浏览器授权提示：</strong>选择文件夹后，如弹出“允许此站点编辑文件？”，请点击<strong>“允许”</strong>。点击“不允许”将无法完成下载。</p><footer><button type=\"button\" class=\"btn btn-light\" data-cancel>取消</button><button type=\"button\" class=\"btn btn-primary\" data-continue>选择文件夹</button></footer>");document.body.append(dialog);let settled=false;const finish=(value,error)=>{if(settled)return;settled=true;dialog.close();dialog.remove();if(error)reject(error);else resolve(value)};const cancel=()=>finish(null,new DOMException('Cancelled','AbortError'));dialog.querySelector('[data-close]').onclick=cancel;dialog.querySelector('[data-cancel]').onclick=cancel;dialog.addEventListener('cancel',event=>{event.preventDefault();cancel()});dialog.querySelector('[data-continue]').onclick=()=>{dialog.querySelector('[data-continue]').disabled=true;window.showDirectoryPicker(options).then(handle=>finish(handle),error=>finish(null,error))};dialog.showModal()})}
async function chooseDownloadFolder(){if(!window.isSecureContext||!window.showDirectoryPicker)throw Error(window.AirI18n.t("请使用 Chrome 或 Edge 打开 HTTPS 网盘入口"));const account=owner;const chosen=await pickDirectoryWithGuide({id:'air-cloud-custom-folder',mode:'readwrite'});const handle=chosen.name===window.AirI18n.t("AirCloud下载")?chosen:await chosen.getDirectoryHandle(window.AirI18n.t("AirCloud下载"),{create:true});if(account!==owner)throw Error(window.AirI18n.t("账号已变化"));await downloadFolderStore('readwrite',store=>store.put(handle,account));downloadFolders.set(account,handle);return handle}
async function defaultDownloadFolder(){const account=owner,initial=await savedDownloadFolder();const options={id:'air-cloud-batch-location',mode:'readwrite'};if(initial)options.startIn=initial;const chosen=await pickDirectoryWithGuide(options);if(owner!==account)throw Error(window.AirI18n.t("账号已变化"));await downloadFolderStore('readwrite',store=>store.put(chosen,account));downloadFolders.set(account,chosen);return chosen}
async function enqueueDownloads(data){if(data.owner!==owner)throw Error(window.AirI18n.t("账号已变化"));const batchOwner=owner;let sink;try{if(!window.isSecureContext||!window.showDirectoryPicker){return enqueueBrowserDownloads(data,batchOwner)}sink=await defaultDownloadFolder();}catch(e){if(e.name!=='AbortError')alert(window.AirI18n.t("无法选择保存位置，请选择普通文件夹并允许写入。"));return}if(owner!==batchOwner)return;show();notice(window.AirI18n.t("正在准备下载清单…"));try{const list=data.singleFile?{files:[{name:data.name,relative:data.name,url:validURL(data.url).href,size:Number(data.size)||0}],directories:[]}:await manifest(data);if(owner!==batchOwner)return;if(!data.singleFile&&list.files.some(entry=>/\.js$/i.test(entry.name||entry.relative)))return enqueueArchive(data,sink,batchOwner,list);const conflicts=[];for(const entry of list.files){try{const parts=entry.relative.split('/'),leaf=parts.pop();let dir=sink;for(const part of parts){if(!part||part==='.'||part==='..')throw Error(window.AirI18n.t("路径无效"));dir=await dir.getDirectoryHandle(part)}await dir.getFileHandle(leaf);conflicts.push(entry.relative)}catch(e){if(e.name!=='NotFoundError')throw downloadPathError(e,entry.relative)}}if(conflicts.length&&!confirm(window.AirI18n.t("保存目录中已有 ")+conflicts.length+window.AirI18n.t(" 个同名文件，是否覆盖？\n")+conflicts.slice(0,5).join('\n'))){notice(window.AirI18n.t("已取消下载，现有文件未修改。"));return}for(const directory of list.directories)await directoryAt(sink,directory.split('/'));notice('');if(!list.files.length){if(!sink)alert(window.AirI18n.t("所选目录没有文件，当前浏览器无法创建空目录。"));notice(sink?window.AirI18n.t("空文件夹已创建。"):window.AirI18n.t("所选目录没有文件，HTTP 浏览器无法直接创建空目录。"));render();return}await resumeReady;const destinationKey=await downloadDestinationKey(sink);if(owner!==batchOwner)return;const batch=++batchSequence;for(const entry of list.files){const task={owner:batchOwner,id:++sequence,type:'download',destinationKey,batch,name:entry.name,relative:entry.relative,url:validURL(entry.url).href,total:entry.size,bytes:0,status:'ready',created:Date.now(),sink,browserOnly:!sink,publicShare:!!config.share,csrf:data.csrf};await resumeEngine.prepare(task);if(owner!==batchOwner)return;jobs.push(task)}render();pumpDownloads()}catch(e){if(!sink)alert(e.message);else notice(e.message);render()}}

function showBrowserDownloadLinks(entries,batchOwner){
 if(owner!==batchOwner)return;
 const dialog=document.createElement('dialog');dialog.className='air-folder-guide';
 const header=document.createElement('header'),heading=document.createElement('strong');heading.textContent=window.AirI18n.t('浏览器下载');header.append(heading);
 const note=document.createElement('p');note.textContent=window.AirI18n.t('点击文件名开始下载。保存位置、进度和取消操作请使用浏览器下载列表。');
 const links=document.createElement('div');links.className='air-browser-download-links';
 for(const entry of entries){const link=document.createElement('a'),url=validURL(entry.url);url.searchParams.set('air_raw','1');link.href=url.href;link.download=entry.name;link.textContent=entry.name;link.className='btn btn-light';link.onclick=event=>{if(owner!==batchOwner){event.preventDefault();dialog.close();dialog.remove()}};links.append(link)}
 const footer=document.createElement('footer'),close=document.createElement('button');close.type='button';close.dataset.close='';close.textContent=window.AirI18n.t('关闭');close.onclick=()=>{dialog.close();dialog.remove()};footer.append(close);dialog.addEventListener('cancel',()=>dialog.remove());dialog.append(header,note,links,footer);document.body.append(dialog);dialog.showModal();
}
async function enqueueBrowserDownloads(data,batchOwner){
 try{
  if(data.singleFile){showBrowserDownloadLinks([{name:data.name,url:data.url}],batchOwner);return}
  const list=await manifest(data);if(owner!==batchOwner)return;
  if(list.directories.length||list.files.length>5)return enqueueArchive(data,null,batchOwner,list);
  if(!list.files.length){alert(window.AirI18n.t('所选目录没有文件'));return}
  showBrowserDownloadLinks(list.files,batchOwner);
 }catch(error){alert(error.message)}
}
async function downloadDestinationKey(sink){
 for(const task of jobs){if(task.type!=='download'||!task.sink||!task.destinationKey)continue;try{if(task.sink===sink||await sink.isSameEntry(task.sink))return task.destinationKey}catch{}}
 return 'destination-'+Date.now()+'-'+(++sequence);
}
async function enqueueArchive(data,sink,batchOwner,list={files:[],directories:[]}){
 const first=data.files[0],leaf=first.split('/').filter(Boolean).pop()||'download';
 const directory=list.directories.includes(first)||list.files.some(entry=>entry.relative?.startsWith(first+'/'));
 const dot=leaf.lastIndexOf('.'),base=!directory&&dot>0?leaf.slice(0,dot):leaf,name=base+'.zip';
 if(sink)try{await sink.getFileHandle(name);if(!confirm(window.AirI18n.t("保存目录中已有 ")+name+window.AirI18n.t("，是否覆盖？"))){notice(window.AirI18n.t("已取消下载，现有文件未修改。"));return}}catch(error){if(error.name!=='NotFoundError')throw downloadPathError(error,name)}
 if(owner!==batchOwner)return;const destinationKey=await downloadDestinationKey(sink);if(owner!==batchOwner)return;
 const task={destinationKey,owner:batchOwner,id:++sequence,type:'download',batch:++batchSequence,name,relative:name,total:0,bytes:0,status:'packing',created:Date.now(),sink,archive:true,browserOnly:false};
 jobs.push(task);notice(window.AirI18n.t(sink?'正在服务器打包，完成后可暂停和恢复下载。':'正在服务器打包，完成后请点击下载链接。'));render();
 const controller=task.controller=new AbortController();
 try{
  const target=new URL(config.manifestURL||apiURL('download-manifest'),location.origin);target.searchParams.set('path',validURL(data.url).searchParams.get('path')||'/');target.searchParams.set('archive','prepare');
  let response=await fetch(target,{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({_form_token:config.csrf||data.csrf,files:JSON.stringify(data.files)})});
  if(!response.ok)throw Error(window.AirI18n.t("无法创建临时压缩包，请稍后重试或缩小选择范围。"));
  let archive=await response.json();const archiveURL=validURL(archive.url),pollURL=new URL(archiveURL);pollURL.searchParams.set('status','1');
  while(archive.state==='preparing'){
   await new Promise(resolve=>setTimeout(resolve,1000));if(controller.signal.aborted)throw new DOMException('Aborted','AbortError');
   response=await fetch(pollURL,{signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error(window.AirI18n.t("无法创建临时压缩包，请稍后重试或缩小选择范围。"));archive=await response.json();
  }
  if(archive.state!=='ready'||!(archive.size>0))throw Error(window.AirI18n.t("无法创建临时压缩包，请稍后重试或缩小选择范围。"));
  if(owner!==batchOwner||task.removed||controller.signal.aborted)return;
  if(!sink){task.removed=true;task.controller=null;notice('');render();showBrowserDownloadLinks([{name,url:archiveURL.href}],batchOwner);return}
  task.url=archiveURL.href;task.total=archive.size;task.archive=false;task.status='ready';task.controller=null;
  await resumeReady;await resumeEngine.prepare(task);if(owner!==batchOwner||task.removed)return;notice('');render();pumpDownloads();
 }catch(error){if(!task.removed){task.status='error';task.error=error.message;task.controller=null;render()}}
}
function downloadPathError(error,path){if(/Name is not allowed|not a valid name|invalid.*name/i.test(error.message||''))return Error(window.AirI18n.t("浏览器不允许保存此名称，请检查文件或文件夹名称：")+path);return error}
async function directoryAt(root,parts){let directory=root;for(const name of parts.filter(Boolean)){if(name==='.'||name==='..')throw Error(window.AirI18n.t("路径无效"));try{directory=await directory.getDirectoryHandle(name,{create:true})}catch(error){throw downloadPathError(error,name)}}return directory}
async function enqueueFile(data){if(!data.name||data.name==='.'||data.name==='..'||/[\\/]/.test(data.name))throw Error(window.AirI18n.t("文件路径无效"));return enqueueDownloads({...data,singleFile:true})}
function pumpDownloads(){if(leaving)return;if(downloading>=2)return;const t=jobs.find(t=>!t.removed&&t.status==='ready');if(!t)return;if(downloading&&(t.total>=32*1024*1024||jobs.some(job=>job.status==='downloading'&&job.total>=32*1024*1024)))return;downloading++;t.status='downloading';t.started=Date.now();let finished=false;t.complete=(error)=>{if(finished)return;finished=true;downloading--;t.status=t.pauseRequested&&error?'paused':error?'error':'done';t.error=t.status==='paused'?'':error||'';t.pauseRequested=false;if(error&&t.browserOnly)alert(error+window.AirI18n.t("；请查看浏览器下载列表。"));if(!error)t.bytes=t.total;t.controller=null;render();pumpDownloads()};render();if(t.sink)downloadToDisk(t);else downloadNative(t);pumpDownloads()}
async function downloadToDisk(t){try{await resumeReady;if(t.owner!==owner||t.removed||leaving||t.pauseRequested)throw new DOMException('Aborted','AbortError');t.controller=new AbortController();await navigator.locks.request('air-cloud-download-destination:'+(t.destinationKey||'')+':'+t.relative,{ifAvailable:true},async lock=>{if(!lock)throw Error(window.AirI18n.t("该任务已在其他页面下载。"));await resumeEngine.run(t,{directoryAt,render,signal:t.controller.signal})});t.complete()}catch(error){t.controller?.abort();t.complete(error.name==='AbortError'?window.AirI18n.t("下载已中断，可继续"):error.message||window.AirI18n.t("下载失败"))}}

async function downloadNative(t){try{const response=await fetch(apiURL('download-progress'),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({_form_token:config.csrf||t.csrf})});if(!response.ok)throw Error(window.AirI18n.t("无法开始下载，请检查登录状态"));const job=await response.json();const u=validURL(t.url);u.searchParams.set('air_raw','1');u.searchParams.set('progress_id',job.id);const iframe=document.createElement('iframe');iframe.hidden=true;iframe.src=u.href;document.body.append(iframe);t.downloadFrame=iframe;t.progressID=job.id;let failures=0;const poll=async()=>{if(t.removed)return;try{const response=await fetch(apiURL('download-progress')+'/'+encodeURIComponent(job.id),{cache:'no-store'});if(!response.ok)throw Error();const value=await response.json();failures=0;t.bytes=Number(value.bytes)||0;t.total=Number(value.total)||t.total;render();if(value.status==='completed'){t.complete();setTimeout(()=>iframe.remove(),60000);return}if(['failed','interrupted'].includes(value.status))throw Error(window.AirI18n.t("下载失败或已中断"));if(value.status==='queued'&&Date.now()-t.started>45000){t.complete(window.AirI18n.t("浏览器未开始下载，请允许多个文件下载后重试"));return}}catch(e){if(e.message){t.complete(e.message);return}if(++failures>=5){t.complete(window.AirI18n.t("无法获取进度，请查看浏览器下载列表"));return}}t.timer=setTimeout(poll,500)};t.timer=setTimeout(poll,200)}catch(e){t.complete(e.message)}}
window.AirCloudTransfers={uploadTargets(){return jobs.filter(t=>!t.removed&&t.type==='upload'&&['queued','uploading','saving'].includes(t.status)).map(t=>t.url)},hasActive(){return jobs.some(t=>!t.removed&&['queued','ready','uploading','saving','downloading','pausing','packing'].includes(t.status))},connect(next){window.AirNavigation?.cache.connect(next.owner);if(owner&&owner!==next.owner)clear();owner=next.owner;config=next;restoreDownloads(owner);return owner},downloadSettings:{get:savedDownloadFolder,choose:chooseDownloadFolder},enqueueUploads,enqueueDownloads,enqueueFile,setFrame(next){frame.removeEventListener('load',synchronizeFrame);frame=next;frame.addEventListener('load',synchronizeFrame);synchronizeFrame()},minimize(){minimized=true;render()}};
function synchronizeFrame(){try{const child=frame.contentWindow,doc=child.document;if(doc.getElementById('air-main-frame')){child.location.replace(doc.getElementById('air-main-frame').src);return}if(!doc._airNavigationBound){doc._airNavigationBound=true;doc.addEventListener('click',event=>{const a=event.target.closest?.('a[href]');if(!a||event.defaultPrevented||a.classList.contains('air-file-download')||a.getAttribute('href')?.startsWith('#')||a.target==='_blank')return;try{const u=new URL(a.href,child.location.href);if(u.origin===location.origin&&/^\/web\/client\/(files|profile|mfa|changepwd|shares|share|editfile)$/.test(u.pathname)){u.searchParams.set('air_frame','1');a.href=u.href}}catch{}});}const nextOwner=doc.body?.dataset.airOwner;if(nextOwner&&owner&&nextOwner!==owner)clear();if(nextOwner)owner=nextOwner;if(child.AirTransfers?.getConfiguration){const options=child.AirTransfers.getConfiguration();if(options.enabled&&options.owner===owner)config=options;}else if(child.location.pathname.includes('/login')||child.location.pathname.endsWith('/logout')){clear();location.replace(child.location.pathname+child.location.search);return}const token=doc.querySelector('input[name="_form_token"]')?.value;if(token)config.csrf=token;document.title=doc.title||'Air Cloud';const syncTheme=()=>{if(frame.contentDocument!==doc)return;const theme=doc.documentElement.getAttribute('data-bs-theme')||'light';document.documentElement.setAttribute('data-bs-theme',theme);for(const view of document.querySelectorAll('iframe')){try{const other=view.contentDocument;if(other&&other!==doc&&other.body?.dataset.airOwner===owner&&other.documentElement.getAttribute('data-bs-theme')!==theme)other.documentElement.setAttribute('data-bs-theme',theme)}catch{}}};syncTheme();if(!doc._airThemeObserver){doc._airThemeObserver=new MutationObserver(syncTheme);doc._airThemeObserver.observe(doc.documentElement,{attributes:true,attributeFilter:['data-bs-theme']})}const u=new URL(child.location.href);u.searchParams.delete('air_frame');u.searchParams.delete('air_raw');if(u.origin===location.origin)history.replaceState(null,'',u.pathname+u.search);if(!doc._airModalBound){doc._airModalBound=true;doc.addEventListener('show.bs.modal',()=>{minimized=true;render()})}}catch{}};frame.addEventListener('load',synchronizeFrame);
setInterval(()=>{if(jobs.some(t=>!t.removed&&['queued','uploading','saving','ready','downloading'].includes(t.status))&&config.progressURL)fetch(config.progressURL.replace(/download-progress$/,'ping'),{cache:'no-store'}).catch(()=>{})},60000);
function hasPendingTransfers(){return jobs.some(t=>!t.removed&&['queued','ready','uploading','saving','downloading'].includes(t.status))}
setInterval(()=>{if(!leaving&&jobs.some(t=>!t.removed&&t.status==='downloading'))render()},1000);
window.addEventListener('beforeunload',e=>{if(hasPendingTransfers()){e.preventDefault();e.returnValue=''}});
window.addEventListener('pagehide',()=>{
 leaving=true;
 for(const task of jobs){
  if(task.removed)continue;
  const resumableUpload=task.chunk?.canResume;
  if(task.chunk)cancelUploadChunks(task);
  if(!resumableUpload&&!['queued','ready','uploading','saving','downloading','pausing','packing'].includes(task.status))continue;
  task.status='error';task.error=window.AirI18n.t("已取消");
  if(task.type==='upload')task.file=null;
  clearTimeout(task.timer);task.controller?.abort();task.xhr?.abort();task.downloadFrame?.remove();task.releaseUploadLock?.();
 }
});
window.addEventListener('air:languagechange',()=>{dateFormatter=new Intl.DateTimeFormat(window.AirI18n.language,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});for(const task of jobs)delete task.timeLabel;render()});
window.addEventListener('pageshow',()=>{if(leaving){leaving=false;render()}});
render();
})();
