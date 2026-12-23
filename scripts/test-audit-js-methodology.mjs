import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {avg, median, finite, wilsonInterval, medianInterval, signed} from '../performance-format.js';
import {SPEED_DOMAIN_METRICS, speedDomainSeason, speedDomainEventValues, speedDomainIsLowConfidence} from '../speed-domain.js';

test('wilsonInterval and medianInterval compute bounded honest intervals', () => {
  const w = wilsonInterval(18, 36);
  assert.ok(w[0] > 0.33 && w[0] < 0.36 && w[1] > 0.64 && w[1] < 0.67);
  assert.equal(wilsonInterval(0, 0), null);
  const m = medianInterval([2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 8.9]);
  assert.ok(m && m[0] >= 2.1 && m[1] <= 2.7, 'order-stat median CI excludes extreme slow repair outlier');
  assert.equal(medianInterval([2.1, 2.2]), null);
});

test('speedDomainSeason exposes 90% GP-resample uncertainty range and supports median estimator', () => {
  const events = Array.from({length: 6}, (_, i) => ({
    name: 'GP' + i,
    speedDomain: {
      team: {
        cars: {
          A: {cornering: {low: {index: 1.0, time_vs_median_s: -0.2}}},
          B: {cornering: {low: {index: 1.01, time_vs_median_s: i === 5 ? 5.0 : 0.0}}},
          C: {cornering: {low: {index: 1.02, time_vs_median_s: 0.2}}},
        }
      }
    }
  }));
  const meanRes = speedDomainSeason(events, 'team', 'corner_low', 'mean');
  const medRes = speedDomainSeason(events, 'team', 'corner_low', 'median');
  const bMean = meanRes.rows.find(r => r.name === 'B');
  const bMed = medRes.rows.find(r => r.name === 'B');
  assert.ok(bMean.value > bMed.value + 0.5, 'median suppresses single-GP spike');
  assert.ok(Array.isArray(bMean.gapRange) && bMean.gapRange[1] > bMean.gapRange[0]);
});




