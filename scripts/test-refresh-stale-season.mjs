import test from 'node:test';
import assert from 'node:assert/strict';
import {lacksMinis, staleWork} from './refresh-stale-season.mjs';

const lap = extra => ({lap: 3, time: 92.1, ...extra});
test('a session lacks minis only when it has laps and none carries the field', () => {
  assert.equal(lacksMinis({drivers: [{laps: [lap({})]}]}), true);
  assert.equal(lacksMinis({drivers: [{laps: [lap({}), lap({minis: null})]}]}), false);
  assert.equal(lacksMinis({drivers: [{laps: [lap({minis: [[2049]]})]}]}), false);
  assert.equal(lacksMinis({drivers: []}), false);
});

test('stale sessions and retired backend results are grouped per event of the season', async () => {
  const files = {old: {drivers: [{laps: [lap({})]}]}, fresh: {drivers: [{laps: [lap({minis: null})]}]}};
  const index = {sourceRevision: 'S', backendRevision: 'B', entries: {
    '/api/session?gp=Bahrain+Grand+Prix&round=4&session=Qualifying&year=2026': {file: 'old'},
    '/api/session?gp=Bahrain+Grand+Prix&round=4&session=Practice+1&year=2026': {file: 'old'},
    '/api/session?gp=Bahrain+Grand+Prix&round=4&session=Race&year=2026': {file: 'fresh'},
    '/api/performance?gp=Bahrain+Grand+Prix&session=Q&year=2026': {file: 'x', backendRevision: 'old-backend'},
    '/api/performance?gp=Singapore+Grand+Prix&session=Q&year=2026': {file: 'x'},
    '/api/session?gp=Singapore+Grand+Prix&round=18&session=Race&year=2026': {file: 'fresh', sourceRevision: 'unknown'},
    '/api/session?gp=Bahrain+Grand+Prix&round=4&session=Race&year=2025': {file: 'old'},
    '/api/qualifying-corners?gp=Monaco+Grand+Prix&subject=team&year=2026': {file: 'x', measurementRevision: 'old'},
  }};
  const compatible = (family, stored) => stored === {sourceRevision: 'S', backendRevision: 'B'}[family];
  const work = await staleWork({index, year: 2026, payload: entry => files[entry.file], compatible, rounds: {'Singapore Grand Prix': 18}});
  assert.deepEqual(work, [
    {gp: 'Bahrain Grand Prix', round: 4, sessions: ['Practice 1', 'Qualifying'], backend: true},
    {gp: 'Singapore Grand Prix', round: 18, sessions: ['Race'], backend: false},
  ]);
  assert.deepEqual(await staleWork({index, year: 2026, gp: 'Singapore Grand Prix', payload: entry => files[entry.file], compatible}),
    [{gp: 'Singapore Grand Prix', round: 18, sessions: ['Race'], backend: false}]);
});

test('retired results are found in any season; sessions and accepted results are kept', async () => {
  const {retiredEntries} = await import('./refresh-stale-season.mjs');
  const index = {sourceRevision: 'S', backendRevision: 'B', measurementRevision: 'M', entries: {
    '/api/session?gp=A&round=1&session=Race&year=2024': {file: 'x', sourceRevision: 'old'},
    '/api/performance?gp=A&session=Q&year=2025': {file: 'x', backendRevision: 'old'},
    '/api/performance?gp=A&session=Q&year=2026': {file: 'x'},
    '/api/performance?gp=A&session=R&year=2026': {file: 'stale-labels'},
    '/api/performance?gp=B&session=R&year=2026': {file: 'labelled'},
    '/api/race-corners?gp=A&subject=team&year=2026': {file: 'x', measurementRevision: 'old'},
  }};
  const files = {x: {}, 'stale-labels': {retirement_annotation_revision: 'old'}, labelled: {retirement_annotation_revision: 'T'}};
  const current = {sourceRevision: 'S', backendRevision: 'B', measurementRevision: 'M', retirementRevision: 'T'};
  const retired = await retiredEntries({index, payload: e => files[e.file], compatible: (f, v) => v === current[f]});
  assert.deepEqual(retired, ['/api/performance?gp=A&session=Q&year=2025', '/api/performance?gp=A&session=R&year=2026',
    '/api/race-corners?gp=A&subject=team&year=2026']);
});

test('a weekend without a usable qualifying result, or with an unannotated retained session, is refreshed', async () => {
  const index = {sourceRevision: 'S', backendRevision: 'B', entries: {
    '/api/session?gp=Monaco+Grand+Prix&round=8&session=Qualifying&year=2026': {file: 'annotated', sourceRevision: 'S-old'},
    '/api/session?gp=S%C3%A3o+Paulo+Grand+Prix&round=20&session=Qualifying&year=2026': {file: 'bare', sourceRevision: 'S-old'},
    '/api/performance?gp=S%C3%A3o+Paulo+Grand+Prix&session=Q&year=2026': {file: 'x'},
    '/api/session?gp=Pre-Season+Testing&round=0&session=Day+1&year=2026': {file: 'annotated'},
  }};
  const files = {x: {}, annotated: {openf1_session_key: 1, drivers: [{laps: [lap({minis: null})]}], local_export: {annotation_revision: 'S'}},
    bare: {openf1_session_key: 2, drivers: [{laps: [lap({minis: null})]}], local_export: {}}};
  const compatible = (family, stored) => ({sourceRevision: ['S', 'S-old'], backendRevision: ['B']})[family].includes(stored);
  assert.deepEqual(await staleWork({index, year: 2026, payload: e => files[e.file], compatible, currentSource: 'S'}), [
    {gp: 'Monaco Grand Prix', round: 8, sessions: [], backend: true},
    {gp: 'São Paulo Grand Prix', round: 20, sessions: ['Qualifying'], backend: false},
  ]);
});

test('refresh pins old defaults per entry before writers adopt the new revision', async () => {
  const {prepareRefreshIndex} = await import('./refresh-stale-season.mjs');
  const a='/api/performance?session=Q', b='/api/session?session=Race';
  const index={sourceRevision:'old',backendRevision:'retired',measurementRevision:'M',
    entries:{[a]:{file:'first'},[b]:{file:'second',sourceRevision:'specific',capturedAt:'original'}}};
  const current={sourceRevision:'new',backendRevision:'B',measurementRevision:'M2'};
  const next=prepareRefreshIndex(index,current);
  assert.equal(next.backendRevision,'B');
  assert.equal(next.entries[a].backendRevision,'retired');
  assert.equal(next.entries[b].sourceRevision,'specific');
  assert.equal(next.entries[b].capturedAt,'original');
  assert.deepEqual(prepareRefreshIndex(next,current),next);
  assert.equal(index.backendRevision,'retired');
  assert.throws(()=>prepareRefreshIndex({...index,backendRevision:null},current),/Missing original/);
});
