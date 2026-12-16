const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const template = fs.readFileSync(__dirname + '/../storage/overlay/templates/webclient/files.html','utf8');
const actions = fs.readFileSync(__dirname + '/../storage/overlay/static/air-file-actions.js','utf8');

test('inline editor keeps the gateway HTML rewrite and does not mutate file paths', () => {
  const start = template.indexOf('function openInlinePreview(');
  const fn = template.slice(start, template.indexOf('const dialog=',start)) + 'return target;}';
  const location = {origin:'https://example.test'};
  const open = vm.runInNewContext('(' + fn + ')',{URL,location});
  for (const prefix of ['','/cloud']) {
    const url = new URL(prefix+'/web/client/editfile',location.origin);
    url.searchParams.set('path','/目录/空 格 & #air_raw=1.txt');
    url.searchParams.set('air_raw','1');
    const result = open(url.href,'test');
    assert.equal(result.pathname,url.pathname);
    assert.equal(result.searchParams.get('path'),url.searchParams.get('path'));
    assert.equal(result.searchParams.get('air_frame'),'1');
    assert.equal(result.searchParams.get('air_editor_only'),'1');
    assert.equal(result.searchParams.has('air_raw'),false);
  }
  assert.equal(open('https://other.test/cloud/web/client/editfile'),undefined);
});

test('live preview handler ignores downloads, outside origins and unrelated pages', () => {
  const location = new URL('https://example.test/cloud/web/client/files');
  let click;
  const document = {readyState:'loading',addEventListener(type,fn){if(type==='click')click=fn}};
  vm.runInNewContext(actions,{document,location,URL});
  for(const path of ['/cloud/web/client/files?air_raw=1','/web/client/editfile','https://other.test/cloud/web/client/editfile','/cloud/web/admin/editfile']) {
    click({button:0,target:{closest:()=>({href:new URL(path,location).href})},preventDefault(){assert.fail('intercepted unrelated route')}});
  }
});
