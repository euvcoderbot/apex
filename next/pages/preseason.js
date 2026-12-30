// A season that has a calendar and no results yet: when it starts, every round, and who drives for whom.
import {card, table, stats, flag, place, date, dateTime, esc, fixed, tag, pill, photo, teamHex, drawn, finite, swatch} from '../core.js';
import {outline} from '../charts.js';

const DAY = 864e5, days = t => Math.max(0, Math.ceil((Date.parse(t) - Date.now()) / DAY));
/** "in 78 days", "tomorrow", "in 3 h": how far off a start is. */
export const until = t => { const left = Date.parse(t) - Date.now(), hours = Math.floor(left / 36e5); return left <= 0 ? 'now' : hours < 1 ? `in ${Math.max(1, Math.floor(left / 6e4))} min` : hours < 48 ? `in ${hours} h` : `in ${days(t)} days`; };
/** The next weekend: where, how far off, and each session in the reader's own time. Shown on Home and on Live between sessions. */
// Circuit geometry is independent of the schedule. Reserve the figure's space
// while the current or most recent matching circuit is being located.
export function weekendPreview(data, year, round, band = false) {
  const width = band ? 170 : 190, height = band ? 120 : 158;
  const ready = data.trackProfile(year, round.name, round.locality, true).catch(() => null).then(p =>
    (p?.map?.outline ? outline(p.map.outline, width, height, {rotation: p.rotation || 0}) : '') +
    (p ? stats([['Lap', `${fixed(p.length / 1000, 3)} km`], ['Top', `${fixed(p.top_speed, 0)} km/h`], finite(p.turns) && ['Turns', String(p.turns)]]) : ''));
  return {
    placeholder: `<span data-preview aria-hidden="true" style="display:block;height:${height + 44}px"></span>`,
    ready,
    async mount(root) {
      const slot = root.querySelector('[data-preview]');
      const html = await ready;
      if (slot?.isConnected) slot.outerHTML = html;
    },
  };
}

