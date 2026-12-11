import {test} from 'node:test';
import assert from 'node:assert/strict';
import {qualifyingCoverageIssue} from './qualifying-publish-validation.mjs';
const summary = () => ({
  markers: [{corner:'1'},{corner:'2'}], requested:1, received:1, requestErrors:[], complete:false,
  traces:{ANT:{selection:{driver:'ANT',lap:19,time:84.073},corner_expected:2,
    corners:[{corner:'1',time:0.5}],corner_missing:['2']}}
});

test('qualifying captures may omit explicitly declared corners', () => {
  assert.equal(qualifyingCoverageIssue(summary()), null);
});

test('qualifying captures reject missing, duplicate, or falsely complete measurements', () => {
  for (const change of [
    trace => {trace.corner_missing=[];},
    trace => {trace.corner_missing=['1'];},
    trace => {trace.corners.push({corner:'1',time:0.5});},
    trace => {trace.corners[0].time=null;},
  ]) {
    const value=summary();
    change(value.traces.ANT);
    assert(qualifyingCoverageIssue(value));
  }
  assert(qualifyingCoverageIssue({...summary(),complete:true}));
  assert(qualifyingCoverageIssue({...summary(),requested:2}));
});
