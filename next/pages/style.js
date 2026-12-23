// Driving style: how two drivers take a corner, and how good they are with the car taken out. One season at a time.
import {$, card, picker, table, cell, photo, pill, segmented, driverCell, heatStep, esc, fixed, finite, sum, tag, mark, pairKey, teamHex, lean, gauge, stats, thisSeason} from '../core.js';
import {lines, plot, scatter, text, rect, marker, tipTable} from '../charts.js';
import {loadSeason} from '../season-model.js';
import {setPair} from '../lap-colours.js';
import {press} from './telemetry.js';

/** Style traits by part of the corner: name, what the low and the high end mean, the unit of a difference, its decimals, which way the measured value runs, and the words for a driver far to one side. */
const BRAKING = {
  brake: ['Braking point', 'Early', 'Late', 'm', 1, -1, 'Brakes early', 'Brakes late'], force: ['Braking force', 'Soft', 'Hard', 'g', 3, 1, 'Soft on the brake', 'Hard on the brake'],
  trail: ['Trail braking', 'Short', 'Long', 's', 3, 1, 'Brakes in a straight line', 'Trail brakes'], release: ['Brake release', 'Early', 'Late', 'm', 1, -1, 'Off the brake early', 'Late off the brake'], down: ['Downshifts', 'Early', 'Late', 'm', 1, -1, 'Early downshifts', 'Late downshifts'],
}, CORNERING = {
  balance: ['Entry/exit speed', 'Entry', 'Exit', 'km/h', 1, -1, 'High entry speed', 'High exit speed'],
  shape: ['Corner shape', 'V', 'U', 's', 3, 1, 'V-shaped corners', 'U-shaped corners'], coast: ['Coasting', 'Short', 'Long', 's', 3, 1, 'Hardly coasts', 'Coasts long'],
}, THROTTLE = {
  hold: ['Maintenance throttle', 'Little', 'Much', 's', 3, 1, 'Little maintenance throttle', 'Much maintenance throttle'],
  throttle: ['First throttle', 'Late', 'Early', 'm', 1, -1, 'Late on the throttle', 'Early on the throttle'], ramp: ['Throttle build', 'Slow', 'Quick', 's', 3, -1, 'Slow throttle build', 'Quick throttle build'],
  full: ['Full throttle', 'Late', 'Early', 'm', 1, -1, 'Late to full throttle', 'Early to full throttle'], part: ['Part throttle', 'Little', 'Much', '%', 1, 1, 'On-off throttle', 'Feathers the throttle'], revs: ['Upshift', 'Low', 'High', 'rpm', 0, 1, 'Short-shifts', 'Shifts at high revs'],
}, TRAITS = {...BRAKING, ...CORNERING, ...THROTTLE};
/** Corner speed goes with pace, not style: it follows the qualifying gap (.79), and with that taken out little is left of the driver (.35). */
const BANDS = {corner: ['Minimum speed', 'Low', 'High', 'km/h', 1, 1], slow: ['Slow corners', 'Low', 'High', 'km/h', 1, 1], medium: ['Medium corners', 'Low', 'High', 'km/h', 1, 1], fast: ['Fast corners', 'Low', 'High', 'km/h', 1, 1]};
/** Ratings: 50 is the season's average driver. Points for each unit: a tenth of a percent of a lap is 7. */
const RATINGS = {quali: ['Qualifying', '%', 2, 70], race: ['Race pace', '%', 2, 70], tyre: ['Tyre care', 's', 2, 150]};
const TITLES = {brake: 'Where braking starts, before the corner', force: 'Deceleration over the first half of the speed lost, in heavy braking zones', trail: 'Time on the brake while the car is already turning', release: 'How close to the slowest point the brake comes off', down: 'How close to the slowest point the gears go down', corner: 'Lowest speed in the corner', balance: 'Speed on the way in against speed on the way out', shape: 'Time spent near the lowest speed: short is a V, long is a U', coast: 'Time on neither pedal between brake and throttle', hold: 'Time on a light throttle around the slowest point', throttle: 'Where the throttle first opens, from the slowest point', ramp: 'Time from first to full throttle', full: 'From the slowest point to full throttle', part: 'Share of the lap on part throttle', revs: 'Revs at an upshift on full throttle', slow: 'Lowest speed, corners under 120 km/h', medium: 'Lowest speed, corners of 120 to 200 km/h', fast: 'Lowest speed, corners over 200 km/h', quali: 'Lap time in qualifying, the car taken out', race: 'Race pace, the car taken out', tyre: 'Lost on a lap to a 10-lap-old set, the car taken out'};
const ALL = {...TRAITS, ...BANDS};
let against = 'field', historyOf = 'a', crowd = 'season', across = 'release', upward = 'ramp', followed = 'brake', order = 'usual';
/** Every trait to choose from, by part of the corner. */
const CHOICES = keys => keys.map(k => [k, (RATINGS[k] || ALL[k])[0]]);
const limit = v => Math.max(1, Math.min(99, v)), KEYS = Object.keys(TRAITS);
/** Traits that say nearly the same between teammates (.78 to .91): a headline states one of them, and in likeness each counts half. */
const TWINS = {trail: ['release'], release: ['trail', 'coast'], coast: ['release'], ramp: ['full', 'part'], full: ['ramp'], part: ['ramp']}, WEIGHT = k => (TWINS[k] ? .5 : 1);
/** The words for what sets a driver apart, strongest first: [[trait, how far, firm]]. firm: further from the middle than 1.3 times its margin, nine in ten sure of the side. Up to `least`, the strongest of the others stand behind, set in grey. */
const headline = (far, firm, most, least = 0) => { const v = KEYS.map(k => [k, far(k)]).filter(([, x]) => finite(x)).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).map(([k, x]) => [k, x, Math.abs(x) > .7 && firm(k)]).sort((x, y) => Number(y[2]) - Number(x[2])).reduce((had, q) => (had.some(h => TWINS[q[0]]?.includes(h[0])) ? had : [...had, q]), []), sure = v.filter(q => q[2]).slice(0, most); return [...sure, ...v.filter(q => !q[2]).slice(0, Math.max(0, least - sure.length))]; };
/** How alike two drivers' patterns are, 1 the same and -1 the opposite: what stands out counts, not how far. */
const likeness = (x, y) => { let both = 0, one = 0, two = 0; for (const k of KEYS) { const p = x(k) || 0, q = y(k) || 0; both += WEIGHT(k) * p * q; one += WEIGHT(k) * p * p; two += WEIGHT(k) * q * q; } return both / Math.sqrt(one * two || 1); };
/** How far a driver's traits lie from the average driver's, all together: about 1 is usual. */
const distance = far => { const v = KEYS.map(k => [far(k), WEIGHT(k)]).filter(([x]) => finite(x)); return Math.sqrt(sum(v.map(([x, w]) => w * x * x)) / (sum(v.map(([, w]) => w)) || 1)); };
const brief = name => ({Downshifts: 'Down-shifts', Qualifying: 'Quali', 'Maintenance throttle': 'Maint. throttle', 'Entry/exit speed': 'Entry/<br>exit'})[name] || name;
/** A pace rating goes from 0 to 99 and more is better. A trait has two sides and neither is better: it says its side and how far out it is, 0 the average driver and 100 the far end. */
const isTrait = k => k in TRAITS, sided = v => (v - 50) * 100 / 49, side = (k, v) => ALL[k][v < 50 ? 1 : 2], reach = v => Math.min(100, Math.round(Math.abs(sided(v))));
const said = (k, v) => (!finite(v) ? '–' : !isTrait(k) ? fixed(v, 0) : reach(v) ? `${side(k, v)} ${reach(v)}` : '0');
const shade = v => (v >= 67 || v <= 33 ? 'h' + Math.round(2 + Math.min(4, (Math.abs(v - 50) - 17) / 8)) : ''), scoreCell = (k, v) => (!finite(v) ? '' : isTrait(k) ? twoLine(reach(v), reach(v) ? side(k, v) : '', v - 50, shade(v)) : cell(fixed(v, 0), (n => (n ? 'h' + n : ''))(heatStep(v, 20, 90, true))));
/** A number with its side underneath; `order` is what the column sorts by. */
const twoLine = (value, under, order, state) => `<span class="q two ${state}" data-v="${order.toFixed(4)}">${value}<small>${under}</small></span>`;
/** An axis from one side of a trait to the other: the ends named, how far out in between. */
const axis = k => v => (Math.abs(v) >= 100 ? ALL[k][v < 0 ? 1 : 2] : String(Math.abs(v)));
const spaced = unit => (unit === '%' ? '%' : ' ' + unit);
const words = ([k, v]) => TRAITS[k][v < 0 ? 6 : 7];
const SEASONS = Array.from({length: thisSeason() - 2017}, (_, i) => 2018 + i);
/** Every driver since 2018 by his whole career: scores from 1 to 99, 50 the average of those with five qualifyings or more. */
function careerOf(file) {
  const known = file?.drivers || {}, at = Object.fromEntries((file?.traits || []).map((k, i) => [k, i])), styled = id => Boolean(known[id]?.style && known[id].rounds >= 5), all = Object.keys(known).filter(styled);
  const value = (k, id) => (styled(id) ? known[id].style[at[k]]?.[0] : null) ?? NaN, spread = Object.fromEntries([...KEYS, 'corner'].map(k => { const v = all.map(id => value(k, id)).filter(finite), mid = sum(v) / (v.length || 1); return [k, [mid, Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1]]; }));
  const far = (k, id) => (value(k, id) - spread[k][0]) / spread[k][1] * ALL[k][5], score = (k, id) => (RATINGS[k] ? (r => (r ? limit(50 + r[0] * RATINGS[k][3]) : NaN))(known[id]?.ratings?.[k]) : limit(50 + 17 * far(k, id)));
  return {known, at, styled, all, value, spread, far, score};
}
/** One driver's career scores for his profile: pace, then each part of the corner. Empty without a style. */
export async function styleSummary(data, id) {
  const {known, styled, score} = careerOf(await data.careers()); if (!styled(id)) return null;
  const part = (title, keys) => `<section><h3>${title}</h3>${keys.map(k => [k, score(k, id)]).filter(([, v]) => finite(v)).map(([k, v]) => `<div title="${esc(TITLES[k])}"><span>${(RATINGS[k] || ALL[k])[0]}</span><small class="mu">${isTrait(k) ? side(k, v) : ''}</small>${isTrait(k) ? lean(v) : gauge(v)}<b>${isTrait(k) ? reach(v) : fixed(v, 0)}</b></div>`).join('')}</section>`;
  return {seasons: known[id].seasons, html: `<div class="style-parts">${part('Pace', [...Object.keys(RATINGS), 'corner'])}${part('Braking', Object.keys(BRAKING))}${part('Cornering', Object.keys(CORNERING))}${part('Throttle', Object.keys(THROTTLE))}</div>`};
}

