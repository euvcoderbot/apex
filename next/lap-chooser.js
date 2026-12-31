// Choosing the laps to compare: every driver in order of his fastest lap, and beside them all the laps of one, run by run on its tyre.
import {$, $$, dropdown, faceOf, esc, pill, pillColours, tyre, icon, lapTime, signed, finite} from './core.js';
import {matched} from './matching.js';
import {rules} from './sessions.js';
import {lapRoles} from './lap-roles.js';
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
const usable = l => finite(l.time) || l.in_lap || l.out_lap, SLOW = ['in', 'out', 'inOut', 'warm', 'prep', 'cool', 'flag', 'red', 'slow'], NAMES = {slow: 'Slow', out: 'Out', in: 'In', inOut: 'In/out', warm: 'Warm-up', prep: 'Prep', cool: 'Cooldown', flag: 'Flag', red: 'Red flag'};
/** One part's laps by run: from one out-lap to the next, or a race's stint as it is. */
const runsOf = (laps, race) => laps.reduce((runs, l) => { if (!runs.length || (!race && l.out_lap)) runs.push([]); runs.at(-1).push(l); return runs; }, []);
/**
 * Fills root with the chooser. The drivers stand in order of their fastest laps, each with its tyre, time and gap; the tick beside one adds that lap, and pressing his name shows all of his
 * laps: a row for each run, from the out-lap to the in-lap. Any of them can be added, as many as wanted; those chosen stand above in their teams' colours, where a press takes one away.
 * done(picked) runs when Compare is pressed. other: {key, groups: a promise of [[heading, [[key, name], …]], …], load(key), label(key), more()} lets laps come from other
 * sessions at the same circuit, the weekend's own first and the other years' (more) once they are asked for; a picked lap's `at` is its session's key, '' for the page's own.
 */
