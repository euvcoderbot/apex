// Home: what is next, what just happened, and how the season stands.
import {$, $$, icon, card, esc, table, stats, flag, photo, pill, tag, place, date, dateTime, drawn, segmented, sum, leaders, teamTag, emoji, roundCode, teamHex, fixed, signed, finite, roundHead, thisSeason, press, plural} from '../core.js';
import {loadSeason, finishText, finishGap, placeCell, winner, pointsBy, sprintOf} from '../season-model.js';
import {plot, lines, manyControl, setMany, few, roomFor} from '../charts.js';
import {raceCard} from '../race-card.js';
import {nextWeekend, weekendPreview} from './preseason.js';

const SKY = code => (code >= 95 ? '⛈️' : code >= 71 && code <= 77 ? '🌨️' : code >= 51 ? '🌧️' : code >= 45 ? '🌫️' : code >= 3 ? '☁️' : code >= 1 ? '⛅' : '☀️');
export async function render(ctx) {
  const {data, year, href, yearParam} = ctx, s = await loadSeason(ctx);
  const now = Date.now(), next = s.rounds.find(r => r.status !== 'done' && Date.parse(r.start || r.date) > now - 3 * 3600e3), waiting = next ? null : s.rounds.find(r => r.status !== 'done'), last = s.done.at(-1), to = (page, view, params) => href(page, view, {...yearParam, ...params});
  const link = (text, url) => `<a class="link" href="${url}">${text}</a>`, leaderRow = s.table[0], leader = leaderRow && s.driver(leaderRow.id), rows = s.table.slice(0, 11), recent = s.done.slice(-5);
  let nextCard = '';
  // Between seasons the next race is the new one's first.
  const coming = !next && !waiting && year === thisSeason() ? await data.comingUp(year) : null;
  const shown = next || waiting;
  const preview = shown ? weekendPreview(data, year, shown) : coming && weekendPreview(data, coming.year, coming.round);
  if (shown) {
    const forecast = new Map((next ? s.next_weather || [] : []).map(w => [w.date, w]));
    const local = t => new Date(Date.parse(t) + (shown.utc_offset || 0) * 1000).toISOString().slice(0, 10);
    nextCard = `<div class="next-race"><div><h3>${flag(shown, 28)}${esc(place(shown))}</h3><p class="mu" style="margin:4px 0 8px">Round ${shown.round}, ${date(shown.sessions[0]?.start || shown.date)} to ${date(shown.date)}</p>${table([{label: 'Session', w: 104, cls: 'l b'}, {label: 'Your time', w: 100, cls: 'l'}, {label: next ? 'Rain' : '<span class="sr">Rain</span>', w: 48}], shown.sessions.map(x => { const w = forecast.get(local(x.start)); return [esc(x.name), `<time data-local="${Date.parse(x.start)}">${dateTime(x.start)}</time>`, w ? `${SKY(w.code)} ${fixed(w.rain, 0)}%` : '']; }), {row: 30})}</div>
      <div>${preview.placeholder}</div></div>`;
  }
  const code = id => (id ? tag(s.driver(id).code, s.driver(id).colour) : ''), who = ids => ({html: ids.map(code).join('')}), rate = s.winners.filter(x => x.race_winner), fromPole = rate.filter(x => x.race_winner === x.pole).length;
  const left = s.rounds.filter(r => r.status !== 'done').reduce((t, r) => t + 25 + (r.sprint_weekend ? 8 : 0), 0), gap = s.table[1] ? leaderRow.points - s.table[1].points : 0, champion = leaderRow && gap > left, own = leaderRow && s.stats[leaderRow.id] || {};
  // Winners, each under its own round of the chart above.
  const strip = s.rounds.map(r => { const x = winner(r), d = x && s.driver(x.driver); return `<a href="${x ? to('season', 'results', {round: r.round}) : to('tracks', '', {round: r.round})}" class="${r === next ? 'next' : ''}" title="${esc(r.name)}">${flag(r, 22)}<span>${roundCode(r)}</span>${d ? tag(d.code, teamHex(year, x.team)) : r === next ? '<em>Next</em>' : `<time>${date(r.date).replace(' ', '<br>')}</time>`}</a>`; }).join('');
  // What each driver scored for each team, so a team's bar is split between its drivers.
  const scored = new Map(); for (const r of s.done) for (const id of new Set([...(r.race || []), ...(r.sprint || [])].map(x => x.driver))) { const x = s.results.get(id)?.get(r.round), sprint = sprintOf(r, id), team = x?.team || sprint?.team || s.teamAt(id, r), n = pointsBy(x, sprint); if (!n) continue; const m = scored.get(team) || scored.set(team, new Map()).get(team); m.set(id, (m.get(id) || 0) + n); }
  const widest = s.constructors[0]?.points || 1, split = t => { const parts = [...(scored.get(t.id) || [])].sort((x, y) => y[1] - x[1]), colour = drawn(teamHex(year, t.id)); return `<span class="split" style="width:${Math.max(1, t.points / widest * 100)}%">${parts.map(([id, n], i) => `<i title="${esc(s.driver(id).family)}, ${n}" style="flex:${n};background:${colour};opacity:${[1, .55, .3, .2][i] || .2}"></i>`).join('')}</span>`; }, sharers = t => [...(scored.get(t.id) || [])].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id, n]) => `<span>${esc(s.driver(id).code)}</span><b>${n}</b>`).join('');
  // Season leaders, five deep. Averages come from drivers with at least half the season's races.
  const every = s.table.map(d => ({d, x: s.stats[d.id] || {}, up: sum(s.done.map(r => { const y = s.results.get(d.id)?.get(r.round); return y?.position && y.grid ? Math.max(0, y.grid - y.position) : 0; })), ran: s.done.filter(r => s.results.get(d.id)?.get(r.round)).length})), fastest = id => s.done.filter(r => s.results.get(id)?.get(r.round)?.fastest_lap_rank === 1).length;
  const top = (label, get, {low = false, digits = 0, mark = ''} = {}) => { const v = every.filter(r => !low || r.ran * 2 >= s.done.length).map(r => [r.d.id, get(r)]).filter(r => finite(r[1]) && (low || r[1] > 0)).sort((x, y) => (low ? x[1] - y[1] : y[1] - x[1])).slice(0, 5); return [label, v.map(([id, n]) => [code(id), mark + fixed(n, digits), low ? v[0][1] / n : n / v[0][1], drawn(s.driver(id).colour)])]; };
  const records = [top('Wins', r => r.x.wins), top('Podiums', r => r.x.podiums), top('Poles', r => r.x.poles), top('Fastest laps', r => fastest(r.d.id)), top('Average finish', r => r.x.average_finish, {low: true, digits: 1}), top('Places gained', r => r.up, {mark: '+'})];
  const standing = () => (board === 'teams' && s.constructors.length
    ? table([{label: '', w: 22, cls: 'c'}, {label: 'Team', w: 104, cls: 'l'}, {label: '<span class="sr">Share</span>', w: 150, cls: 'l'}, {label: '<span class="sr">By driver</span>', w: 190, cls: 'l'}, {label: 'Gap', w: 48, cls: 'mu'}, {label: 'Points', w: 46, cls: 'b'}], s.constructors.slice(0, 11).map((t, i) => [t.position, s.teamCell(t.id), split(t), `<span class="split-of">${sharers(t)}</span>`, i ? signed(t.points - s.constructors[0].points, 0) : '', t.points]), {row: 28})
    : table([{label: '', w: 22, cls: 'c'}, {label: 'Driver', w: 122, cls: 'l'}, ...recent.map(r => ({...roundHead(r), w: 42})), {label: 'Wins', w: 40, cls: 'mu'}, {label: 'Gap', w: 48, cls: 'mu'}, {label: 'Points', w: 50, cls: 'b'}], rows.map((d, i) => [d.position, s.cell(d.id), ...recent.map(r => placeCell(finishText(s.results.get(d.id)?.get(r.round)))), d.wins, i ? signed(d.points - leaderRow.points, 0) : '', d.points]), {row: 28, attrs: rows.map(d => `data-go="${to('drivers', '', {driver: d.id})}"`)}));
  const html = `<div class="grid">${s.done.length ? card('Points', `<div class="race-of"><div><div id="race-of"></div><div class="strip-of"><div class="strip" style="--n:${s.rounds.length}">${strip}</div></div></div></div>`, {cls: 's9 full', right: `<div class="note"><span class="mu">${s.done.length} of ${s.rounds.length} rounds</span><span class="mu">${plural(new Set(rate.map(x => x.race_winner)).size, 'winner')}</span>${rate.length ? `<span class="mu">${Math.round(fromPole / rate.length * 100)}% won from pole</span>` : ''}<span id="many">${shownTable === 'drivers' ? manyControl(s.table.length) : ''}</span>${segmented('table', [['drivers', 'Drivers'], ['teams', 'Constructors']], shownTable)}</div>`}) : ''}
    ${leader ? card(champion ? 'Champion' : 'Leader', `<a class="leader" href="${to('drivers', '', {driver: leader.id})}">${photo(leader, 148)}<h3>${champion ? emoji('🏆', '') : ''}${esc(leader.family)}</h3><span class="who">${pill(leader.number, leader.colour)}<span class="mu">${esc(leader.teamName)}</span></span></a>${stats([['Points', String(leaderRow.points)], ['Lead', '+' + gap], ['Wins', String(own.wins ?? leaderRow.wins)], ['Podiums', String(own.podiums ?? '')], ['Poles', String(own.poles ?? '')], left ? ['Points available', String(left)] : ['Avg finish', fixed(own.average_finish, 1)]])}`, {cls: 's3 full champion'}) : ''}
    ${coming ? await nextWeekend(data, coming, href, undefined, preview) : ''}${nextCard ? card(next ? 'Next race' : 'Results to come', nextCard, {cls: 's5 full', right: link('Circuit', to('tracks', '', {round: shown.round}))}) : ''}
    ${last ? raceCard(s, last, {cls: `${nextCard || coming ? 's7' : 'wide'} full`, right: link('Race weekend', to('season', 'weekend', {round: last.round}))}) : ''}
    ${s.table.length ? card('Standings', `<div id="standing">${standing()}</div>`, {cls: 's7 full', right: `<div style="display:flex;gap:14px;align-items:center">${s.constructors.length ? segmented('standing', [['drivers', 'Drivers'], ['teams', 'Constructors']], board) : ''}${link('Standings', to('season', '', {}))}</div>`}) : ''}
    ${s.done.length ? card('Season leaders', leaders(records), {cls: 's5 full'}) : ''}</div>`;
  return {title: year === thisSeason() ? '' : String(year), heading: 'Season', right: `<button class="findbar" data-do="search">${icon('find')}Driver, race or lap<kbd>Ctrl K</kbd></button><a class="btn main float" href="${to('telemetry', '', {})}">Compare laps</a>`, html, mount(root) {
    void preview?.mount(root);
    const wins = $('.strip-of', root), late = wins && $$('a', wins)[Math.max(0, s.done.length - 1)]; if (wins && late) wins.scrollLeft = late.offsetLeft + late.offsetWidth - wins.clientWidth + 4;
    const labels = s.rounds.map(r => (innerWidth <= 800 ? roundCode(r) : '')), titles = s.rounds.map(r => place(r));
    const draw = () => {
      const box = $('#race-of', root); if (!box) return; const fresh = document.createElement('div'); fresh.id = 'race-of'; box.replaceWith(fresh);
      const teams = shownTable === 'teams', tables = new Map((teams ? s.standings.teams : s.standings.drivers).map(t => [t.round, new Map(t.table.map(x => [x.id, x.points]))])), ids = few(teams ? s.constructors : s.table).map(x => x.id);
      const team = id => (teams ? id : s.drivers[id]?.team);
      plot(fresh, teams ? 'Constructors’ points through the season' : 'Drivers’ points through the season', lines(ids.map((id, i) => { const d = teams ? s.team(id) : s.driver(id); return {name: teams ? d.name : d.family, tag: teams ? teamTag(d.name) : d.code, colour: d.colour, dash: ids.slice(0, i).some(o => team(o) === team(id)), values: s.rounds.map(r => tables.get(r.round)?.get(id) ?? null)}; }), labels, {height: roomFor(ids.length, 268), lo: 0, format: v => fixed(v, 0), titles, dots: false}));
    };
    root.addEventListener('choose', e => { if (e.detail.name === 'table') { shownTable = e.detail.value; press(e); $('#many', root).innerHTML = shownTable === 'drivers' ? manyControl(s.table.length) : ''; draw(); } if (e.detail.name === 'many') { setMany(e.detail.value); press(e); draw(); } if (e.detail.name === 'standing') { board = e.detail.value; press(e); $('#standing', root).innerHTML = standing(); } }); draw();
  }};
}
let shownTable = 'drivers', board = 'drivers';
