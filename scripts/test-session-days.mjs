import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {closer, fromJolpica, fromSite, sessions, sessionToday} from '../lib/session-days.mjs';

const at = (...v) => new Date(...v).getTime(), iso = v => new Date(v).toISOString();
const site = [{name: 'Test Grand Prix', session_dates: {'Practice 1': iso(at(2027, 2, 5, 14)), Race: iso(at(2027, 2, 7, 23, 30))}, session_end_dates: {'Practice 1': iso(at(2027, 2, 5, 15))}}];
const jolpica = {MRData: {RaceTable: {Races: [{raceName: 'Other Grand Prix', date: '2027-04-11', time: '13:00:00Z', FirstPractice: {date: '2027-04-09', time: '09:30:00Z'}, Qualifying: {date: '2027-04-10'}}]}}};
test('a session day is a day on this clock, and a late race carries past midnight', () => {
  const list = fromSite(site), on = (...v) => sessionToday(list, at(...v))?.name;
  assert.equal(on(2027, 2, 5, 0, 5), 'Practice 1'); assert.equal(on(2027, 2, 5, 23), 'Practice 1'); assert.equal(on(2027, 2, 6, 12), undefined);
  assert.equal(on(2027, 2, 7, 8), 'Race'); assert.equal(on(2027, 2, 8, 1), 'Race'); assert.equal(on(2027, 2, 9, 1), undefined); assert.equal(on(2027, 2, 4, 23), undefined);
});
test('both calendars count, and what was read before serves without a connection', async () => {
  assert.deepEqual(fromJolpica(jolpica).map(s => s.name), ['Practice 1', 'Race']);
  const root = await mkdtemp(path.join(tmpdir(), 'days-')), now = at(2027, 3, 1), online = async url => (/jolpi/.test(url) ? Response.json(jolpica) : Response.json(site)), offline = async () => { throw new Error('offline'); };
  assert.equal((await sessions(root, {now, fetcher: offline})).length, 0);
  assert.equal((await sessions(root, {now, fetcher: online})).length, 4); assert.equal((await sessions(root, {now, fetcher: offline})).length, 4);
  assert.equal((await sessions(root, {now, fetcher: async () => new Response('<html>', {status: 200})})).length, 4);
});
test('it closes half an hour after the last page, never on a session day', () => {
  let now = at(2027, 2, 6, 10); const list = fromSite(site), c = closer({now: () => now});
  assert.equal(c.due(list), false); now += 31 * 60000; assert.equal(c.due(list), true); c.used(); assert.equal(c.due(list), false);
  now = at(2027, 2, 7, 12); assert.equal(c.due(list), false);
});
