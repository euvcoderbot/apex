// Driving style: how two drivers take a corner, and how good they are with the car taken out. One season at a time.
import {$, card, picker, table, cell, photo, pill, segmented, driverCell, heatStep, esc, fixed, finite, sum, tag, mark, pairKey, teamHex, lean, gauge, stats, thisSeason, press} from '../core.js';
import {lines, plot, scatter, text, rect, marker, tipTable} from '../charts.js';
import {loadSeason} from '../season-model.js';
import {traitScales} from '../trait-scale.js';
import {setPair} from '../lap-colours.js';
import {HALVES, similarityOf} from '../../lib/driving-style.mjs';

/** Style traits by part of the corner: name, what the low and the high end mean, the unit of a difference, its decimals, which way the measured value runs, and the words for a driver far to one side. */
const BRAKING = {
  brake: ['Late braking', 'Early', 'Late', 'm', 1, -1, 'Brakes early', 'Brakes late'], force: ['Deceleration', 'Low', 'High', 'g', 3, 1, 'Slows gently', 'Slows hard'],
  braking: ['Time on the brake', 'Little', 'More', '%', 1, 1, 'Little on the brake', 'More on the brake'], down: ['Late downshifts', 'Early', 'Late', 's', 3, 1, 'Early downshifts', 'Late downshifts'],
}, CORNERING = {
  balance: ['Exit over entry speed', 'Entry', 'Exit', 'km/h', 1, -1, 'High entry speed', 'High exit speed'],
  shape: ['U/V-shaped corners', 'V-shaped', 'U-shaped', 'm', 1, 1, 'V-shaped corners', 'U-shaped corners'], coast: ['Coasting', 'Little', 'More', '%', 1, 1, 'Little coasting', 'More coasting'],
}, THROTTLE = {
  throttle: ['Early throttle', 'Late', 'Early', 'm', 1, -1, 'Late on the throttle', 'Early on the throttle'], full: ['Early full throttle', 'Late', 'Early', 'm', 1, -1, 'Late to full throttle', 'Early to full throttle'], part: ['Part throttle', 'Little', 'More', '%', 1, 1, 'Little part throttle', 'More part throttle'], both: ['Throttle under braking', 'Little', 'More', 's', 3, 1, 'Little pedal overlap', 'More pedal overlap'],
}, TRAITS = {...BRAKING, ...CORNERING, ...THROTTLE};
/** Corner speed goes with pace, not style: it follows the qualifying gap (.79), and with that taken out little is left of the driver (.35). */
const BANDS = {corner: ['Minimum speed', 'Low', 'High', 'km/h', 1, 1], slow: ['Slow corners', 'Low', 'High', 'km/h', 1, 1], medium: ['Medium corners', 'Low', 'High', 'km/h', 1, 1], fast: ['Fast corners', 'Low', 'High', 'km/h', 1, 1]};
/** Ratings: 50 is the average driver since 2018, in every season and over a career. Points for each unit: a tenth of a percent of a lap is 7. */
const RATINGS = {quali: ['Qualifying', '%', 2, 70], race: ['Race pace', '%', 2, 70]};
const TITLES = {brake: 'Where the first 20 km/h are lost, before the corner', force: 'Deceleration over the first half of the speed lost, in heavy braking zones', braking: 'Share of the lap on the brake', down: 'From the brake to the first gear down', corner: 'Lowest speed in the corner', balance: 'Speed on the way in against speed on the way out', shape: 'Metres driven within 10 km/h of the lowest speed: few is a V, many a U', coast: 'Share of the lap on neither pedal', throttle: 'Where the throttle first opens and stays open, from his slowest point. Often before it', full: 'Where the throttle is fully open, after the corner', part: 'Share of the lap on part throttle', both: 'Time with 2 to 30% throttle left on while braking', slow: 'Lowest speed, corners under 120 km/h', medium: 'Lowest speed, corners of 120 to 200 km/h', fast: 'Lowest speed, corners over 200 km/h that cost 35 km/h or more', quali: 'Lap time in qualifying, the car taken out', race: 'Race pace, the car taken out'};
/** The same in a few words, under the name on the scale, where the name does not say it already. */
const ABOUT = {brake: 'First 20 km/h lost', braking: 'Share of the lap', force: 'How quickly speed is lost', down: 'Brake to first downshift', balance: 'Speed in against speed out', shape: 'Quick dip or long low speed', coast: 'Share on neither pedal', throttle: 'From his slowest point', full: 'Flat out after the corner', part: 'Share on 5 to 95%', both: 'Under 30% throttle'};
const ALL = {...TRAITS, ...BANDS};
let against = 'field', historyOf = 'a', crowd = 'season', across = 'corner', upward = 'quali', followed = 'brake', part = 'braking', order = 'usual', corner = 'all', matched = 'style', layout = 'table';
/** The table of every trait, or the same scores on a scale with every driver named on it. */
const LAYOUTS = [['table', 'Table'], ['scale', 'Scale']];
/** What two drivers are matched by. */
const MATCHED = [['style', 'Technique'], ['pace', 'Technique and speed']];
/** Every trait to choose from, by part of the corner. */
const CHOICES = keys => keys.map(k => [k, (RATINGS[k] || ALL[k])[0]]);
const limit = v => Math.max(1, Math.min(99, v)), KEYS = Object.keys(TRAITS), COMPARED = [...KEYS, 'corner'], AXES = CHOICES([...Object.keys(RATINGS), 'corner', ...KEYS]);
/** The words for what sets a driver apart, strongest first: [[trait, how far, firm]]. firm: further from the middle than 1.3 times its margin, nine in ten sure of the side. Up to `least`, the strongest of the others stand behind, set in grey. */
const headline = (far, firm, most, least = 0) => { const v = KEYS.map(k => [k, far(k)]).filter(([, x]) => finite(x)).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).map(([k, x]) => [k, x, Math.abs(x) > .7 && firm(k)]).sort((x, y) => Number(y[2]) - Number(x[2])), sure = v.filter(q => q[2]).slice(0, most); return [...sure, ...v.filter(q => !q[2]).slice(0, Math.max(0, least - sure.length))]; };
/**
 * Whether two drivers are alike or unlike, over all traits, into the corner, and out of it: nearer to each other than a usual two (50 of 100), or further. No finer than that, as the score of the
 * same two repeats only in part from some seasons to others (.41).
 */
