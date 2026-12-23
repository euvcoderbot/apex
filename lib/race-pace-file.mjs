// The race pace file's shape: written by scripts/build-race-pace.mjs, read by next/race-laps.js.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {compoundsOf, hasWetLaps} from '../next/race-laps.js';
import {raceTimes} from '../next/race-pace.js';

export const modelHash = root => createHash('sha256').update(readFileSync(path.join(root, 'next/race-pace.js'), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
const cut = (v, digits) => Number(v.toFixed(digits));
const packFit = fit => fit && {drivers: Object.fromEntries(Object.entries(fit.drivers).map(([code, d]) => [code, [d.team, cut(d.pace, 5), cut(d.margin, 4), d.laps, d.clear]])), ...(fit.wear ? {wear: {field: Object.fromEntries(Object.entries(fit.wear.field).map(([k, v]) => [k, cut(v, 5)])), own: fit.wear.own.map(q => [q.driver, q.team, q.compound, cut(q.slope, 5), cut(q.margin, 5), q.laps])}} : {})};
/** dry is left out where no lap was on wet tyres: it is then the same as all. */
export const packRound = (session, file, view) => { const wetLaps = hasWetLaps(session); const times = Object.fromEntries(Object.entries(raceTimes(session)).map(([code, t]) => [code, [t.time === null ? null : cut(t.time, 5), t.stops, t.tyres]]));
  return {file, times, compounds: compoundsOf(session), wetLaps, all: packFit(view('all')), ...(wetLaps ? {dry: packFit(view('dry')), wet: packFit(view('wet'))} : {})}; };