/** Every driver by his whole career since 2018: what sets him apart, who drives like him, and every trait. */
async function everyone(ctx) {
  const {data, year, href, yearParam, go} = ctx, [s, file] = await Promise.all([loadSeason(ctx), data.careers()]), {known, at, styled, all, value, spread, far, score} = careerOf(file), here = s.table.map(d => d.id), apart = id => (styled(id) ? distance(k => far(k, id)) : NaN);
  const who = id => { const d = known[id], now = here.includes(id) && s.driver(id); return now || {id, name: d.name, family: d.name.split(' ').slice(1).join(' ') || d.name, code: d.code, number: d.number, colour: teamHex(Math.max(...d.seasons), d.team), teamName: ''}; };
  const near = (id, ids) => ids.filter(o => o !== id && styled(o)).map(o => [o, likeness(k => far(k, id), k => far(k, o))]).sort((x, y) => y[1] - x[1]), named = id => { const d = who(id); return `<span title="${esc(d.name)}">${tag(d.code, d.colour)}</span>`; };
  const years = d => (d.seasons.length > 1 ? `${d.seasons[0]}–${String(d.seasons.at(-1)).slice(2)}` : d.seasons[0]), open = id => { const d = known[id], y = here.includes(id) ? year : Math.max(...d.seasons); return href('drivers', 'style', {...(y === year ? yearParam : {year: y}), a: id}); };
  const list = () => { const ids = crowd === 'season' ? here.filter(id => known[id]) : [...all].sort((x, y) => known[y].rounds - known[x].rounds); return order === 'usual' ? ids : ids.sort((x, y) => (apart(y) || 0) - (apart(x) || 0)); };
  const orders = () => [['usual', crowd === 'season' ? 'By championship' : 'By experience'], ['distinct', 'Most distinctive first']];
  const person = (id, ids) => { const d = who(id), k = known[id], like = near(id, ids); return `<a class="card style-card" href="${open(id)}"><div class="style-who">${photo(d, 56)}<div><h2>${esc(d.family)}</h2><div class="who">${pill(d.number, d.colour)}<span class="mu">${years(k)}</span></div></div></div><ul>${headline(t => far(t, id), t => Math.abs(value(t, id) - spread[t][0]) > 1.3 * known[id].style[at[t]][1], 6, 4).map(h => `<li${h[2] ? '' : ' class="mu"'}><span>${words(h)}</span>${lean(score(h[0], id))}<b>${reach(score(h[0], id))}</b></li>`).join('')}</ul><div class="style-like"><span class="mu">Most alike</span>${like.slice(0, 3).map(([o]) => named(o)).join('')}</div></a>`; };
  const grid = ids => { const cols = [...Object.keys(RATINGS), 'corner', ...KEYS]; return table([{label: 'Driver', w: 124, cls: 'l'}, {label: 'Rounds', w: 56, cls: 'c'}, {label: 'Team-<br>mates', w: 50, cls: 'c'}, {label: 'Distinct', w: 50, cls: 'c', title: 'How far his traits lie from the average driver, all together: about 1 is usual'}, ...cols.map(k => ({label: brief((RATINGS[k] || ALL[k])[0]), w: 56, cls: 'c', title: TITLES[k] + (RATINGS[k] ? '' : `. ${ALL[k][1]} to ${ALL[k][2].toLowerCase()}`)}))], ids.map(id => { const d = who(id); return [driverCell(d.number, d.colour, d.family), cell(known[id].rounds, 'n'), cell(known[id].mates, 'n'), finite(apart(id)) ? cell(fixed(apart(id), 2), 'n') : '', ...cols.map(k => scoreCell(k, score(k, id)))]; }), {row: 36, cls: 'wrap styles', attrs: ids.map(id => `data-driver="${id}"`)}); };
  const body = () => { const ids = list(); return `<div class="style-cards">${ids.filter(styled).map(id => person(id, ids)).join('')}</div>${card('Two traits', '<div id="plane"></div>', {cls: 'gap-below', right: `<div class="picks">${picker('across', CHOICES(KEYS), across, 'Trait along the bottom')}${picker('upward', CHOICES(KEYS), upward, 'Trait up the side')}</div>`})}${card('Every trait', grid(ids))}`; };
  const draw = root => plot($('#plane', root), 'Drivers by two traits', scatter(list().filter(styled).map(id => { const d = who(id); return {name: d.name, tag: d.code, colour: d.colour, x: sided(score(across, id)), y: sided(score(upward, id))}; }), {height: crowd === 'season' ? 420 : 560, xLabel: ALL[across][0], yLabel: ALL[upward][0], formatX: axis(across), formatY: axis(upward), sayX: v => said(across, 50 + v * .49), sayY: v => said(upward, 50 + v * .49), unit: '', least: -100, most: 100}));
  return {title: 'Driving style', heading: 'Driving style', bar: segmented('crowd', [['season', String(year)], ['all', 'Everyone since 2018']], crowd) + picker('order', orders(), order, 'Order'), html: all.length ? `<div id="crowd">${body()}</div>` : '<section class="card"><div class="wait"><p><b>No profiles yet</b></p></div></section>', mount(root) {
    root.addEventListener('choose', e => { const {name: n, value: v} = e.detail; if (n === 'crowd') { crowd = v; press(e); $('#crowd', root).innerHTML = body(); $('[data-pick="order"] option', root).textContent = orders()[0][1]; draw(root); } if (n === 'order') { order = v; $('#crowd', root).innerHTML = body(); draw(root); } if (n === 'across') { across = v; draw(root); } if (n === 'upward') { upward = v; draw(root); } }); if (all.length) draw(root);
    root.addEventListener('click', e => { const id = e.target.closest('[data-driver]')?.dataset.driver; if (id && !e.target.closest('a,button')) { const y = here.includes(id) ? year : Math.max(...known[id].seasons); void go({a: id, b: '', driver: '', ...(y === year ? {} : {year: y})}); } });
  }};
}

