import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotCompatible} from '../lib/snapshot-policy.mjs';

// Sessions captured before 28 November 2026 differ from current code only by the optional per-lap "minis" field.
test('current source code still reads sessions and lap packs captured before the mini-sector field', () => {
  for (const current of ['fdfe45ced9da03916329', '9abfc722e8cda2fce852', 'af3385dd1330060ed8fb', '2889b56fddfde3310811'])
    for (const stored of ['a0d1a407b7d309c8b148', 'ee687c9caceb6bed2c0b', '1493e081d26a72cd8feb'])
      assert.ok(snapshotCompatible('sourceRevision', stored, current), `${current} accepts ${stored}`);
  // Car-performance calculations did change since: their old captures stay retired.
  assert.equal(snapshotCompatible('backendRevision', 'c18f75bc4ecbc34e05f2', 'e1f462ee48f47237f1a5'), false);
});
