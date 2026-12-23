// Choosing the laps to compare: drivers on the left, and for each one every run and lap with what the lap was.
import {$, $$, esc, photo, pill, tyre, icon, lapTime, signed, finite} from './core.js';
import {compoundNames, rules} from './sessions.js';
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
const usable = l => finite(l.time) || l.in_lap || l.out_lap;
/**
 * Fills root with the chooser. done(picked) runs when Compare is pressed. other: {key, groups: a promise of [[heading, [[key, name], …]], …],
 * load(key), label(key)} lets laps come from other sessions at the same circuit; a picked lap's `at` is its session's key, '' for the page's own.
 */
export function lapChooser(root, session, current, done, other = null) {
  let picked = current.map(x => ({driver: x.driver, lap: x.lap, at: x.at || ''})), listed = [...new Set(picked.filter(p => !p.at).map(p => p.driver))], at = '', groups = [], waiting = '', problem = ''; const open = new Map(), held = new Map([['', {session, listed}]]);
  const on = (d, l) => picked.some(p => p.driver === d && p.lap === l), full = () => picked.length >= LAPS;
  const tile = (d, l, role, runs, group) => {
    const time = finite(l.display_time) ? l.display_time : l.time, run = runs.indexOf(l.stint) + 1, nth = group.laps.filter(x => x.stint === l.stint).indexOf(l) + 1, state = String(l.track_status || ''), caution = state.includes('4') || l.neutralised === 'SC' ? 'SC' : /[67]/.test(state) || l.neutralised === 'VSC' ? 'VSC' : '';
    const detail = [role?.reason, ...['s1', 's2', 's3'].map((k, i) => (finite(l[k]) ? `S${i + 1} ${l[k].toFixed(3)}` : '')), finite(l.speed_st) ? `Trap ${Math.round(l.speed_st)} km/h` : '', finite(l.tyre_life) ? `Tyres ${count(l.tyre_life, 'lap')} old` : ''].filter(Boolean).join('\n');
    return `<button class="lap-tile ${role ? 'is-' + role.kind : ''}${l === d.fastest ? ' is-best' : ''}" data-lap="${d.code}.${l.lap}" aria-pressed="${on(d, l)}" title="${esc(detail)}"${!usable(l) || (full() && !on(d, l)) ? ' disabled' : ''}><span class="role">${role ? role.label : 'L' + l.lap}</span><span class="where">${group.part ? `Run ${run}, lap ${nth}` : finite(l.tyre_life) ? `Tyres ${count(l.tyre_life, 'lap')}` : ''}</span><span class="n">${[role ? 'L' + l.lap : '', caution].filter(Boolean).join(' ')}</span><b>${finite(time) ? (l.display_time_estimated ? '~' : '') + lapTime(time) : 'No time'}</b>${tyre(l.compound, null, 18)}</button>`;
  };
  const card = d => {
    const groups = groupsOf(d), mine = picked.filter(p => p.driver === d).map(p => p.lap), want = open.get(d.code) ?? groups.find(g => g.laps.some(l => mine.includes(l)))?.id ?? groups.find(g => g.laps.includes(d.fastest))?.id, group = groups.find(g => g.id === want) || groups[0], roles = lapRoles(d.laps, session.session);
    if (!group) return '';
    const runs = [...new Set(group.laps.map(l => l.stint))];
    return `<section class="lap-row"><header>${photo({name: d.name, number: d.number, colour: d.colour}, 38)}<div><b>${esc(d.name)}</b><div class="mu">${d.code}, ${count(d.timed.length, 'timed lap')}</div></div>${d.fastest ? `<button class="btn best" data-lap="${d.code}.${d.fastest.lap}" data-best aria-pressed="${on(d, d.fastest)}"${full() && !on(d, d.fastest) ? ' disabled' : ''}>Fastest <b>${lapTime(d.fastest.time)}</b></button>` : ''}<button class="round-btn" data-remove="${d.code}" aria-label="Remove ${esc(d.family)}">${icon('close', 13)}</button></header>
      <div class="runs" role="group" aria-label="Runs of ${esc(d.family)}">${groups.map(g => { const quick = Math.min(...g.laps.filter(rules.timed).map(l => l.time)), chosen = g.laps.filter(l => mine.includes(l)).length; return `<button data-group="${esc(g.id)}" data-of="${d.code}" aria-pressed="${g === group}"><b>${g.label}</b>${chosen ? `<i class="count">${chosen}</i>` : ''}<span class="mu">${finite(quick) ? lapTime(quick) : ''}</span><span class="mu">${g.part ? count(new Set(g.laps.map(l => l.stint)).size, 'run') : count(g.laps.length, 'lap')}</span>${[...new Set(g.laps.map(l => l.compound))].map(c => tyre(c, null, 17)).join('')}</button>`; }).join('')}</div>
      <div class="lap-tiles">${group.laps.map(l => tile(d, l, roles.get(l.lap), runs, group)).join('')}</div></section>`;
  };
  const sources = () => (groups.length ? `<label class="select flat"><span class="sr">Session</span><select data-source>${groups.map(([title, list]) => `<optgroup label="${esc(title)}">${list.map(([key, name]) => `<option value="${esc(key)}"${key === (at || other.key) ? ' selected' : ''}>${esc(title === 'This weekend' ? name : `${title} ${name}`)}</option>`).join('')}</optgroup>`).join('')}</select>${icon('down', 14)}</label>` : '');
  const draw = () => {
    const names = compoundNames(session), record = session.record, all = [...held].flatMap(([key, h]) => (key === at ? listed : h.listed));
    const kept = $$('.lap-picker>div', root).map(x => x.scrollTop), kinds = Object.entries(names).filter(([, v]) => v), quick = all.filter(d => d.fastest);
    root.innerHTML = `<div class="lap-bar"><h2>Choose laps</h2>${sources()}<span class="mu" role="status">${waiting ? 'Loading' : problem ? esc(problem) : picked.length ? `${picked.length} of ${LAPS}` : `Up to ${LAPS}`}</span>${picked.some(p => p.at) || at ? `<span class="picked">${picked.map((p, i) => `<button class="live-head" data-unpick="${i}" aria-label="Remove ${esc(p.driver.code)} lap ${p.lap.lap}">${pill(p.driver.number, p.driver.colour)}<b>${esc(p.driver.code)}</b><span class="mu">${esc(p.at ? other.label(p.at) : other?.label(other.key) || '')}, L${p.lap.lap}</span>${icon('close', 10)}</button>`).join('')}</span>` : ''}<span class="grow"></span>${picked.length ? '<button class="btn" data-clear>Clear</button>' : ''}<button class="btn" data-quick${quick.length ? '' : ' disabled'}>Compare fastest</button><button class="btn main" data-apply${picked.length ? '' : ' disabled'}>Compare</button></div>
      <div class="lap-picker${listed.length ? '' : ' empty'}"><div class="list">${session.drivers.filter(d => d.laps.length).map((d, i) => `<button data-add="${d.code}" aria-pressed="${listed.includes(d)}"><span class="mu">${d.position ?? i + 1}</span>${pill(d.number, d.colour)}<b><span class="long">${esc(d.family)}</span><span class="short">${d.code}</span></b><span class="mu">${d.fastest ? (d.fastest.time === record ? lapTime(record) : signed(d.fastest.time - record)) : ''}</span></button>`).join('')}${kinds.length ? `<div class="kinds">${kinds.map(([k, v]) => `<span>${tyre(k, null, 17)}${k[0] + k.slice(1).toLowerCase()} ${esc(v)}</span>`).join('')}</div>` : ''}</div>
      ${listed.length ? `<div>${listed.map(card).join('')}</div>` : ''}</div>`;
    $$('.lap-picker>div', root).forEach((x, i) => { x.scrollTop = kept[i] || 0; });
  };
  draw(); other?.groups.then(g => { if (g.length && root.isConnected) { groups = g; draw(); } }).catch(() => {});
  root.onchange = async event => {
    if (!event.target.matches('[data-source]')) return; const key = event.target.value === other.key ? '' : event.target.value, mine = waiting = event.target.value; held.get(at).listed = listed; problem = ''; draw();
    if (!held.has(key)) { const made = await other.load(key).catch(() => null); if (made) held.set(key, {session: made, listed: [...new Set(current.filter(x => x.at === key).map(x => made.drivers.find(d => d.code === x.driver.code)).filter(Boolean))]}); }
    if (waiting !== mine) return; waiting = ''; if (!held.has(key)) problem = 'This session did not load'; else { at = key; ({session, listed} = held.get(key)); open.clear();
      // Laps picked before this session was loaded here point at its own drivers from now on.
      picked = picked.map(p => { if (p.at !== at) return p; const d = session.drivers.find(x => x.code === p.driver.code), l = d?.laps.find(x => x.lap === p.lap.lap); return l ? {driver: d, lap: l, at} : p; }); }
    draw(); $('[data-source]', root)?.focus({preventScroll: true});
  };
  root.onclick = event => {
    const b = event.target.closest('button'); if (!b || !root.contains(b)) return; const {add, remove, lap, group, of, unpick} = b.dataset, find = code => session.drivers.find(d => d.code === code);
    if (add || remove) { const d = find(add || remove); if (listed.includes(d)) { listed = listed.filter(x => x !== d); picked = picked.filter(p => p.driver !== d); } else listed = [...listed, d]; }
    else if (unpick) picked = picked.filter((_, i) => i !== Number(unpick));
    else if (group) open.set(of, group);
    else if (lap) { const [code, n] = lap.split('.'), d = find(code), l = d.laps.find(x => x.lap === Number(n)); if (on(d, l)) picked = picked.filter(p => p.lap !== l || p.driver !== d); else if (!full()) picked = [...picked, {driver: d, lap: l, at}]; if ('best' in b.dataset) open.delete(code); }
    else if ('clear' in b.dataset) picked = [];
    else if ('quick' in b.dataset) picked = [...held].flatMap(([key, h]) => (key === at ? listed : h.listed).filter(d => d.fastest).map(d => ({driver: d, lap: d.fastest, at: key}))).slice(0, LAPS);
    else if ('apply' in b.dataset) { done(picked); return; } else return;
    const again = b.dataset; draw(); const key = Object.keys(again).find(k => again[k]); if (key) $(`[data-${key}="${CSS.escape(again[key])}"]`, root)?.focus({preventScroll: true});
  };
}
export const chooseLaps = (session, current, done, other) => openDialog('', {wide: true, mount: root => { root.innerHTML = '<div></div>'; lapChooser(root.firstElementChild, session, current, picked => { closeDialog(); done(picked); }, other); }});
