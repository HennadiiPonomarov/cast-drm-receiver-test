const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const src = fs.readFileSync(require.resolve('../receiver.js'),'utf8');
const fragment = src.slice(src.indexOf('function dialogueText('),src.indexOf('function styleSubtitleTextElement('));
test('one and two lines share a bottom anchor, which moves to the top of the visible panel', () => {
  const style = {}, video = {};
  class ShadowRoot {
    getElementById() { return style; }
    querySelector() { return video; }
  }
  const root = new ShadowRoot();
  const ctx = {ShadowRoot,document:{documentElement:{clientHeight:1000},
    getElementById:()=>({getBoundingClientRect:()=>({height:80,top:780})})},
    playerElement:{shadowRoot:root},subtitlesLifted:false,controlsAreVisible:()=>true,
    subtitleForegroundColor:'white',subtitleBackgroundColor:'black',subtitleCssColor:v=>v,
    subtitleTextShadow:()=>'none',subtitleFontSize:()=>4};
  vm.runInNewContext(fragment,ctx);
  const tr = {kind:'subtitles',mode:'showing',activeCues:[{text:'First'}]};
  assert.equal(ctx.dialogueText([tr]),'First');
  tr.activeCues[0].text = 'First\nLast';
  assert.equal(ctx.dialogueText([tr]),'First\nLast');
  ctx.ensureSubtitleOverrideStyle(root); assert.match(style.textContent,/#sweet-dialogue \{[^}]*bottom:25px/);
  ctx.subtitlesLifted = true;
  ctx.ensureSubtitleOverrideStyle(root); assert.match(style.textContent,/#sweet-dialogue \{[^}]*bottom:232px/);
  tr.activeCues[0].line = 2; assert.equal(ctx.dialogueText([tr]),'');
  tr.mode = 'disabled'; assert.equal(ctx.dialogueText([tr]),'');
});
