(()=>{function init(){const table=document.getElementById('file_manager_list');if(!table||!window.jQuery)return;const $=jQuery;if(!$.fn.dataTable.isDataTable(table)){$(table).one('init.dt.airActions',init);return}const dt=$(table).DataTable(),canRename=document.querySelector('.nas-files-card')?.dataset.canRename==='true';
const rename=document.getElementById('air-rename-selected');if(rename)rename.onclick=e=>{e.preventDefault();const rows=dt.rows({selected:true}).data();if(rows.length===1)renameItem(rows[0].meta);else alert(window.AirI18n.t("请只选择一个文件或文件夹进行重命名。"))};
const menu=document.createElement('div');
menu.className='air-context-menu';menu.hidden=true;menu.setAttribute('role','menu');document.body.append(menu);
let menuSelection;
function hide(){menu.hidden=true;menuSelection=null}
function selectionMatches(){
 if(!menuSelection)return false;
 const current=AirNavigation.selectedFileKeys(dt);
 return current.size===menuSelection.size&&[...menuSelection].every(key=>current.has(key));
}
function add(label,action,danger=false){
 const button=document.createElement('button');button.type='button';button.textContent=label;
 button.setAttribute('role','menuitem');if(danger)button.className='danger';
 button.onclick=()=>{const valid=selectionMatches();hide();if(valid)action()};menu.append(button);
}
function actionButton(key){return document.querySelector('[data-kt-filemanager-table-select="'+key+'"]')}
$(table).on('contextmenu.air','tbody tr',function(event){
 const row=dt.row(this),data=row.data();if(!data)return;
 event.preventDefault();
 if(!row.selected()){dt.rows().deselect();row.select();dt.draw(false)}
 menuSelection=AirNavigation.selectedFileKeys(dt);
 const currentRow=()=>dt.row((_index,item)=>item.meta===data.meta);
 menu.replaceChildren();
 if(data.type==='1'){
  add(window.AirI18n.t("打开"),()=>currentRow().node()?.querySelector('a[href*="/web/client/files"]')?.click());
 }else if(data.type==='2'){
  add(window.AirI18n.t("下载"),()=>{const file=currentRow().data();if(file)AirTransfers.downloadFile(file.url,file.name,file.size)});
 }
 for(const [key,label] of [['download_selected',window.AirI18n.t("下载")],['share_selected',window.AirI18n.t("分享")],['move_or_copy_selected',window.AirI18n.t("移动到…")]]){
  const button=actionButton(key);if(button&&(data.type==='1'||key!=='download_selected'))add(label,()=>button.click());
 }
 if(canRename)add(window.AirI18n.t("重命名"),()=>renameItem(data.meta));
 const del=actionButton('delete_selected');if(del)add(window.AirI18n.t("删除"),()=>del.click(),true);
 menu.hidden=false;
 menu.style.left=Math.max(4,Math.min(event.clientX,innerWidth-menu.offsetWidth-8))+'px';
 menu.style.top=Math.max(4,Math.min(event.clientY,innerHeight-menu.offsetHeight-8))+'px';
});
dt.on('draw.dt.air select.dt.air deselect.dt.air',()=>{if(!menu.hidden&&!selectionMatches())hide()});
document.addEventListener('click',event=>{if(!menu.contains(event.target))hide()});
document.addEventListener('keydown',event=>{if(event.key==='Escape')hide()});
addEventListener('blur',hide);addEventListener('scroll',hide,true);
const input=document.querySelector('[data-kt-filemanager-table-filter="search"]');if(!input)return;input.placeholder=window.AirI18n.t("搜索全部文件和文件夹");input.removeAttribute('data-i18n');const listing=document.querySelector('.nas-files-card>.card-body');const box=document.createElement('section');box.className='air-search-results';box.hidden=true;listing.before(box);let timer,controller,epoch=0;
function text(tag,value){const el=document.createElement(tag);el.textContent=value;return el}
input.addEventListener('input',()=>{clearTimeout(timer);controller?.abort();const query=input.value.trim(),version=++epoch;box.replaceChildren();box.hidden=!query;listing.hidden=!!query;if(!query)return;box.append(window.AirI18n.bindText(document.createElement('p'),'正在搜索全部目录…'));timer=setTimeout(async()=>{controller=new AbortController();try{const response=await fetch('/web/client/dirs?search='+encodeURIComponent(query),{signal:controller.signal,cache:'no-store',headers:{'X-Requested-With':'XMLHttpRequest'}});if(!response.ok)throw Error(window.AirI18n.t("搜索失败，请刷新或重新登录。"));const data=await response.json();if(version!==epoch)return;box.replaceChildren();box.append(window.AirI18n.bindText(document.createElement('p'),data.partial?'已显示 {count} 项，搜索达到限制，请输入更具体的名称。':'找到 {count} 项',{count:data.results.length}));for(const item of data.results){const row=document.createElement('div');row.className='air-search-row';const name=text(item.directory?'a':'span',item.name);name.className='air-search-name';if(item.directory)name.href=item.url;const icon=document.createElement('i');icon.className='ki-duotone '+(item.directory?'ki-folder':'ki-file')+' fs-2x text-primary';icon.innerHTML='<i class="path1"></i><i class="path2"></i>';const title=document.createElement('div');title.className='air-search-title';title.append(icon,name);const location=window.AirI18n.bindText(document.createElement('a'),'所在目录：{path}',{path:item.parent});location.href=item.parent_url;location.className='air-search-location';const body=document.createElement('div');body.className='air-search-copy';body.append(title,location);row.append(body);if(!item.directory){const button=text('button',window.AirI18n.t("下载"));button.type='button';button.className='btn btn-light-primary btn-sm';button.onclick=()=>AirTransfers.downloadFile(item.url,item.name,0);row.append(button)}box.append(row)}}catch(error){if(error.name!=='AbortError'&&version===epoch)box.replaceChildren(window.AirI18n.bindMessage(document.createElement('p'),error.message))}},300)});
}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init()})();
