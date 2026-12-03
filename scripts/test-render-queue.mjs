import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// A render that runs at once (a loader finishing) cancels a queued one, so the panel is not rebuilt again 60 ms later:
// that late rebuild replaced every element under a reader's pointer (and under WebKit's screenshots).
test('a direct render cancels the queued background render', () => {
  const source = readFileSync('car-performance.js', 'utf8');
  const start = source.indexOf('let renderQueued='), end = source.indexOf('  if(activeMetric===\'starts\' && context');
  const timers = new Map(); let next = 1, renders = 0;
  const box = {setTimeout: fn => { const id = next++; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id)};
  vm.createContext(box);
  vm.runInContext(source.slice(start, end) + 'renders++; }', Object.assign(box, {renders: 0}));
  box.scheduleRender(); box.scheduleRender();
  assert.equal(timers.size, 1, 'bursts coalesce to one queued render');
  box.render();
  assert.equal(box.renders, 1);
  assert.equal(timers.size, 0, 'the queued render was cancelled');
  box.scheduleRender(); [...timers.values()].forEach(fn => fn());
  assert.equal(box.renders, 2);
});
