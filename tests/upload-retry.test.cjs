const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../storage/overlay/static/air-background.js'), 'utf8');
const file = {name: 'test.bin', fullPath: 'folder/test.bin', size: 120, lastModified: 1730000000123};
const input = {files: [file], owner: 'demo', csrf: 'original-session', uploadBase: '/web/client/file?path=/home'};
const flush = () => new Promise(resolve => setImmediate(resolve));

function harness() {
 const posts = [], probes = [], timers = new Map(), handlers = {};
 let id = 0;
 class XHR {
  constructor(){this.headers = {}; this.upload = {}}
  open(method, url){assert.equal(method, 'POST'); this.url = url}
  setRequestHeader(key, value){this.headers[key] = value}
  send(body){this.body = body; posts.push(this)}
  abort(){this.onabort()}
  finish(status){this.status = status; this.onload()}
  getResponseHeader(name){return name==='X-Air-Upload-Protocol'?this.protocol:null}
  chunk(status, offset, complete=false, protocol='1'){
   this.protocol=protocol; this.response=offset==null?null:{offset,complete}; this.finish(status);
  }
 }
 const ctx = vm.createContext({
  owner: input.owner, config: {csrf: input.csrf}, jobs: [], sequence: 0, batchSequence: 0, uploading: 0,
  window: {AirI18n: {t: text => text, format: (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key])},
   addEventListener: (event, handler) => {handlers[event] = handler}},
  location: {origin: 'https://example.test'}, URL, AbortController, crypto:require('node:crypto').webcrypto,
  navigator: {}, leaving: false, XMLHttpRequest: XHR, group:t=>['error','done'].includes(t.status)?t.status:'active',
  fetch(url, options){return new Promise(resolve => probes.push({url, options, respond(status, body, type='application/json'){
   resolve({status, ok: status >= 200 && status < 300, headers: {get: () => type}, json: async () => body});
  }}))},
  setTimeout(fn, delay){const key = ++id; timers.set(key, {delay, fn}); return key},
  clearTimeout(key){timers.delete(key)}, setInterval(){}, render(){}, show(){}, notice(){}, scheduleUploadRefresh(){}
 });
 function load(begin, end){vm.runInContext(source.slice(source.indexOf(begin), source.indexOf(end, source.indexOf(begin))), ctx)}
 load('function validURL(', 'let uploadRefreshTimer');
 load('const uploadRetryDelays=', 'async function manifest(');
 load('function remove(t)', 'function clear(');
 load('function hasPendingTransfers()', '\nrender();');
 function expire(delay){
  const entry = [...timers.entries()].find(([, timer]) => timer.delay === delay);
  assert.ok(entry, 'Expected a timer of '+delay+'ms');
  timers.delete(entry[0]); entry[1].fn();
 }
 return {ctx, posts, probes, handlers, expire};
}
function missing(probe){probe.respond(404, {error:'file does not exist', message:'Unable to stat the requested file'})}

test('gateway failures retry the original path and file after a confirmed missing destination', async () => {
 const {ctx, posts, probes, expire} = harness();
 assert.equal(ctx.enqueueUploads(input), 1);
 posts[0].upload.onprogress({loaded: file.size});
 assert.equal(ctx.jobs[0].status, 'saving');
 posts[0].finish(502); await flush();
 assert.equal(ctx.jobs[0].status, 'queued');
 assert.equal(ctx.enqueueUploads(input), 0);
 ctx.config.csrf = 'different-session';
 expire(2000);
 assert.equal(posts.length, 1);
 assert.equal(probes[0].url, posts[0].url);
 assert.equal(probes[0].options.headers.Range, 'bytes=0-0');
 assert.equal(probes[0].options.headers['X-CSRF-TOKEN'], input.csrf);
 missing(probes[0]); await flush();
 assert.equal(posts[1].url, posts[0].url);
 assert.equal(posts[1].body, file);
 assert.deepEqual(posts[1].headers, posts[0].headers);
 posts[1].finish(201); await flush();
 assert.equal(ctx.jobs[0].status, 'done'); assert.equal(ctx.uploading, 0);
});

test('only a branded missing-file response permits replay; existing and unknown targets are preserved', async () => {
 for(const [status, body, type] of [[206], [416], [200], [403], [404, {}, 'text/html'], [404, {message:'Route not found'}]]){
  const {ctx, posts, probes, expire} = harness();
  ctx.enqueueUploads(input); posts[0].finish(504); await flush();
  expire(2000); probes[0].respond(status, body, type); await flush();
  assert.equal(ctx.jobs[0].status, 'error', String(status));
  assert.equal(posts.length, 1); assert.equal(ctx.uploading, 0);
 }
});

