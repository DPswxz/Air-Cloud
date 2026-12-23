const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '../deploy/nginx', file), 'utf8');
const upstream = read('air-cloud-upstream.conf');
const locations = read('air-cloud-locations.inc');

// Exercise the subset of nginx map syntax used by these two routing tables.
function router(name, fields) {
  const start = 'map "' + fields + '" $' + name + ' {';
  const block = upstream.split(start)[1]?.split('}')[0];
  assert.ok(block, name);
  const rules = [...block.matchAll(/^\s*~(\S+)\s+(\w+);/gm)]
    .map(([, pattern, value]) => [new RegExp(pattern), value]);
  const fallback = block.match(/default\s+(\w+);/)[1];
  return key => rules.find(([pattern]) => pattern.test(key))?.[1] ?? fallback;
}

test('short page deadlines exclude writes, ranges, archives and raw transfers', () => {
  const route = router('air_page_read',
    '$request_method:$uri:$arg_air_raw:$arg_archive:$arg_status:$arg_progress_id:$http_range');
  for (const uri of ['/', '/web/client/files', '/web/admin/users', '/web/client/pubshares/demo/view']) {
    assert.equal(route('GET:/cloud' + uri + ':::::'), '1');
  }
  assert.equal(route('HEAD:/cloud/web/client/login:::::'), '1');
  assert.equal(route('POST:/cloud/web/client/login:::::'), '0');
  for (const args of ['1::::', ':abc:::', '::1::', ':::123:', '::::bytes=0-255']) {
    assert.equal(route('GET:/cloud/web/client/files:' + args), '0');
  }
});

test('uploads and downloads retain their own upstream pools', () => {
  const route = router('air_target', '$request_method:$uri:$arg_air_raw:$arg_archive:$arg_status');
  assert.equal(route('POST:/cloud/web/client/file/chunks:::'), 'air_cloud_upload');
  assert.equal(route('GET:/cloud/web/client/files:1::'), 'air_cloud_download');
  assert.equal(route('GET:/cloud/web/client/pubshares/demo/manifest:1:abc:'), 'air_cloud_download');
  assert.equal(route('GET:/cloud/web/client/download-manifest:1:abc:'), 'air_cloud_download');
  assert.equal(route('GET:/cloud/web/client/files:::'), 'air_cloud_mini');
});

test('page failover is bounded and does not enable replay of submitted POSTs', () => {
  assert.doesNotMatch(locations, /proxy_next_upstream\b[^;]*\bnon_idempotent\b/);
  for (const marker of ['location ^~ /cloud/static/ {', 'location @air_cloud_page {']) {
    const block = locations.split(marker)[1].split('}')[0];
    assert.match(block, /proxy_next_upstream_tries 2;/);
    assert.match(block, /proxy_read_timeout 9s;/);
    assert.match(block, /proxy_next_upstream_timeout 12s;/);
  }
  const pool = upstream.split('upstream air_cloud_mini {')[1].split('}')[0];
  const peers = [...pool.matchAll(/server 127\.0\.0\.1:(\d+) [^;]*max_fails=1 fail_timeout=30s;/g)];
  assert.equal(new Set(peers.map(m => m[1])).size, 4);
});