const degree = v => (!finite(v) ? '–' : v >= 50 ? 'Alike' : 'Unlike');
function kin(ids, far) {
  // Every trait counts the same. pace: minimum speed beside them, which goes with how quick a driver is and not with how he drives.
  const people = Object.fromEntries(ids.map(id => [id, Object.fromEntries(COMPARED.map(k => [k, far(k, id)]))])), of = more => Object.fromEntries([['all', KEYS], ['in', HALVES.in], ['out', HALVES.out]].map(([half, keys]) => [half, similarityOf(people, [...keys, ...more])])), by = {style: of([]), pace: of(['corner'])}, score = (a, b, half = 'all', kind = 'style') => by[kind][half](a, b);
  return {score, most: (id, among = ids, half = 'all', kind = 'style') => among.filter(o => o !== id && people[o]).map(o => [o, score(id, o, half, kind)]).filter(q => finite(q[1])).sort((x, y) => y[1] - x[1])};
}
/** The habits two drivers have in common, strongest first: both well to the same side of the average. */
const shared = (far, a, b, most = 4, keys = KEYS) => keys.map(k => [k, Math.sign(far(k, a)) * Math.min(Math.abs(far(k, a)), Math.abs(far(k, b))), far(k, a) * far(k, b) > 0]).filter(q => q[2] && Math.abs(q[1]) > .4).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, most);
/** What the second driver does the other way from the first, widest apart first: [[trait, how far the second is]]. */
const unlike = (far, a, b, most = 2, keys = KEYS) => keys.map(k => [k, far(k, b), Math.abs(far(k, a) - far(k, b))]).filter(([k, v, gap]) => v * far(k, a) < 0 && Math.abs(v) > .3 && gap > .8).sort((x, y) => y[2] - x[2]).slice(0, most);
/** How far a driver's traits lie from the average driver's, all together: about 1 is usual. */
const distance = far => { const v = KEYS.map(far).filter(finite); return Math.sqrt(sum(v.map(x => x * x)) / (v.length || 1)); };
const brief = name => ({Qualifying: 'Quali', 'Late downshifts': 'Late down-<br>shifts', 'Exit over entry speed': 'Exit over<br>entry', 'U/V-shaped corners': 'U/V-shaped<br>corners', 'Time on the brake': 'Time on<br>brake', Deceleration: 'Decel.', 'Early full throttle': 'Early full'})[name] || name;
/** Every score runs from 1 to 99 with the average driver at 50. A trait is named after its high end, so more is always more of what the name says; only pace is also better. */
const isTrait = k => k in TRAITS, said = v => (finite(v) ? fixed(v, 0) : '–');
/** How far a score may be off: by, in points; few: it rests on one teammate. Beyond 14 points, or with one teammate, it is set faint; within one season, where every score is less sure, beyond 1.25 times the usual (most). */
const loose = r => Boolean(r && (r.by > (r.most ?? 14) || r.few)), offBy = r => (r ? `± ${fixed(r.by, 0)}${r.few ? ', one teammate' : ''}` : '');
const shade = v => (v >= 67 || v <= 33 ? 'h' + Math.round(2 + Math.min(4, (Math.abs(v - 50) - 17) / 8)) : ''), scoreCell = (k, v, r) => (finite(v) ? cell(r ? `<span title="${offBy(r)}"${loose(r) ? ' class="loose"' : ''}>${said(v)}</span>` : said(v), isTrait(k) ? shade(v) : (n => (n ? 'h' + n : ''))(heatStep(v, 20, 90, true))) : '');
const spaced = unit => (unit === '%' ? '%' : ' ' + unit);
const words = ([k, v]) => TRAITS[k][v < 0 ? 6 : 7];
/** Careers without the cars of 2026, which changed how some drive: the last season then counted. In the address as until=2025. */
const OLD_CARS = 2025, SPANS = [['', 'All seasons'], [String(OLD_CARS), `Before ${OLD_CARS + 1}`]], untilOf = params => (Number(params.until) === OLD_CARS ? OLD_CARS : 0), spanParam = until => (until ? {until} : {});
const SEASONS = Array.from({length: thisSeason() - 2017}, (_, i) => 2018 + i);
/** Every driver since 2018 by his whole career: scores from 1 to 99, 50 the average of those with five qualifyings or more. */
const careerModels = new WeakMap();
function careerOf(file) {
  if (careerModels.has(file)) return careerModels.get(file);
  const known = file?.drivers || {}, at = Object.fromEntries((file?.traits || []).map((k, i) => [k, i])), styled = id => Boolean(known[id]?.style && known[id].rounds >= 5), all = Object.keys(known).filter(styled);
  const value = (k, id) => (styled(id) ? known[id].style[at[k]]?.[0] : null) ?? NaN, spread = Object.fromEntries([...KEYS, 'corner'].map(k => { const v = all.map(id => value(k, id)).filter(finite), mid = sum(v) / (v.length || 1); return [k, [mid, Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1]]; }));
  const far = (k, id) => (value(k, id) - spread[k][0]) / spread[k][1] * ALL[k][5], score = (k, id) => (RATINGS[k] ? (r => (r ? limit(50 + r[0] * RATINGS[k][3]) : NaN))(known[id]?.ratings?.[k]) : limit(50 + 17 * far(k, id)));
  // Seconds of a 90 s lap that go with 17 points more of a trait: {quali, race}: [seconds, sure]. + is quicker.
  const worth = k => Object.fromEntries(['quali', 'race'].map((p, i) => { const g = file?.pays?.[k]?.[i]; return [p, g ? [g[0] * ALL[k][5] * .9, Math.abs(g[0]) > 1.96 * g[1]] : null]; }));
  const model = {known, at, styled, all, value, spread, far, score, worth, alike: kin(all, far)};
  if (file) careerModels.set(file, model);
  return model;
}
/** One driver's career scores for his profile: pace, then each part of the corner. Empty without a style. */
export async function styleSummary(data, id) {
  const {known, styled, score} = careerOf(await data.careers()); if (!styled(id)) return null;
  const part = (title, keys) => `<section><h3>${title}</h3>${keys.map(k => [k, score(k, id)]).filter(([, v]) => finite(v)).map(([k, v]) => `<div title="${esc(TITLES[k])}"><span>${(RATINGS[k] || ALL[k])[0]}</span>${isTrait(k) ? lean(v) : gauge(v)}<b>${said(v)}</b></div>`).join('')}</section>`;
  return {seasons: known[id].seasons, html: `<div class="style-parts">${part('Pace', [...Object.keys(RATINGS), 'corner'])}${part('Braking', Object.keys(BRAKING))}${part('Cornering', Object.keys(CORNERING))}${part('Throttle', Object.keys(THROTTLE))}</div>`};
}

