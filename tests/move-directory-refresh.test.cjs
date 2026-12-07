const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const text=fs.readFileSync(__dirname+'/../storage/overlay/static/air-page-preload.js','utf8');
const code=text.slice(text.indexOf('async function checkActiveData()'),text.indexOf('\nsetInterval(checkActiveData'));
test('activating a cached inner folder replaces stale rows with verified data',async()=>{
 let displayed=[{name:'old'}],resolve;const table={settings:()=>[{_bInitComplete:true}],ajax:{url:()=>'/web/client/dirs?path=%2Finner'}};
 const $=()=>({DataTable:()=>table});$.fn={dataTable:{isDataTable:()=>true}};
 const frame={contentWindow:{document:{querySelector:()=>null},location:{href:'http://nas/web/client/files?path=%2Finner'},jQuery:$,AirNavigation:{replaceFileRows(target,rows){assert.equal(target,table);displayed=rows}}}};
 const ctx={URL,Array,active:frame,leavingShell:false,pendingNavigation:null,document:{hidden:false},window:{AirNavigation:{cache:{verify:()=>new Promise(r=>resolve=r)}}}};
 vm.runInNewContext(code,ctx);const pending=ctx.checkActiveData();resolve([{name:'moved-file'}]);await pending;assert.equal(displayed[0].name,'moved-file');
 const late=ctx.checkActiveData();ctx.active={};resolve([{name:'late'}]);await late;assert.equal(displayed[0].name,'moved-file');
});
const source=fs.readFileSync(__dirname+'/../storage/overlay/static/air-navigation.js','utf8');
test('cache notification cannot duplicate an initializing or pending Ajax list',()=>{
 const start=source.indexOf('cache.onChange((url,data)=>'),end=source.indexOf('\ndocument.addEventListener',start);
 const snippet=source.slice(start,end).trim().slice(0,-1);
 let rows=[],listener;const state={_bInitComplete:false};
 const table={settings:()=>[state],ajax:{url:()=>'/list'}};
 const $=()=>({hasClass:()=>false,DataTable:()=>table});$.fn={dataTable:{isDataTable:()=>true}};
 vm.runInNewContext(snippet,{$,cache:{key:x=>x,onChange(fn){listener=fn}},replaceFileRows(target,data){assert.equal(target,table);rows=data}});
 listener('/list',[{name:'A'},{name:'B'}]);rows.push({name:'A'},{name:'B'});assert.equal(rows.length,2);
 state._bInitComplete=true;state.jqXHR={readyState:1};listener('/list',[{name:'C'}]);assert.equal(rows.length,2);
 state.jqXHR.readyState=4;listener('/list',[{name:'C'}]);assert.equal(rows.length,1);assert.equal(rows[0].name,'C');
});

test('refresh keeps selections by file key and avoids rebuilding an unchanged list',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(source.slice(source.indexOf('function selectedFileKeys('),source.indexOf('let cache;')),ctx);
 let rows=[{meta:'1_folder'},{meta:'2_original.txt'},{meta:'2_kept.txt',size:1}];
 let selected=new Set(['1_folder','2_kept.txt']),draws=0;
 const table={
  rows:Object.assign(selector=>({
   data:()=>({toArray:()=>rows.filter(row=>!selector.selected||selected.has(row.meta))}),
   select:()=>{for(const [index,row] of rows.entries())if(selector(index,row))selected.add(row.meta)}
  }),{add:data=>{rows=data}}),
  clear(){rows=[];selected.clear()},
  draw(){draws++},
  page:Object.assign(()=>0,{info:()=>({pages:1})})
 };
 ctx.replaceFileRows(table,rows.map(row=>({...row})));
 assert.equal(draws,0);
 ctx.replaceFileRows(table,[{meta:'2_new.txt'},{meta:'2_kept.txt',size:5}]);
 assert.equal(draws,1);
 assert.deepEqual([...selected],['2_kept.txt']);
});
