import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync} from 'node:fs';
import vm from 'node:vm';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

// Compile the React views as the browser bundle does, then render them to
// static markup: the page's CSS and delegated handlers rely on exact classes
// and data-* attributes, so those are what these tests pin down.
async function load() {
  const entry = `export {ResultsView} from './src/views/ResultsView';
export {PitsView} from './src/views/PitsView';
export {TrendView} from './src/views/TrendView';
export {PaceView} from './src/views/PaceView';
export {TyresView} from './src/views/TyresView';
export {SpeedView} from './src/views/SpeedView';
export {RaceCornersView} from './src/views/RaceCornersView';
export {TrendChart} from './src/components/TrendChart';
export {BarChart} from './src/components/BarChart';
export {DivergingBarChart} from './src/components/DivergingBarChart';
export {DataTable} from './src/components/DataTable';
export {TeamLogo, EventLabel} from './src/components/TeamLabel';
export {ErrorBoundary} from './src/components/ErrorBoundary';
export {renderToStaticMarkup} from 'react-dom/server';
export {createElement} from 'react';`;
  const out = await build({stdin: {contents: entry, resolveDir: process.cwd(), loader: 'ts'}, bundle: true, write: false,
    format: 'esm', platform: 'node', jsx: 'automatic', external: ['react', 'react-dom'], logLevel: 'silent'});
  const file = join(mkdtempSync(join(tmpdir(), 'apex-react-')), 'views.mjs');
  writeFileSync(file, out.outputFiles[0].text.replace(/from "react(-dom\/server|\/jsx-runtime)?"/g,
    (m, sub) => `from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'node_modules', 'react' + (sub === '-dom/server' ? '-dom/server.js' : sub ? '/jsx-runtime.js' : '/index.js'))).href)}`));
  return import(pathToFileURL(file).href);
}
const views = await load();
const render = (component, props) => views.renderToStaticMarkup(views.createElement(component, props));
const sortModel = key => ({key, label: key, state: key === 'points' ? 'descending' : 'none', group: 'g', direction: -1});
const row = (team, points, extra = {}) => ({team, color: '#ff0000', points, racePoints: points, sprintPoints: 0, results: true,
  pointsPerStart: points / 2, finishRatePct: 100, mechanicalRatePct: 0, mechanicalPer1000Laps: null, positions: [1, 2],
  finishes: 2, starts: 2, completedLaps: 100, lapExposureEntries: 2, puRetirements: 0, chassisRetirements: 0,
  incidentRetirements: 0, otherRetirements: 0, unknownRetirements: 0, retirements: [], ...extra});

test('results view keeps the segmented measure, sort headers and retirement badges the page handles', () => {
  const html = render(views.ResultsView, {
    rows: [row('Ferrari', 40), row('Cadillac', null, {retirements: [{event: 'Bahrain Grand Prix', driver: 'PER', category: 'PU-related', cause: 'Power unit'}], puRetirements: 1})],
    chartMetric: 'perStart', chart: {title: 'Points', valueKey: 'points', unit: ' pts', digits: 0, signedValue: false, invertBest: true},
    sort: Object.fromEntries(['resultTeam', 'points', 'pointsPerStart', 'finish', 'finishRate', 'mechanicalRate', 'pu', 'chassis', 'incidents', 'other', 'mechanicalExposure'].map(k => [k, sortModel(k)]))
  });
  assert.match(html, /<button type="button" data-results-chart="perStart" aria-pressed="true">Points \/ start<\/button>/);
  assert.match(html, /data-results-chart="points" aria-pressed="false"/);
  assert.match(html, /data-performance-sort="points" data-sort-table="g" data-sort-direction="-1"/);
  assert.match(html, /<th scope="col" aria-sort="descending">/);
  assert.doesNotMatch(html, /is-unranked|>Unranked</, 'a missing total is left out of the chart, never drawn as zero');
  assert.match(html, /<span class="retirement-badge is-pu">Power unit<\/span>/);
  assert.match(html, /<img class="gp-flag" src="assets\/flags\/bh.svg"/);
});