export async function nextWeekend(data, coming, href, cls = 's5 full', preview) {
  if (!cls) return weekendBand(data, coming, href, preview);
  const {round: r, year, session} = coming;
  return card('Next race', `<div class="next-race"><div><h3>${flag(r, 28)}${esc(place(r))}</h3><span class="off" data-countdown="${Date.parse(session.start)}">${until(session.start)}</span><p class="mu" style="margin:4px 0 8px">Round ${r.round} of ${year}, ${date(r.sessions[0].start)} to ${date(r.date)}</p>${table([{label: 'Session', w: 120, cls: 'l b'}, {label: 'Your time', w: 120, cls: 'l'}], r.sessions.map(x => [esc(x.name), `<time data-local="${Date.parse(x.start)}">${dateTime(x.start)}</time>`]), {row: 30})}</div>
    <div>${preview?.placeholder ?? await weekendPreview(data, year, r).ready}</div></div>`, {cls, right: `<div class="note"><a class="link" href="${href('season', 'calendar', {year})}">${year} calendar</a><a class="link" href="${href('tracks', '', {year, round: r.round})}">Circuit</a></div>`});
}
/** The same across the whole page: the race, its sessions side by side, and the circuit. */
async function weekendBand(data, {round: r, year, session}, href, preview) {
  return card('', `<div class="weekend"><div class="weekend-race"><span class="mu">Next race</span><h3>${flag(r, 30)}${esc(place(r))}</h3><b>${until(session.start)}</b><span class="mu">Round ${r.round} of ${year}, ${date(r.sessions[0].start)} to ${date(r.date)}</span><a class="link" href="${href('tracks', '', {year, round: r.round})}">Circuit</a></div>
    <ol>${r.sessions.map(x => `<li${x === session ? ' class="next"' : ''}><span class="mu">${esc(x.name)}</span><b>${dateTime(x.start).split(',').map(t => `<span>${esc(t.trim())}</span>`).join('')}</b></li>`).join('')}</ol>
    <div class="weekend-track">${preview?.placeholder ?? await weekendPreview(data, year, r, true).ready}</div></div>`);
}
/** What a season looks like from before it starts: {s, before, teams in the order they finished the last one, …}. */
async function outlook(data, year) {
  const [s, before] = await Promise.all([data.season(year), data.season(year - 1).catch(() => null)]), order = new Map((before?.standings.teams.at(-1)?.table || []).map(t => [t.id, t.position]));
  return {s, before, order, teams: Object.values(s.teams).sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99)), raced: new Map((before?.rounds || []).map(r => [r.circuit_id, r]))};
}
/** Who drives for whom. A driver who comes from another team is marked with where from, and one who has not raced before as new. */
function lineUps({s, before, teams}, year, cls) {
  const held = id => (before?.rounds || []).findLast(r => r.race?.some(x => x.driver === id))?.race.find(x => x.driver === id)?.team, hex = team => teamHex(year, team);
  const seat = d => { const from = held(d.id); return `<span class="seat">${photo({...d, colour: hex(d.team)}, 52)}<span><b>${esc(d.family)}</b><span class="who">${pill(d.number || before?.drivers?.[d.id]?.number || d.code, hex(d.team))}${from === d.team ? '' : `<span class="mu">${from ? `from ${esc(before.teams[from]?.name || '')}` : 'New'}</span>`}</span></span></span>`; };
  return card(`${year} line-ups`, `<div class="line-ups">${teams.map(t => `<div><header><h3>${swatch(hex(t.id))}${esc(t.name)}</h3></header>${Object.values(s.drivers).filter(d => d.team === t.id).map(seat).join('')}</div>`).join('')}</div>`, {cls});
}
const testing = s => { const t = s.testing?.[0]; return t ? card(`Testing, ${esc(place(t))}`, table([{label: 'Day', w: 70, cls: 'l b'}, {label: 'Date', w: 80, cls: 'l'}, {label: 'Your time', w: 120, cls: 'l'}], t.sessions.map(x => [esc(x.name), date(x.start), [x.start, x.end].filter(Boolean).map(v => dateTime(v).split(', ').at(-1)).join(' to ')]), {row: 25}), {cls: 's5 full'}) : ''; };
/** Circuits that joined and left the calendar since the season before. */
function changes({s, before, raced}, year) {
  const now = new Set(s.rounds.map(r => r.circuit_id)), list = v => v.map(r => `<span class="who">${flag(r)}${esc(place(r))}</span>`).join('') || '<span class="mu">None</span>', joined = s.rounds.filter(r => before && !raced.has(r.circuit_id)), gone = [...raced.values()].filter(r => !now.has(r.circuit_id));
  return joined.length || gone.length ? card(`Changes from ${year - 1}`, `<div class="swaps"><div><h3>On the calendar</h3>${list(joined)}</div><div><h3>Off the calendar</h3>${list(gone)}</div></div>`, {cls: `${s.testing?.length ? 's7' : ''} full`}) : '';
}
/** Season, Calendar: every round of a season with its times, who won it and who won there the year before. */
/** The weekends of a season with their times, and what joined or left the calendar: {top (before a season starts), table, below}. */
/** only: which rounds; every one unless said. */
export async function calendarParts({data, year, href, yearParam}, only = () => true) {
  const o = await outlook(data, year), {s, before, raced} = o, list = s.rounds.filter(only), ran = list.some(r => r.race?.length), from = r => r.sessions?.[0]?.start || r.start || r.date, at = (r, n) => r.sessions?.find(x => x.name === n)?.start, when = t => (t ? dateTime(t) : '');
  const who = (season, y, x) => (x && season ? tag(season.drivers[x.driver]?.code || '', teamHex(y, x.team || season.drivers[x.driver]?.team)) : ''), won = r => r?.race?.find(x => x.position === 1), next = s.rounds.find(r => r.status === 'next');
  const cols = [{label: '', w: 28, cls: 'mu'}, {label: 'Round', w: 150, cls: 'l'}, {label: 'Weekend', w: 130, cls: 'l'}, {label: 'Sprint', w: 54, cls: 'l'}, {label: 'Qualifying', w: 120, cls: 'l'}, {label: 'Race', w: 120, cls: 'l'}, ...(ran ? [{label: 'Pole', w: 64, cls: 'l'}, {label: 'Winner', w: 64, cls: 'l'}] : []), ...(before ? [{label: `${year - 1} pole`, w: 78, cls: 'l'}, {label: `${year - 1} winner`, w: 84, cls: 'l'}] : [])];
  return {top: ran ? '' : card('', stats([['Starts', until(from(s.rounds[0])), date(from(s.rounds[0]))], ['First race', esc(place(s.rounds[0])), date(s.rounds[0].date)], ['Rounds', String(s.rounds.length)], ['Sprints', String(s.rounds.filter(r => r.sprint_weekend).length)], ['Last race', esc(place(s.rounds.at(-1))), date(s.rounds.at(-1).date)]], 'roomy')), table: table(cols, list.map(r => { const was = raced.get(r.circuit_id); return [r.round, `<span class="who">${flag(r)}<b>${esc(place(r))}</b></span>`, `${date(from(r))} to ${date(r.date)}`, r.sprint_weekend ? pill('S', '#ffd12e') : '', when(at(r, 'Qualifying')), when(at(r, 'Race')), ...(ran ? [who(s, year, r.qualifying?.[0]), who(s, year, won(r))] : []), ...(before ? [who(before, year - 1, was?.qualifying?.[0]), who(before, year - 1, won(was))] : [])]; }), {row: 27, selected: next ? [list.indexOf(next)].filter(i => i >= 0) : [], attrs: list.map(r => `data-go="${r.race?.length ? href('season', 'weekend', {...yearParam, round: r.round}) : href('tracks', '', {...yearParam, round: r.round})}"`)}), below: (ran ? '' : testing(s)) + changes(o, year)};
}
/** A season with no results yet: its calendar stands where the results will. */
export async function calendar(ctx) { const p = await calendarParts(ctx); return {title: `${ctx.year} calendar`, heading: 'Results', html: `<div class="grid">${p.top}${card('Calendar', p.table)}${p.below}</div>`}; }
/** The pages of a season that has not begun: Home looks ahead, Drivers has the line-ups, and the rest say when it starts. */
export async function render({data, year, page, href, yearParam}) {
  const o = await outlook(data, year), {s} = o, first = s.rounds[0], start = first.sessions[0].start, coming = await data.comingUp(year), link = (text, page, view) => `<a class="btn" href="${href(page, view, yearParam)}">${text}</a>`;
  if (page === 'drivers') return {title: `${year} line-ups`, heading: 'Drivers', html: `<div class="grid">${lineUps(o, year, '')}</div>`};
  // From its first session on, the season is waiting for its first race.
  const under = Date.parse(first.sessions[0].end || start) < Date.now(), race = first.sessions.at(-1).start;
  if (page !== 'home') return {title: String(year), heading: {season: 'Season', cars: 'Cars', telemetry: 'Telemetry', laps: 'Laps'}[page] || 'Season', html: `<section class="card"><div class="wait"><p><b>${under ? `First race ${until(race)}` : `${year} starts ${until(start)}`}</b></p><p class="mu">${esc(place(first))}, ${date(under ? race : start)}</p><div class="wait-links">${under ? link('Race weekend', 'season', 'weekend') : ''}${link('Calendar', 'season', 'results')}${link('Line-ups', 'drivers', '')}</div></div></section>`};
  return {title: String(year), heading: 'Season', html: `<div class="grid">${coming ? await nextWeekend(data, coming, href, '') : ''}${lineUps(o, year, '')}${testing(s)}${changes(o, year)}</div>`, right: `${under ? `<a class="btn float" href="${href('season', 'weekend', yearParam)}">Race weekend</a>` : ''}<a class="btn float" href="${href('season', 'results', yearParam)}">Calendar</a>`};
}
