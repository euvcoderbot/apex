// The frame: address, sidebar, page changes, search, appearance and settings. Pages live in next/pages.
import {$, $$, esc, icon, flag, pill, place, date, teamHex, resetCredits, credits, nothing, plain, dark, photo, picker, thisSeason, nameKey, CALENDAR_TO} from './core.js';
import * as data from './data.js';
import './menu.js';
import {compute, knownPC, useThisPC, stopUsingPC, waitForLauncher} from './compute.js';

const BASE = '/apex/';
// One screen pixel in CSS pixels, for what must land on whole ones (see .pill). It changes with the browser's zoom.
function measurePixel() { const ratio = devicePixelRatio || 1; document.documentElement.style.setProperty('--px', `calc(1px / ${ratio})`); matchMedia(`(resolution: ${ratio}dppx)`).addEventListener('change', measurePixel, {once: true}); }
measurePixel();
const PAGES = {
  home: () => import('./pages/home.js'), telemetry: () => import('./pages/telemetry.js'), laps: () => import('./pages/laps.js'), live: () => import('./pages/live.js'),
  cars: () => import('./pages/cars.js'), season: () => import('./pages/season.js'), drivers: () => import('./pages/drivers.js'), tracks: () => import('./pages/tracks.js'),
  'how-it-works': () => import('./pages/how.js'),
};
/** Pages that are not in the menu: reached from its foot, and from More on a phone. */
const ASIDE = [['how-it-works', 'How it works', []]];
export const NAV = [
  ['home', 'Home', []], ['telemetry', 'Telemetry', []], ['laps', 'Laps', []], ['live', 'Live', []],
  ['cars', 'Cars', [['', 'Overview'], ['pace', 'Pace'], ['corners', 'Corners and straights'], ['tyres', 'Tyres and stops'], ['starts', 'Starts'], ['upgrades', 'Upgrades'], ['reliability', 'Reliability']]],
  ['season', 'Season', [['', 'Standings'], ['results', 'Results'], ['weekend', 'Race weekend'], ['history', 'By season']]],
  ['drivers', 'Drivers', [['', 'Profile'], ['head-to-head', 'Head to head'], ['style', 'Driving style'], ['all', 'All drivers']]],
  ['tracks', 'Tracks', []],
];
// The next season can be chosen as soon as its calendar is here, and is the one opened from March.
const NOW = thisSeason(), FIRST = 2018, LAST = Math.max(NOW, CALENDAR_TO);
const YEARS = Array.from({length: LAST - FIRST + 1}, (_, i) => LAST - i);

// ---------- address
/** Addresses of the site before this one keep working: each goes to the page that shows the same thing now. */
function fromClassic(segments, q) {
  const tab = segments[1] || '', p = Object.fromEntries(q);
  if (segments[0] === 'session' || (!segments.length && q.has('round'))) return ['telemetry', '', p];
  if (segments[0] === 'season') return ({results: ['season', 'results', p], schedule: ['season', 'calendar', p], standings: ['season', '', p], drivers: ['drivers', p.part === 'field' ? 'all' : '', p], h2h: ['drivers', 'head-to-head', p], form: ['drivers', 'all', p], upgrades: ['cars', 'upgrades', p], units: ['cars', 'reliability', p], tracks: ['tracks', '', p]})[tab] || null;
  if (segments[0] === 'cars') { const to = {straight: 'corners', braking: 'corners', pits: 'tyres', trend: 'pace', results: 'reliability'}[tab]; return to ? ['cars', to, p] : null; }
  return null;
}
export function read() {
  const q = new URLSearchParams(location.search), segments = location.pathname.replace(BASE, '').split('/').filter(Boolean).map(decodeURIComponent);
  const moved = fromClassic(segments, q);
  let [page, view, params] = moved || [segments[0] || 'home', segments[1] || '', Object.fromEntries(q)], elsewhere = Boolean(moved);
  // The calendar was the results again with times beside them: Results has the races run and those to come, since 30 December 2026.
  if (page === 'season' && (view === 'calendar' || params.show === 'calendar')) { const {show: _, ...rest} = params; view = 'results'; params = rest; elsewhere = true; }
  // One race has one page, and teammates stand in Head to head, since 30 December 2026.
  if (page === 'season' && view === 'results' && params.round) { view = 'weekend'; elsewhere = true; }
  if (page === 'drivers' && view === 'teammates') { view = 'head-to-head'; if (params.year !== 'career') params = {...params, driver: ''}; elsewhere = true; }
  const entry = [...NAV, ...ASIDE].find(n => n[0] === page) || NAV[0]; page = entry[0];
  if (!entry[2].some(([key]) => key === view)) view = '';
  const year = Number(params.year);
  return {page, view, params, year: YEARS.includes(year) ? year : NOW, career: page === 'drivers' && params.year === 'career', moved: elsewhere};
}
export function href(page, view = '', params = {}) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false));
  const text = q.toString().replace(/%2C/gi, ',');
  return BASE + [page === 'home' ? '' : page, view].filter(Boolean).join('/') + (text ? '?' + text : '');
}
let visit = 0, leave = null;
/** Changes part of the address and shows it. replace: a filter, not a new place. */
export function go(change = {}, {replace = false, page, view, keep = true} = {}) {
  const now = read(), params = {...(keep && !page ? now.params : {}), ...change};
  if (Number(params.year) === NOW) delete params.year;
  const next = href(page || now.page, view ?? (page ? '' : now.view), params);
  if (next !== location.pathname + location.search) history[replace ? 'replaceState' : 'pushState']({}, '', next);
  return show({quiet: replace});
}

