// Choosing what to watch: the live session, or any session of a season, and the F1 TV sign-in that some of them need.
import {card, esc, flag, place, icon, date, sum} from '../core.js';
import {SHORT, ordered} from '../sessions.js';

const day = v => Date.parse(String(v || '').slice(0, 10)) / 864e5;
/** The calendar with each session's recording. A recording belongs to the round within a few days of it; tests and anything else follow. */
export function seasonRows(events, replays) {
  const used = new Set(), rounds = events.filter(e => Date.parse(e.date) < Date.now() + 3 * 864e5).map(e => {
    const names = ordered(e), dates = names.map(n => day(e.session_dates?.[n] || e.date)), here = replays.filter(r => !used.has(r) && names.includes(r.session) && Math.abs(day(r.date) - dates[names.indexOf(r.session)]) <= 1.5); here.forEach(r => used.add(r));
    return {event: e, when: day(e.date), sessions: names.map(n => [n, here.find(x => x.session === n)])};
  });
  const rest = new Map(); for (const r of replays) if (!used.has(r)) rest.set(r.event, [...(rest.get(r.event) || []), r]);
  return [...rounds, ...[...rest].map(([name, list]) => ({event: {name}, when: day(list[0].date), sessions: [...list].reverse().map(r => [r.session, r])}))].sort((a, b) => b.when - a.when);
}
const until = v => new Date(v * 1000).toLocaleString('en-GB', {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
function account({auth, signin, keep, failed}, ui) {
  if (auth.available) return `<div class="connect"><div><h2>F1 TV</h2><p class="mu">Signed in${keep.on && !keep.error ? '' : auth.expires_at ? ` until ${until(auth.expires_at)}` : ''}</p></div><button class="btn" data-live="signout">Sign out</button></div>`;
  const error = ui.signinError || keep.error || signin.error;
  return `<div class="connect"><div><h2>F1 TV</h2><p class="mu">${failed && auth.available === undefined ? 'Timing service not answering' : /expired/.test(auth.reason || '') ? 'Sign-in expired' : 'Not signed in'}</p></div>${signin.waiting ? '' : '<button class="btn main" data-live="signin">Sign in</button><button class="btn" data-live="signin-page">Use F1’s own page</button>'}</div>
    ${error ? `<p role="alert" class="down" style="margin-top:12px">${esc(error)}</p>` : ''}
    ${signin.waiting ? `<ol class="steps" role="status"><li><b>1</b><span>Install FastF1 Companion, once. The page that opened offers it.</span></li><li><b>2</b><span>Sign in to F1 on that page.</span></li><li><b>3</b><span>This page updates itself.</span></li></ol><div class="connect" style="margin-top:12px"><a class="btn" href="${esc(signin.url || '')}" target="_blank" rel="noopener" data-native>Open the page again</a><button class="btn" data-live="signin-cancel">Cancel</button></div>` : ''}`;
}
export function chooser({s, ui, events, year, years}) {
  const own = s.replays.filter(r => Number(r.year) === year), rows = seasonRows(events, own), playing = s.source?.running && s.source.kind === 'replay' ? s.source.path : '', have = sum(rows.map(r => r.sessions.filter(x => x[1]).length)), of = sum(rows.map(r => r.sessions.length));
  const needs = s.archive === 'sign-in-required' && !s.auth.available, button = ([name, r]) => (r ? `<button data-replay="${esc(r.path)}"${r.path === playing ? ' aria-pressed="true"' : ''} aria-label="Replay ${esc(r.event)}, ${esc(name)}${r.saved || r.recorded ? ', saved on this PC' : ''}"${r.saved || r.recorded ? ' class="kept"' : ''}>${icon('play', 11)}${esc(SHORT[name] || name)}</button>` : `<span class="off" title="${needs ? 'Needs an F1 TV sign-in' : 'Not available to replay'}">${esc(SHORT[name] || name)}</span>`);
  const note = s.archive === 'loading' ? 'Loading F1’s archive' : s.archive === 'unavailable' ? 'F1’s archive did not answer. Trying again.' : needs ? 'Sign in to F1 TV to play the rest.' : '', now = s.recording?.current, at = now || s.recording?.next;
  return `<div class="grid">${ui.problem ? card('', `<p role="alert"><b>Could not open the session.</b> ${esc(ui.problem)}</p>`) : ''}
    ${card('', `<div class="connect"><div><h2>${now ? 'On now' : 'Next session'}</h2><p class="mu">${at ? `${esc(at.event)}, ${esc(at.session)}${now ? '' : `, ${until(at.start)}`}` : s.failed && !s.recording ? 'Timing service not answering' : 'Not announced'}</p></div>${now ? '<button class="btn main" data-live="start">Watch live</button>' : ''}</div>`, {cls: 's5 full'})}${card('', account(s, ui), {cls: 's7 full'})}
    ${card('Replays', `${note ? `<p class="mu" role="status">${note}</p>` : ''}<ol class="replays">${rows.map(r => `<li data-key="${esc(r.event.name)}"><span class="who">${flag(r.event, 22)}<b>${esc(place(r.event))}</b></span><time class="mu">${date(r.when * 864e5)}</time><div class="lap-chips">${r.sessions.map(button).join('')}</div></li>`).join('') || '<li class="mu">No sessions yet</li>'}</ol>`, {right: `<div class="note"><span class="mu">${have} of ${of} sessions</span>${years.length > 1 ? `<label class="select flat"><span class="sr">Season</span><select data-live="year">${years.map(y => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select>${icon('down', 14)}</label>` : `<b>${year}</b>`}</div>`})}</div>`;
}
