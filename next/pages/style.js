// Driving style: how two drivers take a corner, and how good they are with the car taken out. One season at a time.
import {$, card, picker, table, cell, photo, pill, segmented, driverCell, heatStep, drawn, esc, fixed, finite, sum, tag} from '../core.js';
import {plot, text, rect, tipTable} from '../charts.js';
import {steady} from '../estimates.js';
import {loadSeason} from '../season-model.js';
import {press} from './telemetry.js';

/** Style traits: name, what the low and the high end mean, the unit of a difference, its decimals, which way the measured value runs, and the words for a driver far to one side. */
const TRAITS = {
  brake: ['Braking point', 'Early', 'Late', 'm', 1, -1, 'Brakes early', 'Brakes late'], release: ['Brake release', 'Early', 'Into the corner', 'm', 1, -1, 'Off the brake early', 'Brakes into the corner'],
  coast: ['Coasting', 'Short', 'Long', 's', 2, 1, 'Hardly coasts', 'Coasts long'], corner: ['Corner speed', 'Low', 'High', 'km/h', 1, 1, 'Low corner speed', 'High corner speed'],
  shape: ['Corner shape', 'V', 'U', 's', 2, 1, 'V-shaped corners', 'U-shaped corners'], throttle: ['First throttle', 'Late', 'Early', 'm', 1, -1, 'Late on the throttle', 'Early on the throttle'],
  full: ['Full throttle', 'Late', 'Early', 'm', 1, -1, 'Late to full throttle', 'Early to full throttle'], part: ['Throttle use', 'On or off', 'Feathered', '%', 1, 1, 'On-off throttle', 'Feathers the throttle'],
};
const BANDS = {slow: ['Slow corners', 'Low', 'High', 'km/h', 1, 1], medium: ['Medium corners', 'Low', 'High', 'km/h', 1, 1], fast: ['Fast corners', 'Low', 'High', 'km/h', 1, 1]};
/** Ratings: 50 is the season's average driver. Points for each unit: a tenth of a percent of a lap is 7. */
const RATINGS = {quali: ['Qualifying', '%', 2, 70], race: ['Race pace', '%', 2, 70], tyre: ['Tyre care', 's', 2, 150]};
const TITLES = {brake: 'Where braking starts, before the corner', release: 'How close to the slowest point the brake comes off', coast: 'Time on neither pedal between brake and throttle', corner: 'Lowest speed in the corner', shape: 'Time spent near the lowest speed: short is a V, long is a U', throttle: 'Where the throttle first opens', full: 'From the slowest point to full throttle', part: 'Share of the lap on part throttle', slow: 'Lowest speed, corners under 120 km/h', medium: 'Lowest speed, corners of 120 to 200 km/h', fast: 'Lowest speed, corners over 200 km/h', quali: 'Lap time in qualifying, the car taken out', race: 'Race pace, the car taken out', tyre: 'Lost on a lap to a 10-lap-old set, the car taken out'};
let against = 'field';

