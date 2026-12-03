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

test('huberRegression matches Python centered-MAD scale, flags noise and renderTrend excludes wet qualifying', () => {
  const source = readFileSync('car-performance.js', 'utf8');
  const mkEvent = (round, name, rain = false) => ({round, name, Q: {teams: [{team: 'A', lap: {rain, compound: rain ? 'INTERMEDIATE' : 'SOFT'}}]}});
  const events = [mkEvent(1, 'R1'), mkEvent(2, 'R2'), mkEvent(3, 'R3'), mkEvent(4, 'WetGP', true), mkEvent(5, 'R5'), mkEvent(6, 'R6')];
  const q = [
    {round: 1, event: 'R1', adjusted: 0.5, pace: 0.5, lap: {rain: false, compound: 'SOFT'}},
    {round: 2, event: 'R2', adjusted: 0.44, pace: 0.44, lap: {rain: false, compound: 'SOFT'}},
    {round: 3, event: 'R3', adjusted: 0.26, pace: 0.26, lap: {rain: false, compound: 'SOFT'}},
    {round: 4, event: 'WetGP', adjusted: 4.5, pace: 4.5, lap: {rain: true, compound: 'INTERMEDIATE'}},
    {round: 5, event: 'R5', adjusted: 0.14, pace: 0.14, lap: {rain: false, compound: 'SOFT'}},
    {round: 6, event: 'R6', adjusted: 0.0, pace: 0.0, lap: {rain: false, compound: 'SOFT'}},
  ];
  const box = {finite, avg, median, events, context: {season: true}, trendView: 'fitted', trendRound: '',
    $: () => ({value: '2026'}), window: {}, sorted: r => r, sortHeaderModel: () => null, reactView: (_, p) => p};
  vm.createContext(box);
  vm.runInContext(source.slice(source.indexOf('function huberRegression('), source.indexOf('function eventAdjustedScores(')), box);
  const props = box.renderTrend([{team: 'A', q}]);
  assert.deepEqual(Array.from(props.wetExcluded), ['WetGP']);
  assert.equal(props.rows[0].count, 5);
  assert.ok(props.rows[0].significant === false, 'n=5 below 6-GP significance minimum');
  const ci = Array.from(props.rows[0].ci90 || []);
  assert.equal(ci.length, 2);
  assert.ok(ci[0] < props.rows[0].fittedChange && ci[1] > props.rows[0].fittedChange);
});

test('teamProfileModel omits low-confidence telemetry columns instead of presenting noise ranks', () => {
  const source = readFileSync('car-performance.js', 'utf8');
  const events = [{
    name: 'Test GP', Q: {teams: [{team: 'A'}, {team: 'B'}, {team: 'C'}]},
    speedDomain: {team: {reliability: {traction: 'low', cornering: 'high', braking: 'medium', track_straights: 'high'},
      cars: {
        A: {cornering: {low: {index: 1.0, time_vs_median_s: -0.1}, medium: {index: 1.0, time_vs_median_s: -0.1}, high: {index: 1.0, time_vs_median_s: -0.1}}, track_straights: {index: 1.0, time_vs_median_s: 0.0}, traction: {index: 0.9, gap_to_median_s: -0.2}, braking: {index: 0.9, gap_pct: -2.0}},
        B: {cornering: {low: {index: 1.01, time_vs_median_s: 0.0}, medium: {index: 1.01, time_vs_median_s: 0.0}, high: {index: 1.01, time_vs_median_s: 0.0}}, track_straights: {index: 1.01, time_vs_median_s: 0.1}, traction: {index: 1.0, gap_to_median_s: 0.0}, braking: {index: 1.0, gap_pct: 0.0}},
        C: {cornering: {low: {index: 1.02, time_vs_median_s: 0.1}, medium: {index: 1.02, time_vs_median_s: 0.1}, high: {index: 1.02, time_vs_median_s: 0.1}}, track_straights: {index: 1.02, time_vs_median_s: 0.2}, traction: {index: 1.1, gap_to_median_s: 0.2}, braking: {index: 1.1, gap_pct: 2.0}},
      }}}
  }];
  const box = {finite, events, context: {year: 2026}, speedDomainIsLowConfidence, speedDomainSeason,
    SPEED_DOMAIN_METRICS: {
      corner_low: {unit: ' s', digits: 3, reliability: 'cornering'},
      corner_medium: {unit: ' s', digits: 3, reliability: 'cornering'},
      corner_high: {unit: ' s', digits: 3, reliability: 'cornering'},
      track_straights: {unit: ' s', digits: 3, reliability: 'track_straights'},
      traction: {unit: ' s', digits: 3, reliability: 'traction'},
      braking: {unit: '%', digits: 1, reliability: 'braking'},
    }};
  vm.createContext(box);
  vm.runInContext(source.slice(source.indexOf('const PROFILE_SPEED_KEYS='), source.indexOf('function teamProfileCard(')), box);
  const model = box.teamProfileModel([{team: 'A', qualy: 0, race: 0}, {team: 'B', qualy: 0.2, race: 0.2}, {team: 'C', qualy: 0.4, race: 0.4}]);
  const labels = model.measures.map(m => m.label);
  assert.ok(!labels.includes('Exit acceleration'));
  assert.ok(!labels.includes('Braking'), '2026 low-confidence braking excluded from rank table');
  assert.deepEqual(Array.from(model.excludedLowConfidence), ['Exit acceleration', 'Braking']);
});

