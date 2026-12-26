// How the Worker hands out a published file: without what no page reads, and in columns (lib/columns.mjs). The published file itself stays as it is; the
// served form is made the first time it is asked for with ?as=1 and kept beside it (lib/data-store.mjs). Where nothing makes it, the file itself answers and
// the pages read that just as well. A page that comes to need a field takes it off its list here and raises SERVED, which gives the files new addresses.
import {COLS, expand, pack} from './columns.mjs';
import {lean} from './lean-race.mjs';

export const SERVED = COLS;
export const SERVED_FOLDERS = ['local-captures', 'prerendered', 'season', 'local-telemetry', 'telemetry'];
const without = (record, keys) => { const out = {...record}; for (const k of keys) delete out[k]; return out; };
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v), places = (v, n) => (typeof v === 'number' ? Math.round(v * n) / n : v);
const READING = ['ChannelSources', 'SourceIntervalSeconds', 'PositionIntervalSeconds', 'PositionEstimated', 'IsInterpolatedBoundary'];
/** A lap's readings: positions to a millimetre and distance to a tenth of one, which is far finer than the car is measured. */
const reading = p => { const out = without(p, READING); for (const k of ['X', 'Y']) if (k in out) out[k] = places(out[k], 100); if ('Distance' in out) out.Distance = places(out.Distance, 1e4); return out; };
/** The file without what no page reads. What a file is, is told by its shape. */
export function trim(value) {
  if (!plain(value)) return value;
  if (Array.isArray(value.teams)) return lean(value);
  if (Array.isArray(value.drivers) && value.drivers.some(d => Array.isArray(d?.laps))) return {...without(value, ['local_export']), drivers: value.drivers.map(d => (Array.isArray(d?.laps) ? {...d, laps: d.laps.map(l => without(l, ['telemetry_available']))} : d))};
  if (Array.isArray(value.rounds) && plain(value.driver_stats)) return {...value, rounds: value.rounds.map(r => ({...r, ...Object.fromEntries(['race', 'sprint'].filter(k => Array.isArray(r[k])).map(k => [k, r[k].map(x => without(x, ['time_ms']))]))})), driver_stats: Object.fromEntries(Object.entries(value.driver_stats).map(([id, s]) => [id, without(s, ['by_round'])]))};
  if (plain(value.laps) && Object.values(value.laps).some(l => Array.isArray(l?.samples))) return {...without(value, ['local_export']), laps: Object.fromEntries(Object.entries(value.laps).map(([n, l]) => [n, Array.isArray(l?.samples) ? {...l, samples: l.samples.map(reading)} : l]))};
  return value;
}
export const inColumns = value => ({cols: COLS, data: pack(value)});
export const served = value => inColumns(trim(value));
/** An answer as the pages read it, whichever form it came in. */
export const opened = value => (value?.cols === COLS && 'data' in value ? expand(value.data) : value);