export async function style(ctx) {
  if (!ctx.params.a && !ctx.params.b && !ctx.params.driver) return everyone(ctx);
  const {params, go, data, year, href, yearParam} = ctx, [s, file, every, before, types] = await Promise.all([loadSeason(ctx), data.drivingStyle(year), Promise.all(SEASONS.map(y => data.drivingStyle(y))), data.teammatesBefore(), data.cornerStyle(year)]), known = file?.drivers || {}, at = Object.fromEntries((file?.traits || []).map((k, i) => [k, i]));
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
  // The right column holds ten rows to the left one's eleven: a tenth more air ends both level.
  /** Every driver on one line a trait, the two chosen in front, with their scores and the gap between them. */
  const strips = (keys, field, airy = 1) => w => {
    const narrow = w < 560, left = narrow ? 0 : 148, right = narrow ? 104 : 204, tall = (narrow ? 62 : 46) * airy, h = keys.length * tall + 4, X = v => left + 8 + v / 100 * (w - left - right - 16), stops = []; let svg = '';
    keys.forEach((k, i) => {
      const y = i * tall + (narrow ? 34 : 18), ends = RATINGS[k] ? ['', ''] : shown[k].slice(1, 3), gap = apart(k, first, second), near = [];
      svg += text(0, narrow ? y - 18 : y + 4, name(k), {size: 13, weight: 650, fill: 'var(--ink)'}) + rect(X(0), y - 2, X(100) - X(0), 4, 'var(--track)', 2) + `<path d="M${X(50)},${y - 7}V${y + 7}" stroke="var(--muted)" stroke-opacity=".6"/>` + text(X(0), y + 19, ends[0], {size: 11}) + text(X(100), y + 19, ends[1], {size: 11, anchor: 'end'});
      for (const id of field) { const v = score(k, id); if (!finite(v)) continue; const d = s.driver(id); near.push([X(v), y, d.name, [[isTrait(k) ? name(k) : 'Rating', said(k, v)], ...(read(k, id) ? [['From average', read(k, id)]] : [])], id === first ? 'var(--a)' : id === second ? 'var(--s)' : 'var(--muted)']); if (!pairOf.includes(id)) svg += `<circle cx="${X(v).toFixed(1)}" cy="${y}" r="3.5" fill="var(--muted)" fill-opacity=".5"/>`; }
      const [p, q] = pairOf.map(id => score(k, id)); if (finite(p) && finite(q)) svg += rect(Math.min(X(p), X(q)), y - 2, Math.abs(X(p) - X(q)), 4, 'var(--ink)', 0, 'fill-opacity=".55"');
      if (finite(q)) svg += marker(X(q), y, 6.5, 'var(--s)', 'diamond'); if (finite(p)) svg += marker(X(p), y, 7, 'var(--a)');
      const e = w - (narrow ? 0 : 92); for (const [v, x, fill] of [[p, e - 50, 'var(--a-text)'], [q, e, 'var(--s-text)']]) { svg += text(x, y + 4, !finite(v) ? '–' : isTrait(k) ? String(reach(v)) : fixed(v, 0), {size: 14, weight: 700, anchor: 'end', fill}); if (isTrait(k) && finite(v) && reach(v)) svg += text(x, y - 11, side(k, v), {size: 11, anchor: 'end'}); }
      if (gap) svg += text(w, narrow ? y + 19 : y + 4, `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}`, {size: 12, weight: gap.sure ? 650 : 400, anchor: 'end', fill: gap.sure ? 'var(--ink)' : 'var(--muted)'});
      stops.push({x: X(finite(p) ? p : 50), y, band: [0, y - (narrow ? 32 : 17), w, tall - 2], near, html: tipTable(TITLES[k], [[a.code, said(k, p)], [b.code, said(k, q)], ...(gap ? [['Apart', `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}${gap.sure ? '' : ', within the margin'}`]] : [])])});
    });
    // A row answers along its whole length, so every driver's dot can be read, not only those beside the first driver's.
    return {svg, w, h, stops, rows: true};
  };
  const marks = id => headline(k => far(k, id), k => Math.abs(value[k].get(id) - spread[k][0]) > 1.3 * known[id].style[at[k]][1], 6, 4).map(h => `<span class="chip${h[2] ? '' : ' mu'}">${words(h)}</span>`).join('');
  const alike = id => styled.filter(o => o !== id).map(o => [o, likeness(k => far(k, id), k => far(k, o))]).sort((x, y) => y[1] - x[1]);
  const person = (d, cls) => { const row = s.table.find(x => x.id === d.id), like = styled.includes(d.id) && alike(d.id)[0]; return `<div class="person ${cls}">${photo(d, 84)}<div><h2>${mark(cls ? 'b' : 'a')}${esc(d.family)}</h2><div class="who">${pill(d.number, d.colour)}<span>${esc(d.teamName)}, P${row.position}</span></div><div class="marks">${marks(d.id)}</div>${like ? `<div class="who mu">Most alike ${tag(s.driver(like[0]).code, s.driver(like[0]).colour)}</div>` : ''}</div></div>`; };
  /** A gap to a teammate, positive towards a trait's high end. Pace is better or worse, so it has a sign and a colour; a trait says its side. */
  const gapCell = (k, v, sure) => { const strong = t => (sure ? `<b>${t}</b>` : t); return isTrait(k) ? twoLine(strong(fixed(Math.abs(v), digits(k))), v ? ALL[k][v < 0 ? 1 : 2] : '', v, sure ? 'h4' : '') : cell(strong((v >= 0 ? '+' : '') + fixed(v, digits(k))), !sure ? '' : v > 0 ? 'g' : 'r'); };
  /** What sets the two apart most: how alike they are, then the traits furthest between them, the sure ones first. */
  const between = () => {
    if (!styled.includes(first) || !styled.includes(second)) return ''; const far2 = KEYS.map(k => ({k, wide: Math.abs(score(k, first) - score(k, second)), gap: apart(k, first, second)})).filter(x => finite(x.wide) && x.gap).sort((x, y) => Number(y.gap.sure) - Number(x.gap.sure) || y.wide - x.wide).reduce((had, x) => (had.some(h => TWINS[x.k]?.includes(h.k)) ? had : [...had, x]), []).slice(0, 5);
    return stats([[`<span title="100 is the same traits, 50 unrelated, 0 the opposite">Alike</span>`, fixed(50 + 50 * likeness(k => far(k, first), k => far(k, second)), 0)], ...far2.map(({k, gap}) => [`<span title="${esc(TITLES[k])}">${name(k)}</span>`, [first, second].map(id => `<small>${side(k, score(k, id))}</small> ${reach(score(k, id))}`).join('<i>–</i>'), `${fixed(Math.abs(gap.gap), digits(k))}${spaced(unit(k))}`])], 'apart');
  };
  const grid = () => {
    const cols = [...Object.keys(RATINGS), ...(styled.length ? ['corner', ...KEYS] : [])], list = ids.filter(id => cols.some(k => finite(score(k, id))));
    const own = (k, id) => { if (against === 'field') return score(k, id); const m = mateOf(id), d = known[m] && apart(k, id, m); if (!d) return NaN; return d.gap * (RATINGS[k] ? 1 : shown[k][5]); };
    const cells = k => list.map(id => { const v = own(k, id); return !finite(v) ? '' : against === 'field' ? scoreCell(k, v) : gapCell(k, v, apart(k, id, mateOf(id)).sure); });
    const made = cols.map(cells); return table([{label: 'Driver', w: 124, cls: 'l'}, ...cols.map(k => ({label: brief(name(k)) + (against === 'field' ? '' : `<br>${unit(k)}`), w: 58, cls: 'c', title: TITLES[k] + (RATINGS[k] ? '' : `. ${shown[k][1]} to ${shown[k][2].toLowerCase()}`)}))], list.map((id, i) => [s.cell(id), ...made.map(m => m[i])]), {row: 36, cls: 'wrap styles', selected: pairOf.map(id => list.indexOf(id)), attrs: list.map(id => `data-driver="${id}"`)});
  };
  /** A driver against each teammate he has had since 2007, their seasons together: pace throughout, style from 2018 on, and how many of them he differs from the same way. */
  const history = () => {
    const id = pairOf[historyOf === 'a' ? 0 : 1], paces = ['quali', 'race'], cols = [...paces, 'corner', ...KEYS], mates = new Map(), mate = (o, code) => mates.get(o) || mates.set(o, {code, years: new Set(), rounds: 0, at: cols.map(() => [0, 0])}).get(o), add = (m, k, gap, margin) => { const q = m.at[cols.indexOf(k)], w = 1 / Math.max(margin, 1e-6) ** 2; q[0] += gap * w; q[1] += w; };
    for (const f of every) for (const [x, y, rounds, gaps] of f?.pairs || []) { if (x !== id && y !== id) continue; const o = x === id ? y : x, m = mate(o, f.drivers[o]?.code || o); m.years.add(f.year); m.rounds += rounds; for (const k of cols.slice(2)) { const g = gaps[f.traits.indexOf(k)]; if (g) add(m, k, (x === id ? 1 : -1) * g[0], g[1]); } }
    for (const k of paces) for (const [y, p, q, gap, margin] of before?.[k] || []) { if (p !== id && q !== id) continue; const o = p === id ? q : p, m = mate(o, before.codes[o] || o); m.years.add(y); add(m, k, (p === id ? 1 : -1) * gap, margin); }
    const rows = [...mates.values()].sort((x, y) => Math.max(...y.years) - Math.max(...x.years) || y.rounds - x.rounds), made = rows.map(m => m.at.map(([top, under], i) => (under ? {gap: top / under * (ALL[cols[i]]?.[5] ?? 1), sure: Math.abs(top / under) > 1.7 / Math.sqrt(under)} : null))), of = k => RATINGS[k] || ALL[k];
    const span = v => (v.length > 1 ? `${Math.min(...v)}–${String(Math.max(...v)).slice(2)}` : v[0]), same = cols.map((_, i) => { const v = made.map(r => r[i]).filter(Boolean), up = v.filter(g => g.gap > 0).length; return v.length ? `${Math.max(up, v.length - up)}/${v.length}` : ''; });
    return table([{label: 'Teammate', w: 116, cls: 'l'}, ...cols.map(k => ({label: `${brief(of(k)[0])}<br>${unit(k)}`, w: 60, cls: 'c', title: RATINGS[k] ? `${of(k)[0]}. + is quicker than the teammate` : isTrait(k) ? `${TITLES[k]}. ${ALL[k][1]} or ${ALL[k][2].toLowerCase()} against the teammate` : `${TITLES[k]}. + is quicker than the teammate`}))], [...rows.map((m, i) => [`<b>${esc(m.code)}</b> <span class="mu">${span([...m.years])}</span>`, ...made[i].map((g, j) => { return g ? gapCell(cols[j], g.gap, g.sure) : ''; })]), ...(rows.length > 1 ? [['<span class="mu">Same direction</span>', ...same]] : [])], {row: 36, cls: 'wrap styles', sort: false});
  };
  /** A trait of the two in slow corners and in fast ones, each against the season's other drivers there. */
  const byCorner = () => {
    const keys = KEYS.filter(k => types.traits.includes(k + '.s')), of = (k, id) => { const i = types.traits.indexOf(k), v = styled.map(o => types.drivers[o]?.[i]?.[0]).filter(finite), mid = sum(v) / (v.length || 1), wide = Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1, x = types.drivers[id]?.[i]?.[0]; return finite(x) && styled.includes(id) ? limit(50 + 17 * (x - mid) / wide * ALL[k.slice(0, -2)][5]) : NaN; };
    return table([{label: '', w: 112, cls: 'l'}, ...pairOf.flatMap((id, i) => ['Slow', 'Fast'].map(t => ({label: `${mark(i ? 'b' : 'a')}${esc(s.driver(id).code)}<br>${t}`, w: 40, cls: 'c'})))], keys.map(k => [`<span title="${esc(TITLES[k])}">${name(k)}</span>`, ...pairOf.flatMap(id => ['.s', '.f'].map(t => { const v = of(k + t, id); return scoreCell(k, v); }))]), {row: 34, cls: 'wrap picks-trait', sort: false, selected: [keys.indexOf(followed)], attrs: keys.map(k => `data-trait="${k}"`)});
  };
  /** One trait or rating of the two in every season since 2018, each season against its own drivers. */
  const seasonal = root => {
    const k = followed, of = (f, id) => { const d = f?.drivers[id]; if (!d) return null; if (RATINGS[k]) return d.ratings[k] ? limit(50 + d.ratings[k][0] * RATINGS[k][3]) : null; const i = f.traits.indexOf(k), own = o => (f.drivers[o].style && f.drivers[o].rounds >= f.rounds / 5 ? f.drivers[o].style[i]?.[0] : null), v = Object.keys(f.drivers).map(own).filter(finite), mid = sum(v) / (v.length || 1), wide = Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1, x = own(id); return finite(x) ? limit(50 + 17 * (x - mid) / wide * ALL[k][5]) : null; };
    plot($('#seasons', root), `${name(k)} of ${a.family} and ${b.family} by season`, lines([a, b].map((d, i) => ({name: d.name, tag: d.code, colour: i ? 'var(--s)' : 'var(--a)', shape: i ? 'diamond' : undefined, values: every.map(f => { const v = of(f, d.id); return finite(v) && isTrait(k) ? sided(v) : v; })})), SEASONS.map(String), {height: 446, ...(isTrait(k) ? {lo: -100, hi: 100, ticks: [-100, -50, 0, 50, 100], format: axis(k), detail: v => said(k, 50 + v * .49)} : {lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100], format: v => fixed(v, 0)}), dots: true, bridge: true}));
  };
  const all = Object.keys(RATINGS), key = {right: pairKey(a.code, b.code)}; setPair(a.colour, b.colour); const html = `<div class="grid pair-page">${card('', `<div class="versus style-head">${person(a, '')}${person(b, 'side-b')}</div>${between()}`)}
    ${styled.length ? `<div class="col s6 full">${card('Braking', '<div id="braking"></div>', key)}${card('Throttle', '<div id="throttle"></div>', key)}</div>` : ''}<div class="col ${styled.length ? 's6' : 's12'} full">${card('Pace', '<div id="rating"></div>', key)}${styled.length ? card('Cornering', '<div id="cornering"></div>', key) : ''}</div>
    ${styled.length ? `<div class="col s6 full">${card('Season by season', '<div id="seasons"></div>', {right: picker('followed', CHOICES([...Object.keys(RATINGS), ...KEYS]), followed, 'Trait')})}</div><div class="col s6 full">${types ? card('Slow and fast corners', byCorner()) : ''}</div>` : ''}
    ${card('Every driver', `<div id="everyone">${grid()}</div>`, {right: segmented('against', [['field', 'Against the field'], ['mate', 'Against the teammate']], against)})}${styled.length ? card('Every teammate since 2007', `<div id="history">${history()}</div>`, {right: segmented('history', [['a', a.family], ['b', b.family]], historyOf)}) : ''}</div>`;
  return {title: `Style, ${a.family} and ${b.family}`, heading: 'Driving style', bar: `${picker('a', ids.map(id => [id, s.driver(id).name]), first, 'First driver')}<span class="mu">and</span>${picker('b', ids.map(id => [id, s.driver(id).name]), second, 'Second driver')}`, right: `<a class="btn float" href="${href('drivers', 'style', yearParam)}">All drivers</a><a class="btn float" href="${href('drivers', 'head-to-head', {...yearParam, a: first, b: second})}">Head to head</a>`, html, mount(root) {
    // A row of the slow and fast table shows its trait over the seasons beside it.
    const follow = k => { followed = k; $('[data-pick="followed"]', root).value = k; for (const row of root.querySelectorAll('[data-trait]')) row.classList.toggle('on', row.dataset.trait === k); seasonal(root); };
    root.addEventListener('choose', e => { const {name: n, value: v} = e.detail; if (n === 'a') void go({a: v, b: v === second ? first : mateOf(first) === second && known[mateOf(v)] ? mateOf(v) : second, driver: ''}); if (n === 'b') void go({a: v === first ? second : first, b: v, driver: ''}); if (n === 'against') { against = v; press(e); $('#everyone', root).innerHTML = grid(); } if (n === 'history') { historyOf = v; press(e); $('#history', root).innerHTML = history(); } if (n === 'followed') follow(v); }); if (styled.length) seasonal(root);
    // A row of the table brings that driver and his teammate up.
    root.addEventListener('click', e => { const trait = e.target.closest('[data-trait]')?.dataset.trait; if (trait) follow(trait); const id = e.target.closest('[data-driver]')?.dataset.driver; if (id && !e.target.closest('a,button')) void go({a: id, b: known[mateOf(id)] ? mateOf(id) : first === id ? second : first, driver: ''}); });
    if (styled.length) for (const [id, keys, words] of [['braking', BRAKING, 'Braking'], ['throttle', THROTTLE, 'Throttle'], ['cornering', CORNERING, 'Cornering']]) plot($('#' + id, root), `${words} of ${a.family} and ${b.family} among every driver`, strips(Object.keys(keys), styled, id === 'cornering' ? 1.1 : 1));
    plot($('#rating', root), `Ratings of ${a.family} and ${b.family}`, strips(styled.length ? [...all, ...Object.keys(BANDS)] : all, ids, styled.length ? 1.1 : 1.24));
  }};
}