test('renderResults adds Wilson CIs, mechanical upper bound and DNF-inclusive finish median', () => {
  const source = readFileSync('car-performance.js', 'utf8');
  const box = {
    finite, avg, median, wilsonInterval, events: [], resultsChartMetric: 'points',
    sprintPointsForTeam: () => ({points: 0, known: true}),
    sorted: r => r, sortHeaderModel: () => null, reactView: (_, p) => p
  };
  vm.createContext(box);
  vm.runInContext(source.slice(source.indexOf('function renderResults('), source.indexOf('function pitSummary(')), box);
  const props = box.renderResults([{
    team: 'Aston Martin', color: '#00665e', points: 10, pointsKnown: true,
    starts: 10, finishes: 5, completedLaps: 400, lapExposureEntries: 10,
    puRetirements: 2, chassisRetirements: 1, incidentRetirements: 0, otherRetirements: 0, unknownRetirements: 2,
    positions: [9, 10, 11, 12, 14], retirements: []
  }]);
  const row = props.rows[0];
  assert.equal(row.mechanicalRatePct, 30);
  assert.equal(row.mechanicalUpperRatePct, 50);
  assert.ok(row.dnfInclusiveMedian >= 14);
  assert.ok(row.finishRateCi[0] < 0.5 && row.finishRateCi[1] > 0.5);
});

test('high-spread braking (spread_pct >= 50%) is flagged on chart badges and per-GP rows', () => {
  const source = readFileSync('car-performance.js', 'utf8');
  const events = [{
    name: 'Japanese Grand Prix',
    Q: {teams: [{team: 'Audi', color: '#ff0000'}, {team: 'Ferrari', color: '#dc0000'}, {team: 'McLaren', color: '#ff8000'}]},
    speedDomain: {
      team: {
        reliability: {braking: 'medium'},
        cars: {
          Audi: {braking: {index: 1.885, gap_pct: 88.5, spread_pct: 152, corners: 4, expected: 6}},
          Ferrari: {braking: {index: 1.0, gap_pct: 0.0, spread_pct: 14, corners: 6, expected: 6}},
          McLaren: {braking: {index: 1.1, gap_pct: 10.0, spread_pct: 18, corners: 6, expected: 6}},
        }
      }
    }
  }];
  const box = {
    finite, median, signed, events, telemetrySubject: 'team', context: {year: 2026}, running: false,
    speedDomainRunning: {team: false, driver: false},
    SPEED_DOMAIN_METRICS, speedDomainSeason, speedDomainEventValues, speedDomainIsLowConfidence,
    topSpeedChart: () => ({}), topSpeedEventTable: () => ({})
  };
  vm.createContext(box);
  vm.runInContext(source.slice(source.indexOf('function speedDomainEntities('), source.indexOf('function speedDomainPhaseTable(')), box);
  const chart = box.speedDomainChart('braking', 'Longer braking distance', 'same speed drop', 'team');
  const audi = chart.rows.find(r => r.team === 'Audi');
  const ferrari = chart.rows.find(r => r.team === 'Ferrari');
  assert.match(audi.evidenceBadge, /High spread \(152%\)/);
  assert.equal(audi.evidenceWarning, true);
  assert.equal(ferrari.evidenceBadge, undefined);
  assert.equal(ferrari.evidenceWarning, false);
  assert.match(chart.options.evidenceSummary, /High corner spread \(≥50% MAD\) flagged/);
  const table = box.speedDomainEventTable(['braking']);
  const audiCell = table.rows.find(r => r.team.team === 'Audi').values[0];
  assert.match(audiCell, /High spread \(152% MAD across 4\/6 corners\)/);
});
