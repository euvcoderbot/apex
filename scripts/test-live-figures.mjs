import assert from 'node:assert/strict';
import test from 'node:test';
import {pitLoss, seconds} from '../next/live/figures.js';

test('a time read from the feed equals the number the service gives for the same lap', () => {
  for (let ms = 60000; ms < 130000; ms += 7) assert.equal(seconds(`${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`), ms / 1000);
  assert.equal(seconds('28.442'), 28.442); assert.equal(seconds(''), null); assert.equal(seconds('LAP 3'), null);
});

const race = stops => {
  const laps = {}; for (let car = 1; car <= 10; car++) laps[car] = Array.from({length: 30}, (_, i) => ({lap: i + 1, seconds: i + 1 >= 10 && i + 1 <= 12 ? 140 : 90, pit: false}));
  for (const [car, lap, first, second] of stops) { Object.assign(laps[car][lap - 1], {seconds: first, pit: true}); Object.assign(laps[car][lap], {seconds: second, pit: true}); }
  return laps;
};
test('the pit loss counts ordinary stops on clear laps only', () => {
  assert.equal(pitLoss(race([])), null);
  assert.equal(pitLoss(race([[1, 10, 150, 190]])), null, 'a stop behind the safety car');
  assert.equal(pitLoss(race([[1, 10, 150, 190], [2, 20, 95, 107]])), 22);
  assert.equal(pitLoss(race([[2, 20, 95, 107], [3, 22, 95, 108], [4, 24, 95, 118], [5, 26, 95, 130]])), 23, 'a penalty and a slow stop do not raise it');
});