// ---------- frame
const yearParam = year => (year === NOW ? {} : {year});
/** Every season together is a choice on the Drivers pages only; elsewhere the latest season takes its place. */
const seasonOf = (at, page) => (at.career && page === 'drivers' ? {year: 'career'} : yearParam(at.year));
/** The race last looked at goes along from page to page, until another is chosen or the season is changed. Between Telemetry and Laps its session goes too, and Telemetry gets back the laps that were compared there. */
let held = {year: 0, round: 0, session: '', laps: ''};
const RACE_PAGES = ['telemetry', 'laps', 'tracks', 'season/weekend', 'cars/starts'], ofRace = (page, view) => RACE_PAGES.includes([page, view].filter(Boolean).join('/'));
const heldRound = (at, page, view) => (ofRace(page, view) && held.year === at.year && held.round ? {round: held.round, ...(['telemetry', 'laps'].includes(page) ? {session: held.session} : {}), ...(page === 'telemetry' ? {laps: held.laps} : {})} : {});
let frameKey;
function frame(at) {
  const key = JSON.stringify([at.page, at.view, at.year, at.career, at.params.round, at.params.driver, compute.state, held]);
  if (key === frameKey) return;
  frameKey = key;
  // On a circuit's page, Tracks leads to all of them.
  const to = (page, view = '') => href(page, view, {...seasonOf(at, page), ...(page === 'tracks' && at.page === 'tracks' && at.params.round ? {} : heldRound(at, page, view)), ...(page === 'drivers' && at.page === 'drivers' && at.params.driver ? {driver: at.params.driver} : {})});
  const link = ([page, label, views]) => {
    const current = page === at.page, sub = current && views.length ? `<div class="sub">${views.map(([key, name]) => `<a href="${to(page, key)}"${key === at.view ? ' aria-current="page"' : ''}>${name}</a>`).join('')}</div>` : '';
    return `<a href="${href(page, '', {...seasonOf(at, page), ...(page === 'tracks' && at.page === 'tracks' ? {} : heldRound(at, page, ''))})}"${current && !views.length ? ' aria-current="page"' : current ? ' class="open"' : ''}>${icon(page)}${label}</a>${sub}`;
  };
  $('#side').innerHTML = `<div class="brand">Apex Data<button class="round-btn" data-do="search" aria-label="Search">${icon('find', 14)}</button></div><nav aria-label="Main">${NAV.map(link).join('')}</nav>
    <div class="foot"><a href="${href('how-it-works')}"${at.page === 'how-it-works' ? ' aria-current="page"' : ''}>How it works</a><button data-do="compute" data-state="${compute.state}" aria-label="This PC: ${compute.state === 'local' ? 'on' : 'off'}" title="Use this PC">${icon('pc', 15)}</button></div>`;
  $('#tabs').innerHTML = NAV.filter(n => ['home', 'telemetry', 'live', 'cars'].includes(n[0])).map(([page, label]) => `<a href="${to(page)}"${page === at.page ? ' aria-current="page"' : ''}>${icon(page, 19)}${label}</a>`).join('') + `<button data-do="more"${['home', 'telemetry', 'live', 'cars'].includes(at.page) ? '' : ' aria-current="page"'}>${icon('more', 19)}More</button>`;
}