/** Every driver by his whole career since 2018: what sets him apart, who drives like him, and every trait. */
async function everyone(ctx) {
  const {data, year, href, params, go} = ctx, until = untilOf(params), [s, file] = await Promise.all([loadSeason(ctx), data.careers(until)]), {known, at, styled, all, value, spread, far, score, worth, alike} = careerOf(file), here = s.table.map(d => d.id);
  const distances = new Map();
  const apart = id => {
    if (!distances.has(id)) distances.set(id, styled(id) ? distance(k => far(k, id)) : NaN);
    return distances.get(id);
  };
  const who = id => { const d = known[id], now = here.includes(id) && s.driver(id); return now || {id, name: d.name, family: d.name.split(' ').slice(1).join(' ') || d.name, code: d.code, number: d.number, colour: teamHex(Math.max(...d.seasons), d.team), teamName: ''}; };
  const near = (id, ids, half) => alike.most(id, ids.filter(styled), half, matched), named = id => { const d = who(id); return `<span title="${esc(d.name)}">${tag(d.code, d.colour)}</span>`; };
  const years = d => (d.seasons.length > 1 ? `${d.seasons[0]}–${String(d.seasons.at(-1)).slice(2)}` : d.seasons[0]), open = id => href('drivers', 'style', {year: 'career', a: id, ...spanParam(until)});
  const list = () => { const ids = crowd === 'season' ? here.filter(id => known[id]) : [...all].sort((x, y) => known[y].rounds - known[x].rounds); return order === 'usual' ? ids : ids.sort((x, y) => (apart(y) || 0) - (apart(x) || 0)); };
  const orders = () => [['usual', crowd === 'season' ? 'By championship' : 'By experience'], ['distinct', 'Most distinctive first']];
  // The words name his side of the trait, so the number is how much of that: 29 for late downshifts is 71 for early ones.
  const person = (id, ids) => { const d = who(id), k = known[id], like = near(id, ids); return `<a class="card style-card" href="${open(id)}"><div class="style-who">${photo(d, 56)}<div><h2>${esc(d.family)}</h2><div class="who">${pill(d.number, d.colour)}<span class="mu">${years(k)}</span></div></div></div><ul>${headline(t => far(t, id), t => Math.abs(value(t, id) - spread[t][0]) > 1.3 * known[id].style[at[t]][1], 6, 4).map(h => `<li${h[2] ? '' : ' class="mu"'}><span>${words(h)}</span>${gauge(50 + Math.abs(score(h[0], id) - 50))}<b>${said(50 + Math.abs(score(h[0], id) - 50))}</b></li>`).join('')}</ul>${[['Most alike', like.slice(0, 3)], ['Most unlike', like.slice(-3).reverse()]].map(([label, v]) => (v.length ? `<div class="style-like"><span class="mu">${label}</span>${v.map(([o]) => `<span class="kin" title="${esc(who(o).name)}">${named(o)}</span>`).join('')}</div>` : '')).join('')}</a>`; };
  const grid = ids => { const cols = [...Object.keys(RATINGS), 'corner', ...KEYS]; return table([{label: 'Driver', w: 124, cls: 'l'}, {label: 'Rounds', w: 56, cls: 'c'}, {label: 'Team-<br>mates', w: 50, cls: 'c'}, {label: 'Distinct', w: 50, cls: 'c', title: 'How far his traits lie from the average driver, all together: about 1 is usual'}, ...cols.map(k => ({label: brief((RATINGS[k] || ALL[k])[0]), w: 56, cls: 'c', title: TITLES[k] + (RATINGS[k] ? '' : `. ${ALL[k][1]} to ${ALL[k][2].replace(/^[A-Z](?!-)/, m => m.toLowerCase())}`)}))], ids.map(id => { const d = who(id); return [driverCell(d.number, d.colour, d.family), cell(known[id].rounds, 'n'), cell(known[id].mates, 'n'), finite(apart(id)) ? cell(fixed(apart(id), 2), 'n') : '', ...cols.map(k => scoreCell(k, score(k, id), (r => (r ? {by: RATINGS[k] ? r[1] * RATINGS[k][3] : r[1] / spread[k][1] * 17, few: known[id].mates < 2} : null))(RATINGS[k] ? known[id].ratings?.[k] : known[id].style?.[at[k]])))]; }), {row: 27, cls: 'wrap styles', attrs: ids.map(id => `data-driver="${id}"`)}); };
  /** Each trait by the side that goes with the quicker lap, the most time first. */
  const paysTable = () => { const rows = COMPARED.map(k => ({k, ...worth(k)})).filter(r => r.quali && r.race).sort((x, y) => Number(y.quali[1]) - Number(x.quali[1]) || Math.abs(y.quali[0]) - Math.abs(x.quali[0])), side = r => (r.quali[0] < 0 ? -1 : 1), time = (g, way) => cell(`${g[0] * way < 0 ? '−' : ''}${fixed(Math.abs(g[0]), 3)}`, g[1] ? (g[0] * way > 0 ? 'g' : 'r') : 'n');
    return table([{label: 'Quicker with', w: 150, cls: 'l'}, {label: 'Qualifying<br>s a lap', w: 72, cls: 'c', title: 'Seconds quicker on a 90 s lap that go with 17 points more, between teammates. Grey: not sure'}, {label: 'Race<br>s a lap', w: 72, cls: 'c', title: 'The same in race pace'}], rows.map(r => [`<span title="${esc(ALL[r.k][0])}"${r.quali[1] ? '' : ' class="mu"'}>${r.k === 'corner' ? (side(r) > 0 ? 'High minimum speed' : 'Low minimum speed') : words([r.k, side(r)])}</span>`, time(r.quali, side(r)), time(r.race, side(r))]), {row: 27, sort: false}); };
  const scoresTable = ids => layout === 'scale' ? '' : grid(ids.filter(id => styled(id) || Object.keys(known[id].ratings).length));
  const body = () => { const ids = list(); return `<div class="style-cards">${ids.filter(styled).map(id => person(id, ids)).join('')}<button class="btn all" data-all>All ${ids.filter(styled).length} drivers</button></div><div class="grid gap-below">${card('Two traits', '<div id="plane"></div>', {cls: 's8', right: `<div class="picks">${picker('across', AXES, across, 'Trait along the bottom')}${picker('upward', AXES, upward, 'Trait up the side')}</div>`})}${card('Lap time by trait', paysTable(), {cls: 's4'})}</div>${card('Every trait', `<div id="traits">${scoresTable(ids)}</div>`, {right: `<div class="tools"><span class="mu">Career scores</span>${segmented('layout', LAYOUTS, layout)}</div>`})}`; };
  const scales = root => { if (layout === 'scale') plot($('#traits', root), 'Every driver on every trait', traitScales([...Object.keys(RATINGS), 'corner', ...KEYS].map(k => ({name: (RATINGS[k] || ALL[k])[0], low: RATINGS[k] ? 'Slower' : ALL[k][1], high: RATINGS[k] ? 'Faster' : ALL[k][2], about: ABOUT[k], title: TITLES[k], of: id => score(k, id), by: id => (RATINGS[k] ? (r => r && r[1] * RATINGS[k][3])(known[id].ratings?.[k]) : (r => r && r[1] / spread[k][1] * 17)(known[id].style?.[at[k]]))})), list().map(id => ({...who(id), id})))); };
  const draw = root => plot($('#plane', root), 'Drivers by two traits', scatter(list().filter(styled).map(id => { const d = who(id); return {name: d.name, tag: d.code, colour: d.colour, x: score(across, id), y: score(upward, id)}; }), {height: crowd === 'season' ? 420 : 560, xLabel: (RATINGS[across] || ALL[across])[0], yLabel: (RATINGS[upward] || ALL[upward])[0], format: said, unit: '', most: 100}));
  return {title: 'Driving style', heading: 'Driving style', bar: segmented('crowd', [['season', `${year} drivers`], ['all', 'Everyone since 2018']], crowd) + segmented('until', SPANS, String(until || '')) + picker('matched', MATCHED.map(([k, t]) => [k, 'Alike by ' + t.toLowerCase()]), matched, 'Alike by') + picker('order', orders(), order, 'Order'), html: all.length ? `<div id="crowd">${body()}</div>` : '<section class="card"><div class="wait"><p><b>No profiles yet</b></p></div></section>', mount(root) {
    const redraw = () => { $('#crowd', root).innerHTML = body(); draw(root); scales(root); };
    root.addEventListener('choose', e => { const {name: n, value: v} = e.detail; if (n === 'until') return void go({until: v}); if (n === 'crowd') { crowd = v; press(e); redraw(); for (const words of root.querySelectorAll(`[data-pick="order"] option:first-of-type span${order === 'usual' ? ', [data-pick="order"] selectedcontent span' : ''}`)) words.textContent = orders()[0][1]; } if (n === 'order') { order = v; redraw(); } if (n === 'matched') { matched = v; redraw(); } if (n === 'layout') {
      layout = v; press(e);
      const box = document.createElement('div');
      box.id = 'traits'; box.innerHTML = scoresTable(list());
      $('#traits', root).replaceWith(box);
      scales(root);
    } if (n === 'across') { across = v; draw(root); } if (n === 'upward') { upward = v; draw(root); } }); if (all.length) { draw(root); scales(root); }
    root.addEventListener('click', e => { if (e.target.closest('[data-all]')) { const all = e.target.closest('.style-cards'); all.classList.add('whole'); all.querySelector('a:nth-of-type(7)')?.focus({preventScroll: true}); return; }
    const id = e.target.closest('[data-driver]')?.dataset.driver; if (id && !e.target.closest('a,button')) void go({a: id, b: '', driver: '', year: 'career'}); });
  }};
}