test('transient errors use at most two retries and permanent errors are immediate', async () => {
 const {ctx, posts, probes, expire} = harness();
 ctx.enqueueUploads(input); posts[0].onerror(); await flush();
 expire(2000); missing(probes[0]); await flush(); posts[1].finish(503); await flush();
 expire(5000); missing(probes[1]); await flush(); posts[2].finish(502); await flush();
 assert.equal(ctx.jobs[0].status, 'error'); assert.match(ctx.jobs[0].error, /502/); assert.equal(posts.length, 3);
 for(const status of [403, 413, 429, 200]){
  const next=harness(); next.ctx.enqueueUploads(input); next.posts[0].finish(status); await flush();
  assert.equal(next.ctx.jobs[0].status, 'error'); assert.equal(next.ctx.jobs[0].retries, 0);
 }
});

test('an unavailable verification consumes a retry without resending data', async () => {
 const {ctx, posts, probes, expire} = harness();
 ctx.enqueueUploads(input); posts[0].finish(502); await flush(); expire(2000);
 probes[0].respond(502); await flush(); assert.equal(posts.length, 1);
 expire(5000); missing(probes[1]); await flush(); posts[1].finish(201); await flush();
 assert.equal(ctx.jobs[0].status, 'done');
});

test('removal, a page exit, and an account change cancel a pending verification', async () => {
 for(const action of ['remove', 'exit', 'switch']){
  const {ctx, posts, probes, handlers, expire} = harness();
  ctx.enqueueUploads(input); posts[0].finish(502); await flush(); expire(2000);
  if(action==='remove')ctx.remove(ctx.jobs[0]);
  if(action==='exit')handlers.pagehide();
  if(action==='switch'){ctx.owner='new-user';ctx.remove(ctx.jobs[0])}
  assert.equal(probes[0].options.signal.aborted,true);
  missing(probes[0]); await flush(); assert.equal(posts.length, 1); assert.equal(ctx.uploading, 0);
 }
});

test('backoff holds no transfer slot and cancels cleanly', async () => {
 const {ctx, posts, expire} = harness();
 ctx.enqueueUploads({...input, files: [file, {name:'b', size:1}, {name:'c', size:1}]});
 assert.equal(posts.length, 2); ctx.config.csrf='refreshed-token'; posts[0].finish(502); await flush();
 assert.equal(posts.length, 3); assert.equal(ctx.hasPendingTransfers(), true);
 assert.equal(posts[2].headers['X-CSRF-TOKEN'], 'refreshed-token');
 ctx.remove(ctx.jobs[0]); assert.throws(()=>expire(2000), /Expected a timer/);
});

test('a competing browser tab blocks an upload before it sends data', async () => {
 const {ctx, posts} = harness(); let key;
 ctx.navigator.locks = {request(name, options, callback){key=name;assert.equal(options.ifAvailable,true);return callback(null)}};
 ctx.enqueueUploads(input); await flush();
 assert.ok(key.includes('demo')); assert.equal(posts.length, 0); assert.equal(ctx.jobs[0].status, 'error');
});

const partSize=512*1024;
const largeFile={name:'归档 + 副本.zip',size:4*partSize+19,lastModified:1710000123000,
 slice(start,end){return {start,end,size:end-start}}};
function largeUpload(){
 const h=harness();h.ctx.enqueueUploads({...input,files:[largeFile]});
 return h;
}
const query=(post,key)=>new URL(post.url).searchParams.get(key);

test('chunk uploads recover missing acknowledgements, including the final commit, from the NAS offset', async () => {
 const {ctx,posts,expire}=largeUpload();
 const task=ctx.jobs[0],start=posts[0];
 assert.equal(new URL(start.url).pathname,'/web/client/file/chunks');
 assert.equal(query(start,'op'),'start');assert.equal(query(start,'path'),'/home/'+largeFile.name);
 assert.equal(query(start,'mkdir_parents'),'true');assert.equal(query(start,'size'),String(largeFile.size));
 assert.match(query(start,'id'),/^[0-9a-f]{32}$/);
 start.chunk(200,0);await flush();
 assert.deepEqual(posts[1].body,{start:0,end:partSize,size:partSize});
 posts[1].chunk(200,partSize);await flush();
 assert.equal(query(posts[2],'offset'),String(partSize));
 posts[2].finish(502);await flush();
 assert.equal(task.status,'queued');assert.equal(task.bytes,partSize);
 expire(2000);assert.equal(query(posts[3],'op'),'status');
 posts[3].chunk(200,2*partSize);await flush();
 assert.equal(task.bytes,2*partSize);assert.equal(task.retries,0);
 assert.equal(query(posts[4],'offset'),String(2*partSize));
 posts[4].chunk(200,3*partSize);await flush();posts[5].chunk(200,4*partSize);await flush();
 assert.equal(posts[6].body.size,19);
 posts[6].upload.onload();assert.equal(task.status,'saving');assert.equal(task.bytes,4*partSize);
 posts[6].onerror();await flush();expire(2000);assert.equal(query(posts[7],'op'),'status');
 posts[7].chunk(200,largeFile.size,true);await flush();
 assert.equal(task.status,'done');assert.equal(task.bytes,largeFile.size);assert.equal(ctx.uploading,0);
 assert.equal(posts.length,8);
 for(const request of posts){
  assert.equal(query(request,'id'),query(start,'id'));
  assert.equal(request.headers['X-CSRF-TOKEN'],input.csrf);
  assert.equal(request.headers['X-SFTPGO-MTIME'],String(largeFile.lastModified));
 }
});