// ---------- which race, which season
/** The races of one season, in the panel under the title. Those not run yet are shown and cannot be pressed, except on Tracks. */
async function raceList(at, year, round) {
  const [season, tests] = await Promise.all([data.season(year).catch(() => null), ['telemetry', 'laps'].includes(at.page) ? data.testing(year).catch(() => []) : []]); if (!season) return '<p class="mu">Not published yet</p>';
  const here = (await data.season(at.year).catch(() => null))?.rounds.find(r => r.round === round)?.circuit_id, to = n => href(at.page, at.view, {...yearParam(year), round: n, session: ['telemetry', 'laps'].includes(at.page) ? at.params.session : ''});
  const row = (n, mark, name, note, open, current) => { const inner = `<span class="num">${mark}</span>${name}${note ? `<time>${note}</time>` : ''}`; return open ? `<a href="${to(n)}"${current ? ' aria-current="true"' : ''}>${inner}</a>` : `<span class="later">${inner}</span>`; };
  const ahead = season.rounds.find(r => r.status !== 'done' && Date.parse(r.start || r.date) > Date.now());
  return `<div class="races">${season.rounds.map(r => row(r.round, r.round, `${flag(r)}<span class="name">${esc(place(r))}</span>`, r.status === 'done' ? '' : r === ahead ? 'Next' : date(r.date), at.page === 'tracks' || begun(r), year === at.year ? r.round === round : r.circuit_id && r.circuit_id === here)).join('')}</div>${tests.length ? `<div class="races tests">${tests.map(t => row(t.round, '', `${flag(t)}<span class="name">${esc(t.name.replace('Pre-season testing', 'Testing'))}</span>`, '', true, year === at.year && t.round === round)).join('')}</div>` : ''}`;
}
const begun = r => r.status === 'done' || Date.parse(r.sessions?.[0]?.start || r.start || r.date) < Date.now();
/** The title of a page about one race is where the race is changed: arrows to its neighbours, and a panel with every season and race. */
async function raceTitle(at, page) {
  const season = await data.season(at.year).catch(() => null), rounds = (season?.rounds || []).filter(r => at.page === 'tracks' || begun(r)), i = rounds.findIndex(r => r.round === page.round);
  const name = page.heading.replace(/Pre-season testing( · [^·<]+)?/, (all, where = '') => `<span class="wide-only">${all}</span><span class="phone-only">Testing</span>`);
  const step = (r, label, cls) => (r ? `<a class="round-btn ${cls}" href="${href(at.page, at.view, {...yearParam(at.year), round: r.round, session: ['telemetry', 'laps'].includes(at.page) ? at.params.session : ''})}" aria-label="${label}: ${esc(place(r))}" title="${esc(place(r))}">${icon('down')}</a>` : `<span class="round-btn ${cls}" aria-hidden="true">${icon('down')}</span>`);
  return `<div class="where"><div class="stepper">${step(rounds[i - 1], 'Previous race', 'prev')}${step(i < 0 ? null : rounds[i + 1], 'Next race', 'next')}</div><details class="menu pick" data-round="${page.round}"><summary title="Change race or season"><h1>${name}</h1><span class="season">${at.year}</span>${icon('down', 16)}</summary><div class="pop"><div class="seasons" role="group" aria-label="Season">${YEARS.map(y => `<button type="button" data-season="${y}" aria-pressed="${y === at.year}">${y}</button>`).join('')}</div><div class="list" aria-live="polite">${await raceList(at, at.year, page.round)}</div></div></details></div>`;
}
const heading = async (at, page) => (at.page === 'live' ? `<h1>${page.heading || esc(page.title)}</h1>` : page.noYear ? `<h1>${page.heading}</h1>` : page.round && page.race !== false ? raceTitle(at, page) : `<h1>${page.heading || esc(page.title)}</h1>${picker('year', [...(at.page === 'drivers' ? [['career', 'Career']] : []), ...YEARS.map(y => [y, y])], at.career ? 'career' : at.year, 'Season')}`);
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-season]'); if (!button) return; const menu = button.closest('details'), year = Number(button.dataset.season);
  $$('[data-season]', menu).forEach(b => b.setAttribute('aria-pressed', String(b === button))); const html = await raceList(read(), year, Number(menu.dataset.round)); if (button.getAttribute('aria-pressed') === 'true') $('.list', menu).innerHTML = html;
});
document.addEventListener('pointerdown', event => { const menu = $('.where details[open]'); if (menu && !menu.contains(event.target)) menu.open = false; });
document.addEventListener('keydown', event => { const menu = event.key === 'Escape' && $('.where details[open]'); if (menu) { menu.open = false; $('summary', menu).focus(); } });
// ---------- pages
/** How far down each page was left, for Back, Forward and a reload. The browser's own guess comes before the page has its height, and lands elsewhere. */
history.scrollRestoration = 'manual';
const PLACES = 'apex-places', places = new Map((() => { try { return JSON.parse(sessionStorage.getItem(PLACES)) || []; } catch { return []; } })()), here = () => location.pathname + location.search; let settled = false;
addEventListener('scroll', () => { if (settled) { places.delete(here()); places.set(here(), Math.round(scrollY)); } }, {passive: true});
addEventListener('pagehide', () => { try { sessionStorage.setItem(PLACES, JSON.stringify([...places].slice(-40))); } catch { /* No storage: a reload starts at the top. */ } });
/** Down to where the page was left, held there while what comes late takes its room, until the reader moves or 2 s have gone. */
function backTo(y) {
  const main = $('#main'), put = () => { if (Math.abs(scrollY - y) > 1) scrollTo({top: y, behavior: 'instant'}); }, watch = new ResizeObserver(put), stop = () => { watch.disconnect(); clearTimeout(timer); for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) removeEventListener(e, stop, true); settled = true; }, timer = setTimeout(stop, 2000);
  for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(e, stop, {capture: true, passive: true, once: true}); watch.observe(main); put();
}
/** A page's name before it is there: that of its part, or of the page itself. */
const nameOf = at => { const entry = [...NAV, ...ASIDE].find(n => n[0] === at.page); return (at.view || at.page === 'season' ? entry[2].find(([key]) => key === at.view)?.[1] : '') || entry[1]; };
export async function show({quiet = false, history: travelled = false} = {}) {
  const mine = ++visit, at = read(), reloaded = mine === 1 && performance.getEntriesByType('navigation')[0]?.type === 'reload', left = travelled || reloaded ? places.get(here()) || 0 : 0; if (!quiet) settled = false;
  if (at.moved) history.replaceState({}, '', href(at.page, at.view, at.params));
  const main = $('#main');
  frame(at);
  if (!quiet) { leave?.(); leave = null; }
  // The page being left stays until the next is ready, with a line along the top meanwhile.
  const line = $('#busy'), slow = setTimeout(() => { if (mine === visit && !quiet) { line.hidden = false; line.style.removeProperty('--done'); if (!main.firstElementChild) main.innerHTML = `<header class="top"><h1>${nameOf(at)}</h1></header><div class="grid" aria-hidden="true"><div class="card hold"></div><div class="card hold"></div></div>`; } }, 200);
  const prepainted = mine === 1 && Boolean(main.querySelector('[data-first]'));
  const focus = quiet ? document.activeElement : null, focusKey = focus && focusPath(focus);
  try {
    // Use the early calendar as a hint only. The actual page always checks
    // the current event and the session it selects against the published index.
    if (!quiet && mine === 1 && ['telemetry', 'laps'].includes(at.page) && at.year <= 2026 && !navigator.connection?.saveData) {
      void data.warmSession(at.year, at.params, at.page === 'laps').catch(() => {});
    }
    const module = await PAGES[at.page]();
    if (mine !== visit) return;
    resetCredits();
    const ahead = ['home', 'season', 'drivers', 'cars', 'telemetry', 'laps'].includes(at.page) && !['history', 'results', 'weekend'].includes(at.view) && await data.notBegun(at.year) && !(['telemetry', 'laps'].includes(at.page) && await data.running(at.year)) ? await import('./pages/preseason.js') : null;
    if (mine !== visit) return;
    const page = await (ahead || module).render({...at, go, href, data, yearParam: seasonOf(at, at.page), alive: () => mine === visit, progress: text => { const [, a, b] = String(text).match(/^(\d+) of (\d+)/) || []; if (b && mine === visit) line.style.setProperty('--done', a / b); }});
    const top = mine === visit && !page.moved ? await heading(at, page) : '';
    if (mine !== visit) { page?.leave?.(); return; }
    if (page.round) { const r = (await data.season(at.year).catch(() => null))?.rounds.find(x => x.round === page.round); const same = held.year === at.year && held.round === page.round, session = page.session || (same ? held.session : ''), laps = page.laps ?? (same && session === held.session ? held.laps : ''); if (r && begun(r) && !(same && session === held.session && laps === held.laps)) { held = {year: at.year, round: r.round, session, laps}; frame(at); } }
    if (mine !== visit) { page.leave?.(); return; }
    clearTimeout(slow); line.hidden = true; if (quiet) leave?.(); leave = page.leave || null;
    document.title = (page.title ? page.title + ' · ' : '') + 'Apex Data';
    document.documentElement.dataset.tyres = at.year;
    main.innerHTML = `<div class="${quiet || prepainted || mine === 1 ? '' : 'page-in'}"><header class="top">${top}<div class="under">${page.bar || ''}<div class="right">${page.right || ''}<button class="round-btn big" data-do="theme" aria-label="${dark() ? 'Light' : 'Dark'} appearance">${icon('theme')}</button></div></div></header>${page.html}${page.noCredits ? '' : credits()}</div>`;
    page.mount?.(main.firstElementChild);
    if (at.page === 'home' && !quiet) warmComparison(main.firstElementChild);
    // A page drawn from part of its data is drawn again, in place, when the rest has come.
    if (page.rest) { line.hidden = false; page.rest.catch(() => {}).then(() => { if (mine === visit) void show({quiet: true}); }); }
    if (!quiet && !travelled && !prepainted) { if (!reloaded) scrollTo(0, 0); if (mine > 1) main.focus({preventScroll: true}); }
    if (!quiet) { if (left) backTo(left); else { if (travelled) scrollTo(0, 0); settled = true; } }
    if (focusKey) $(focusKey, main)?.focus({preventScroll: true});
    for (const x of $$('[data-going]')) delete x.dataset.going;
  } catch (error) {
    clearTimeout(slow); if (mine !== visit) return; line.hidden = true;
    if (!(error instanceof data.NotPublished)) console.error(error);
    const missing = error instanceof data.NotPublished;
    main.innerHTML = `<header class="top">${await heading(at, {heading: nameOf(at)})}</header><section class="card">${nothing(missing ? 'Not published yet' : 'This page did not load', missing ? '' : error instanceof TypeError && /fetch|network|load failed/i.test(error.message) ? (navigator.onLine ? 'The data could not be reached' : 'No connection') : error.message, missing ? (knownPC() ? `<button class="btn" data-do="compute">Use this PC</button>` : '') : '<button class="btn" data-do="retry">Try again</button>')}</section>`;
  }
}
// A link pointed at is a page about to be opened: its code and its session's laps are fetched meanwhile.
const warming = new Set();
const canWarm = () => !document.hidden && !navigator.connection?.saveData && !['slow-2g', '2g', '3g'].includes(navigator.connection?.effectiveType);
function warm(link) {
  if (!link || link.origin !== location.origin || !link.pathname.startsWith(BASE) || 'native' in link.dataset || !canWarm()) return;
  if (link.href === location.href || warming.has(link.href) || warming.size >= 2) return;
  const [page = 'home', view = ''] = link.pathname.slice(BASE.length).split('/').filter(Boolean);
  if (!Object.hasOwn(PAGES, page)) return;
  const params = Object.fromEntries(new URLSearchParams(link.search));
  const key = link.href;
  warming.add(key);
  window.apexPreload?.(page);
  void Promise.allSettled([PAGES[page](), data.warmView(page, view, Number(params.year) || NOW, params)])
    .finally(() => warming.delete(key));
}
let pointed, intent;
document.addEventListener('pointerover', event => {
  const link = event.target.closest?.('a[href]');
  if (link === pointed) return;
  pointed = link; clearTimeout(intent);
  if (link) intent = setTimeout(() => warm(link), 75);
});
document.addEventListener('focusin', e => warm(e.target.closest?.('a[href]')));
document.addEventListener('pointerdown', e => { if (e.button === 0) warm(e.target.closest?.('a[href]')); });
// Home has one primary action. Only prepare its default session after the
// initial paint, on an idle connection, and abandon it if the reader left.
function warmComparison(root) {
  const run = () => {
    if (root.isConnected && !warming.size && canWarm()) warm(root.querySelector('a.btn.main[href^="/apex/telemetry"]'));
  };
  setTimeout(() => window.requestIdleCallback ? window.requestIdleCallback(run) : run(), 800);
}
const focusPath = el => (el.matches?.('.select .face') && el.nextElementSibling?.dataset.pick ? `.select:has([data-pick="${el.nextElementSibling.dataset.pick}"]) .face` : el.dataset?.pick ? `[data-pick="${el.dataset.pick}"]` : el.closest?.('[data-seg]') ? `[data-seg="${el.closest('[data-seg]').dataset.seg}"] [data-value="${CSS.escape(el.dataset.value || '')}"]` : '');