/** Whole careers in the shape of one season, so the page below reads either: every driver with a career score, his seasons in place of his team, and teammates' gaps over all their seasons together. */
function lifetime(now, every, career) {
  const here = new Map(now.table.map((d, i) => [d.id, i])), people = career?.drivers || {}, pairs = new Map(), years = d => (d.seasons.length > 1 ? `${d.seasons[0]}–${String(d.seasons.at(-1)).slice(2)}` : String(d.seasons[0])), ids = Object.keys(people).filter(id => Object.keys(people[id].ratings).length).sort((x, y) => (here.get(x) ?? 99) - (here.get(y) ?? 99) || people[y].rounds - people[x].rounds);
  for (const f of every) for (const [a, b, rounds, gaps] of f?.pairs || []) { const p = pairs.get(a + '|' + b) || pairs.set(a + '|' + b, [a, b, 0, career.traits.map(() => [0, 0])]).get(a + '|' + b); p[2] += rounds; career.traits.forEach((k, i) => { const g = gaps[f.traits.indexOf(k)]; if (g) { const w = 1 / Math.max(g[1], 1e-6) ** 2; p[3][i][0] += g[0] * w; p[3][i][1] += w; } }); }
  const list = [...pairs.values()].map(([a, b, n, g]) => [a, b, n, g.map(([top, under]) => (under ? [top / under, 1 / Math.sqrt(under)] : null))]), driver = id => { const d = people[id]; return {id, name: d.name, family: here.has(id) ? now.driver(id).family : d.name.split(' ').slice(1).join(' ') || d.name, code: d.code, number: d.number, colour: here.has(id) ? now.driver(id).colour : teamHex(Math.max(...d.seasons), d.team), teamName: years(d)}; };
  return {file: {rounds: 25, traits: career?.traits || [], drivers: people, pairs: list}, s: {table: ids.map((id, i) => ({id, position: i + 1})), driver, teammates: list.map(([a, b, n]) => ({a, b, weekends: {length: n}})), cell: id => { const d = driver(id); return driverCell(d.number, d.colour, d.family); }}};
}

