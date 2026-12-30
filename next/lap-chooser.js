// Choosing the laps to compare: the drivers by team, and for those chosen their quick laps, or all of them with what each was.
import {$, dropdown, faceOf, esc, pill, tyre, icon, lapTime, signed, finite, teamShort, $$} from './core.js';
import {matched} from './matching.js';
import {pushLaps, rules} from './sessions.js';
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
function quickLaps(group, roles, race, pushes) {
  if (group.part) return group.laps.filter(l => finite(l.time) && ['push', 'abort', 'deleted'].includes(roles.get(l.lap)?.kind));
  const timed = (race ? group.laps.filter(rules.timed) : group.laps.filter(l => pushes.has(l))).sort((a, b) => a.time - b.time).slice(0, race ? 1 : 3);
  return timed.sort((a, b) => a.lap - b.lap);
}
/**
 * Fills root with the chooser. The drivers stand by team; pressing one opens his laps below with his fastest already chosen, so Compare sets the fastest laps of the
 * drivers chosen side by side. Any other of their laps can be added or put in its place, and Fastest laps goes back.
 * done(picked) runs when Compare is pressed. other: {key, groups: a promise of [[heading, [[key, name], …]], …], load(key), label(key), more()} lets laps come from other
 * sessions at the same circuit, the weekend's own first and the other years' (more) once they are asked for; a picked lap's `at` is its session's key, '' for the page's own.
 */