// ---------- one driver, or team, in every card of the page
let lit = '';
const rowsOf = () => $$('#main :is(tbody tr,.leaders li)'), rowKey = row => nameKey($('.who b,.pill.code', row)?.textContent);
function follow(key, from) {
  if (key === lit) return; lit = key; for (const row of $$('#main .lit-row')) row.classList.remove('lit-row');
  if (key) for (const row of rowsOf()) if (!from?.contains(row) && rowKey(row) === key) row.classList.add('lit-row');
  for (const plot of $$('#main .plot')) if (plot !== from) plot.dispatchEvent(new CustomEvent('apex-light', {detail: key}));
}
document.addEventListener('pointerover', event => { if (event.pointerType !== 'mouse' || event.target.closest?.('.plot')) return; const row = event.target.closest?.('#main :is(tbody tr,.leaders li)'); follow(row ? rowKey(row) : '', row?.closest('table')); });
document.addEventListener('apex-over', event => follow(event.detail, event.target));

// ---------- dialogs
const dialog = $('#dialog');
export function openDialog(html, {wide = false, mount} = {}) {
  dialog.className = wide ? 'wide' : ''; dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
  mount?.(dialog);
}
export const closeDialog = () => dialog.open && dialog.close();
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
function settings() {
  const text = {off: 'Published data only.', checking: 'Looking for this PC.', starting: 'Starting. Approve the browser’s prompt if one appears.', local: 'On. Anything not published is worked out on this PC.',
    outdated: 'On, but its version differs from this site. Restart it from the latest checkout.', offline: 'No answer. Start it with the launcher or start-local.cmd, then try again.'}[compute.state];
  openDialog(`<div class="settings"><h2>This PC</h2><p role="status">${text}</p><div class="row">${['local', 'outdated'].includes(compute.state) ? '<button class="btn" data-do="pc-off">Stop using this PC</button>' : `<button class="btn main" data-do="pc-on">Use this PC</button><a class="btn" href="apex-local://start" data-native data-do="pc-start">Start it</a>`}<button class="btn" data-do="close">Close</button></div></div>`);
}
window.addEventListener('apex-compute-state', event => {
  const button = $('.foot [data-state]'); if (button) button.dataset.state = event.detail;
  if (dialog.open && $('.settings', dialog)) settings();
  const {page} = read(); if (visit && (event.detail === 'local' ? ['telemetry', 'laps', 'live'].includes(page) : page === 'live' && ['starting', 'offline'].includes(event.detail))) void show();
});

