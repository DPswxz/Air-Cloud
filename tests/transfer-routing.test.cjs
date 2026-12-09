const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../storage/overlay/static/air-transfers.js'),'utf8');
function setup(options={},globals={}){
 const calls=[],engine={connect(){},enqueueDownloads:request=>calls.push(request)};
 const window={AirI18n:{t:s=>s},addEventListener(){},...options};
 window.parent=options.parent||window;
 const context={window,sessionStorage:{getItem:()=>null},...globals};
 vm.runInNewContext(source,context);
 return {api:window.AirTransfers,window,engine,calls};
}
test('batch downloads route to the share engine or enabled parent engine',async()=>{
 for(const share of [true,false]){
  const f=setup();if(share)f.window.AirCloudTransfers=f.engine;else f.window.parent={AirCloudTransfers:f.engine};
  f.api.configure({share,enabled:true,owner:'user'});
  await f.api.downloadBatch('/download',['a','b'],'token');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].owner,'user');assert.equal(f.calls[0].csrf,'token');
 }
});
test('share downloads fall back to the parent when their local engine is unavailable',async()=>{
 const f=setup();f.window.parent={AirCloudTransfers:f.engine};f.api.configure({share:true,enabled:true});
 await f.api.downloadBatch('/download',['a','b'],'token');assert.equal(f.calls.length,1);
});

test('a standalone file list hands single downloads to the browser', async () => {
 const downloaded = [];
 const link = { click() { downloaded.push([this.href, this.download]); }, remove() {} };
 const document = { createElement: () => link, body: { append() {} } };
 const location = new URL('https://example.test/web/client/files?air_frame=1');
 const view = setup({}, { URL, document, location });
 await view.api.downloadFile('/web/client/files?path=%2Freport.pdf', 'report.pdf', 1024);
 assert.deepEqual(downloaded, [['https://example.test/web/client/files?path=%2Freport.pdf&air_raw=1', 'report.pdf']]);
});
