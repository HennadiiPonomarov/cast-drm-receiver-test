const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const facts = vm.runInNewContext(fs.readFileSync(path.join(__dirname,
  '../experiments/hls-movie/trace.js'), 'utf8') + ';moviePlaylistFacts', {atob});
test('reports only structural KID signals, including Widevine v0 protobuf', () => {
  const b = Buffer.alloc(50, 0);
  b.writeUInt32BE(50); b.write('pssh', 4); b.writeUInt32BE(18,28);
  b[32] = 18; b[33] = 16; b.fill(123,34);
  const key = '#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="data:text/plain;base64,' + b.toString('base64') + '"';
  assert.equal(facts(key), 'PSSH0:PROTO_KID_YES,WV:KEYID_NO');
  assert.equal(facts(key + ',KEYID=0x' + 'ab'.repeat(16)), 'PSSH0:PROTO_KID_YES,WV:KEYID_YES');
  assert.equal(facts('#EXTM3U\nhttps://private.example/secret'), 'NO_KEY_TAG');
});

test('reads track KID from encrypted MP4 sample entries only', () => {
  const kid = vm.runInNewContext(fs.readFileSync(path.join(__dirname,
    '../experiments/hls-movie/trace.js'), 'utf8') + ';movieInitKid');
  const box = (name, ...parts) => {
    const b = Buffer.concat([Buffer.alloc(8), ...parts]);
    b.writeUInt32BE(b.length); b.write(name,4); return b;
  };
  const t = Buffer.alloc(24); t[6] = 1; t.fill(123,8);
  const enc = box('sinf',box('schi',box('tenc',t)));
  for (const [type,size] of [['encv',78],['enca',28]]) {
    let b = box('stsd', Buffer.from([0,0,0,0,0,0,0,1]),box(type,Buffer.alloc(size),enc));
    for (const name of ['stbl','minf','mdia','trak','moov']) b = box(name,b);
    assert.equal(kid(b),'7b'.repeat(16));
    assert.equal(kid(b.subarray(0,-1)),null);
  }
  assert.equal(kid(box('mdat',enc)),null);
});