// ---------- search
async function search() {
  const {year} = read(), season = await data.season(year).catch(() => null);
  openDialog(`<div class="search"><label>${icon('find')}<input type="search" role="combobox" aria-expanded="true" aria-controls="found" aria-label="Driver, race or lap" placeholder="Driver, race or lap" autocomplete="off" spellcheck="false"></label><div class="results" id="found" role="listbox" aria-label="Results"></div></div>`, {mount: root => {
    const input = $('input', root), list = $('.results', root); let at = 0;
    const tokens = text => plain(text).split(/[\s-]+/);
    const drivers = Object.values(season?.drivers || {}).map(d => ({d, parts: tokens([d.name, d.code, d.number].join(' '))}));
    const rounds = (season?.rounds || []).map(r => ({r, parts: tokens([r.name, r.locality, r.country, place(r)].join(' '))}));
    const pages = NAV.flatMap(([page, label, views]) => (views.length ? views.map(([key, name]) => ({label: `${label}: ${name}`, href: href(page, key, yearParam(year)), icon: icon(page)})) : [{label, href: href(page, '', yearParam(year)), icon: icon(page)}]));
    const draw = () => {
      const words = plain(input.value).split(/\s+/).filter(Boolean);
      const hit = text => words.every(w => plain(text).includes(w));
      const matches = list => words.length ? list.flatMap(item => {
        const used = words.filter(w => item.parts.some(part => part.startsWith(w)));
        return used.length ? [{...item, used}] : [];
      }) : [];
      const ds = matches(drivers), rs = matches(rounds);
      const covers = (...items) => words.every(w => items.some(i => i.used?.includes(w)) || /^(q|qualifying|race|lap|best|vs|and)$/.test(w));
      const groups = [];
      const both = ds.flatMap(x => rs.filter(y => y.r.status === 'done' && covers(x, y)).map(y => [x.d, y.r])).slice(0, 4);
      const session = /\brace\b/.test(input.value.toLowerCase()) ? 'Race' : 'Qualifying';
      if (both.length) groups.push(['Laps', both.map(([d, r]) => ({icon: photo({id: d.id, name: d.name, number: d.number, colour: teamHex(year, d.team)}, 28), label: d.family, note: `${place(r)}, ${session.toLowerCase()}, best lap`, href: href('telemetry', '', {...yearParam(year), round: r.round, session, laps: d.code})}))]);
      if (ds.length >= 2 && covers(...ds)) groups.push(['Compare', [{icon: ds.slice(0, 2).map(x => pill(x.d.number, teamHex(year, x.d.team))).join(''), label: ds.slice(0, 2).map(x => x.d.family).join(' and '), note: 'Head to head', href: href('drivers', 'head-to-head', {...yearParam(year), a: ds[0].d.id, b: ds[1].d.id})}]]);
      const only = ds.filter(x => covers(x)).slice(0, 5), races = rs.filter(x => covers(x)).slice(0, 5);
      if (only.length) groups.push(['Drivers', only.map(({d}) => ({icon: photo({id: d.id, name: d.name, number: d.number, colour: teamHex(year, d.team)}, 28), label: d.name, note: season.teams[d.team]?.name, href: href('drivers', '', {...yearParam(year), driver: d.id})}))]);
      if (races.length) groups.push(['Rounds', races.flatMap(({r}) => [{icon: flag(r, 22), label: place(r), note: `Round ${r.round}, ${date(r.date)}`, href: r.status === 'done' ? href('season', 'weekend', {...yearParam(year), round: r.round}) : href('tracks', '', {...yearParam(year), round: r.round})}])]);
      const ps = pages.filter(p => !words.length || hit(p.label)).slice(0, words.length ? 5 : 8);
      if (ps.length) groups.push(['Pages', ps]);
      let i = 0;
      list.innerHTML = groups.map(([name, items]) => `<h3>${name}</h3>${items.map(x => `<a role="option" id="hit${i}" href="${x.href}" aria-selected="${i++ === at}">${x.icon}<b>${esc(x.label)}</b><span class="mu">${esc(x.note || '')}</span></a>`).join('')}`).join('') || '<p class="mu" style="padding:12px">No results</p>';
      input.setAttribute('aria-activedescendant', 'hit' + at);
    };
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', event => {
      const items = $$('[role=option]', list); if (!items.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[at]?.setAttribute('aria-selected', 'false'); at = (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items[at].setAttribute('aria-selected', 'true'); items[at].scrollIntoView({block: 'nearest'}); input.setAttribute('aria-activedescendant', 'hit' + at); }
      if (event.key === 'Enter') { event.preventDefault(); items[at]?.click(); }
    });
    draw(); input.focus();
  }});
}