export function lapChooser(root, session, current, done, other = null) {
  const phone = matchMedia('(max-width:900px)'), inOrder = () => session.drivers.filter(d => d.laps.length).sort((a, b) => (a.fastest?.time ?? Infinity) - (b.fastest?.time ?? Infinity));
  let picked = current.map(x => ({driver: x.driver, lap: x.lap, at: x.at || ''})), at = '', groups = [], more = other?.more, waiting = '', problem = '', preset = '', message = ''; const held = new Map([['', session]]), prepared = new WeakMap();
  const first = () => picked.find(p => p.at === at)?.driver.code || (phone.matches ? '' : inOrder()[0]?.code || ''); let see = first();
  const on = (d, l) => picked.some(p => p.driver === d && p.lap === l), said = l => { const state = String(l.track_status || ''); return state.includes('4') || l.neutralised === 'SC' ? 'SC' : /[67]/.test(state) || l.neutralised === 'VSC' ? 'VSC' : ''; }, eligible = l => rules.timed(l) && !said(l);
  const isRace = () => /^(race|sprint)$/i.test(session.session || ''), mine = () => [...new Set(picked.filter(p => p.at === at).map(p => p.driver))], teamColour = d => { const [fill, ink] = pillColours(d.colour); return `--fill:${fill};--fill-ink:${ink}`; };
  /** An out-lap from the garage counts the wait there: its time says nothing, and only the title has it. */
  const timeOf = l => { const time = finite(l.time) ? l.time : l.display_time; return !finite(time) || (l.out_lap && time > 1.9 * (session.record || Infinity)) ? '' : (!finite(l.time) && l.display_time_estimated ? '~' : '') + lapTime(time); };
  const detail = (d, l, role) => [`${d.family}, lap ${l.lap}`, l.deleted ? 'Time deleted by the stewards' : role?.label, finite(l.time) ? lapTime(l.time) : finite(l.display_time) ? `${l.display_time_estimated ? '~' : ''}${lapTime(l.display_time)}` : 'No time', ...['s1', 's2', 's3'].map((k, i) => (finite(l[k]) ? `S${i + 1} ${l[k].toFixed(3)}` : '')), finite(l.speed_st) ? `Trap ${Math.round(l.speed_st)} km/h` : '', [l.compound && l.compound[0] + l.compound.slice(1).toLowerCase(), finite(l.tyre_life) ? `${count(l.tyre_life, 'lap')} old` : ''].filter(Boolean).join(', '), said(l)].filter(Boolean).join('\n');
  const cell = (d, l, role, small) => {
    // The roles name a deleted or a slow lap in qualifying alone; in practice both are told here.
    const kind = l.deleted && finite(l.time) && !SLOW.includes(role?.kind) ? 'deleted' : !role && !isRace() && finite(l.time) && d.fastest && l.time > 1.07 * d.fastest.time ? 'slow' : role?.kind, slow = SLOW.includes(kind), time = timeOf(l), tone = kind === 'deleted' ? ' is-deleted' : slow || kind === 'abort' ? ' is-slow' : l === d.fastest ? (l.time === session.record ? ' is-record' : ' is-best') : '', note = said(l) || (slow ? NAMES[kind] : {abort: 'Aborted', deleted: 'Deleted'}[kind] || '');
    const right = note || (small || !finite(l.time) || !finite(session.record) || l.time - session.record < .0005 ? '' : signed(l.time - session.record)), sectors = !small && !slow && ['s1', 's2', 's3'].some(k => finite(l[k])) ? `<small>${['s1', 's2', 's3'].map((k, i) => `<span${finite(l[k]) && Math.abs(l[k] - session.sectors?.[i]) < .0005 ? ' class="quickest"' : ''}>${finite(l[k]) ? l[k].toFixed(3) : '–'}</span>`).join('')}</small>` : '';
    return `<button class="lap-cell${tone}${slow ? ' short' : ''}" data-lap="${d.code}.${l.lap}" aria-pressed="${on(d, l)}" title="${esc(detail(d, l, role))}" aria-label="${esc(detail(d, l, role).replaceAll('\n', ', '))}"${usable(l) ? '' : ' disabled'}><span><span>L${l.lap}</span><span>${esc(right)}</span></span><b>${time || (l.out_lap ? 'Garage' : 'No time')}</b>${sectors}</button>`;
  };
  /** All of one driver's laps, prepared once: only what is chosen changes while this session is open. */
  const panel = d => {
    const race = isRace(); if (!prepared.has(d)) prepared.set(d, {roles: lapRoles(d.laps, session.session), groups: groupsOf(d)}); const {roles, groups: parts} = prepared.get(d);
    const run = laps => { const tyred = laps.find(l => l.compound && l.compound !== 'UNKNOWN') || laps[0], life = laps.find(l => finite(l.tyre_life)), before = life ? life.tyre_life - 1 - laps.indexOf(life) : null, name = tyred.compound ? tyred.compound[0] + tyred.compound.slice(1).toLowerCase() : 'Tyre not known', small = race || laps.length > 9;
      return `<div class="run${small ? ' small' : ''}"><div class="on-tyre">${tyre(tyred.compound, null, 28)}<span><b>${esc(name)}</b><span class="mu">${[before === null ? '' : before > 0 ? `${count(before, 'lap')} old` : 'New', race ? count(laps.length, 'lap') : ''].filter(Boolean).join(', ')}</span></span></div><div class="run-laps">${laps.map(l => cell(d, l, roles.get(l.lap), small)).join('')}</div></div>`; };
    return `<section class="his-laps" style="${teamColour(d)}" aria-label="Laps of ${esc(d.name)}"><header>${pill(d.number, d.colour)}<h3>${esc(d.name)}</h3><span class="mu">${count(d.laps.length, 'lap')}</span><b>${d.fastest ? lapTime(d.fastest.time) : ''}</b></header>${parts.map(g => `${g.part ? `<h4>${g.label}</h4>` : ''}${runsOf(g.laps, race).map(run).join('')}`).join('')}</section>`;
  };
  /** Laps of another session, to set beside those already chosen. The page's own session is chosen in the bar over it, so this is no second place for that: it comes with the first lap, and says what it adds. */
  const sources = () => { const lists = groups.map(([title, list]) => [title, at ? list : list.filter(([key]) => key !== other.key)]).filter(([, list]) => list.length); return (picked.length || at) && (lists.length || more) && groups.length ? (all => dropdown('Add laps from another session', 'data-source', `${at ? '' : '<option value="" hidden selected>Add from another session</option>'}${all.map(([title, list]) => `<optgroup label="${esc(title)}">${list.map(([key, name]) => `<option value="${esc(key)}"${at && key === at ? ' selected' : ''}>${esc(title === 'This weekend' ? name : `${title} ${name}`)}</option>`).join('')}</optgroup>`).join('')}${more ? '<option value="+">Earlier years</option>' : ''}`, faceOf((x => (x ? `${x[0] === 'This weekend' ? '' : x[0] + ' '}${x[1].find(([key]) => key === at)[1]}` : 'Add from another session'))(at && all.find(([, list]) => list.some(([key]) => key === at)))), {cls: 'flat'}))(lists) : ''; };
  const draw = () => {
    const list = inOrder(), here = picked.filter(p => p.at === at), away = picked.length - here.length, drivers = mine(), open = list.find(d => d.code === see), quickest = here.length > 1 && !away && here.length === drivers.length && here.every(p => p.lap === p.driver.fastest), qualifying = /qualifying|shootout/i.test(session.session);
    const tools = [['top', 'Top three', list.filter(d => d.fastest).length > 2], ['mates', 'Add teammates', drivers.length && drivers.some(d => list.some(m => m !== d && m.team === d.team && m.fastest && !drivers.includes(m)))], ['fastest', 'Fastest laps', drivers.length && !(here.length === drivers.length && here.every(p => p.lap === p.driver.fastest))], ...(qualifying ? [['phase', 'Same phase', drivers.length > 1]] : []), ['tyres', 'Same compound', drivers.length > 1], ['time', 'Closest in time', drivers.length > 1], ...(isRace() ? [['pace', 'Median pace', drivers.length > 1]] : [])];
    root.innerHTML = `<div class="lap-bar"><h2>Choose laps</h2><span class="mu" role="status">${waiting ? 'Loading' : problem ? esc(problem) : picked.length ? `${count(picked.length, 'lap')}` : ''}</span><span class="grow"></span>${sources()}<button class="btn" data-clear${picked.length ? '' : ' disabled'}>Clear</button><button class="btn main" data-apply${picked.length ? '' : ' disabled'}>${quickest ? 'Compare fastest laps' : picked.length === 1 ? 'Show lap' : 'Compare laps'}</button></div>
      <div class="picked">${picked.map((p, i) => `<button data-unpick="${i}" style="${teamColour(p.driver)}" aria-label="Remove ${esc(p.driver.family)} lap ${p.lap.lap}">${tyre(p.lap.compound, null, 17)}<b>${esc(p.driver.family)}</b><span>${p.at !== at || p.at ? `${esc(other?.label(p.at || other.key) || '')} ` : ''}${finite(p.lap.time) ? lapTime(p.lap.time) : 'L' + p.lap.lap}</span>${icon('close', 10)}</button>`).join('') || '<span class="mu">No laps chosen</span>'}</div>
      <div class="match-tools"><div class="match-actions" role="group" aria-label="Choose for me">${tools.map(([k, label, can]) => `<button class="btn" aria-pressed="${preset === k}" data-match="${k}"${can ? '' : ' disabled'}>${label}</button>`).join('')}</div><span class="mu" aria-live="polite">${esc(message)}</span></div>
      <div class="by-pace" style="--rows:${list.length}">${list.map((d, i) => { const added = Boolean(d.fastest) && on(d, d.fastest), shown = d === open; return `<div class="pace-row${shown ? ' on' : ''}"><button data-see="${d.code}" aria-expanded="${shown}" title="${esc(d.name)}"><span class="mu">${d.fastest ? i + 1 : ''}</span>${pill(d.number, d.colour)}<b>${esc(d.family)}</b>${d.fastest ? tyre(d.fastest.compound, null, 17) || '<span></span>' : '<span></span>'}<b${d.fastest && d.fastest.time === session.record ? ' class="quickest"' : ''}>${d.fastest ? lapTime(d.fastest.time) : 'No time'}</b><span class="mu">${d.fastest && d.fastest.time !== session.record ? signed(d.fastest.time - session.record) : ''}</span></button><button class="tick" data-add="${d.code}" aria-pressed="${added}" aria-label="${added ? 'Remove' : 'Add'} ${esc(d.family)}, fastest lap"${d.fastest ? '' : ' disabled'}><i>${icon(added ? 'check' : 'plus', 12)}</i></button></div>${shown ? panel(d) : ''}`; }).join('')}</div>`;
  };
  /** Draws again with what was pressed still under the pointer and in focus. */
  const again = b => {
    const key = ['lap', 'see', 'add', 'match', 'unpick'].find(k => k in b.dataset), find = () => key && $(`[data-${key}="${CSS.escape(b.dataset[key])}"]`, root), was = b.getBoundingClientRect().top, side = $('.match-actions', root)?.scrollLeft || 0; draw(); if ($('.match-actions', root)) $('.match-actions', root).scrollLeft = side;
    const now = find(), stay = now && !now.disabled ? now : $('[data-apply]:not(:disabled)', root); stay?.focus({preventScroll: true}); if (!now || key === 'unpick') return;
    const moved = now.getBoundingClientRect().top - was; if (Math.abs(moved) < 1) return; let box = root; while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; (box || document.scrollingElement).scrollBy({top: moved, behavior: 'instant'});
  };
  draw(); other?.groups.then(g => { if (g.length && root.isConnected) { groups = g; draw(); } }).catch(() => {});
  root.onchange = async event => {
    if (!event.target.matches('[data-source]')) return; message = preset = '';
    if (event.target.value === '+') { const ask = more; more = null; waiting = '+'; draw(); groups = [...groups, ...await ask().catch(() => [])]; if (waiting !== '+' || !root.isConnected) return; waiting = ''; if (groups.length < 2) problem = 'No earlier years'; draw(); $('.select:has([data-source]) .face', root)?.click(); return; }
    const key = event.target.value === other.key ? '' : event.target.value, asked = waiting = event.target.value; problem = ''; draw();
    if (!held.has(key)) { const made = await other.load(key).catch(() => null); if (made) held.set(key, made); }
    if (waiting !== asked) return; waiting = ''; if (!held.has(key)) problem = 'This session did not load'; else {
      at = key; session = held.get(key); if (session.session.startsWith('Day ')) message = 'Testing · unknown fuel and engine modes';
      // Laps picked before this session was loaded here point at its own drivers from now on.
      picked = picked.map(p => { if (p.at !== at) return p; const d = session.drivers.find(x => x.code === p.driver.code), l = d?.laps.find(x => x.lap === p.lap.lap); return l ? {driver: d, lap: l, at} : p; }); see = session.drivers.some(d => d.code === see && d.laps.length) ? see : first();
    }
    draw(); $('.select:has([data-source]) .face', root)?.focus({preventScroll: true});
  };
  // Up and down go from driver to driver, each opening as he is reached.
  root.onkeydown = event => { const row = event.target.closest('[data-see]'); if (!row || !['ArrowDown', 'ArrowUp'].includes(event.key)) return; event.preventDefault(); const all = $$('[data-see]', root), to = all[all.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)]; if (!to) return; see = to.dataset.see; draw(); const now = $(`[data-see="${CSS.escape(see)}"]`, root); now.focus({preventScroll: true}); now.scrollIntoView({block: 'nearest'}); };
  root.onclick = event => {
    const b = event.target.closest('button'); if (!b || !root.contains(b)) return; const {lap, unpick, add, match} = b.dataset, fastest = d => ({driver: d, lap: d.fastest, at}), flip = (d, l) => { picked = on(d, l) ? picked.filter(p => p.lap !== l || p.driver !== d) : [...picked, {driver: d, lap: l, at}]; }, by = code => session.drivers.find(d => d.code === code), away = () => picked.filter(p => p.at !== at);
    if ('apply' in b.dataset) { done(picked); return; } if (!['lap', 'unpick', 'add', 'match', 'see', 'clear'].some(k => k in b.dataset)) return; if (!('see' in b.dataset)) preset = message = '';
    if ('see' in b.dataset) see = see === b.dataset.see && phone.matches ? '' : b.dataset.see;
    else if (unpick) picked = picked.filter((_, i) => i !== Number(unpick));
    else if (lap) { const [code, n] = lap.split('.'), d = by(code); flip(d, d.laps.find(x => x.lap === Number(n))); }
    else if (add) { const d = by(add); flip(d, d.fastest); if (!phone.matches && on(d, d.fastest)) see = add; }
    else if ('clear' in b.dataset) picked = [];
    else if (match === 'top') { picked = [...away(), ...inOrder().slice(0, 3).map(fastest)]; preset = match; }
    else if (match === 'mates') { const have = mine(); picked = [...picked, ...inOrder().filter(m => m.fastest && !have.includes(m) && have.some(d => d.team === m.team)).map(fastest)]; }
    else {
      const drivers = mine(), laps = matched(drivers, match, eligible); if (!laps) message = 'No shared match · selection unchanged'; else {
        preset = match; picked = [...away(), ...drivers.map((driver, i) => ({driver, lap: laps[i], at}))];
        message = laps.map((l, i) => [drivers[i].code, l.phase, 'L' + l.lap, preset === 'tyres' ? 'age ' + l.tyre_life : '', preset === 'time' ? signed(l.lap_start_seconds - laps[0].lap_start_seconds) + ' s' : ''].filter(Boolean).join(' ')).join(' · ');
      }
    }
    again(b);
  };
}
export const chooseLaps = (session, current, done, other) => openDialog('', {wide: true, mount: root => { root.innerHTML = '<div></div>'; lapChooser(root.firstElementChild, session, current, picked => { closeDialog(); done(picked); }, other); }});
