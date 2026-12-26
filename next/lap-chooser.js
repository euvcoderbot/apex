// Choosing the laps to compare: every driver with his quick laps, and all of a driver's laps with what each was.
import {$, esc, pill, tyre, icon, lapTime, signed, finite, FACE} from './core.js';
import {compoundNames, pushLaps, rules} from './sessions.js';
import {lapRoles} from './lap-roles.js';
import {LAPS} from './traces.js';
import {openDialog, closeDialog} from './app.js';

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** The driver's laps in groups: the parts of qualifying, else the stints. A lap without a stint belongs to the one around it. */
function groupsOf(d) {
  const list = [...d.laps].sort((a, b) => a.lap - b.lap), stint = list.map(l => l.stint ?? null);
  if (list.some(l => /^S?Q[1-3]$/.test(l.phase || ''))) {
    // The feed names the part on timed laps only: an out-lap belongs to the part it leads into, a last slow lap to the one before.
    const phase = list.map(l => l.phase || ''); for (let i = phase.length - 2; i >= 0; i--) phase[i] ||= list[i].out_lap || !phase[i - 1] ? phase[i + 1] : phase[i - 1]; for (let i = 1; i < phase.length; i++) phase[i] ||= phase[i - 1];
    return [...new Set(phase)].sort().map(p => ({id: p, label: p, laps: list.filter((_, i) => phase[i] === p), part: true}));
  }
  for (let i = 1; i < stint.length; i++) stint[i] ??= stint[i - 1]; for (let i = stint.length - 2; i >= 0; i--) stint[i] ??= stint[i + 1];
  return [...new Set(stint)].map((s, i) => ({id: String(s ?? 1), label: `Stint ${i + 1}`, laps: list.filter((_, q) => stint[q] === s), part: false}));
}
const usable = l => finite(l.time) || l.in_lap || l.out_lap, shownTime = l => (finite(l.display_time) ? l.display_time : l.time);
/** The laps worth comparing in one group: every attempt in qualifying, the best of each stint in a race, a stint's three quickest in practice. */
function quickLaps(d, group, roles, race) {
  if (group.part) return group.laps.filter(l => finite(l.time) && ['push', 'abort', 'deleted'].includes(roles.get(l.lap)?.kind));
  const timed = (race ? group.laps.filter(rules.timed) : group.laps.filter(l => pushLaps(d).includes(l))).sort((a, b) => a.time - b.time).slice(0, race ? 1 : 3);
  return timed.sort((a, b) => a.lap - b.lap);
}
/**
 * Fills root with the chooser: every driver with his quick laps, each one press away, and all the others behind the arrow at the end of his row.
 * done(picked) runs when Compare is pressed. other: {key, groups: a promise of [[heading, [[key, name], …]], …], load(key), label(key), more()} lets laps come
 * from other sessions at the same circuit, the weekend's own first and the other years' (more) once they are asked for; a picked lap's `at` is its session's key, '' for the page's own.
 */
