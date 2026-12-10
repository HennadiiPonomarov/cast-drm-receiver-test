const test = require('node:test');
const assert = require('node:assert/strict');
const {resolveUiLanguage} = require('../receiver-core.js');

test('all 21 publicly selectable sender locales map to the receiver UI', () => {
  const codes = 'bg bs_BA cs el el-CY en et hr hu lt lv mk pl ro ru sk sl sq sr sr-ME uk'.split(' ');
  for (const code of codes) assert.equal(resolveUiLanguage(code), code.replace('_', '-'));
  assert.equal(resolveUiLanguage(' sr_me '), 'sr-ME');
  assert.equal(resolveUiLanguage('el_cy'), 'el-CY');
  assert.equal(resolveUiLanguage('UK_ua'), 'uk-UA');
  assert.equal(resolveUiLanguage('al'), 'sq');
});

test('missing, malformed and unsupported UI languages use English', () => {
  for (const v of [undefined, null, '', '  ', 'ja-JP', 'fr-FR', 'xx', 'constructor', {}, 3, 'pl--PL', 'el-!']) {
    assert.equal(resolveUiLanguage(v), 'en');
  }
});