test('results overview table follows the chart measure, independent of detailed-table sorting', () => {
  const html = render(views.ResultsView, {
    rows: [row('Ferrari', 40, {pointsPerStart: 5}), row('Mercedes', 20, {pointsPerStart: 10}), row('Cadillac', null)],
    chartMetric: 'perStart', chart: {title: 'Points / start', valueKey: 'pointsPerStart', signedValue: false, invertBest: true},
    sort: Object.fromEntries(['resultTeam', 'points', 'pointsPerStart', 'finish', 'finishRate', 'mechanicalRate', 'pu', 'chassis', 'incidents', 'other', 'mechanicalExposure'].map(k => [k, sortModel(k)]))
  });
  const overview = html.split('class="results-overview"')[1].split('<details')[0];
  const table = overview.split('<tbody>')[1];
  assert.ok(table.indexOf('Mercedes') < table.indexOf('Ferrari'));
  assert.ok(table.indexOf('Ferrari') < table.indexOf('Cadillac'));
});

test('signed bar end markers follow the value on either side of zero', () => {
  const html = render(views.BarChart, {rows: [{team: 'A', value: -2}, {team: 'B', value: 1}],
    options: {preserveSignedValues: true}});
  assert.match(html, /data-dir="neg"[^>]+left:0.00%;width:66.67%/);
  assert.match(html, /data-dir="pos"[^>]+left:66.67%;width:33.33%/);
});