export async function style(ctx) {
  if (!ctx.params.a && !ctx.params.b && !ctx.params.driver) return everyone(ctx);
  const {params, go, data, year, href, yearParam} = ctx, lifelong = Boolean(ctx.career) || !Object.keys((await data.drivingStyle(year))?.drivers || {}).length, until = lifelong ? untilOf(params) : 0, [season0, every, before, types, career] = await Promise.all([loadSeason(ctx), Promise.all(SEASONS.map(y => data.drivingStyle(y))), data.teammatesBefore(), data.cornerStyle(lifelong ? 'career' + (until ? '-' + until : '') : year), data.careers(until)]), {s, file} = lifelong ? lifetime(season0, until ? every.filter((_, i) => SEASONS[i] <= until) : every, career) : {s: season0, file: await data.drivingStyle(year)}, known = file?.drivers || {}, at = Object.fromEntries((file?.traits || []).map((k, i) => [k, i]));
  const ids = s.table.map(d => d.id).filter(id => known[id]); if (!ids.length) return {title: 'Driving style', heading: 'Driving style', html: `<section class="card"><div class="wait"><p><b>No profiles for ${year}</b></p></div></section>`};
  const mateOf = id => { const t = s.teammates.filter(t => t.a === id || t.b === id).sort((x, y) => y.weekends.length - x.weekends.length)[0]; return t && (t.a === id ? t.b : t.a); };
  const first = ids.includes(params.a) ? params.a : ids.includes(params.driver) ? params.driver : ids[0], second = ids.includes(params.b) && params.b !== first ? params.b : (known[mateOf(first)] && mateOf(first)) || ids.find(i => i !== first), pairOf = [first, second], [a, b] = pairOf.map(s.driver);
  // A driver has a style for the season from a fifth of its qualifyings on.
  const total = file.rounds, seasonOf = (id, k) => (known[id]?.style && known[id].rounds >= total / 5 ? known[id].style[at[k]]?.[0] ?? NaN : NaN);
  const shown = ALL, styled = (file.rounds ? ids : []).filter(id => finite(seasonOf(id, 'corner'))), value = Object.fromEntries(Object.keys(shown).map(k => [k, new Map(styled.map(id => [id, seasonOf(id, k)]).filter(([, v]) => finite(v)))]));
  const spread = Object.fromEntries(Object.entries(value).map(([k, m]) => { const v = [...m.values()], mid = sum(v) / (v.length || 1); return [k, [mid, Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1]]; }));
  const far = (k, id) => (value[k]?.has(id) ? (value[k].get(id) - spread[k][0]) / spread[k][1] * shown[k][5] : NaN);
  const score = (k, id) => (RATINGS[k] ? (r => (r ? limit(50 + r[0] * RATINGS[k][3]) : NaN))(known[id]?.ratings?.[k]) : limit(50 + 17 * far(k, id)));
  /** The first against the second: {gap, sure}. Teammates by their own qualifyings together, anyone else with the car taken out. sure: well outside the margin. */
  const apart = (k, x, y) => {
    const both = file.pairs.find(p => (p[0] === x && p[1] === y) || (p[0] === y && p[1] === x)), own = RATINGS[k] ? null : both?.[3][at[k]]; if (own) return {gap: both[0] === x ? own[0] : -own[0], sure: Math.abs(own[0]) > 1.7 * own[1]};
    const of = id => (RATINGS[k] ? known[id]?.ratings?.[k] : known[id]?.style?.[at[k]]), p = of(x), q = of(y); return p && q ? {gap: p[0] - q[0], sure: Math.abs(p[0] - q[0]) > 1.4 * Math.hypot(p[1], q[1])} : null;
  };
  const unit = k => (RATINGS[k] ? RATINGS[k][1] : shown[k][3]), digits = k => (RATINGS[k] ? RATINGS[k][2] : shown[k][4]), name = k => (RATINGS[k] || shown[k])[0];
  const read = (k, id) => { if (RATINGS[k]) return ''; const d = value[k].get(id) - spread[k][0]; return `${fixed(Math.abs(d), digits(k))}${spaced(unit(k))}, ${(isTrait(k) ? ALL[k][d * ALL[k][5] < 0 ? 1 : 2] : d < 0 ? 'Slower' : 'Faster').toLowerCase()}`; };
  // The left column holds eight rows to the right one's nine: an eighth more air ends both level.
  /** How far a score may be off, in points. */
const rough = (k, id) => { const r = RATINGS[k] ? known[id]?.ratings?.[k] : known[id]?.style?.[at[k]]; return r ? (RATINGS[k] ? r[1] * RATINGS[k][3] : r[1] / spread[k][1] * 17) : NaN; }, usual = new Map();
  const margin = (k, id) => { const by = rough(k, id); if (!finite(by)) return null; if (!usual.has(k)) { const v = ids.map(x => rough(k, x)).filter(finite).sort((x, y) => x - y); usual.set(k, v[v.length >> 1]); } return lifelong ? {by, few: known[id].mates < 2} : {by, few: false, most: usual.get(k) * 1.25}; };
  /** Every driver on one line a trait, the two chosen in front with the range each may lie in, their scores and the gap between them. */
  const strips = (keys, field, airy = 1) => w => {
    const narrow = w < 560, left = narrow ? 0 : 152, right = narrow ? 96 : 176, tall = (narrow ? 62 : 46) * airy, h = keys.length * tall + 4, X = v => left + 8 + v / 100 * (w - left - right - 16), stops = []; let svg = '';
    keys.forEach((k, i) => {
      const y = i * tall + (narrow ? 34 : 18), follows = RATINGS[k] || TRAITS[k], ends = RATINGS[k] ? ['', ''] : shown[k].slice(1, 3), gap = apart(k, first, second), near = [];
      svg += follows ? `<g data-trait="${k}" class="${k === followed ? 'on' : ''}"><rect class="row-bg" x="-8" y="${y - (narrow ? 32 : 17)}" width="${w + 16}" height="${tall - 3}" rx="8"/>` : '';
      svg += text(0, narrow ? y - 18 : y + 4, name(k), {size: 13, weight: 600, fill: 'var(--ink)'}) + rect(X(0), y - 2, X(100) - X(0), 4, 'var(--track)', 2) + `<path d="M${X(50)},${y - 7}V${y + 7}" stroke="var(--muted)" stroke-opacity=".6"/>` + text(X(0), y + 19, ends[0], {size: 11});
      for (const id of field) { const v = score(k, id); if (!finite(v)) continue; const d = s.driver(id); near.push([X(v), y, d.name, [[name(k), said(v)], ...(read(k, id) ? [['From average', read(k, id)]] : [])], id === first ? 'var(--a)' : id === second ? 'var(--s)' : 'var(--muted)']); if (!pairOf.includes(id)) svg += `<circle cx="${X(v).toFixed(1)}" cy="${y}" r="3.5" fill="var(--muted)" fill-opacity=".5"/>`; }
      const [p, q] = pairOf.map(id => score(k, id)); for (const [v, id, fill] of [[q, second, 'var(--s)'], [p, first, 'var(--a)']]) { const r = finite(v) && margin(k, id); if (r) svg += rect(X(limit(v - r.by)), y - 6, X(limit(v + r.by)) - X(limit(v - r.by)), 12, fill, 6, 'fill-opacity=".2"'); } if (finite(p) && finite(q)) svg += rect(Math.min(X(p), X(q)), y - 2, Math.abs(X(p) - X(q)), 4, 'var(--ink)', 0, 'fill-opacity=".55"');
      if (finite(q)) svg += marker(X(q), y, 6.5, 'var(--s)', 'diamond'); if (finite(p)) svg += marker(X(p), y, 7, 'var(--a)');
      // Who is who, over the marks. Two marks close together have their names to either side; where the trait's own name is in the way, they go under.
      const close = finite(p) && finite(q) && Math.abs(X(p) - X(q)) < 32, mid = (X(p) + X(q)) / 2, under = v => narrow && (close ? mid - 28 : X(v) - 13) < name(k).length * 6.6 + 4, clear = v => (under(v) ? ends[0].length * 6 + 26 : 0), reach = Math.max(0, ...[p, q].filter(v => finite(v) && under(v)).map(v => (close ? mid + 28 : X(v) + 13)));
      const spot = v => Math.max(clear(v), X(v)), named = (v, code, fill, left) => (finite(v) ? text(close ? Math.max(clear(v), mid + (left ? -3 : 3)) : left || !finite(p) || !finite(q) ? spot(v) : Math.max(spot(v), spot(v === p ? q : p) + (under(p) === under(q) ? 28 : 0)), under(v) ? y + 19 : y - 11, code, {size: 10, weight: 700, anchor: close ? (left ? 'end' : 'start') : 'middle', fill}) : ''); svg += named(p, a.code, 'var(--a-text)', p <= q) + named(q, b.code, 'var(--s-text)', p > q); if (reach < X(100) - ends[1].length * 6) svg += text(X(100), y + 19, ends[1], {size: 11, anchor: 'end'});
      const e = w - (narrow ? 0 : 84); svg += text(e - 34, y + 4, said(p), {size: 14, weight: 700, anchor: 'end', fill: 'var(--a-text)'}) + text(e, y + 4, said(q), {size: 14, weight: 700, anchor: 'end', fill: 'var(--s-text)'});
      if (gap) svg += text(w, narrow ? y + 19 : y + 4, `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}`, {size: 12, weight: gap.sure ? 600 : 400, anchor: 'end', fill: gap.sure ? 'var(--ink)' : 'var(--muted)'});
      if (follows) svg += '</g>';
      stops.push({x: X(finite(p) ? p : 50), y, band: [0, y - (narrow ? 32 : 17), w, tall - 2], near, html: tipTable(TITLES[k], [[a.code, `${said(p)} ${offBy(margin(k, first))}`], [b.code, `${said(q)} ${offBy(margin(k, second))}`], ...(gap ? [['Apart', `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}${gap.sure ? '' : ', within the margin'}`]] : [])])});
    });
    // A row answers along its whole length, so every driver's dot can be read, not only those beside the first driver's.
    return {svg, w, h, stops, rows: true};
  };
  const marks = id => headline(k => far(k, id), k => Math.abs(value[k].get(id) - spread[k][0]) > 1.3 * known[id].style[at[k]][1], 6, 4).map(h => `<span class="chip${h[2] ? '' : ' mu'}">${words(h)}</span>`).join('');
  const season = kin(styled, far);
  const person = (d, cls) => { const row = s.table.find(x => x.id === d.id), like = styled.includes(d.id) ? season.most(d.id) : [], kin1 = ([id]) => `<span class="kin" title="${esc(s.driver(id).name)}">${tag(s.driver(id).code, s.driver(id).colour)}</span>`; return `<div class="person ${cls}">${photo(d, 84)}<div><h2>${mark(cls ? 'b' : 'a')}${esc(d.family)}</h2><div class="who">${pill(d.number, d.colour)}<span>${lifelong ? esc(d.teamName) : `${esc(d.teamName)}, P${row.position}`}</span></div><div class="marks">${marks(d.id)}</div>${like.length ? [['Most alike', like.slice(0, 3)], ['Most unlike', like.slice(-3).reverse()]].map(([label, v]) => `<div class="who likes"><span class="mu">${label}</span>${v.map(kin1).join('')}</div>`).join('') : ''}</div></div>`; };
  /** A gap to a teammate: + is more of what the column says. Pace is also better or worse, so it has a colour. */
  const gapCell = (k, v, sure) => { const t = (v >= 0 ? '+' : '') + fixed(v, digits(k)); return cell(sure ? `<b>${t}</b>` : t, !sure ? '' : isTrait(k) ? 'h4' : v > 0 ? 'g' : 'r'); };
  /** How alike the two are, whole and by half of the corner; the traits they are closest on, and those furthest between them, the sure ones first. */
  const between = () => {
    if (!styled.includes(first) || !styled.includes(second)) return ''; const every = COMPARED.map(k => ({k, wide: Math.abs(score(k, first) - score(k, second)), gap: apart(k, first, second)})).filter(x => finite(x.wide) && x.gap), far2 = [...every].sort((x, y) => Number(y.gap.sure) - Number(x.gap.sure) || y.wide - x.wide).slice(0, 6), near = [...every].sort((x, y) => x.wide - y.wide).filter(x => !far2.includes(x)).slice(0, 3);
    const gain = k => { const [t, sure] = whole.worth(k).quali || [], d = score(k, first) - score(k, second); return sure && Math.abs(d) >= 5 ? `<br><small title="His side of this trait goes with the quicker qualifying lap">Favours ${esc((t * d > 0 ? a : b).code)}</small>` : ''; };
    const one = ({k, gap}) => [`<span title="${esc(TITLES[k])}">${name(k)}</span>`, [first, second].map(id => said(score(k, id))).join('<i>–</i>'), {html: `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}</small>${gain(k)}<small>`}], all = season.score(first, second);
    return `<div class="likeness"><section><h3>Similarity</h3>${stats([['Technique', degree(all)], ['With speed', degree(season.score(first, second, 'all', 'pace'))], ['Into corners', degree(season.score(first, second, 'in'))], ['Out of corners', degree(season.score(first, second, 'out'))]], 'alike')}</section><section><h3>Closest</h3>${stats(near.map(one), 'close')}</section><section><h3>Furthest apart</h3>${stats(far2.map(one), 'apart')}</section></div>`;
  };
  const scoresOf = root => plot($('#everyone', root), 'Every driver on every trait', traitScales([...Object.keys(RATINGS), ...(styled.length ? ['corner', ...KEYS] : [])].map(k => ({name: name(k), low: RATINGS[k] ? 'Slower' : shown[k][1], high: RATINGS[k] ? 'Faster' : shown[k][2], about: ABOUT[k], title: TITLES[k], of: id => score(k, id), by: id => margin(k, id)?.by})), ids.map(id => ({...s.driver(id), id}))));
  const scaled = () => layout === 'scale' && against === 'field', tools = () => `<div class="tools">${layout === 'scale' ? '' : segmented('against', [['field', 'Against the field'], ['mate', 'Against the teammate']], against)}${segmented('layout', LAYOUTS, layout)}</div>`;
  const grid = () => {
    const cols = [...Object.keys(RATINGS), ...(styled.length ? ['corner', ...KEYS] : [])], list = ids.filter(id => cols.some(k => finite(score(k, id))));
    const own = (k, id) => { if (against === 'field') return score(k, id); const m = mateOf(id), d = known[m] && apart(k, id, m); if (!d) return NaN; return d.gap * (RATINGS[k] ? 1 : shown[k][5]); };
    const cells = k => list.map(id => { const v = own(k, id); return !finite(v) ? '' : against === 'field' ? scoreCell(k, v, margin(k, id)) : gapCell(k, v, apart(k, id, mateOf(id)).sure); });
    const made = cols.map(cells); return table([{label: 'Driver', w: 124, cls: 'l'}, ...cols.map(k => ({label: brief(name(k)) + (against === 'field' ? '' : `<br>${unit(k)}`), w: 58, cls: 'c', title: TITLES[k] + (RATINGS[k] ? '' : `. ${shown[k][1]} to ${shown[k][2].toLowerCase()}`)}))], list.map((id, i) => [s.cell(id), ...made.map(m => m[i])]), {row: 27, cls: 'wrap styles', selected: pairOf.map(id => list.indexOf(id)), attrs: list.map(id => `data-driver="${id}"`)});
  };
  /** A driver against each teammate he has had since 2007, their seasons together: pace throughout, style from 2018 on, and how many of them he differs from the same way. */
  const history = () => {
    const id = pairOf[historyOf === 'a' ? 0 : 1], paces = ['quali', 'race'], cols = [...paces, 'corner', ...KEYS], mates = new Map(), mate = (o, code) => mates.get(o) || mates.set(o, {code, years: new Set(), rounds: 0, at: cols.map(() => [0, 0])}).get(o), add = (m, k, gap, margin) => { const q = m.at[cols.indexOf(k)], w = 1 / Math.max(margin, 1e-6) ** 2; q[0] += gap * w; q[1] += w; };
    for (const f of every) for (const [x, y, rounds, gaps] of f?.pairs || []) { if (x !== id && y !== id) continue; const o = x === id ? y : x, m = mate(o, f.drivers[o]?.code || o); m.years.add(f.year); m.rounds += rounds; for (const k of cols.slice(2)) { const g = gaps[f.traits.indexOf(k)]; if (g) add(m, k, (x === id ? 1 : -1) * g[0], g[1]); } }
    for (const k of paces) for (const [y, p, q, gap, margin] of before?.[k] || []) { if (p !== id && q !== id) continue; const o = p === id ? q : p, m = mate(o, before.codes[o] || o); m.years.add(y); add(m, k, (p === id ? 1 : -1) * gap, margin); }
    const rows = [...mates.values()].sort((x, y) => Math.max(...y.years) - Math.max(...x.years) || y.rounds - x.rounds), made = rows.map(m => m.at.map(([top, under], i) => (under ? {gap: top / under * (ALL[cols[i]]?.[5] ?? 1), sure: Math.abs(top / under) > 1.7 / Math.sqrt(under)} : null))), of = k => RATINGS[k] || ALL[k];
    const span = v => (v.length > 1 ? `${Math.min(...v)}–${String(Math.max(...v)).slice(2)}` : v[0]), same = cols.map((_, i) => { const v = made.map(r => r[i]).filter(Boolean), up = v.filter(g => g.gap > 0).length; return v.length ? `${Math.max(up, v.length - up)}/${v.length}` : ''; });
    return table([{label: 'Teammate', w: 116, cls: 'l'}, ...cols.map(k => ({label: `${brief(of(k)[0])}<br>${unit(k)}`, w: 60, cls: 'c', title: RATINGS[k] ? `${of(k)[0]}. + is quicker than the teammate` : isTrait(k) ? `${TITLES[k]}. + is ${ALL[k][2].replace(/^[A-Z](?!-)/, m => m.toLowerCase())} against the teammate` : `${TITLES[k]}. + is quicker than the teammate`}))], [...rows.map((m, i) => [`<b>${esc(m.code)}</b> <span class="mu">${span([...m.years])}</span>`, ...made[i].map((g, j) => { return g ? gapCell(cols[j], g.gap, g.sure) : ''; })]), ...(rows.length > 1 ? [['<span class="mu">Same direction</span>', ...same]] : [])], {row: 27, cls: 'wrap styles', sort: false});
  };
  /** A trait of the two in slow corners and in fast ones, each against the season's other drivers there. */
  const byCorner = () => {
    const keys = KEYS.filter(k => types.traits.includes(k + '.s')), of = (k, id) => { const i = types.traits.indexOf(k), v = styled.map(o => types.drivers[o]?.[i]?.[0]).filter(finite), mid = sum(v) / (v.length || 1), wide = Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1, x = types.drivers[id]?.[i]?.[0]; return finite(x) && styled.includes(id) ? limit(50 + 17 * (x - mid) / wide * ALL[k.slice(0, -2)][5]) : NaN; };
    const halves = [['Slow', '.s'], ['Fast', '.f']], gutter = {label: '<span class="sr">, </span>', w: 6};
    return table([{label: '', w: innerWidth < 360 ? 96 : 124, cls: 'l'}, ...halves.flatMap(([t], h) => [...(h ? [gutter] : []), ...pairOf.map((id, i) => ({label: `${t}<br><span class="whose">${mark(i ? 'b' : 'a')}${esc(s.driver(id).code)}</span>`, w: 34, cls: 'c'}))])], keys.map(k => [`<span title="${esc(TITLES[k])}">${name(k)}</span>`, ...halves.flatMap(([, t], h) => [...(h ? [''] : []), ...pairOf.map(id => scoreCell(k, of(k + t, id)))])]), {row: 27, cls: 'wrap picks-trait', sort: false, selected: [keys.indexOf(followed)], attrs: keys.map(k => `data-trait="${k}"`)});
  };
  /** One trait or rating of the two in every season since 2018, each season against its own drivers. */
  const seasonal = root => {
    const k = followed, of = (f, id) => { const d = f?.drivers[id]; if (!d) return null; if (RATINGS[k]) return d.ratings[k] ? limit(50 + d.ratings[k][0] * RATINGS[k][3]) : null; const i = f.traits.indexOf(k), own = o => (f.drivers[o].style && f.drivers[o].rounds >= f.rounds / 5 ? f.drivers[o].style[i]?.[0] : null), v = Object.keys(f.drivers).map(own).filter(finite), mid = sum(v) / (v.length || 1), wide = Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1, x = own(id); return finite(x) ? limit(50 + 17 * (x - mid) / wide * ALL[k][5]) : null; };
    plot($('#seasons', root), `${name(k)} of ${a.family} and ${b.family} by season`, lines([a, b].map((d, i) => ({name: d.name, tag: d.code, colour: i ? 'var(--s)' : 'var(--a)', shape: i ? 'diamond' : undefined, values: every.map(f => of(f, d.id))})), SEASONS.map(String), {height: 272, lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100], format: said, dots: true, bridge: true}));
  };
  /** Whom each of the two drives like, over whole careers and among everyone since 2018: the closest eight, what they share, and the nearest by half of the corner. */
  const whole = careerOf(career), relatives = id => {
    if (!whole.styled(id)) return ''; const keys = (HALVES[corner] || KEYS).filter(isTrait), name = esc(s.driver(id).family), list = whole.alike.most(id, undefined, corner, matched);
    const face = o => { const d = whole.known[o], hex = s.table.some(x => x.id === o) ? s.driver(o).colour : teamHex(Math.max(...d.seasons), d.team); return `<span title="${esc(d.name)}">${tag(d.code, hex)}</span>`; };
    // Speed kept for the entry or the exit is said in the half it is about, a light throttle on the way in.
    const say = v => v.filter(([k, x]) => corner === 'all' || k !== 'balance' || (corner === 'in') === (x < 0)).slice(0, 2).map(q => `<span>${words(q)}</span>`).join(''), row = ([o]) => [`<span class="who">${face(o)}<b>${esc(s.table.some(x => x.id === o) ? s.driver(o).family : whole.known[o].name.split(' ').slice(1).join(' ') || whole.known[o].name)}</b></span>`, `<span class="habits">${say(shared(whole.far, id, o, 4, keys))}</span>`, `<span class="habits mu">${say(unlike(whole.far, id, o, 4, keys))}</span>`];
    const part = (label, rows) => table([{label, w: 128, cls: 'l'}, {label: `Like ${name}`, w: 142, cls: 'l'}, {label: `Unlike ${name}`, w: 142, cls: 'l'}], rows.map(row), {row: 42, sort: false});
    return `<div><h3>${mark(id === first ? 'a' : 'b')}${name}</h3>${part('Most alike', list.slice(0, 6))}${part('Most unlike', list.slice(-2).reverse())}</div>`;
  };
  const all = Object.keys(RATINGS), key = {right: pairKey(a.code, b.code)}; setPair(a.colour, b.colour); const html = `<div class="grid pair-page"${styled.length ? ` data-part="${part}"` : ''}>${card('', `<div class="versus style-head">${person(a, '')}${person(b, 'side-b')}</div>${between()}`)}${styled.length ? `<div class="part-tabs">${segmented('part', [['braking', 'Braking'], ['throttle', 'Throttle'], ['pace', 'Pace'], ['cornering', 'Cornering']], part)}</div>` : ''}
    ${styled.length ? `<div class="col fill s6 full">${card('Braking', '<div id="braking"></div>', {...key, of: 'braking'})}${card('Throttle', '<div id="throttle"></div>', {...key, of: 'throttle'})}</div>` : ''}<div class="col fill ${styled.length ? 's6' : 's12'} full">${card('Pace', '<div id="rating"></div>', {...key, of: 'pace'})}${styled.length ? card('Cornering', '<div id="cornering"></div>', {...key, of: 'cornering'}) : ''}</div>
    ${!lifelong&&styled.length ? card('Qualifying evidence','<div id="example"><button class="btn" data-example>Choose a weekend</button></div>') : ''}
    ${styled.length ? `<div class="col fill s6 full">${card('Season by season', '<div id="seasons"></div>', {right: picker('followed', CHOICES([...Object.keys(RATINGS), ...KEYS]), followed, 'Trait')})}</div><div class="col fill s6 full">${types ? card('Slow and fast corners', byCorner()) : ''}</div>` : ''}
    ${styled.length && pairOf.some(whole.styled) ? card('Drives like', `<div class="relatives" id="relatives">${pairOf.map(relatives).join('')}</div>`, {right: `<div class="tools">${segmented('matched', MATCHED, matched)}${segmented('corner', [['all', 'Whole corner'], ['in', 'Into corners'], ['out', 'Out of corners']], corner)}</div>`}) : ''}
    ${card('Every driver', `<div id="everyone">${scaled() ? '' : grid()}</div>`, {right: `<div id="every-tools">${tools()}</div>`})}${styled.length ? card('Every teammate since 2007', `<div id="history">${history()}</div>`, {right: segmented('history', [['a', a.family], ['b', b.family]], historyOf)}) : ''}</div>`;
  const people = ids.map(id => (d => [id, innerWidth < 700 ? d.family : d.name, pill(d.number, d.colour)])(s.driver(id)));
  return {title: `Style, ${a.family} and ${b.family}${lifelong ? ', career' : ''}`, heading: 'Driving style', bar: `${picker('a', people, first, 'First driver')}<span class="mu">and</span>${picker('b', people, second, 'Second driver')}${lifelong ? segmented('until', SPANS, String(until || '')) : ''}`, right: `<a class="btn float" href="${href('drivers', 'style', {...yearParam, ...spanParam(until)})}">All drivers</a><a class="btn float" href="${href('drivers', 'head-to-head', {...yearParam, a: first, b: second})}">Head to head</a>`, html, mount(root) {
    const box=$('#example',root);
    box?.querySelector('[data-example]').addEventListener('click',async()=>{
      box.textContent='Loading weekends…';
      try {
        const {examples}=await import('../style-example.js');
        await examples(box,ctx,[a.code,b.code],TRAITS,k=>pairOf.map(id=>{
          const m=margin(k,id)?.by;
          return finite(score(k,id))?said(score(k,id))+(finite(m)?' ± '+fixed(m,1):''):'—';
        }));
      } catch { box.textContent='Weekend list unavailable'; }
    });
    // A row of the slow and fast table shows its trait over the seasons beside it.
    const follow = k => { followed = k; $('[data-pick="followed"]', root).value = k; for (const row of root.querySelectorAll('[data-trait]')) row.classList.toggle('on', row.dataset.trait === k); seasonal(root); };
    // Two who did not share a car this season are set beside each other by career: one season says too little across teams. The season can still be chosen after.
    const pick = (x, y) => void go({a: x, b: y, driver: '', ...(lifelong || s.teammates.some(t => (t.a === x && t.b === y) || (t.a === y && t.b === x)) || ![x, y].every(id => career?.drivers[id]?.style) ? {} : {year: 'career'})});
    root.addEventListener('choose', e => { const {name: n, value: v} = e.detail; if (n === 'until') return void go({until: v}); if (n === 'a') pick(v, v === second ? first : mateOf(first) === second && known[mateOf(v)] ? mateOf(v) : second); if (n === 'b') pick(v === first ? second : first, v); if (n === 'against') { against = v; press(e); $('#everyone', root).innerHTML = grid(); } if (n === 'layout') { layout = v; if (v === 'scale') against = 'field'; const old = $('#everyone', root), box = old.cloneNode(false); box.className = ''; old.replaceWith(box); $('#every-tools', root).innerHTML = tools(); if (scaled()) scoresOf(root); else box.innerHTML = grid(); } if (n === 'history') { historyOf = v; press(e); $('#history', root).innerHTML = history(); } if (n === 'corner' || n === 'matched') { if (n === 'corner') corner = v; else matched = v; press(e); $('#relatives', root).innerHTML = pairOf.map(relatives).join(''); } if (n === 'followed') follow(v); if (n === 'part') { part = v; press(e); $('.pair-page', root).dataset.part = v; } }); if (styled.length) seasonal(root);
    // A row of the table brings that driver and his teammate up.
    root.addEventListener('click', e => { const trait = e.target.closest('[data-trait]')?.dataset.trait; if (trait) follow(trait); const id = e.target.closest('[data-driver]')?.dataset.driver; if (id && !e.target.closest('a,button')) void go({a: id, b: known[mateOf(id)] ? mateOf(id) : first === id ? second : first, driver: ''}); });
    if (styled.length) for (const [id, keys, words] of [['braking', BRAKING, 'Braking'], ['throttle', THROTTLE, 'Throttle'], ['cornering', CORNERING, 'Cornering']]) plot($('#' + id, root), `${words} of ${a.family} and ${b.family} among every driver`, strips(Object.keys(keys), styled, id === 'cornering' ? 1 : 9 / 8));
    if (scaled()) scoresOf(root);
    plot($('#rating', root), `Ratings of ${a.family} and ${b.family}`, strips(styled.length ? [...all, ...Object.keys(BANDS)] : all, ids, styled.length ? 1 : 1.24));
  }};
}
