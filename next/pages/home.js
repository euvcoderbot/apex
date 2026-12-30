// Home: what is next, what just happened, and how the season stands.
import {$, $$, icon, card, esc, table, stats, flag, pill, stand, tag, place, date, dateTime, drawn, sum, leaders, emoji, roundCode, teamHex, fixed, finite, thisSeason, plural} from '../core.js';
import {loadSeason, winner} from '../season-model.js';
import {raceCard} from '../race-card.js';
import {nextWeekend, weekendPreview} from './preseason.js';

const SKY = code => (code >= 95 ? '⛈️' : code >= 71 && code <= 77 ? '🌨️' : code >= 51 ? '🌧️' : code >= 45 ? '🌫️' : code >= 3 ? '☁️' : code >= 1 ? '⛅' : '☀️');
export async function render(ctx) {
  const {data, year, href, yearParam} = ctx, s = await loadSeason(ctx);
  const now = Date.now(), next = s.rounds.find(r => r.status !== 'done' && Date.parse(r.start || r.date) > now - 3 * 3600e3), waiting = next ? null : s.rounds.find(r => r.status !== 'done'), last = s.done.at(-1), to = (page, view, params) => href(page, view, {...yearParam, ...params});
  const link = (text, url) => `<a class="link" href="${url}">${text}</a>`, leaderRow = s.table[0], leader = leaderRow && s.driver(leaderRow.id);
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
  const strip = s.rounds.map(r => { const x = winner(r), d = x && s.driver(x.driver); return `<a href="${x ? to('season', 'weekend', {round: r.round}) : to('tracks', '', {round: r.round})}" class="${r === next ? 'next' : ''}" title="${esc(r.name)}">${flag(r, 22)}<span>${roundCode(r)}</span>${d ? tag(d.code, teamHex(year, x.team)) : r === next ? '<em>Next</em>' : `<time>${date(r.date).replace(' ', '<br>')}</time>`}</a>`; }).join('');
  // Season leaders, nine deep where all the lists stand in one row, else five. Averages come from drivers with at least half the season's races.
  const every = s.table.map(d => ({d, x: s.stats[d.id] || {}, up: sum(s.done.map(r => { const y = s.results.get(d.id)?.get(r.round); return y?.position && y.grid ? Math.max(0, y.grid - y.position) : 0; })), ran: s.done.filter(r => s.results.get(d.id)?.get(r.round)).length})), fastest = id => s.done.filter(r => s.results.get(id)?.get(r.round)?.fastest_lap_rank === 1).length;
  const top = (label, get, {low = false, digits = 0, mark = ''} = {}) => { const v = every.filter(r => !low || r.ran * 2 >= s.done.length).map(r => [r.d.id, get(r)]).filter(r => finite(r[1]) && (low || r[1] > 0)).sort((x, y) => (low ? x[1] - y[1] : y[1] - x[1])).slice(0, 9); return [label, v.map(([id, n]) => [code(id), mark + fixed(n, digits), low ? v[0][1] / n : n / v[0][1], drawn(s.driver(id).colour)])]; };
  const records = [top('Wins', r => r.x.wins), top('Podiums', r => r.x.podiums), top('Poles', r => r.x.poles), top('Fastest laps', r => fastest(r.d.id)), top('Average finish', r => r.x.average_finish, {low: true, digits: 1}), top('Places gained', r => r.up, {mark: '+'})];
  const html = `<div class="grid">${last ? raceCard(s, last, {cls: `${leader ? 's8' : ''} full`, to, right: link('Race weekend', to('season', 'weekend', {round: last.round}))}) : ''}
    ${leader ? card(champion ? 'Champion' : 'Leader', `<a href="${to('drivers', '', {driver: leader.id})}">${stand(leader, {cls: 'tall', nth: champion ? emoji('🏆', '') : '', lines: [`${pill(leader.number, leader.colour)} ${esc(leader.teamName)}`]})}</a>${stats([['Points', String(leaderRow.points)], ['Lead', '+' + gap], ['Wins', String(own.wins ?? leaderRow.wins)], ['Podiums', String(own.podiums ?? '')], ['Poles', String(own.poles ?? '')], left ? ['Points available', String(left)] : ['Avg finish', fixed(own.average_finish, 1)]])}`, {cls: 's4 full champion', right: link('Standings', to('season', '', {}))}) : ''}
    ${s.done.length ? card('Winners', `<div class="strip-of"><div class="strip" style="--n:${s.rounds.length}">${strip}</div></div>`, {right: `<div class="note"><span class="mu">${s.done.length} of ${s.rounds.length} rounds</span><span class="mu">${plural(new Set(rate.map(x => x.race_winner)).size, 'winner')}</span>${rate.length ? `<span class="mu">${Math.round(fromPole / rate.length * 100)}% won from pole</span>` : ''}</div>`}) : ''}
    ${coming ? await nextWeekend(data, coming, href, undefined, preview) : ''}${nextCard ? card(next ? 'Next race' : 'Results to come', nextCard, {cls: 's5 full', right: link('Circuit', to('tracks', '', {round: shown.round}))}) : ''}
    ${s.done.length ? card('Season leaders', `<div class="season-leaders">${leaders(records)}</div>`, {cls: `${nextCard || coming ? 's7' : ''} full`, right: link('All drivers', to('drivers', 'all', {}))}) : ''}</div>`;
  return {title: year === thisSeason() ? '' : String(year), heading: 'Season', right: `<button class="findbar" data-do="search">${icon('find')}Driver, race or lap<kbd>Ctrl K</kbd></button><a class="btn main float" href="${to('telemetry', '', {})}">Compare laps</a>`, html, mount(root) {
    void preview?.mount(root);
    const wins = $('.strip-of', root), late = wins && $$('a', wins)[Math.max(0, s.done.length - 1)]; if (wins && late) wins.scrollLeft = late.offsetLeft + late.offsetWidth - wins.clientWidth + 4;
  }};
}