// ---------- events
const ACTIONS = {
  search: () => void search(), compute: settings, close: closeDialog, retry: () => location.reload(),
  'pc-on': () => void useThisPC(), 'pc-off': stopUsingPC, 'pc-start': waitForLauncher,
  theme: () => {
    const next = dark() ? 'light' : 'dark'; document.documentElement.dataset.theme = next;
    $('meta[name=theme-color]').content = next === 'dark' ? '#000000' : '#eff1f5';
    try { localStorage.setItem('apex-next-theme', next); } catch { /* private window */ }
    void show({quiet: true});
  },
  more: () => {
    const at = read();
    openDialog(`<nav class="more-list" aria-label="More pages">${NAV.filter(n => ['laps', 'season', 'drivers', 'tracks'].includes(n[0])).flatMap(([page, label, views]) => (views.length ? views.map(([key, name]) => `<a href="${href(page, key, {...seasonOf(at, page), ...heldRound(at, page, key)})}">${icon(page)}${name}</a>`) : [`<a href="${href(page, '', {...yearParam(at.year), ...heldRound(at, page, '')})}">${icon(page)}${label}</a>`])).join('')}<button data-do="search">${icon('find')}Search</button><a href="${href('how-it-works')}">${icon('about')}How it works</a><button data-do="compute">${icon('pc')}This PC</button><button data-do="theme">${icon('theme')}${dark() ? 'Light' : 'Dark'} appearance</button></nav>`);
  },
};
/** A table a little wider than its card is drawn smaller, so its last columns are not cut off; past that it scrolls. */
const SMALLEST = .84;
let fitting = 0;
const fit = () => {
  fitting = 0; const wide = innerWidth > 900;
  // Every width is read before any table is changed: one after the other, each change would lay the whole page out again.
  const sizes = [...document.querySelectorAll('.scroll>.t')].map(t => { const need = parseFloat(t.style.getPropertyValue('--min')) * (wide ? 1 : 1.14), room = wide ? t.parentElement.clientWidth - 8 : 0, z = room > 0 ? Math.max(SMALLEST, Math.min(1, room / need)) : 1; return [t, z < .995 ? z.toFixed(3) : '']; });
  for (const [t, text] of sizes) {
    if (t.style.zoom === text) continue; t.style.zoom = text;
    // Rows, headings and pills stay an even number of whole pixels at the smaller size, or their text sits off centre.
    const row = t.dataset.row ||= parseFloat(t.style.getPropertyValue('--row')), whole = v => (text ? 2 * Math.round(v * text / 2) / text : v) + 'px'; t.style.setProperty('--row', whole(row)); t.style.setProperty('--head', whole(28)); t.style.setProperty('--px', `calc(1px / ${(devicePixelRatio || 1) * (Number(text) || 1)})`);
  }
};
/** On a phone a table of rounds opens at the latest one; its names and totals stay in sight either side. */
const toLatest = () => { if (innerWidth > 900) return; for (const box of document.querySelectorAll('.scroll:has(>.t thead .round), .race-of')) if (!box.dataset.placed && box.scrollWidth > box.clientWidth + 4) { box.dataset.placed = '1'; const latest = [...box.querySelectorAll('thead th:has(.round)')].at(-1), total = box.querySelector('thead th.b:last-child'); box.scrollLeft = latest ? latest.offsetLeft + latest.offsetWidth - box.clientWidth + (total?.offsetWidth || 0) + 4 : box.scrollWidth; } };
/** A table wider than its card can be scrolled with the keys too. */
const reach = () => { if (innerWidth > 900) return; const wide = [...document.querySelectorAll('.scroll')].map(b => [b, b.scrollWidth > b.clientWidth + 1]); for (const [b, on] of wide) if (on) b.tabIndex = 0; else b.removeAttribute('tabindex'); };
const refit = () => { fitting ||= requestAnimationFrame(() => { fit(); toLatest(); reach(); }); };
// Hover cursors, readouts and map markers cannot change table widths.
new MutationObserver(records => {
  if (fitting) return;
  const boxes = '.scroll,.race-of';
  for (const {target, addedNodes} of records) {
    if (target.closest('svg,.plot,.trace-over,.sr')) continue;
    if (target.closest(boxes) || [...addedNodes].some(n => n.nodeType === 1 && (n.matches(boxes) || n.querySelector(boxes)))) {
      refit(); break;
    }
  }
}).observe($('#main'), {childList: true, subtree: true});
// A phone's browser controls resize the viewport vertically during a scroll.
let layoutWidth = innerWidth, pixelRatio = devicePixelRatio;
addEventListener('resize', () => {
  if (layoutWidth === innerWidth && pixelRatio === devicePixelRatio) return;
  layoutWidth = innerWidth; pixelRatio = devicePixelRatio;
  refit();
});
/** Puts a table's rows in order of one column: first press best first as published for text and small-is-best numbers, second press reversed. */
function sortRows(th) {
  const body = th.closest('table').tBodies[0], i = [...th.parentElement.children].indexOf(th), up = th.getAttribute('aria-sort') !== 'ascending';
  const read = row => { const own = row.cells[i]?.querySelector('[data-v]')?.dataset.v; if (own !== undefined) return Number(own); const t = (row.cells[i]?.innerText || '').trim().replace('−', '-'), clock = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(t); return !t || t === '–' ? null : clock ? Number(clock[1] || 0) * 60 + Number(clock[2]) : /^[+-]?\d/.test(t) ? parseFloat(t) : t.toLowerCase(); };
  const rows = [...body.rows].map(row => [read(row), row]), compare = (a, b) => (typeof a === typeof b ? (typeof a === 'number' ? a - b : a.localeCompare(b)) : typeof a === 'number' ? -1 : 1);
  rows.sort(([a], [b]) => (a === null || b === null ? (a === null) - (b === null) : compare(a, b) * (up ? 1 : -1))); body.append(...rows.map(x => x[1]));
  for (const other of th.parentElement.children) other.removeAttribute('aria-sort'); th.setAttribute('aria-sort', up ? 'ascending' : 'descending');
}
/**
 * A switch stays where it was pressed. What it changes may redraw its card, or the page, with other heights: the page is scrolled by as much as the switch
 * moved, and tables keep their place sideways. It lets go after a second, or as soon as the reader scrolls.
 */
