const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../receiver.js'), 'utf8');
const renderer = source.slice(source.indexOf('function renderThumbnailCue('), source.indexOf('function renderStandardThumbnailCue('));
test('recording keeps the visible JPEG while seeking and ignores late or failed replacements', async () => {
  const pending = [], painted = [];
  class Frame {
    constructor() { this.dataset = {}; this.complete = true; this.naturalWidth = 160; pending.push(this); }
    replaceWith(next) { painted.push(next.src); }
  }
  const first = new Frame();
  first.dataset.sourceUrl = 'A';
  const ctx = {currentPresentation:{isRecording:true}, seekImageElement:first, seekFrameElement:{hidden:false},
    thumbnailRenderKey:'A|full', pendingThumbnailImage:null, thumbnailRequestId:1, Image:Frame,
    previewSeekPosition:5, thumbnailRenderReported:true, applyThumbnailCrop:() => true, showSeekPreview() {}};
  vm.runInNewContext(renderer, ctx);
  const render = url => ctx.renderThumbnailCue({imageUrl:url});
  assert.equal(render('B'), true);
  const b = pending.at(-1);
  assert.equal(render('C'), true);
  const c = pending.at(-1);
  await b.onload();
  assert.deepEqual(painted, []);
  await c.onload();
  assert.deepEqual(painted, ['C']);
  assert.equal(render('D'), true);
  pending.at(-1).onerror();
  assert.equal(render(null), true);
  assert.deepEqual(painted, ['C']);
});
