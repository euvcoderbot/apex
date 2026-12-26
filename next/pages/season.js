// Season: standings and results.
import {$, icon, card, segmented, picker, table, cell, heatStep, flag, photo, pill, place, date, drawn, esc, fixed, signed, finite, stats, MEDALS, emoji, trackFlag, roundCode, clock, teamHex, teamTag, tag, leaders, nothing, press} from '../core.js';
import {plot, lines, placeScale, manyControl, setMany, few, roomFor} from '../charts.js';
import {loadSeason, finishText, placeCell, sprintOf, pointsBy, finishGap} from '../season-model.js';
import {sprintQualifying} from '../form.js';

let what = 'points', list = 'race', by = 'round', subject = 'drivers', course = 'points';
export const render = async ctx => (ctx.view === 'results' ? results(ctx) : ctx.view === 'history' ? (await import('./seasons.js')).render(ctx) : standings(ctx));

function matrix(s, kind, to) {
  const rows = s.table;
  const value = (id, r) => {
    const x = s.results.get(id)?.get(r.round), sprint = sprintOf(r, id), q = r.qualifying?.find(y => y.driver === id);
    if (kind === 'grid') return x ? placeCell(x.grid ? String(x.grid) : 'PL') : ''; if (kind === 'qualifying') return q ? placeCell(String(q.position)) : '';
    if (!x && !sprint) return ''; if (kind === 'finish') return placeCell(finishText(x));
    const p = pointsBy(x, sprint), most = Math.max(...s.table.map(d => pointsBy(s.results.get(d.id)?.get(r.round), sprintOf(r, d.id)))), text = finishText(x);
    if (!p) return cell(/^\d+$/.test(text) ? '0' : text, 'n'); const step = heatStep(p, 0, most, true); return cell(p, p === most ? 'k' : 'h' + Math.max(1, step));
  };
  return table([{label: '', w: 24, cls: 'c'}, {label: 'Driver', w: 124, cls: 'l'}, ...s.heads, {label: 'Wins', w: 40, cls: 'mu'}, {label: 'Podiums', w: 56, cls: 'mu'}, {label: 'Gap', w: 46, cls: 'mu'}, {label: 'Points', w: 50, cls: 'b'}], rows.map((d, i) => [d.position, s.cell(d.id), ...s.done.map(r => value(d.id, r)), d.wins, s.done.filter(r => { const p = s.results.get(d.id)?.get(r.round)?.position; return p && p < 4; }).length, i ? signed(d.points - rows[0].points, 0) : '', d.points]), {row: 25, cls: 'matrix', attrs: rows.map(d => `data-go="${to('drivers', '', {driver: d.id})}"`)});
}
/** The same table for the teams. A place column shows both cars, best first, shaded by the better one. */
function teamMatrix(s, kind) {
  const cars = (id, r) => (r.race || []).filter(x => x.team === id), points = (id, r) => [...cars(id, r), ...(r.sprint || []).filter(x => x.team === id)].reduce((t, x) => t + x.points, 0), most = new Map(s.done.map(r => [r.round, Math.max(...s.constructors.map(t => points(t.id, r)))]));
  const value = (id, r) => {
    if (kind === 'points') { const p = points(id, r), m = most.get(r.round); return p ? cell(p, p === m ? 'k' : 'h' + Math.max(1, heatStep(p, 0, m, true))) : cell(0, 'n'); }
    const own = cars(id, r), places = (kind === 'finish' ? own.map(x => finishText(x)) : kind === 'grid' ? own.map(x => (x.grid ? String(x.grid) : 'PL')) : (r.qualifying || []).filter(q => q.team === id || own.some(x => x.driver === q.driver)).map(q => String(q.position))).sort((a, b) => (Number(a) || 99) - (Number(b) || 99));
    return places.length ? placeCell(places[0]).replace(/>[^<]*</, ` title="${places.join(' and ')}">${places.join(' · ')}<`) : '';
  };
  return table([{label: '', w: 24, cls: 'c'}, {label: 'Team', w: 124, cls: 'l'}, ...s.heads.map(h => ({...h, w: kind === 'points' ? 38 : 48})), {label: 'Wins', w: 40, cls: 'mu'}, {label: 'Podiums', w: 56, cls: 'mu'}, {label: 'Gap', w: 46, cls: 'mu'}, {label: 'Points', w: 50, cls: 'b'}], s.constructors.map((t, i) => [t.position, s.teamCell(t.id), ...s.done.map(r => value(t.id, r)), s.done.reduce((n, r) => n + cars(t.id, r).filter(x => x.position === 1).length, 0), s.done.reduce((n, r) => n + cars(t.id, r).filter(x => x.position && x.position < 4).length, 0), i ? signed(t.points - s.constructors[0].points, 0) : '', t.points]), {row: 30, cls: 'matrix' + (kind === 'points' ? '' : ' two')});
}
/** The season as it stood after a round. */
function asOf(s, round) {
  if (!s.done.some(r => r.round === round) || round === s.done.at(-1).round) return s;
  const n = s.done.findIndex(r => r.round === round) + 1, table = kind => s.standings[kind].filter(x => x.round <= round);
  return {...s, done: s.done.slice(0, n), heads: s.heads.slice(0, n), rounds: s.rounds.map(r => (r.round > round ? {...r, status: 'later'} : r)), table: table('drivers').at(-1)?.table || [], constructors: table('teams').at(-1)?.table || [], standings: {drivers: table('drivers'), teams: table('teams')}};
}
async function standings(ctx) {
  const {href, yearParam, year, params, go} = ctx, full = await loadSeason(ctx), s = asOf(full, Number(params.after)), to = (p, v, q) => href(p, v, {...yearParam, ...q});
  const teams = subject === 'teams' && s.constructors.length > 0, ranked = teams ? s.constructors : s.table, who = id => (teams ? {...s.team(id), family: s.team(id).name, code: teamTag(s.team(id).name)} : s.driver(id)), history = s.standings[teams ? 'teams' : 'drivers'];
  // The most one entrant can still score after a round: a win and a sprint win in each that remains, or for a team first and second in both.
  const extra = year >= 2019 && year <= 2024 ? 1 : 0, dash = year === 2021 ? [3, 5] : [8, 15], after = round => s.rounds.filter(r => r.round > round).reduce((t, r) => t + (teams ? 43 : 25) + extra + (r.sprint_weekend ? dash[teams ? 1 : 0] : 0), 0), left = after(s.done.at(-1)?.round ?? 0), draw = () => (teams ? teamMatrix(s, what) : matrix(s, what, to));
  // Everyone, for as long as the title was still possible: how many rounds that lasted, and the round it ended at.
  const race = ranked.map(d => { const out = history.findIndex(h => { const x = h.table.find(y => y.id === d.id); return h.table[0].points > (x?.points || 0) + after(h.round); }); return {d, x: who(d.id), n: out < 0 ? history.length : out + 1, out: out < 0 ? null : s.rounds.find(r => r.round === history[out].round)}; }).sort((x, y) => y.n - x.n || x.d.position - y.d.position), alive = race.filter(r => !r.out), won = alive.length === 1, last = won ? race.find(r => r.out)?.out : null, decided = Boolean(last);
  const contention = `<ol class="contention">${race.map(r => `<li>${tag(r.x.code, r.x.colour)}<span class="bar"><i style="left:0;width:${r.n / s.rounds.length * 100}%;background:${drawn(r.x.colour)};opacity:${r.out ? .4 : 1}"></i></span><span class="${r.out ? 'mu' : 'b'}"${r.out ? ` title="${esc(`Out of contention after ${place(r.out)}`)}"` : ''}>${r.out ? `Out, ${roundCode(r.out)}` : won ? `${emoji('🏆', '')}${last ? roundCode(last) : r.d.points}` : `${r.d.points} to ${r.d.points + left}`}</span></li>`).join('')}</ol>`;
  /** Once the title is settled: when, by how much, who led it for how long, and who held on longest. */
  const settled = () => {
    const led = history.map(h => ({round: h.round, id: h.table[0]?.id, by: (h.table[0]?.points || 0) - (h.table[1]?.points || 0)})), rounds = new Map(); for (const h of led) rounds.set(h.id, (rounds.get(h.id) || 0) + 1);
    const at = n => s.rounds.find(r => r.round === n), widest = led.reduce((x, y) => (y.by > x.by ? y : x)), low = led.filter(h => h.round < last.round && h.id === alive[0].d.id).reduce((x, y) => (!x || y.by < x.by ? y : x), null), changes = led.filter((h, i) => i && h.id !== led[i - 1].id).length, code = id => { const x = who(id); return tag(x.code, x.colour); }, top = Math.max(...rounds.values());
    return `<div class="settled">${stats([['Won at', esc(place(last)), s.rounds.at(-1).round - last.round ? `${s.rounds.at(-1).round - last.round} to go` : 'last round'], ['Won by', String(led.at(-1).by), 'points'], ['Largest lead', String(widest.by), roundCode(at(widest.round))], low && ['Smallest lead', String(low.by), roundCode(at(low.round))], ['Lead changes', String(changes)]])}
      <h3>Rounds led</h3>${leaders([['', [...rounds].sort((x, y) => y[1] - x[1]).map(([id, n]) => [code(id), String(n), n / top, drawn(who(id).colour)])]])}
      <h3>Last in contention</h3><ol class="contention">${race.filter(r => r.out).slice(0, 7).map(r => `<li>${tag(r.x.code, r.x.colour)}<span class="bar"><i style="left:0;width:${r.n / s.rounds.length * 100}%;background:${drawn(r.x.colour)}"></i></span><span class="mu" title="${esc(`Out of contention after ${place(r.out)}`)}">Out, ${roundCode(r.out)}</span></li>`).join('')}</ol></div>`;
  };
  const html = `<div class="grid">${card(teams ? 'Constructors' : 'Drivers', draw(), {right: segmented('what', [['points', 'Points'], ['qualifying', 'Qualifying'], ['grid', 'Grid'], ['finish', 'Finish']], what), id: 'drivers'})}
    ${card('<span id="course-title"></span>', '<div id="points"></div>', {cls: 's9 full', right: `<div class="tools">${segmented('course', [['points', 'Points'], ['position', 'Position'], ['gap', 'Gap to leader']], course)}${manyControl(ranked.length)}</div>`})}
    ${history.length ? card(decided ? 'How the title was won' : 'Title race', decided ? settled() : contention, {cls: 's3 full title-race', right: left ? `<span class="mu">${left} points left</span>` : ''}) : ''}</div>`;
  return {title: `Standings ${year}`, heading: 'Standings', bar: `${s.constructors.length ? segmented('subject', [['drivers', 'Drivers'], ['teams', 'Constructors']], teams ? 'teams' : 'drivers') : ''}${full.done.length ? picker('after', [...full.done].reverse().map(r => [r.round, `After ${place(r)}`, flag(r)]), s.done.at(-1).round, 'Standings after') : ''}`, html, mount(root) {
    root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'after') void go({after: Number(value) === full.done.at(-1).round ? '' : value}); if (name === 'subject') { subject = value; void go({}, {replace: true}); } if (name === 'what') { what = value; press(e); $('.matrix', root).closest('.scroll').outerHTML = draw(); } });
    const labels = history.map(h => roundCode(s.rounds.find(r => r.round === h.round) || {name: ''})), titles = history.map(h => s.rounds.find(r => r.round === h.round)?.name || '');
    const chart = () => {
      const old = $('#points', root), box = old.cloneNode(false); box.className = ''; old.replaceWith(box); $('#course-title', root).textContent = {points: 'Championship points', position: 'Championship position', gap: 'Points behind the leader'}[course];
      const ids = few(ranked).map(d => d.id), value = {points: x => x.points, position: x => x.position, gap: (x, h) => x.points - h.table[0].points}[course], height = roomFor(ids.length, decided ? 430 : Math.max(300, race.length * 18 + 4));
      const series = ids.map((id, i) => { const d = who(id); return {name: d.family, tag: d.code, colour: d.colour, dash: !teams && ids.slice(0, i).some(o => s.driver(o).team === d.team), values: history.map(h => { const x = h.table.find(y => y.id === id); return x ? value(x, h) ?? null : null; })}; }), last = Math.max(...series.flatMap(x => x.values).filter(finite));
      plot(box, $('#course-title', root).textContent + ' by round', lines(series, labels, {height, format: v => fixed(v, 0), titles, ...(course === 'position' ? placeScale(last) : course === 'gap' ? {hi: 0} : {lo: 0})}));
    };
    chart(); root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'course') course = value; else if (name === 'many') setMany(value); else return; press(e); chart(); });
  }};
}