export async function style(ctx) {
  const {params, go, data, year, href, yearParam} = ctx, [s, file] = await Promise.all([loadSeason(ctx), data.drivingStyle(year)]), known = file?.drivers || {}, at = Object.fromEntries((file?.traits || []).map((k, i) => [k, i]));
  const ids = s.table.map(d => d.id).filter(id => known[id]); if (!ids.length) return {title: 'Driving style', heading: 'Driving style', html: `<section class="card"><div class="wait"><p><b>No profiles for ${year}</b></p></div></section>`};
  const mateOf = id => { const t = s.teammates.filter(t => t.a === id || t.b === id).sort((x, y) => y.weekends.length - x.weekends.length)[0]; return t && (t.a === id ? t.b : t.a); };
  const first = ids.includes(params.a) ? params.a : ids.includes(params.driver) ? params.driver : ids[0], second = ids.includes(params.b) && params.b !== first ? params.b : (known[mateOf(first)] && mateOf(first)) || ids.find(i => i !== first), pairOf = [first, second], [a, b] = pairOf.map(s.driver);
  // Rounds count for a driver's season once he has a fifth of them.
  const total = file.rounds.length, seasonOf = (id, k) => { const v = Object.values(known[id]?.style || {}).map(r => r[at[k]]).filter(finite); return v.length && v.length >= total / 5 ? steady(v) : NaN; };
  const shown = {...TRAITS, ...BANDS}, styled = ids.filter(id => finite(seasonOf(id, 'corner'))), value = Object.fromEntries(Object.keys(shown).map(k => [k, new Map(styled.map(id => [id, seasonOf(id, k)]).filter(([, v]) => finite(v)))]));
  const spread = Object.fromEntries(Object.entries(value).map(([k, m]) => { const v = [...m.values()], mid = sum(v) / (v.length || 1); return [k, [mid, Math.sqrt(sum(v.map(x => (x - mid) ** 2)) / Math.max(1, v.length - 1)) || 1]]; }));
  const far = (k, id) => (value[k]?.has(id) ? (value[k].get(id) - spread[k][0]) / spread[k][1] * shown[k][5] : NaN), limit = v => Math.max(1, Math.min(99, v));
  const score = (k, id) => (RATINGS[k] ? (r => (r ? limit(50 + r[0] * RATINGS[k][3]) : NaN))(known[id]?.ratings?.[k]) : limit(50 + 17 * far(k, id)));
  /** The first against the second, round by round: {gap, sure}. sure: more than two standard errors apart. */
  const apart = (k, x, y) => {
    if (RATINGS[k]) { const p = known[x]?.ratings?.[k], q = known[y]?.ratings?.[k]; return p && q ? {gap: p[0] - q[0], sure: Math.abs(p[0] - q[0]) > 2 * Math.hypot(p[1], q[1]) * .7} : null; }
    const v = file.rounds.map(r => (known[x]?.style?.[r]?.[at[k]] ?? NaN) - (known[y]?.style?.[r]?.[at[k]] ?? NaN)).filter(finite); if (v.length < 3) return null;
    const gap = steady(v), mean = sum(v) / v.length, error = Math.sqrt(sum(v.map(q => (q - mean) ** 2)) / (v.length - 1) / v.length); return {gap, sure: Math.abs(gap) > 2 * error};
  };
  const unit = k => (RATINGS[k] ? RATINGS[k][1] : shown[k][3]), digits = k => (RATINGS[k] ? RATINGS[k][2] : shown[k][4]), name = k => (RATINGS[k] || shown[k])[0];
  const read = (k, id) => (RATINGS[k] ? '' : `${fixed(Math.abs(value[k].get(id) - spread[k][0]), digits(k))} ${unit(k)} ${(d => (d < 0 ? {m: 'less', s: 'less', 'km/h': 'slower', '%': 'less'} : {m: 'more', s: 'more', 'km/h': 'faster', '%': 'more'}))(value[k].get(id) - spread[k][0])[unit(k)]} than average`);
  /** Every driver on one line a trait, the two chosen in front, with their scores and the gap between them. */
  const strips = (keys, field, roomy = 46) => w => {
    const narrow = w < 560, left = narrow ? 0 : 128, right = narrow ? 96 : 176, tall = narrow ? 62 : roomy, h = keys.length * tall + 4, X = v => left + 8 + v / 100 * (w - left - right - 16), stops = []; let svg = '';
    keys.forEach((k, i) => {
      const y = i * tall + (narrow ? 34 : 18), ends = RATINGS[k] ? ['', ''] : shown[k].slice(1, 3), gap = apart(k, first, second), near = [];
      svg += text(0, narrow ? y - 18 : y + 4, name(k), {size: 13, weight: 650, fill: 'var(--ink)'}) + rect(X(0), y - 2, X(100) - X(0), 4, 'var(--track)', 2) + `<path d="M${X(50)},${y - 7}V${y + 7}" stroke="var(--muted)" stroke-opacity=".6"/>` + text(X(0), y + 19, ends[0], {size: 11}) + text(X(100), y + 19, ends[1], {size: 11, anchor: 'end'});
      for (const id of field) { const v = score(k, id); if (!finite(v)) continue; const d = s.driver(id); near.push([X(v), y, d.name, [['Score', fixed(v, 0)], ...(read(k, id) ? [['Measured', read(k, id)]] : [])]]); if (!pairOf.includes(id)) svg += `<circle cx="${X(v).toFixed(1)}" cy="${y}" r="3.5" fill="${drawn(d.colour)}" fill-opacity=".55"/>`; }
      const [p, q] = pairOf.map(id => score(k, id)); if (finite(p) && finite(q)) svg += rect(Math.min(X(p), X(q)), y - 2, Math.abs(X(p) - X(q)), 4, 'var(--ink)', 0, 'fill-opacity=".55"');
      [[q, 'var(--s)'], [p, 'var(--a)']].forEach(([v, c]) => { if (finite(v)) svg += `<circle cx="${X(v).toFixed(1)}" cy="${y}" r="7" fill="${c}" stroke="var(--card)" stroke-width="2"/>`; });
      const e = w - (narrow ? 0 : 84); svg += text(e - 34, y + 4, finite(p) ? fixed(p, 0) : '–', {size: 14, weight: 700, anchor: 'end', fill: 'var(--a-text)'}) + text(e, y + 4, finite(q) ? fixed(q, 0) : '–', {size: 14, weight: 700, anchor: 'end', fill: 'var(--s-text)'});
      if (gap) svg += text(w, narrow ? y + 19 : y + 4, `${fixed(Math.abs(gap.gap), digits(k))} ${unit(k)}`, {size: 12, weight: gap.sure ? 650 : 400, anchor: 'end', fill: gap.sure ? 'var(--ink)' : 'var(--muted)'});
      stops.push({x: X(finite(p) ? p : 50), y, band: [0, y - (narrow ? 32 : 17), w, tall - 2], near, html: tipTable(TITLES[k], [[a.code, finite(p) ? fixed(p, 0) : '–'], [b.code, finite(q) ? fixed(q, 0) : '–'], ...(gap ? [['Apart', `${fixed(Math.abs(gap.gap), digits(k))} ${unit(k)}${gap.sure ? '' : ', within the margin'}`]] : [])])});
    });
    return {svg, w, h, stops};
  };
  const marks = id => Object.keys(TRAITS).map(k => [k, far(k, id)]).filter(([, v]) => finite(v) && Math.abs(v) > .7).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 3).map(([k, v]) => `<span class="chip">${TRAITS[k][v < 0 ? 6 : 7]}</span>`).join('');
  const alike = id => styled.filter(o => o !== id).map(o => [o, Math.sqrt(sum(Object.keys(TRAITS).map(k => ((far(k, id) || 0) - (far(k, o) || 0)) ** 2)) / 8)]).sort((x, y) => x[1] - y[1]);
  const person = (d, cls) => { const row = s.table.find(x => x.id === d.id), like = styled.includes(d.id) && alike(d.id)[0]; return `<div class="person ${cls}">${photo(d, 84)}<div><h2>${esc(d.family)}</h2><div class="who">${pill(d.number, d.colour)}<span>${esc(d.teamName)}, P${row.position}</span></div><div class="marks">${marks(d.id)}</div>${like ? `<div class="who mu">Most alike ${tag(s.driver(like[0]).code, s.driver(like[0]).colour)}</div>` : ''}</div></div>`; };
  const grid = () => {
    const cols = [...Object.keys(RATINGS), ...(styled.length ? Object.keys(TRAITS) : [])], list = ids.filter(id => cols.some(k => finite(score(k, id))));
    const own = (k, id) => { if (against === 'field') return score(k, id); const m = mateOf(id), d = known[m] && apart(k, id, m); if (!d) return NaN; return d.gap * (RATINGS[k] ? 1 : shown[k][5]); };
    const cells = k => list.map(id => { const v = own(k, id); if (!finite(v)) return ''; if (against === 'field') return cell(fixed(v, 0), RATINGS[k] ? (n => (n ? 'h' + n : ''))(heatStep(v, 20, 90, true)) : v >= 67 || v <= 33 ? 'h' + Math.round(2 + Math.min(4, (Math.abs(v - 50) - 17) / 8)) : ''); const sure = apart(k, id, mateOf(id)).sure, t = (v >= 0 ? '+' : '') + fixed(v, digits(k)); return cell(sure ? `<b>${t}</b>` : t, sure ? 'h4' : ''); });
    const made = cols.map(cells); return table([{label: 'Driver', w: 124, cls: 'l'}, ...cols.map(k => ({label: name(k) + (against === 'field' ? '' : `<br>${unit(k)}`), w: 62, cls: 'c', title: TITLES[k] + (RATINGS[k] ? '' : `. ${shown[k][1]} to ${shown[k][2].toLowerCase()}`)}))], list.map((id, i) => [s.cell(id), ...made.map(m => m[i])]), {row: 27, cls: 'wrap styles', selected: pairOf.map(id => list.indexOf(id)), attrs: list.map(id => `data-driver="${id}"`)});
  };
  const all = Object.keys(RATINGS), html = `<div class="grid">${card('', `<div class="versus style-head">${person(a, '')}${person(b, 'side-b')}</div>`)}
    ${styled.length ? card(`Style <small class="mu">${total} qualifyings</small>`, '<div id="style"></div>', {cls: 's7 full'}) : ''}<div class="col ${styled.length ? 's5' : 's12'} full">${card('Rating, the car taken out', '<div id="rating"></div>')}${styled.length ? card('Corner speed by type', '<div id="bands"></div>') : ''}</div>
    ${card('Every driver', `<div id="everyone">${grid()}</div>`, {right: segmented('against', [['field', 'Against the field'], ['mate', 'Against the teammate']], against)})}</div>`;
  return {title: `Style, ${a.family} and ${b.family}`, heading: 'Driving style', bar: `${picker('a', ids.map(id => [id, s.driver(id).name]), first, 'First driver')}<span class="mu">and</span>${picker('b', ids.map(id => [id, s.driver(id).name]), second, 'Second driver')}`, right: `<a class="btn float" href="${href('drivers', 'head-to-head', {...yearParam, a: first, b: second})}">Head to head</a>`, html, mount(root) {
    root.addEventListener('choose', e => { const {name: n, value: v} = e.detail; if (n === 'a') void go({a: v, b: v === second ? first : mateOf(first) === second && known[mateOf(v)] ? mateOf(v) : second, driver: ''}); if (n === 'b') void go({a: v === first ? second : first, b: v, driver: ''}); if (n === 'against') { against = v; press(e); $('#everyone', root).innerHTML = grid(); } });
    // A row of the table brings that driver and his teammate up.
    root.addEventListener('click', e => { const id = e.target.closest('[data-driver]')?.dataset.driver; if (id && !e.target.closest('a,button')) void go({a: id, b: known[mateOf(id)] ? mateOf(id) : first === id ? second : first, driver: ''}); });
    if (styled.length) { plot($('#style', root), `Driving style of ${a.family} and ${b.family} among every driver`, strips(Object.keys(TRAITS), styled, 57)); plot($('#bands', root), 'Corner speed by type', strips(Object.keys(BANDS), styled)); }
    plot($('#rating', root), `Ratings of ${a.family} and ${b.family}`, strips(all, ids));
  }};
}