export function lapChooser(root, session, current, done, other = null) {
  let picked = current.map(x => ({driver: x.driver, lap: x.lap, at: x.at || ''})), at = '', groups = [], more = other?.more, waiting = '', problem = ''; const open = new Set(), held = new Map([['', session]]);
  const on = (d, l) => picked.some(p => p.driver === d && p.lap === l), full = () => picked.length >= LAPS, off = (d, l) => (!usable(l) || (full() && !on(d, l)) ? ' disabled' : '');
  const said = l => { const state = String(l.track_status || ''); return state.includes('4') || l.neutralised === 'SC' ? 'SC' : /[67]/.test(state) || l.neutralised === 'VSC' ? 'VSC' : ''; };
  const detail = (l, role) => esc([`Lap ${l.lap}`, role?.reason, ...['s1', 's2', 's3'].map((k, i) => (finite(l[k]) ? `S${i + 1} ${l[k].toFixed(3)}` : '')), finite(l.speed_st) ? `Trap ${Math.round(l.speed_st)} km/h` : '', finite(l.tyre_life) ? `Tyres ${count(l.tyre_life, 'lap')} old` : ''].filter(Boolean).join('\n'));
  const tone = (d, l, role) => (role?.kind === 'deleted' ? ' is-deleted' : role?.kind === 'abort' ? ' is-abort' : l === d.fastest ? (l.time === session.record ? ' is-record' : ' is-best') : '');
  /** One lap: its time on its tyre, and under it the lap number with the tyre's age, or with what the lap was where all of them are shown. */
  const lapButton = (d, l, role, all) => { const time = all ? shownTime(l) : l.time, old = finite(l.tyre_life) ? 'age ' + l.tyre_life : ''; return `<button class="quick-lap${tone(d, l, role)}${all && role?.kind === 'push' ? ' is-push' : ''}" data-lap="${d.code}.${l.lap}" aria-pressed="${on(d, l)}" title="${detail(l, role)}"${off(d, l)}>${tyre(l.compound, null, 20)}<b>${finite(time) ? (all && l.display_time_estimated ? '~' : '') + lapTime(time) : 'No time'}</b><small>L${l.lap}<span>${[all ? role?.label : old, said(l)].filter(Boolean).join(', ') || (all ? old : '')}</span></small></button>`; };
  const row = (d, i, parts, race, across, most) => {
    const own = groupsOf(d), roles = lapRoles(d.laps, session.session), wide = open.has(d.code), gap = d.fastest && d.fastest.time !== session.record ? signed(d.fastest.time - session.record) : '';
    const main = g => { const list = quickLaps(d, g, roles, race); return [...list, ...g.laps.filter(l => on(d, l) && !list.includes(l))].sort((a, b) => a.lap - b.lap); };
    // Opened, a driver's row holds every lap in the same places, a line for each run.
    const laps = (list, all) => list.map(l => lapButton(d, l, roles.get(l.lap), all)).join(''), line = (name, list) => `<div class="run"><span class="run-name">${name}</span><span class="run-laps">${laps(list, true)}</span></div>`;
    const cells = parts.length ? parts.map(p => { const g = own.find(x => x.id === p), stints = g ? [...new Set(g.laps.map(l => l.stint))] : []; return `<div class="part" style="--most:${most(p)}"><span class="part-name mu">${p}</span>${!g ? '' : wide ? stints.map((s, n) => line(`Run ${n + 1}`, g.laps.filter(l => l.stint === s))).join('') : laps(main(g), false)}</div>`; }).join('')
      : `<div class="part whole">${wide ? own.map(g => line(g.label, g.laps)).join('') : own.map(g => ({g, list: main(g)})).filter(x => x.list.length).map(({g, list}) => `<span class="stint">${laps(list, false)}${race ? `<span class="mu">${count(g.laps.length, 'lap')}</span>` : ''}</span>`).join('')}</div>`;
    return `<div class="pick-row${picked.some(p => p.driver === d) ? ' has' : ''}${wide ? ' wide' : ''}" style="--across:${across}"><button class="who-best" data-lap="${d.code}.${d.fastest?.lap ?? ''}" data-best aria-pressed="${Boolean(d.fastest) && on(d, d.fastest)}" title="${d.fastest ? 'Fastest lap' : ''}"${d.fastest ? off(d, d.fastest) : ' disabled'}><span class="mu">${d.position ?? i + 1}</span>${pill(d.number, d.colour)}<b>${esc(d.family)}</b><span class="own">${d.fastest ? `<b>${lapTime(d.fastest.time)}</b><small>${gap || 'Fastest'}</small>` : '<small>No time</small>'}</span></button>${cells}<button class="more" data-open="${d.code}" aria-expanded="${wide}" aria-label="All ${d.laps.length} laps of ${esc(d.family)}" title="All laps">${count(d.laps.length, 'lap')}${icon('down', 13)}</button></div>`;
  };
  const sources = () => (groups.length ? `<label class="select flat"><span class="sr">Session</span><select data-source>${FACE}${groups.map(([title, list]) => `<optgroup label="${esc(title)}">${list.map(([key, name]) => `<option value="${esc(key)}"${key === (at || other.key) ? ' selected' : ''}>${esc(title === 'This weekend' ? name : `${title} ${name}`)}</option>`).join('')}</optgroup>`).join('')}${more ? '<option value="+">Earlier years</option>' : ''}</select>${icon('down', 14)}</label>` : '');
  const top2 = () => session.drivers.filter(d => d.fastest).sort((a, b) => a.fastest.time - b.fastest.time).slice(0, 2);
  const draw = () => {
    const kinds = Object.entries(compoundNames(session)).filter(([, v]) => v), race = /^(race|sprint)$/i.test(session.session || ''), elsewhere = picked.some(p => p.at) || at, list = session.drivers.filter(d => d.laps.length);
    const parts = [...new Set(list.flatMap(d => d.laps.map(l => l.phase || '')).filter(p => /^S?Q[1-3]$/.test(p)))].sort(), kept = $('.pick-rows', root)?.scrollTop || 0;
    // Each part of qualifying is as wide as its busiest driver needs.
    const most = p => Math.max(1, ...list.map(d => { const g = groupsOf(d).find(x => x.id === p); return g ? quickLaps(d, g, lapRoles(d.laps, session.session), race).length : 0; })), across = parts.length ? parts.map(p => `minmax(0,${most(p)}fr)`).join(' ') : 'minmax(0,1fr)', everyone = list.length > 0 && list.every(d => open.has(d.code));
    const quickest = top2();
    root.innerHTML = `<div class="lap-bar"><h2>Choose laps</h2>${sources()}<span class="mu" role="status">${waiting ? 'Loading' : problem ? esc(problem) : picked.length ? `${picked.length} of ${LAPS}` : `Up to ${LAPS}`}</span><span class="picked">${picked.map((p, i) => `<button class="live-head" data-unpick="${i}" aria-label="Remove ${esc(p.driver.code)} lap ${p.lap.lap}">${pill(p.driver.number, p.driver.colour)}<b>${esc(p.driver.code)}</b><span class="mu">${elsewhere ? esc(p.at ? other.label(p.at) : other?.label(other.key) || '') + ', ' : ''}${finite(p.lap.time) ? lapTime(p.lap.time) : 'L' + p.lap.lap}</span>${icon('close', 10)}</button>`).join('')}</span><span class="grow"></span>${quickest.length > 1 ? '<button class="btn" data-top>Fastest two</button>' : ''}<button class="btn" data-every aria-pressed="${everyone}">All laps</button>${picked.length ? '<button class="btn" data-clear>Clear</button>' : ''}<button class="btn main" data-apply${picked.length ? '' : ' disabled'}>Compare</button></div>
      <div class="pick-rows">${list.length ? `<div class="pick-row pick-head" style="--across:${across}"><span class="mu"><span>Driver</span><span>Fastest lap</span></span>${parts.map(p => `<span>${p}</span>`).join('')}${parts.length ? '' : '<span>Laps</span>'}<span></span></div>` : ''}${list.map((d, i) => row(d, i, parts, race, across, most)).join('')}${kinds.length ? `<div class="kinds">${kinds.map(([k, v]) => `<span>${tyre(k, null, 17)}${k[0] + k.slice(1).toLowerCase()} ${esc(v)}</span>`).join('')}</div>` : ''}</div>`;
    $('.pick-rows', root).scrollTop = kept;
  };
  draw(); other?.groups.then(g => { if (g.length && root.isConnected) { groups = g; draw(); } }).catch(() => {});
  root.onchange = async event => {
    if (!event.target.matches('[data-source]')) return;
    if (event.target.value === '+') { const ask = more; more = null; waiting = '+'; draw(); groups = [...groups, ...await ask().catch(() => [])]; if (waiting !== '+' || !root.isConnected) return; waiting = ''; if (groups.length < 2) problem = 'No earlier years'; draw(); $('[data-source]', root)?.focus({preventScroll: true}); try { $('[data-source]', root)?.showPicker?.(); } catch { /* The browser opens it on the next press. */ } return; }
    const key = event.target.value === other.key ? '' : event.target.value, mine = waiting = event.target.value; problem = ''; draw();
    if (!held.has(key)) { const made = await other.load(key).catch(() => null); if (made) held.set(key, made); }
    if (waiting !== mine) return; waiting = ''; if (!held.has(key)) problem = 'This session did not load'; else { at = key; session = held.get(key); open.clear();
      // Laps picked before this session was loaded here point at its own drivers from now on.
      picked = picked.map(p => { if (p.at !== at) return p; const d = session.drivers.find(x => x.code === p.driver.code), l = d?.laps.find(x => x.lap === p.lap.lap); return l ? {driver: d, lap: l, at} : p; }); }
    draw(); $('[data-source]', root)?.focus({preventScroll: true});
  };
  root.onclick = event => {
    const b = event.target.closest('button'); if (!b || !root.contains(b)) return; const {lap, unpick} = b.dataset;
    if (b.dataset.open) { if (!open.delete(b.dataset.open)) open.add(b.dataset.open); }
    else if (unpick) picked = picked.filter((_, i) => i !== Number(unpick));
    else if (lap) { const [code, n] = lap.split('.'), d = session.drivers.find(x => x.code === code), l = d.laps.find(x => x.lap === Number(n)); if (on(d, l)) picked = picked.filter(p => p.lap !== l || p.driver !== d); else if (!full()) picked = [...picked, {driver: d, lap: l, at}]; }
    else if ('every' in b.dataset) { const codes = session.drivers.filter(d => d.laps.length).map(d => d.code), all = codes.every(c => open.has(c)); open.clear(); if (!all) codes.forEach(c => open.add(c)); }
    else if ('clear' in b.dataset) picked = [];
    else if ('top' in b.dataset) { done(top2().map(d => ({driver: d, lap: d.fastest, at}))); return; }
    else if ('apply' in b.dataset) { done(picked); return; } else return;
    const again = b.dataset, from = b.classList[0]; draw(); const key = Object.keys(again).find(k => again[k]); if (key) $(`.${from}[data-${key}="${CSS.escape(again[key])}"]`, root)?.focus({preventScroll: true});
  };
}
export const chooseLaps = (session, current, done, other) => openDialog('', {wide: true, mount: root => { root.innerHTML = '<div></div>'; lapChooser(root.firstElementChild, session, current, picked => { closeDialog(); done(picked); }, other); }});
