// What the season file holds, with names, colours and the lookups every season page shares.
import {teamHex, finite, driverCell, teamCell, cell, heatStep, roundHead, know} from './core.js';

const resultIndexes = new WeakMap();
export async function loadSeason({data, year}) {
  const s = await data.season(year), done = s.rounds.filter(r => r.status === 'done' || r.race?.length), standings = s.standings.drivers.at(-1)?.table || [], constructors = s.standings.teams.at(-1)?.table || [];
  const teamAt = (id, round) => round?.race?.find(x => x.driver === id)?.team || s.drivers[id]?.team;
  const driver = id => { const d = s.drivers[id] || {id, code: String(id).slice(0, 3).toUpperCase(), number: '', family: id, name: id}; return {...d, colour: teamHex(year, d.team), teamName: s.teams[d.team]?.name || ''}; };
  const team = id => ({id, name: s.teams[id]?.name || id, colour: teamHex(year, id)});
  let results = resultIndexes.get(s);
  if (!results) {
    results = new Map();
    for (const id of Object.keys(s.drivers)) results.set(id, new Map());
    for (const r of done) for (const x of r.race || []) { if (!results.has(x.driver)) results.set(x.driver, new Map()); results.get(x.driver).set(r.round, x); }
    resultIndexes.set(s, results); for (const d of Object.values(s.drivers)) know(d.code, d.family, d.name);
  }
  return {...s, year, done, table: standings, constructors, driver, team, teamAt, results, stats: s.driver_stats || {}, cell: id => { const d = driver(id); return driverCell(d.number, d.colour, d.family); }, code: id => { const d = driver(id); return driverCell(d.number, d.colour, d.code); }, teamCell: id => { const t = team(id); return teamCell(t.name, t.colour); }, heads: done.map(roundHead)};
}
/** A race result as F1 writes it: a place, or R, W, D, E, N for one without. */
export const finishText = x => (!x ? '' : /^\d+$/.test(x.position_text) ? x.position_text : (x.position_text === 'W' && /withdr/i.test(x.status) ? 'WD' : {R: 'DNF', W: 'DNS', D: 'DSQ', E: 'DSQ', F: 'DNQ', N: 'NC'}[x.position_text]) || String(x.position_text || '').slice(0, 3));
export function placeCell(text, field = 20) {
  if (!text) return ''; const n = Number(text);
  if (!finite(n) || !n) return cell(text, /^(DNS|WD)$/.test(text) ? 'n' : 'r');
  if (n === 1) return cell(1, 'k'); const step = heatStep(n, 1, Math.max(15, field * .75)); return cell(n, step ? 'h' + step : '');
}
export const pointsBy = (row, sprint) => (row?.points || 0) + (sprint?.points || 0);
export const sprintOf = (round, id) => round.sprint?.find(x => x.driver === id);
export const winner = round => round.race?.find(x => x.position === 1);

/** A finisher's gap to the winner. A lapped car reads as laps down: its published seconds are only the distance to the line. */
export function finishGap(race, row) {
  const lead = race.find(x => x.position === 1)?.laps, down = finite(lead) && finite(row.laps) ? lead - row.laps : 0;
  const lapped = row.position > 0 && down > 0 && (/^(?:finished|classified|lapped|\+?\d+ laps?)$/i.test(row.status || '') || (!row.status && /^\+?\d/.test(row.gap || '')));
  return lapped ? `+${down} lap${down > 1 ? 's' : ''}` : row.gap || row.status;
}

/** Why these drivers have no figure for a race: DNS, DNF with the laps they did, or nothing where they were not entered. Empty when they finished. */
export function whyNot(s, round, codes) {
  const rows = (s?.rounds.find(r => r.round === round)?.race || []).filter(x => codes.includes(s.drivers[x.driver]?.code)), said = (text, title) => `<span class="none said" title="${title}">${text}</span>`;
  if (!rows.length) return s?.rounds.find(r => r.round === round)?.race?.length ? '<span class="sr">Not entered</span>' : '';
  const ran = rows.filter(x => !/^(DNS|WD)$/.test(finishText(x))); if (!ran.length) return said('DNS', 'Did not start');
  const most = Math.max(...ran.map(x => x.laps || 0)); return ran.every(x => !/^\d+$/.test(finishText(x))) ? said('DNF', most ? `Retired after ${most} lap${most > 1 ? 's' : ''}` : 'Retired on lap 1') : '';
}