test('bar chart rebases to the best entrant and marks provisional values', () => {
  const html = render(views.BarChart, {rows: [{team: 'A', value: 1.5, color: '#00ff00'}, {team: 'B', value: 1.0, traceProvisional: true}], options: {unit: '%'}});
  assert.ok(html.indexOf('>B<') < html.indexOf('>A<'), 'best first');
  // The server markup starts with explanations hidden.
  assert.match(html, /is-gain is-provisional">0.000%/);
  assert.doesNotMatch(html, /Provisional: source gaps over 0.6 s/);
  assert.match(html, /is-loss">\+0.500%/);
});

test('team marks are the shared drawn marks (team-marks.js), current and historical, with a fallback', () => {
  const hadWindow = 'window' in globalThis;
  globalThis.window ??= {};
  vm.runInNewContext(readFileSync('team-marks.js', 'utf8'), {window: globalThis.window});
  try {
    assert.match(render(views.TeamLogo, {team: 'Red Bull Racing'}), /data-team-mark="red-bull-racing" style="--team-mark:#3671c6/);
    assert.match(render(views.TeamLogo, {team: 'Toro Rosso'}), /data-team-mark="toro-rosso" style="--team-mark:#469bff/);
    assert.match(render(views.TeamLogo, {team: 'Nobody'}), /team-logo-fallback/);
    assert.doesNotMatch(render(views.TeamLogo, {team: 'Ferrari'}), /<img/);
  } finally { if (!hadWindow) delete globalThis.window; else delete globalThis.window.ApexTeamMarks; }
});

test('pit stops view draws the measured sample, never a zero for a missing stop', () => {
  const {PitsView} = views;
  const sample = (mean, count, spread = null) => ({mean, median: mean, fastest: mean, p25: 2, p75: 2.5, count, spread});
  const html = render(PitsView, {note: 'n', serviceNote: 's', failures: [], noStationary: false,
    quality: {stationary: 1, lane: 2, visits: 2, refresh: true}, isLane: false, isDriver: false, relativeLane: false, chartMetric: 'median',
    chartRows: [{team: 'Ferrari', chartValue: 2.1}, {team: 'Haas F1 Team', chartValue: null}], chart: {valueKey: 'chartValue', unit: ' s', signedValue: false},
    emptyMessage: 'none', sort: Object.fromEntries(['pitName', 'pitTeam', 'pitMean', 'pitMedian', 'pitFastest', 'pitSpread', 'pitCount', 'pitEvents'].map(k => [k, sortModel(k)])),
    rows: [{team: 'Ferrari', sample: sample(2.1, 5, 0.5), eventCount: 2}, {team: 'Haas F1 Team', sample: sample(null, 0), eventCount: 1}],
    visits: [{event: 'Singapore Grand Prix', team: {team: 'Ferrari'}, driver: 'LEC', lap: 30, stop: 2.1, lane: 24.3, source: 'OpenF1', evidence: 'service'}]});
  assert.match(html, /data-pit-measure="stop" aria-pressed="true"/);
  assert.match(html, /<button type="button" data-pit-chart="median" aria-pressed="true">Median<\/button>/);
  assert.match(html, /<span title="2\.000–2\.500 s">0\.500 s<\/span>/, 'the IQR is one line; the quartiles are its tooltip');
  assert.match(html, /<button type="button" class="performance-pit-retry" data-pit-retry="">Refresh missing timing<\/button>/);
  assert.match(html, />2\.1 s</, 'exact seconds as published');
  assert.doesNotMatch(html, /is-unranked/);
});

test('development chart spaces observed rounds evenly and joins a line across a missing round', () => {
  const html = render(views.TrendChart, {lo: 16, hi: 18, ceiling: 1, series: [{key: 'Example', label: 'Example', teamColor: '#123456',
    points: [{round: 16, pace: 1, event: 'A'}, {round: 18, pace: .5, event: 'B'}]}]});
  assert.equal((html.match(/<circle/g) || []).length, 2);
  assert.match(html, /common scale across teams/);
  // Round 17 has no value: it takes no column (no blank band) and the line runs from 16 to 18; no point is invented.
  assert.equal((html.match(/data-trend-segment/g) || []).length, 1, 'one segment joins rounds 16 and 18');
  assert.match(html, /cx="7%"/);
  assert.match(html, /cx="96%"/, 'the chart uses the available width without stretching markers');
  assert.doesNotMatch(html, />R17</, 'no axis label for a round without data');
});

test('development view: single-GP explanation, ranking switch and coverage', () => {
  assert.match(render(views.TrendView, {single: true, event: 'Bahrain Grand Prix'}), /single track \(<strong>Bahrain Grand Prix<\/strong>\)/);
  const html = render(views.TrendView, {view: 'fitted', round:'', rounds:[{round:'1',name:'A'}], showSensitivity: true, spark: {lo: 1, hi: 3, ceiling: 2},
    sort: {team: sortModel('trendTeam'), last: sortModel('trendLast'), change: sortModel('trendModelled')},
    rows: [{team: {team: 'Ferrari', color: '#ff0000'}, first: 1.2, last: .4, label: 'R1 → R3', count: 3, sampleTier: 'Limited (<10 events)',
      change: -.8, fittedChange: -.7, slopePerRound: -.35, range: [-.5, -.3], fit:[{round:1,pace:1.1},{round:3,pace:.4}], points: [{round: 1, event: 'A', pace: 1.2}, {round: 2, event: 'B', pace: .8}, {round: 3, event: 'C', pace: .4}]}]});
  assert.match(html, /data-trend-view="fitted" aria-pressed="true"/);
  assert.match(html, />Observed change</);
  assert.match(html, />Fitted change</);
  assert.match(html, /trend-change is-improvement[^>]*>−0\.800 pp/);
  assert.match(html, /trend-change trend-fitted is-improvement[^>]*>−0\.700 pp/);
  assert.match(html, /−0\.350 pp\/round/);
  assert.match(html, / pp\b/);
  assert.match(html, /data-trend-fit=""/);
  assert.match(html, /stroke-dasharray="4 3"/);
  assert.match(html, /−0\.500 to −0\.300 pp\/round/);
  assert.match(html, /FIA event documents/);
});

test('pace view: toggles, two charts, cell notes and evidence tables', () => {
  const team = {team: 'Ferrari', color: '#ff0000'};
  const html = render(views.PaceView, {regulatory: true, note: 'n', stat: {show: true, value: 'median'}, qualyMode: 'adjusted', qualyBadge: 'Estimated phase evolution',
    qualyChart: {rows: [{...team, qualyAdjusted: .2}], options: {valueKey: 'qualyAdjusted', title: 'Q'}},
    raceChart: {rows: [{...team, race: .5}], options: {valueKey: 'race', title: 'R'}},
    sort: {team: sortModel('team'), pace: sortModel('qualyAdjusted'), race: sortModel('race'), samples: sortModel('samples')},
    rows: [{team, pace: {value: '0.200%', note: '3 of 3 loaded qualifying events'}, race: {value: '0.500%', provisional: true, note: 'LEC · 3/3 races supported'}, samples: 120}],
    coverage: [{team, event: 'Bahrain Grand Prix', driver: 'LEC', laps: '2–57', stints: 2, compounds: 'MEDIUM, HARD', range: '0.4–0.6%', common: null, leave: {value: '0.4–0.7%', note: '3 deletion fits'}, noise: '1.100'}],
    laps: [{team, event: 'Bahrain Grand Prix', phase: 'Q3', driver: 'LEC', time: 89.123}],
    drivers: [{team, event: 'Bahrain Grand Prix', driver: 'LEC · selected', estimate: '0.500%', samples: 50, basis: 'Clear-air', residual: '0.120% residual'}]});
  assert.match(html, /2026 telemetry limits/);
  assert.match(html, /data-pace-stat="median" aria-pressed="true"/);
  assert.match(html, /data-qualy-mode="adjusted" title="Estimate allowing for track evolution" aria-pressed="true"/);
  assert.equal((html.match(/performance-chart-card/g) || []).length, 2);
  assert.match(html, /0\.500% <span class="perf-tercile-badge is-mid explanation-only">Provisional estimate<\/span><small class="explanation-only">LEC · 3\/3 races supported<\/small>/);
  assert.match(html, /0\.4–0\.7%<small class="explanation-only">3 deletion fits<\/small>/);
  assert.match(html, />89\.123</);
});

test('tyre trend view: toolbar per mode, compound pills, stint plot and run picker', () => {
  const team = {team: 'Ferrari', color: '#ff0000'};
  const relative = render(views.TyresView, {metric: 'relative', subject: 'team', compound: {choices: ['OVERALL', 'C3', 'C4', 'C5'], value: 'C4', overallLabel: 'All compounds'},
    chart: {rows: [{...team, normSlope: .02}], options: {valueKey: 'normSlope', unit: ' s/lap'}},
    sort: {team: sortModel('tyreTeam'), norm: sortModel('tyreNorm'), stints: sortModel('tyreStints')},
    rows: [{team, norm: {value: .02, provisional: 'Provisional · 2/3 supported events'}, ageRange: 'L1–L20 (20 laps)', sample: '4 matched stints (60 laps)', observed: 6, fieldSupported: true, compound: 'S: 40% · M: 60%', notes: ['1 matched stint on used tyres']}]});
  assert.equal((relative.match(/data-tyre-metric=/g) || []).length, 4);
  assert.ok(relative.indexOf('performance-card-body') < relative.indexOf('data-tyre-metric='), 'mode switches stay within the card');
  assert.doesNotMatch(relative, /data-tyre-subject=/, 'matched rivals has no subject switch');
  assert.equal((relative.match(/data-tyre-compound=/g) || []).length, 4);
  assert.match(relative, /data-tyre-compound="C4" aria-pressed="true"/);
  assert.match(relative, /aria-labelledby="performanceTyreCompoundLabel"/);
  assert.match(relative, /\+0\.020 s\/lap<small class="explanation-only">Provisional · 2\/3 supported events<\/small>/);
  const plot = {title: 'LEC · Bahrain Grand Prix · C3 · stint 2', teamColor: '#ff0000', empty: false, noTrend: false, caption: 'Recorded times · dots are laps',
    exclusions: {pressed: false, label: 'Show 1 excluded lap'}, axis: {lo: 1, hi: 20, grid: [{y: 180, label: '0.000'}]}, curve: 'M 55 170 L 645 40',
    points: [{cx: 55, cy: 170, title: 'Lap 3 · age 1'}], excluded: [], laps: [{lap: 3, age: 1, time: 95.2, status: 'Used'}]};
  const ageProps = {metric: 'age', subject: 'driver', note: 'n', compound: {choices: ['OVERALL', 'C3'], value: 'OVERALL', overallLabel: 'All C grades'},
    correction: 'fuel', correctionText: 'Assumes 0.060 s/lap fuel gain', quality: 'q', commonCoverage: null, coverage: {mapped: 3, loaded: 3, unmapped: 0, source: 'https://press.pirelli.com/'},
    legacy: false, chart: {title: 'Tyre-age lap-time change', rows: [{...team, value: -.01}], extent: .02}, emptyMessage: '',
    sort: {name: sortModel('tyreAgeName'), value: sortModel('tyreAgeValue'), events: sortModel('tyreAgeEvents'), stints: sortModel('tyreAgeStints'), laps: sortModel('tyreAgeLaps')},
    rows: [{team, value: null, shortfall: 'C3: 3/4 GPs', events: 3, stints: 4, laps: 40, outliers: 1, coverage: '1 C grade'}],
    picker: {teams: ['Ferrari'], team: 'Ferrari', drivers: ['LEC'], driver: 'LEC', events: ['Bahrain Grand Prix'], event: 'Bahrain Grand Prix', runs: [{key: 'k', label: 'Stint 2'}], run: 'k', total: 1, teamCount: 1},
    plot, evidence: [], auditOpen: true};
  const age = render(views.TyresView, ageProps);
  const inspected = render(views.TyresView, {...ageProps, inspect:true});
  assert.equal((age.match(/data-tyre-metric=/g) || []).length + (age.match(/data-tyre-subject=/g) || []).length, 6);
  assert.doesNotMatch(age, /class="stint-plot"/);
  assert.doesNotMatch(inspected, /data-tyre-subject=/);
  const sample = render(views.TyresView, {...ageProps, inspect:true, comparison:{
    start:84, observed:0, warmup:null, late:null, acceleration:null, rivals:0, known:0, laps:7, forecast:[84.2,84.3]
  }});
  assert.match(sample, /Observed \/ lap.*0.000 s/);
  assert.match(sample, /Estimated lap \+2.*84.300 s/);
  assert.doesNotMatch(sample, /Possible cliff|Shared laps¹|Speed flags<\/th>/);
  assert.match(age, /data-tyre-subject="driver" aria-pressed="true"/);
  assert.match(age, /performance-tyre-age-bar" style="--bar-color:#ff0000;left:0\.00%;width:100\.00%"/);
  assert.match(age, /—<small class="explanation-only">P75 needs C3: 3\/4 GPs<\/small>/);
  assert.match(inspected, /<select data-tyre-plot-filter="team">/);
  assert.match(inspected, /<svg class="stint-plot"/);  // the fit is dashed by svg.stint-plot .fit in skins.css, scale-corrected
  assert.match(inspected, /<path class="fit"/);
  assert.match(inspected, /data-tyre-exclusions="" aria-pressed="false">Show 1 excluded lap/);
  assert.match(age, /<details class="dashboard-card performance-methods" open="">/);
});

test('tyre bars share the actual signed range, including one-sided and zero samples', () => {
  const chart = values => render(views.DivergingBarChart, {title:'Age', subtitle:'', unit:' s/lap', extent:1,
    rows:values.map((value,i)=>({team:`Team ${i}`,value,color:'#ff0000'}))});
  const mixed=chart([-.012,.385]);
  assert.match(mixed,/performance-tyre-age-zero" style="left:3\.02%"/);
  assert.match(mixed,/left:0\.00%;width:3\.02%/);
  assert.match(mixed,/left:3\.02%;width:96\.98%/);
  assert.match(chart([.2,.4]),/left:0\.00%;width:100\.00%/);
  assert.match(chart([-.2,-.4]),/left:0\.00%;width:100\.00%/);
  assert.match(chart([0]),/left:0\.00%;width:0\.00%/);
  assert.doesNotMatch(chart([0]),/NaN|Infinity/);
});

test('speed view: cornering evidence, straight-line pills and pending charts', () => {
  const team = {team: 'Mercedes', color: '#00d2be'};
  const events = {subject: 'team', labels: ['Low-speed corners'], rows: [{event: 'Bahrain Grand Prix', team, values: ['-0.120 s']}]};
  const head = {status: {running: false, loaded: 3, total: 3}, failures: [{name: 'Monaco Grand Prix', error: 'No GPS'}], retry: 1};
  const unranked = render(views.SpeedView, {...head, metric:'braking', chart:{empty:'No ranking'}, driverChart:{empty:'No ranking'},
    events:{...events, labels:['Braking','Empty metric'], rows:[{team,event:'Bahrain',values:['0.000 s','—']},{team,event:'Absent',values:['—','—']}]}});
  assert.match(unranked,/Bahrain.*0.000 s/);
  assert.match(unranked,/By Grand Prix · vs team median/);
  assert.doesNotMatch(unranked,/No ranking|Empty metric|Absent|<details/);
  const corners = render(views.SpeedView, {...head, metric: 'corners', note: 'n',
    charts: [{title: 'Low-speed corners', rows: [{...team, value: 1.2}], options: {title: 'Low-speed corners', unit: '%'}}, {title: 'High-speed corners', empty: 'No shared supported corner measurement in this band. Missing values are not zero.'}],
    phases: {several: true, subject: 'team', sections: [{label: 'Low-speed', rows: [{team, braking: '-0.100 s', mid: '+0.020 s', exit: '-0.040 s', total: '-0.120 s', gps: 3}]}]},
    corners: {single: null, subject: 'team', events: [{name: 'Bahrain Grand Prix', rows: [{corner: {name: 'T1', detail: 'low · 300 m · field 6.10 s'}, team, delta: '-0.050 s', braking: '-0.030 s', mid: '0.000 s', exit: '-0.020 s', speeds: '320 / 85 / 180', raw: '-0.060 s', sensitivity: '±0.010 s', gap: '0.30 s'}]}]},
    events, traction: {lowConfidence: true, chart: {title: 'Traction', empty: 'Waiting for the first measured GPs…'}, events}});
  assert.match(corners, /3 of 3 GPs measured/);
  assert.match(corners, /<div class="performance-error">Monaco Grand Prix · No GPS<\/div>/);
  assert.match(corners, /data-speed-retry="">Retry 1 missing GP</);
  assert.match(corners, /Missing values are not zero/);
  assert.match(corners, /Where the time goes · braking, mid-corner, exit · seconds per GP, averaged/);
  assert.match(corners, /<summary>Bahrain Grand Prix<\/summary>/, 'several GPs: one disclosure per GP');
  assert.match(corners, /<strong>T1<\/strong><br\/><small>low · 300 m · field 6\.10 s<\/small>/);
  assert.match(corners, /Low confidence/);
  const balance = high => render(views.SpeedView, {...head, metric:'corners', events,
    charts: [[0, .31],high].map((vs,i)=>({title:i?'High-speed corners':'Low-speed corners',options:{unit:' s',digits:3},
      rows:vs.map((value,j)=>({team:j?'Ferrari':'Mercedes',value}))})),
    traction:{chart:{title:'Exit',empty:'Unavailable'},events}});
  const flat = balance([0,0]);
  assert.match(flat,/High-speed gaps are identical/);
  assert.doesNotMatch(flat,/corner-scatter-pt/);
  assert.equal((flat.match(/High-speed: rank 1 of 2/g)||[]).length,4);
  const small = balance([.003,0]);
  assert.match(small,/High-speed deficit .s./);
  assert.match(small,/>\+0\.003<\/text>/);
  assert.equal((small.match(/corner-scatter-pt/g)||[]).length,2);
  const straight = render(views.SpeedView, {...head, retry: 0, metric: 'straight', pill: 'energy', note: 'n', events,
    pills: [{key: 'straight', label: 'Speed', hint: 'a'}, {key: 'energy', label: 'Energy', hint: 'b'}], chart: {title: 'Energy', rows: [{...team, value: 2}], options: {unit: ' km/h', digits: 0}}});
  assert.match(straight, /data-straight-pill="energy" aria-pressed="true" title="b">Energy/);
  assert.doesNotMatch(straight, /data-speed-retry/);
});

test('race cornering view: band control, load action, gaps and snapshot evidence', () => {
  const team = {team: 'McLaren', color: '#ff8000'};
  const html = render(views.RaceCornersView, {band: 'low', action: 'calculate', support: 'No supported matched race snapshots yet.', coverage: ['Bahrain Grand Prix · 120 native driver-laps available. ok'], ageModel: null,
    chart: {rows: [{...team, gap: -.012}], options: {valueKey: 'gap', unit: ' s', digits: 3, signedValue: true}},
    sort: {team: sortModel('raceCornerTeam'), gap: sortModel('raceCornerGap'), gps: sortModel('raceCornerGPs'), samples: sortModel('raceCornerSamples')},
    rows: [{team, gap: -.012, events: 2, samples: 2, comparisons: 14}],
    snapshots: [{event: 'Bahrain Grand Prix', team: 'McLaren', driver: 'NOR', lap: 22, compound: 'HARD', age: 9, corners: 15, alignment: 'GPS'}], problems: ['Singapore Grand Prix · timeout', 'Monaco Grand Prix · no laps']});
  assert.match(html, /data-corner-band="low" aria-pressed="true" title="Low-speed corners">Low/);
  assert.match(html, /data-race-corners-load="">Calculate matched race corners/);
  assert.match(html, />−0\.012 s</);
  assert.match(html, />14 · sparse</);
  assert.match(html, /NOR L22/);
  assert.match(html, /Singapore Grand Prix · timeout<br\/>Monaco Grand Prix · no laps/);
});

test('a failing view shows a message in place, and retries when the page hands it new content', () => {
  const {ErrorBoundary} = views;
  assert.deepEqual(ErrorBoundary.getDerivedStateFromError(new Error('boom')), {error: new Error('boom')});
  const boundary = new ErrorBoundary({children: 'a', name: 'pace'});
  assert.equal(boundary.render(), 'a', 'children render normally');
  boundary.state = {error: new Error('boom')};
  const html = views.renderToStaticMarkup(boundary.render());
  assert.match(html, /role="alert"/);
  assert.match(html, /This view could not be displayed/);
  let reset = null;
  boundary.props = {children: 'b', name: 'pace'};
  boundary.setState = state => { reset = state; };
  boundary.componentDidUpdate({children: 'a'});
  assert.deepEqual(reset, {error: null}, 'new children clear the error so the view is tried again');
  reset = null;
  boundary.componentDidUpdate({children: 'b'});
  assert.equal(reset, null, 'the same children do not loop');
});