let letGo = () => {};
function choose(control, name, value) {
  letGo(); const kind = control.matches('select') ? `[data-pick="${name}"]` : `[data-seg="${name}"]`, box = control.closest('.card') || $('#main'), n = $$(kind).indexOf(control.closest(kind)), find = () => $$(kind)[n];
  const place = box.id === 'main' ? -1 : $$('#main .card').indexOf(box), tables = () => $$('.scroll', place < 0 ? $('#main') : $$('#main .card')[place] || $('#main')), sideways = tables().map(t => t.scrollLeft), top = find()?.getBoundingClientRect().top, inPage = Boolean(control.closest('#main .card'));
  control.dispatchEvent(new CustomEvent('choose', {bubbles: true, detail: {name, value}}));
  let live = true; const hold = () => {
    if (!live) return; tables().forEach((t, i) => { if (sideways[i] && !t.dataset.held && t.scrollLeft !== sideways[i] && t.scrollWidth > t.clientWidth) { t.scrollLeft = sideways[i]; if (t.scrollLeft) t.dataset.held = ''; } });
    const now = find()?.getBoundingClientRect(); if (inPage && now?.height && Math.abs(now.top - top) >= 1) scrollBy({top: now.top - top, behavior: 'instant'});
  };
  const watch = new ResizeObserver(hold), stop = () => { live = false; watch.disconnect(); for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown']) removeEventListener(e, stop); }; letGo = stop;
  hold(); watch.observe($('#main')); requestAnimationFrame(hold); for (const wait of [60, 200, 500]) setTimeout(hold, wait); setTimeout(stop, 1200);
  for (const e of ['wheel', 'touchmove', 'keydown', 'pointerdown']) addEventListener(e, stop, {passive: true});
}
/** What was pressed is shown as chosen at once, not when the page it opens is there. In the race menu it takes the place of the race in use. */
function going(el) {
  for (const x of $$('[data-going]')) delete x.dataset.going; if (!el.isConnected) return; el.dataset.going = '';
  if (el.closest('.races')) { for (const x of $$('.races [aria-current]')) x.removeAttribute('aria-current'); el.setAttribute('aria-current', 'true'); }
}
document.addEventListener('click', event => {
  const action = event.target.closest('[data-do]'); if (action && ACTIONS[action.dataset.do]) { ACTIONS[action.dataset.do](action); if (action.tagName !== 'A') return; }
  const heading = event.target.closest('[data-sort]'); if (heading) { sortRows(heading.closest('th')); return; }
  const seg = event.target.closest('[data-seg] button');
  if (seg) {
    const name = seg.parentElement.dataset.seg;
    // The race scope can reopen its picker even when already selected.
    if (name === 'scope' || seg.getAttribute('aria-pressed') !== 'true') { const held = seg.parentElement; choose(seg, name, seg.dataset.value); if (name !== 'scope' && seg.isConnected && held.contains(seg)) for (const b of $$('button', held)) b.setAttribute('aria-pressed', String(b === seg)); }
    return;
  }
  const row = event.target.closest('[data-go]'), link = event.target.closest('a[href]') || (row && {getAttribute: () => row.dataset.go, dataset: {}, target: ''});
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || link.target || 'native' in link.dataset) return;
  const to = link.getAttribute('href');
  if (to === '#main') { event.preventDefault(); $('#main').focus(); return; }
  if (!to.startsWith(BASE)) return;
  event.preventDefault(); going(row || link); closeDialog();
  if (to !== location.pathname + location.search) history.pushState({}, '', to);
  void show();
});
document.addEventListener('change', event => {
  const name = event.target.dataset?.pick; if (!name) return;
  if (name === 'year') {
    const at = read(), {driver, a, b} = at.params;
    history.pushState({}, '', href(at.page, at.view, {...(event.target.value === 'career' ? {year: 'career'} : yearParam(Number(event.target.value))), driver, a, b})); void show(); return;
  }
  choose(event.target, name, event.target.value);
});
addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); void search(); } });
addEventListener('popstate', () => { closeDialog(); void show({history: true}); });
void show();

// Keep the bottom rail anchored while browser controls move. Give a soft
// keyboard the space instead of drawing navigation over the active field.
const viewport = window.visualViewport, phoneNav = $('.phone-navigation');
if(viewport && phoneNav){
  const updateNav=()=>{
    const editing=document.activeElement?.matches('input,textarea,[contenteditable=true]');
    phoneNav.hidden=Boolean(editing&&viewport.scale===1&&innerHeight-viewport.height>140);
  };
  viewport.addEventListener('resize',updateNav);
  document.addEventListener('focusin',updateNav);
  document.addEventListener('focusout',()=>requestAnimationFrame(updateNav));
}
