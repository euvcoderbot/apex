// Live. Where the timing service answers this is the running session (next/live/screen.js, loaded only then). Everywhere else it is what a visitor can use
// between sessions and during one: when the next is, and the newest results with the way to their laps.
import {findPC, compute, knownPC} from '../compute.js';
import {card, clock, dateTime, driverCell, esc, flag, nothing, place, table, thisSeason, trackFlag} from '../core.js';
import {loadSeason, finishGap} from '../season-model.js';
import {nextWeekend} from './preseason.js';

/** The session on track now, by the calendar's times: {round, session}, or null. */
const running = (s, now = Date.now()) => { for (const round of s?.rounds || []) { const session = round.sessions?.find(x => Date.parse(x.start) <= now && now < Date.parse(x.end)); if (session) return {round, session}; } return null; };
/** The newest round with results: its race and its qualifying, and a way into every session's laps. */
function latest(s, year, href) {
  const r = s?.rounds.findLast(x => x.race?.length || x.qualifying?.length); if (!r) return ''; const to = (page, session) => href(page, '', {year, round: r.round, session}), name = id => { const d = s.driver(id); return driverCell(d.number, d.colour, d.family); };
  const list = (title, session, rows, value) => (rows.length ? card(`${flag(r, 20)}${esc(place(r))}, ${title}`, table([{label: '', w: 24, cls: 'mu'}, {label: 'Driver', w: 130, cls: 'l'}, {label: session === 'Race' ? 'Gap' : 'Time', w: 80}], rows.slice(0, 10).map(x => [x.position ?? '', name(x.driver), value(x)]), {row: 27, min: 240, sort: false}), {cls: 's6 full', right: `<div class="note"><a class="link" href="${to('telemetry', session)}">Telemetry</a><a class="link" href="${to('laps', session)}">Laps</a></div>`}) : '');
  return list('race', 'Race', r.race || [], x => esc(finishGap(r.race, x) || x.gap || '')) + list('qualifying', 'Qualifying', r.qualifying || [], x => clock(x.q3 || x.q2 || x.q1));
}
async function between(ctx) {
  const {data, href} = ctx, year = thisSeason(), [s, coming] = await Promise.all([loadSeason({...ctx, year}).catch(() => null), data.comingUp(year).catch(() => null)]), on = running(coming?.season || s) || running(s), mine = knownPC(), starting = compute.state === 'starting';
  const weekend = coming ? await nextWeekend(data, coming, href, '') : '';
  // On the PC with the service: one press starts it, and the page goes on by itself when it answers.
  const start = mine ? `<section class="card">${nothing(starting ? 'Starting' : 'Live timing is not running on this PC', starting ? 'Approve the browser’s prompt if one appears.' : 'It starts by itself on session days. For a replay, start it here.', starting ? '' : '<a class="btn main" href="apex-local://start" data-native data-do="pc-start">Start live timing</a>')}</section>` : '';
  const now = on ? card('', `<div class="on-now">${trackFlag('green')}<h3>${esc(on.session.name)}</h3><span class="who">${flag(on.round, 22)}${esc(place(on.round))}</span><span class="mu">Until ${dateTime(on.session.end).split(', ').at(-1)}. Its laps are here after the session.</span></div>`) : '';
  let look = 0; const stop = () => { clearInterval(look); look = 0; };
  return {title: 'Live', heading: 'Live', noCredits: true, html: `<div class="grid">${now}${weekend}${start}${latest(s, year, href)}</div>`,
    mount() { if (mine) look = setInterval(() => void findPC().then(at => { if (at && look) { stop(); window.dispatchEvent(new CustomEvent('apex-compute-state', {detail: 'local'})); } }), 4000); }, leave: stop};
}
export async function render(ctx) {
  await window.apexComputeReady;
  const origin = window.APEX_LOCAL_MODE ? '' : knownPC() ? await findPC() : null;
  return origin === null ? between(ctx) : (await import('../live/screen.js')).render(ctx, origin);
}
