// Live. Where the timing service answers this is the running session (next/live/screen.js, loaded only then). Everywhere else it is what a visitor can use
// between sessions and during one: when the next is.
import {findPC, compute, knownPC} from '../compute.js';
import {card, dateTime, esc, flag, nothing, place, thisSeason, trackFlag} from '../core.js';
import {nextWeekend, weekendPreview} from './preseason.js';
import {lastRace} from './last-race.js';

/** The session on track now, by the calendar's times: {round, session}, or null. */
const running = (s, now = Date.now()) => { for (const round of s?.rounds || []) { const session = round.sessions?.find(x => Date.parse(x.start) <= now && now < Date.parse(x.end)); if (session) return {round, session}; } return null; };
async function between(ctx) {
  const {data, href} = ctx, year = thisSeason(), [s, coming] = await Promise.all([data.season(year).catch(() => null), data.comingUp(year).catch(() => null)]), on = running(coming?.season || s) || running(s), mine = knownPC(), starting = compute.state === 'starting';
  const preview = coming && weekendPreview(data, coming.year, coming.round, true);
  const weekend = coming ? await nextWeekend(data, coming, href, '', preview) : '';
  // On the PC with the service: one press starts it, and the page goes on by itself when it answers.
  const start = mine ? `<section class="card start-live">${nothing(starting ? 'Starting' : 'Live timing is not running on this PC', starting ? 'Approve the browser’s prompt if one appears.' : 'It starts by itself on session days. For a replay, start it here.', starting ? '' : '<a class="btn main" href="apex-local://start" data-native data-do="pc-start">Start live timing</a>')}</section>` : '';
  const now = on ? card('', `<div class="on-now">${trackFlag('green')}<h3>${esc(on.session.name)}</h3><span class="who">${flag(on.round, 22)}${esc(place(on.round))}</span><span class="mu">Until ${dateTime(on.session.end).split(', ').at(-1)}. Its laps are here after the session.</span></div>`) : '';
  // Between weekends the last race can be watched again, lap by lap; before a season's first race that is the one that ended the season before.
  const raced = s?.rounds.some(r => r.status === 'done'), again = on ? null : lastRace(ctx, raced ? year : year - 1, raced ? s : await data.season(year - 1).catch(() => null));
  let look = 0; const stop = () => { clearInterval(look); look = 0; };
  return {title: 'Live', heading: 'Live', noCredits: true, html: `<div class="grid">${now}${weekend}${start}${again?.html || ''}</div>`,
    mount(root) { void preview?.mount(root); void again?.mount(root); if (mine) look = setInterval(() => void findPC().then(at => { if (at && look) { stop(); window.dispatchEvent(new CustomEvent('apex-compute-state', {detail: 'local'})); } }), 4000); }, leave() { stop(); again?.leave(); }};
}
export async function render(ctx) {
  await window.apexComputeReady;
  const origin = window.APEX_LOCAL_MODE ? '' : knownPC() ? await findPC() : null;
  return origin === null ? between(ctx) : (await import('../live/screen.js')).render(ctx, origin);
}