// ---------- results
function sessionTable(s, r, kind, to) {
  if (kind === 'sprint-qualifying' && !r.sprintGrid?.length) return '<div class="wait"><p><b>Not published yet</b></p></div>';
  if (kind === 'qualifying' || kind === 'sprint-qualifying') {
    const rows = (kind === 'qualifying' ? r.qualifying : r.sprintGrid) || [], low = k => Math.min(...rows.map(x => x[k]).filter(finite)), q = Object.fromEntries(['q1', 'q2', 'q3'].map(k => [k, low(k)])), pole = rows[0] && (rows[0].q3 || rows[0].q2 || rows[0].q1);
    return rows.length ? table([{label: '', w: 24, cls: 'c'}, {label: 'Driver', w: 120, cls: 'l'}, ...['Q1', 'Q2', 'Q3'].map(l => ({label: l, w: 76, cls: 'c'})), {label: 'Gap', w: 56}], rows.map(x => { const last = x.q3 || x.q2 || x.q1; return [x.position, s.cell(x.driver), ...['q1', 'q2', 'q3'].map(k => (finite(x[k]) ? cell(clock(x[k]), x[k] === q[k] ? 'p' : 'h' + heatStep(x[k], q[k], q[k] * 1.025)) : '')), finite(last) && x.position > 1 ? signed(last - pole) : '']; }), {row: 26, attrs: rows.map(x => `data-go="${to('drivers', '', {driver: x.driver})}"`)}) : '';
  }
  const rows = kind === 'sprint' ? r.sprint : r.race;
  return rows?.length ? table([{label: '', w: 34, cls: 'c'}, {label: 'Driver', w: 124, cls: 'l'}, {label: 'Grid', w: 38}, {label: 'Gained', w: 48}, {label: 'Laps', w: 40, cls: 'mu'}, {label: 'Time', w: 92}, {label: 'Points', w: 46, cls: 'b'}], rows.map(x => { const text = finishText(x), gained = x.grid && x.position ? x.grid - x.position : 0; return [text, s.cell(x.driver), x.grid || 'Pit', gained ? `<span class="${gained > 0 ? 'up' : 'down'}">${signed(gained, 0)}</span>` : '', x.laps, /^\d+$/.test(text) ? esc(finishGap(rows, x)) : `<span class="mu">${esc({DNF: 'Did not finish', DNS: 'Did not start', DSQ: 'Disqualified', WD: 'Withdrew'}[text] || x.status)}</span>`, x.points || '']; }), {row: 26, attrs: rows.map(x => `data-go="${to('drivers', '', {driver: x.driver})}"`)}) : '';
}
async function results(ctx) {
  if (await ctx.data.notBegun(ctx.year)) return (await import('./preseason.js')).calendar(ctx);
  const {data, params, href, yearParam, year, go} = ctx, s = await loadSeason(ctx), to = (p, v, q) => href(p, v, {...yearParam, ...q});
  const calendar = () => import('./preseason.js').then(m => m.calendarParts(ctx)); if (params.show === 'calendar') by = 'calendar'; const r = s.done.find(x => x.round === Number(params.round)) || s.done.at(-1); if (!r) return {title: 'Results', html: '<section class="card"><div class="wait"><p><b>No results yet</b></p></div></section>'};
  const kinds = [...(r.sprint?.length ? [['sprint-qualifying', 'Sprint qualifying'], ['sprint', 'Sprint']] : []), ['qualifying', 'Qualifying'], ['race', 'Race']]; if (!kinds.some(k => k[0] === list)) list = 'race';
  const code = id => (id ? tag(s.driver(id).code, s.driver(id).colour) : ''), at = (x, n) => x.race.find(y => y.position === n)?.driver, w = new Map(s.winners.map(x => [x.round, x])), wins = s.winners.filter(x => x.race_winner), cards = s.cards || {}, names = ids => ({html: (ids || []).map(id => tag(s.driver(id).code, s.driver(id).colour)).join(' ')}), dnf = Object.values(cards.retirements?.by_team || {}).reduce((a, b) => a + b, 0);
  const podium = [1, 2, 3].map(n => r.race.find(x => x.position === n)).filter(Boolean).map((x, i) => { const d = s.driver(x.driver), colour = teamHex(year, x.team); return `<div><span class="medal">${photo({...d, colour}, 92)}<span aria-hidden="true">${MEDALS[i]}</span></span><div style="min-width:0"><strong>${esc(d.family)}</strong><div class="who">${pill(d.number, colour)}<span class="mu">${esc(s.team(x.team).name)}</span></div><b>${esc(x.gap || '')}</b></div></div>`; }).join('');
  const rounds = () => {
    if (by === 'driver' || by === 'team') {
      const rows = by === 'driver' ? s.table.map(d => ({id: d.id, cell: s.cell(d.id), stat: s.stats[d.id] || {}, own: x => x.driver === d.id})) : s.constructors.map(t => ({id: t.id, cell: s.teamCell(t.id), own: x => x.team === t.id}));
      const count = (row, f) => s.done.reduce((n, q) => n + (q.race || []).filter(x => row.own(x) && f(x)).length, 0), poles = row => s.done.filter(q => q.qualifying?.[0] && row.own(q.qualifying[0])).length, sprints = row => s.done.filter(q => q.sprint?.[0] && row.own(q.sprint[0])).length;
      const cols = [['Wins', x => x.position === 1], ['P2', x => x.position === 2], ['P3', x => x.position === 3], ['Points finishes', x => x.points > 0], ['Fastest laps', x => x.fastest_lap_rank === 1], ['DNFs', x => /^[RWD]/.test(x.position_text)]].map(([l, f]) => [l, row => count(row, f)]); cols.splice(3, 0, ['Poles', poles], ['Sprint wins', sprints]);
      return table([{label: by === 'driver' ? 'Driver' : 'Team', w: 130, cls: 'l'}, ...cols.map(([l]) => ({label: l, w: 66, cls: 'c'}))], ((v, max) => rows.map((row, i) => [row.cell, ...v[i].map((n, j) => { const good = cols[j][0] !== 'DNFs'; return n ? cell(n, good ? (n === max[j] ? 'k' : 'h' + Math.max(1, heatStep(n, 0, max[j], true))) : 'r') : cell(0, 'n'); })]))(rows.map(row => cols.map(([, f]) => f(row))), cols.map((_, j) => Math.max(...rows.map(row => cols[j][1](row))))), {row: 26, cls: 'wrap'});
    }
    return table([{label: '', w: 28, cls: 'mu'}, {label: 'Round', w: 126, cls: 'l'}, {label: 'Date', w: 62, cls: 'mu'}, {label: emoji('🥇', 'Winner'), w: 78, cls: 'l'}, {label: emoji('🥈', 'P2'), w: 78, cls: 'l'}, {label: emoji('🥉', 'P3'), w: 78, cls: 'l'}, {label: 'Pole', w: 50, cls: 'l'}, {label: 'Fastest lap', w: 74, cls: 'l'}, {label: 'Sprint', w: 52, cls: 'l'}, {label: 'Margin', w: 60}], s.rounds.map(x => [x.round, `<span class="who">${flag(x)}<b>${esc(place(x))}</b></span>`, date(x.date), ...(x.race?.length ? [code(at(x, 1)), code(at(x, 2)), code(at(x, 3)), code(x.qualifying?.[0]?.driver), code(x.race.find(y => y.fastest_lap_rank === 1)?.driver), code(x.sprint?.[0]?.driver), fixed(w.get(x.round)?.margin)] : Array(7).fill(''))]), {row: 26, selected: [s.rounds.indexOf(r)], attrs: s.rounds.map(x => (x.race?.length ? `data-go="${to('season', 'results', {round: x.round})}"` : ''))});
  };
  const html = `<div class="grid">${card(`${flag(r, 20)}${esc(place(r))} ${trackFlag('chequered')}`, `<div class="podium">${podium}</div>`, {cls: 's7', right: `<div class="note"><a class="link" href="${to('laps', '', {round: r.round, session: 'Race'})}">Laps</a><a class="link" href="${to('telemetry', '', {round: r.round, session: 'Race'})}">Telemetry</a></div>`})}
    ${card('Records', stats([['Largest margin', fixed(cards.largest_margin?.value) + ' s', names(cards.largest_margin?.ids)], ['Closest margin', fixed(cards.closest_margin?.value) + ' s', names(cards.closest_margin?.ids)], cards.comeback && ['Most places gained', '+' + cards.comeback.gain, names([cards.comeback.driver])], ['Won from pole', Math.round(wins.filter(x => x.race_winner === x.pole).length / wins.length * 100) + '%', `${wins.filter(x => x.race_winner === x.pole).length} of ${wins.length}`], ['Winners', String(new Set(wins.map(x => x.race_winner)).size), new Set(wins.map(x => x.race_team)).size + ' teams'], ['DNFs', String(dnf)]], 'three'), {cls: 's5'})}
    ${card('All rounds', `<div id="rounds-table">${by === 'calendar' ? '' : rounds()}</div>`, {id: 'all-rounds', cls: 's7 full', right: segmented('by', [['round', 'By round'], ['calendar', 'Calendar'], ['driver', 'By driver'], ['team', 'By team']], by)})}
    ${card(esc(place(r)), `<div id="one">${sessionTable(s, r, list, to)}</div>`, {id: 'one-race', cls: 's5 full', right: segmented('list', kinds, list)})}<div class="full" id="changes"></div></div>`;
  return {title: `${place(r)} results`, heading: `${flag(r, 30)}${esc(place(r))}`, round: r.round, html, mount(root) {
    // The calendar is as wide as the page: it has every weekend's times and last year's pole and winner beside this year's.
    const all = async () => { const wide = by === 'calendar', p = wide && await calendar().catch(() => null); if (!root.isConnected || wide !== (by === 'calendar')) return; $('#all-rounds', root).classList.toggle('s7', !wide); $('#one-race', root).hidden = wide; $('#rounds-table', root).innerHTML = wide ? p?.table || nothing('The calendar did not load') : rounds(); $('#changes', root).innerHTML = p?.below || ''; };
    if (by === 'calendar') void all();
    // A round pressed on the calendar opens its results.
    $('#all-rounds', root).addEventListener('click', e => { if (by === 'calendar' && e.target.closest('[data-go]')) by = 'round'; }, true);
    if (r.sprint?.length && !r.sprintGrid) void sprintQualifying(data, year, r).then(rows => { r.sprintGrid = rows.map(x => ({...x, driver: Object.keys(s.drivers).find(id => s.drivers[id].code === x.code) || x.code})); if (list === 'sprint-qualifying' && root.isConnected) $('#one', root).innerHTML = sessionTable(s, r, list, to); });
    root.addEventListener('choose', e => { const {name, value} = e.detail; if (name === 'list') { list = value; press(e); $('#one', root).innerHTML = sessionTable(s, r, list, to); } if (name === 'by') { by = value; press(e); if (params.show) history.replaceState({}, '', to('season', 'results', {round: params.round})); void all(); } });
  }};
}
