const test = require('node:test');
const assert = require('node:assert/strict');
const {createScrubPause} = require('../receiver-core.js');
for (const initiallyPaused of [false, true]) {
  test('scrub restores initial paused=' + initiallyPaused, () => {
    let paused = initiallyPaused;
    const calls = [];
    const gate = createScrubPause(() => paused, () => { calls.push('pause'); paused = true; },
      () => { calls.push('play'); paused = false; });
    gate.begin('pointer'); gate.begin('pointer'); gate.begin('remote');
    assert.equal(paused, true);
    assert.equal(gate.buttonPaused(), initiallyPaused);
    gate.finish('pointer');
    assert.equal(gate.buttonPaused(), initiallyPaused);
    assert.equal(paused, true);
    gate.finish('remote'); gate.finish('remote');
    assert.equal(paused, initiallyPaused);
    assert.deepEqual(calls, initiallyPaused ? [] : ['pause','play']);
    gate.begin('pointer'); gate.reset(); gate.finish('pointer');
    assert.equal(paused, true);
  });
}
test('pause event and delayed play acknowledgement do not flip the scrub icon', async () => {
  let paused = false, acknowledge;
  const gate = createScrubPause(() => paused, () => {
    paused = true;
    assert.equal(gate.buttonPaused(), false);
  }, () => new Promise(resolve => { acknowledge = resolve; }));
  gate.begin('pointer');
  gate.finish('pointer');
  assert.equal(gate.buttonPaused(), false);
  paused = false;
  acknowledge();
  await Promise.resolve();
  paused = true;
  assert.equal(gate.buttonPaused(), true);
});