test('chunks replay only an uncommitted slice and reject an impossible server offset', async () => {
 const {ctx,posts,expire}=largeUpload();
 posts[0].chunk(200,0);await flush();posts[1].chunk(200,partSize);await flush();
 posts[2].finish(408);await flush();expire(2000);posts[3].chunk(200,partSize);await flush();
 assert.deepEqual(posts[4].body,posts[2].body);
 posts[4].chunk(200,4*partSize);await flush();
 assert.equal(ctx.jobs[0].status,'error');assert.equal(posts.length,5);
});

test('an unsupported initial handshake falls back safely, while an expired session never starts a full upload', async () => {
 for(const [status,protocol] of [[404,null],[405,null],[501,'1']]){
  const {ctx,posts}=largeUpload();
  posts[0].chunk(status,null,false,protocol);await flush();
  assert.equal(posts[1].body,largeFile);assert.equal(new URL(posts[1].url).pathname,'/web/client/file');
  posts[1].finish(201);await flush();assert.equal(ctx.jobs[0].status,'done');
 }
 for(const status of [403,404,413]){
  const {ctx,posts}=largeUpload();posts[0].chunk(status,null);await flush();
  assert.equal(ctx.jobs[0].status,'error');assert.equal(posts.length,1);
 }
 const {ctx,posts,expire}=largeUpload();
 posts[0].chunk(200,0);await flush();posts[1].onerror();await flush();expire(2000);
 posts[2].chunk(404,null);await flush();
 assert.equal(ctx.jobs[0].status,'error');assert.equal(posts.length,3);
 assert.match(ctx.jobs[0].error,/过期/);
});

test('an interrupted creation reuses the session id and resuming after a continued outage retains the original file', async () => {
 const {ctx,posts,expire}=largeUpload();const task=ctx.jobs[0];
 posts[0].finish(502);await flush();expire(2000);
 assert.equal(query(posts[1],'id'),query(posts[0],'id'));
 posts[1].chunk(200,0);await flush();posts[2].chunk(200,partSize);await flush();
 posts[3].finish(408);await flush();expire(2000);
 posts[4].finish(408);await flush();expire(5000);
 posts[5].finish(408);await flush();
 assert.equal(task.status,'error');assert.equal(task.chunk.canResume,true);assert.equal(task.file,largeFile);
 ctx.resumeChunkUpload(task);
 assert.equal(query(posts[6],'op'),'status');assert.equal(query(posts[6],'id'),query(posts[0],'id'));
 posts[6].chunk(200,2*partSize);await flush();
 assert.equal(query(posts[7],'offset'),String(2*partSize));
});

test('removing a chunk upload aborts the current transfer and cancels its server session', async () => {
 const {ctx,posts,probes}=largeUpload();posts[0].chunk(200,0);await flush();
 ctx.remove(ctx.jobs[0]);await flush();
 assert.equal(probes.length,1);assert.equal(query(probes[0],'op'),'cancel');
 assert.equal(query(probes[0],'id'),query(posts[0],'id'));
 assert.equal(ctx.uploading,0);assert.equal(posts.length,2);
});

test('the browser destination lock spans automatic backoff and releases on completion or removal', async () => {
 for(const action of ['finish','remove']){
  const {ctx,posts,probes,expire}=harness();let held=false,acquisitions=0;
  ctx.navigator.locks={async request(name,options,callback){
   assert.equal(held,false);held=true;acquisitions++;
   try{return await callback({name})}finally{held=false}
  }};
  ctx.enqueueUploads(input);await flush();assert.equal(held,true);
  posts[0].finish(502);await flush();assert.equal(held,true);assert.equal(ctx.uploading,0);
  if(action==='remove')ctx.remove(ctx.jobs[0]);
  else{expire(2000);missing(probes[0]);await flush();posts[1].finish(201)}
  await flush();assert.equal(held,false);assert.equal(acquisitions,1);
 }
});

test('leaving after retries are exhausted cancels the resumable session and its stale resume action', async () => {
 const {ctx,posts,probes,handlers,expire}=largeUpload(),task=ctx.jobs[0];
 posts[0].chunk(200,0);await flush();posts[1].finish(408);await flush();expire(2000);
 posts[2].finish(502);await flush();expire(5000);posts[3].finish(503);await flush();
 assert.equal(task.chunk.canResume,true);handlers.pagehide();handlers.pageshow();
 assert.equal(query(probes[0],'op'),'cancel');assert.equal(task.chunk,null);assert.equal(task.file,null);
 assert.equal(task.error,'已取消');ctx.resumeChunkUpload(task);assert.equal(posts.length,4);
});