export function lapChooser(root, session, current, done, other = null) {
  let picked = current.map(x => ({driver: x.driver, lap: x.lap, at: x.at || ''})), at = '', groups = [], more = other?.more, waiting = '', problem = ''; const open = new Set(), held = new Map([['', session]]), chosen = new Set(picked.filter(p => !p.at).map(p => p.driver.code));
  const on = (d, l) => picked.some(p => p.driver === d && p.lap === l), full = () => picked.length >= LAPS, off = (d, l) => (!usable(l) || (full() && !on(d, l)) ? ' disabled' : '');
  const said = l => { const state = String(l.track_status || ''); return state.includes('4') || l.neutralised === 'SC' ? 'SC' : /[67]/.test(state) || l.neutralised === 'VSC' ? 'VSC' : ''; };
  const detail = (l, role) => esc([`Lap ${l.lap}`, role?.reason, ...['s1', 's2', 's3'].map((k, i) => (finite(l[k]) ? `S${i + 1} ${l[k].toFixed(3)}` : '')), finite(l.speed_st) ? `Trap ${Math.round(l.speed_st)} km/h` : '', finite(l.tyre_life) ? `Tyres ${count(l.tyre_life, 'lap')} old` : ''].filter(Boolean).join('\n'));
  const tone = (d, l, role) => (role?.kind === 'deleted' ? ' is-deleted' : ['in', 'out', 'inOut', 'warm', 'prep', 'cool', 'abort'].includes(role?.kind) ? ' is-slow' : l === d.fastest ? (l.time === session.record ? ' is-record' : ' is-best') : '');
  const lapRow = (d, l, role, all) => { const time = all ? shownTime(l) : l.time; return `<button class="lap-row${tone(d, l, role)}" data-lap="${d.code}.${l.lap}" aria-pressed="${on(d, l)}" title="${detail(l, role)}"${off(d, l)}><span class="mu">L${l.lap}</span>${tyre(l.compound, null, 18) || '<span></span>'}<b>${finite(time) ? (all && l.display_time_estimated ? '~' : '') + lapTime(time) : 'No time'}</b><span class="mu">${[all && role?.kind !== 'push' ? role?.label : '', said(l)].filter(Boolean).join(', ') || (finite(l.tyre_life) ? `age ${l.tyre_life}` : '')}</span></button>`; };
  /** One driver chosen: his quick laps by part of qualifying or stint, or all of them. */
  let preset = '', message = '', exclusions=false;
  const eligible=l=>rules.timed(l)&&!said(l);
  const excluded=d=>d.laps.filter(l=>!eligible(l));
  const prepared = new WeakMap();
  const column = (d, race) => {
    // Only the selection changes while this session is open.
    if (!prepared.has(d)) {
      const roles = lapRoles(d.laps, session.session), groups = groupsOf(d);
      const pushes = !race && groups.some(g => !g.part) ? new Set(pushLaps(d)) : null;
      const quick = new Map(groups.map(g => [g, quickLaps(g, roles, race, pushes)]));
      prepared.set(d, {roles, groups, quick});
    }
    const {roles, groups, quick} = prepared.get(d);
    const none = !groups.some(g => quick.get(g).length), all = none || open.has(d.code), of = g => { if (all) return g.laps; const list = quick.get(g); return [...list, ...g.laps.filter(l => on(d, l) && !list.includes(l))].sort((a, b) => a.lap - b.lap); };
    return `<section class="lap-column"><header>${pill(d.number, d.colour)}<b>${esc(d.family)}</b><button data-driver="${d.code}" aria-label="Remove ${esc(d.family)}">${icon('close', 11)}</button></header><div class="lap-rows">${exclusions?'<h3>Excluded from matching</h3>'+ (excluded(d).map(l=>lapRow(d,l,roles.get(l.lap),true)).join('')||'<span class="mu">None</span>'):groups.map(g => [g, of(g)]).filter(([, list]) => list.length).map(([g, list]) => `<h3><span>${g.label}</span>${g.part ? '' : `<span>${count(g.laps.length, 'lap')}</span>`}</h3>${list.map(l => lapRow(d, l, roles.get(l.lap), all)).join('')}`).join('')}</div>${none||exclusions ? '' : `<button class="every" data-open="${d.code}" aria-expanded="${all}">${all ? 'Quick laps' : `All ${count(d.laps.length, 'lap')}`}</button>`}</section>`;
  };
  /** Laps of another session, to set beside those already chosen. The page's own session is chosen in the bar over it, so this is no second place for that: it comes with the first lap, and says what it adds. */
  const sources = () => { const lists = groups.map(([title, list]) => [title, at ? list : list.filter(([key]) => key !== other.key)]).filter(([, list]) => list.length); return (picked.length || at) && (lists.length || more) && groups.length ? (all => dropdown('Add laps from another session', 'data-source', `${at ? '' : '<option value="" hidden selected>Add from another session</option>'}${all.map(([title, list]) => `<optgroup label="${esc(title)}">${list.map(([key, name]) => `<option value="${esc(key)}"${at && key === at ? ' selected' : ''}>${esc(title === 'This weekend' ? name : `${title} ${name}`)}</option>`).join('')}</optgroup>`).join('')}${more ? '<option value="+">Earlier years</option>' : ''}`, faceOf((x => (x ? `${x[0] === 'This weekend' ? '' : x[0] + ' '}${x[1].find(([key]) => key === at)[1]}` : 'Add from another session'))(at && all.find(([, list]) => list.some(([key]) => key === at)))), {cls: 'flat'}))(lists) : ''; };
  const draw = () => {
    const race = /^(race|sprint)$/i.test(session.session || ''), list = session.drivers.filter(d => d.laps.length), teams = new Map(); for (const d of list) teams.set(d.team, [...(teams.get(d.team) || []), d]);
    const mine = list.filter(d => chosen.has(d.code)), away = picked.filter(p => p.at !== at), here = picked.filter(p => p.at === at), quick = mine.filter(d => d.fastest), same = here.length === quick.length && quick.every(d => on(d, d.fastest)), limit = picked.length >= LAPS;
    const tile = d => `<button class="driver-tile" data-driver="${d.code}" aria-pressed="${chosen.has(d.code)}" title="${esc(d.name)}" aria-label="${esc(d.name)}"${!chosen.has(d.code) && limit ? ' disabled' : ''}>${pill(d.number, d.colour)}<b><span>${esc(d.family)}</span><span class="short">${esc(d.code)}</span></b><small>${d.fastest ? (d.fastest.time === session.record ? lapTime(d.fastest.time) : signed(d.fastest.time - session.record)) : 'No time'}</small></button>`;
    const kept = $$('.lap-rows', root).map(x => [x.closest('section').querySelector('[data-driver]').dataset.driver, x.scrollTop]);
    root.innerHTML = `<div class="lap-bar"><h2>Choose laps</h2><span class="mu" role="status">${waiting ? 'Loading' : problem ? esc(problem) : picked.length ? `${picked.length} of ${LAPS} laps` : `Up to ${LAPS} drivers`}</span><span class="grow"></span>${sources()}${mine.length<2 && quick.length && !same ? '<button class="btn" data-quickest>Fastest laps</button>' : ''}${picked.length || chosen.size ? '<button class="btn" data-clear>Clear</button>' : ''}<button class="btn main" data-apply${picked.length ? '' : ' disabled'}>${picked.length > 1 && same && !away.length ? 'Compare fastest laps' : picked.length === 1 ? 'Show lap' : 'Compare laps'}</button></div>
      ${mine.length > 1 ? `<div class="match-tools"><div class="match-actions">${[['fastest','Fastest laps'],...(/qualifying|shootout/i.test(session.session)?[['phase','Same phase']]:[]),['tyres','Same compound'],['time','Closest in time'],...(race?[['pace','Median pace']]:[]),['excluded','Excluded']].map(([k,label])=>`<button class="btn" aria-pressed="${k==='excluded'?exclusions:preset===k}" data-match="${k}">${label}</button>`).join('')}</div><span class="mu" aria-live="polite">${esc(message || here.map(p=>p.driver.code+' L'+p.lap.lap).join(' · '))}</span></div>` : ''}
      <div class="lap-choice"><div class="driver-grid" style="--teams:${teams.size}">${[...teams].map(([team, own]) => `<div role="group" aria-label="${esc(teamShort(team))}"><span class="mu">${esc(teamShort(team))}</span>${own.map(tile).join('')}</div>`).join('')}</div>
      ${away.length ? `<div class="picked">${away.map(p => `<button class="live-head" data-unpick="${picked.indexOf(p)}" aria-label="Remove ${esc(p.driver.code)} lap ${p.lap.lap}">${pill(p.driver.number, p.driver.colour)}<b>${esc(p.driver.code)}</b><span class="mu">${esc(other?.label(p.at || other.key) || '')}, ${finite(p.lap.time) ? lapTime(p.lap.time) : 'L' + p.lap.lap}</span>${icon('close', 10)}</button>`).join('')}</div>` : ''}
      ${mine.length ? `<div class="lap-columns" style="--of:${Math.max(2, mine.length)}">${mine.map(d => column(d, race)).join('')}</div>` : ''}</div>`;
    if(!exclusions && mine.length>1 && !open.size && !session.session.startsWith("Day ") && matchMedia("(min-width:901px)").matches) {
      const lists=[...root.querySelectorAll('.lap-rows')];
      const headers=lists.map(v=>[...v.querySelectorAll('h3')]);
      const order=[...new Set(headers.flat().map(h=>h.firstElementChild.textContent))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      let start=1;
      for(const label of order){
        let height=0;
        for(const group of headers){
          let h=group.find(n=>n.firstElementChild.textContent===label);
          let j=0;
          while(h && (!j||h.tagName!=='H3')){h.style.gridRow=start+j++;h=h.nextElementSibling;}
          height=Math.max(height,j);
        }
        start+=height;
      }
    }
    for (const [code, top] of kept) { const x = $(`.lap-column [data-driver="${code}"]`, root)?.closest('section').querySelector('.lap-rows'); if (x) x.scrollTop = top; }
  };
  draw(); other?.groups.then(g => { if (g.length && root.isConnected) { groups = g; draw(); } }).catch(() => {});
  root.onchange = async event => {
    message=preset='';
    if (!event.target.matches('[data-source]')) return;
    if (event.target.value === '+') { const ask = more; more = null; waiting = '+'; draw(); groups = [...groups, ...await ask().catch(() => [])]; if (waiting !== '+' || !root.isConnected) return; waiting = ''; if (groups.length < 2) problem = 'No earlier years'; draw(); $('.select:has([data-source]) .face', root)?.click(); return; }
    const key = event.target.value === other.key ? '' : event.target.value, mine = waiting = event.target.value; problem = ''; draw();
    if (!held.has(key)) { const made = await other.load(key).catch(() => null); if (made) held.set(key, made); }
    if (waiting !== mine) return; preset=''; message=''; waiting = ''; if (!held.has(key)) problem = 'This session did not load'; else { at = key; exclusions=false; session = held.get(key); open.clear(); if(session.session.startsWith('Day ')) message='Testing · unknown fuel and engine modes';
      // Laps picked before this session was loaded here point at its own drivers from now on, and the drivers open are those with a lap in it.
      picked = picked.map(p => { if (p.at !== at) return p; const d = session.drivers.find(x => x.code === p.driver.code), l = d?.laps.find(x => x.lap === p.lap.lap); return l ? {driver: d, lap: l, at} : p; }); chosen.clear(); for (const p of picked) if (p.at === at) chosen.add(p.driver.code); }
    draw(); $('.select:has([data-source]) .face', root)?.focus({preventScroll: true});
  };
  root.onclick = event => {
    const b = event.target.closest('button'); if (!b || !root.contains(b)) return; const {lap, unpick, driver} = b.dataset, fastest = d => ({driver: d, lap: d.fastest, at});
    if (!b.dataset.open) {preset='';message='';}
    if(b.dataset.match==='excluded'){exclusions=!exclusions;draw();$('[data-match="excluded"]',root)?.focus();return;}
    exclusions=false;
    if (b.dataset.match) {
      const drivers = [...chosen].map(code=>session.drivers.find(d=>d.code===code)).filter(Boolean);
      const laps = matched(drivers,b.dataset.match,eligible);
      const kept = picked.filter(p=>p.at!==at);
      if (!laps || kept.length+laps.length>LAPS) message = !laps ? 'No shared match · selection unchanged' : 'Six laps maximum';
      else {
        preset=b.dataset.match;
        picked=[...kept,...drivers.map((driver,i)=>({driver,lap:laps[i],at}))];
        message=laps.map((l,i)=>[drivers[i].code,l.phase,'L'+l.lap,preset==='tyres'?'age '+l.tyre_life:'',preset==='time'?signed(l.lap_start_seconds-laps[0].lap_start_seconds)+' s':''].filter(Boolean).join(' ')).join(' · ');
      }
    } else if (b.dataset.open) { if (!open.delete(b.dataset.open)) open.add(b.dataset.open); }
    else if (unpick) picked = picked.filter((_, i) => i !== Number(unpick));
    else if (lap) { const [code, n] = lap.split('.'), d = session.drivers.find(x => x.code === code), l = d.laps.find(x => x.lap === Number(n)); if (on(d, l)) picked = picked.filter(p => p.lap !== l || p.driver !== d); else if (!full()) picked = [...picked, {driver: d, lap: l, at}]; }
    else if (driver) { const d = session.drivers.find(x => x.code === driver); if (chosen.delete(driver)) picked = picked.filter(p => p.driver !== d); else { chosen.add(driver); if (d.fastest && !full()) picked = [...picked, fastest(d)]; } }
    else if ('quickest' in b.dataset) picked = [...picked.filter(p => p.at !== at), ...session.drivers.filter(d => chosen.has(d.code) && d.fastest).map(fastest)].slice(0, LAPS);
    else if ('clear' in b.dataset) { picked = []; chosen.clear(); open.clear(); }
    else if ('apply' in b.dataset) { done(picked); return; } else return;
    const again = b.dataset, from = b.classList[0]; draw(); const key = Object.keys(again).find(k => again[k]); if (key) ($(`${from ? '.' + from : 'button'}[data-${key}="${CSS.escape(again[key])}"]`, root) || $('[data-apply]:not(:disabled)', root))?.focus({preventScroll: true});
  };
}
export const chooseLaps = (session, current, done, other) => openDialog('', {wide: true, mount: root => { root.innerHTML = '<div></div>'; lapChooser(root.firstElementChild, session, current, picked => { closeDialog(); done(picked); }, other); }});
