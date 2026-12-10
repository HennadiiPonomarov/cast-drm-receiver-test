const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const detect = source.slice(source.indexOf('function detectCastDpadUi()'), source.indexOf('function suppressNativePlayerOverlay()'));
const base = 'https://www.gstatic.com/cast/sdk/libs/receiver/2.0.0/';
function fixture(paths = []) {
  const script = src => ({tagName:'SCRIPT',src});
  let detected = false, listener = null;
  const document = {scripts:paths.map(script), documentElement:{setAttribute(key) { assert.equal(key,'data-cast-dpad-ui'); detected=true; }},
    addEventListener(type, cb, capture) { assert.equal(type,'load'); assert.equal(capture,true); listener=cb; },
    removeEventListener(_, cb) { assert.equal(cb,listener); listener=null; }};
  vm.runInNewContext(detect + '\ndetectCastDpadUi();', {document});
  return {loaded: src => listener?.({target:script(src)}), detected: () => detected};
}

test('only the Cast TV module selects the extra transport layer, even on late load', () => {
  const tv = base + 'cast_receiver_controls_dpad_tv.js';
  assert.equal(fixture([tv]).detected(), true);
  const f = fixture([base+'cast_receiver.js']);
  for (const script of ['controls_smart_display', 'controls_android_tablet', 'controls_automotive', 'controls_key_handler']) {
    f.loaded(base+'cast_receiver_'+script+'.js');
    assert.equal(f.detected(),false);
  }
  f.loaded(tv.replace('www.gstatic.com','example.test'));
  assert.equal(f.detected(),false);
  f.loaded(tv+'?revision=1');
  assert.equal(f.detected(),true);
});
