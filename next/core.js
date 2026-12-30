// Shared helpers: formats, colours, small HTML parts and tables. No page state beyond the theme.
import {TEAM_HEX, TEAM_HEX_BY_YEAR} from './team-colours.js';
import {grandPrixCountryCode} from '../performance-identity.js';
import {finite} from '../performance-format.js';
import {FLAGS} from './flags.js';

export {finite};
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const range = n => Array.from({length: n}, (_, i) => i);
export const best = (rows, get, high = false) => { const v = rows.map(get).filter(finite); return v.length ? Math[high ? 'max' : 'min'](...v) : null; };
export const sum = values => values.reduce((a, b) => a + b, 0);
export const fixed = (value, digits = 3) => (finite(value) ? (Math.abs(value) < .5 * 10 ** -digits ? 0 : value).toFixed(digits).replace('-', '−') : '');
export const signed = (value, digits = 3) => (finite(value) ? (value >= .5 * 10 ** -digits ? '+' : '') + fixed(value, digits) : '');
export const clock = (seconds, digits = 3) => {
  if (!finite(seconds)) return '';
  const units = Math.round(Math.abs(seconds) * 10 ** digits), scale = 10 ** digits, minutes = Math.floor(units / scale / 60);
  const rest = ((units - minutes * 60 * scale) / scale).toFixed(digits);
  return (seconds < 0 ? '−' : '') + (minutes ? minutes + ':' + rest.padStart(digits ? digits + 3 : 2, '0') : rest);
};
export const lapTime = clock;
/** A difference to the reference: green when it is better, red when it is worse. high: more is better (speeds). */
export const delta = (value, digits = 3, {high = false, unit = ''} = {}) => { const words = signed(value, digits); return words && `<span class="${/[1-9]/.test(words) ? (value < 0) !== high ? 'gain' : 'loss' : 'mu'}">${words}${unit}</span>`; };
const day = new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'short'});
const weekday = new Intl.DateTimeFormat('en-GB', {weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
/** 1 weekend, 2 weekends. */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const date = value => { const d = new Date(value); return Number.isFinite(+d) ? day.format(d) : ''; };
export const dateTime = value => { const d = new Date(value); return Number.isFinite(+d) ? weekday.format(d) : ''; };

// ---------- colour
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const luminance = hex => { const [r, g, b] = channels(hex).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
export const mix = (a, b, k) => '#' + channels(a).map((v, i) => Math.round(v + (channels(b)[i] - v) * k).toString(16).padStart(2, '0')).join('');
export const dark = () => document.documentElement.dataset.theme === 'dark';
const validHex = hex => (/^#?[0-9a-f]{6}$/i.test(hex || '') ? '#' + String(hex).replace('#', '').toLowerCase() : '#8b8b93');
const pillMemo = new Map();
/** A pill's fill and its text colour, at 4.5:1 or better: the fill is darkened a little where neither black nor white reaches it. */
export function pillColours(hex) {
  if (String(hex).startsWith('var(')) return [hex, `var(${String(hex).slice(4, -1)}-ink, var(--card))`];
  hex = validHex(hex);
  if (!pillMemo.has(hex)) {
    let fill = hex;
    while (contrast('#ffffff', fill) > 3.2 && contrast('#ffffff', fill) < 4.55 && contrast('#0b0d10', fill) < 6) fill = mix(fill, '#000000', .02);
    pillMemo.set(hex, [fill, contrast('#ffffff', fill) >= 4.5 ? '#ffffff' : '#0b0d10', [1, 3, 5].every(i => parseInt(fill.slice(i, i + 2), 16) > 200)]);
  }
  return pillMemo.get(hex);
}
/** The colour a line, bar or dot uses on a card: the team's own, moved until it can be seen on this theme. */
export function drawn(hex) {
  if (String(hex).startsWith('var(')) return hex;
  hex = validHex(hex);
  const ground = dark() ? '#141414' : '#ffffff', toward = dark() ? '#ffffff' : '#000000';
  for (let i = 0; i < 40 && contrast(hex, ground) < (dark() ? 3 : 1.7); i++) hex = mix(hex, toward, .04);
  return hex;
}
export const teamHex = (year, id) => TEAM_HEX_BY_YEAR[year]?.[id] || TEAM_HEX[id] || '#8b8b93';
/** One colour for a team over all its years, the last it raced in: its official shade changed nearly every season, and side by side they read as different teams. */
export const teamAlways = (id, hex) => { const key = String(id || '').replace(/-/g, '_'); if (TEAM_HEX[key]) return TEAM_HEX[key]; for (const year of Object.keys(TEAM_HEX_BY_YEAR).sort().reverse()) if (TEAM_HEX_BY_YEAR[year][key]) return TEAM_HEX_BY_YEAR[year][key]; return hex; };
export const dataHex = value => window.apexTeamColour?.(validHex(value)) || validHex(value);

// ---------- parts
export const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const ICONS = {
  check: 'M3 8.5l3.300 3.300L13 4.800',
  home: 'M2.5 7.5 8 2.8l5.5 4.7V13a.6.6 0 0 1-.6.6H9.8V10H6.2v3.6H3.1a.6.6 0 0 1-.6-.6z', telemetry: 'M1.5 10h2.2L6 4l3.4 9L11.600 8h2.900', laps: 'M3 3h10M3 6.500h10M3 10h6M3 13.500h4',
  live: 'M8 8h.01M4.600 11.400a4.800 4.800 0 0 1 0-6.800M11.400 4.600a4.800 4.800 0 0 1 0 6.800M2.500 13.500a7.800 7.800 0 0 1 0-11M13.500 2.500a7.800 7.800 0 0 1 0 11', cars: 'M3 13.500V8M8 13.500v-11M13 13.500V6',
  season: 'M5 2.500h6V7a3 3 0 0 1-6 0zM5 4H2.500c0 2.200 1 3.300 2.700 3.500M11 4h2.500c0 2.200-1 3.300-2.700 3.500M8 10v3.500M5.500 13.500h5', drivers: 'M8 8a2.800 2.800 0 1 0 0-5.600A2.800 2.800 0 0 0 8 8zM2.800 13.800c.5-2.700 2.500-4 5.200-4s4.700 1.300 5.200 4',
  tracks: 'M4.500 13.500C1 13.500 2 9 4.500 9H11c3.500 0 3-6 0-6-2.500 0-2 3-4.500 3S4 3 6 2.500', find: 'M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM14 14l-3.400-3.400', theme: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 2v12M8 5.500l4.600-1M8 9l6-1M8 12.500l4-1.200',
  about: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.300v3.700M8 5h.01', plus: 'M8 3v10M3 8h10', camera: 'M2 4.5h3l1-2h4l1 2h3a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1ZM11 9a3 3 0 1 1-6 0a3 3 0 1 1 6 0Z', copy: 'M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3', save: 'M8 2.500v7.500M4.800 7 8 10.200 11.200 7M3 13.500h10', expand: 'M9.500 2.500h4v4M6.500 13.500h-4v-4M13.500 2.500 9 7M2.500 13.500 7 9', close: 'M4 4l8 8M12 4l-8 8', down: 'M4.500 6.500 8 10l3.500-3.500', pause: 'M5.500 3.500v9M10.500 3.500v9', play: 'M5 3.200v9.600l7.500-4.800z', back: 'M6 3 2.500 6.500 6 10M2.500 6.500h7a4 4 0 0 1 0 7.500H7', pc: 'M2.500 3h11v7.500h-11zM6 13.500h4M8 10.500v3', more: 'M3.500 8h.01M8 8h.01M12.500 8h.01', swap: 'M3 5.500h9M9.500 3 12 5.500 9.500 8M13 10.500H4M6.500 8 4 10.500 6.500 13',
};
export const pill = (number, colour) => { const [fill, text, white] = pillColours(colour); return `<span class="pill${white ? ' rim' : ''}" style="background:${fill};color:${text}">${esc(number)}</span>`; };
/** A driver where no name stands beside it: the three letters in the team's colour. A number is only used next to a name. */
export const tag = (code, colour) => pill(code, colour).replace('"pill', '"pill code');
// The 2026 Bahrain Grand Prix ran at Sepang: the flag follows the place, not the race's name.
const flagCode = event => (typeof event === 'string' ? event : /Kuala Lumpur|Sepang/.test(event.location || event.locality || '') ? 'my' : grandPrixCountryCode(event) || '').toLowerCase();
export const flagFile = event => { const code = flagCode(event); return /^[a-z]{2}$/.test(code) ? `assets/flags/${code}.svg` : ''; };
/** A flag, cut from the one picture that holds them all. */
export const flag = (event, size = 18) => { const at = FLAGS.indexOf(flagCode(event)); return at < 0 ? '' : `<i class="flag" style="--flag:${at};width:${size}px;height:${Math.round(size * .75)}px"></i>`; };
const SHORT_NAMES = {'70th anniversary': 'ANN', 'abu dhabi': 'ABU', australian: 'AUS', austrian: 'AUT', azerbaijan: 'AZE', bahrain: 'BHR', barcelona: 'BAR', belgian: 'BEL', brazilian: 'BRA', british: 'GBR', canadian: 'CAN', chinese: 'CHN', dutch: 'NED', eifel: 'EIF', 'emilia romagna': 'EMI', french: 'FRA', german: 'GER', hungarian: 'HUN', italian: 'ITA', japanese: 'JPN', 'las vegas': 'LVG', mexic: 'MEX', miami: 'MIA', monaco: 'MON', portuguese: 'POR', qatar: 'QAT', russian: 'RUS', sakhir: 'SKH', 'saudi arabian': 'KSA', singapore: 'SIN', 'sao paulo': 'BRA', spanish: 'ESP', styrian: 'STY', turkish: 'TUR', tuscan: 'TUS', 'united states': 'USA'};
export const plain = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const roundCode = event => { const name = plain(event.name); return Object.entries(SHORT_NAMES).find(([key]) => name.includes(key))?.[1] || name.slice(0, 3).toUpperCase(); };
const PLACES = {'Marina Bay': 'Singapore', 'Miami Gardens': 'Miami', 'Yas Island': 'Abu Dhabi', 'Yas Marina': 'Abu Dhabi', 'Spa-Francorchamps': 'Spa', 'Montréal': 'Montreal', 'Monte-Carlo': 'Monte Carlo', Sakhir: 'Sakhir'};
export const place = event => { const name = event.locality || event.location || event.name; return PLACES[name] || name; };
export const TEAM_NAMES = {'Red Bull Racing': 'Red Bull', 'Haas F1 Team': 'Haas'};
export const teamShort = name => TEAM_NAMES[name] || name;
/** A team's short form as F1 people write it, the same everywhere a chart names one: three letters, or the team's own shorter or longer one. */
const TEAM_TAGS = {'Red Bull': 'RBR', 'Racing Bulls': 'VCARB', RB: 'RB', 'Aston Martin': 'AMR', AlphaTauri: 'AT', 'Toro Rosso': 'STR', 'Alfa Romeo': 'ALF', 'Racing Point': 'RP', 'Force India': 'FI', 'Kick Sauber': 'SAU', McLaren: 'MCL'};
export const teamTag = name => TEAM_TAGS[teamShort(name)] || teamShort(name).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
export const swatch = colour => `<i class="swatch" style="background:${drawn(colour)}"></i>`;
export const teamCell = (name, colour) => know(teamTag(name), name, teamShort(name)) || `<span class="who">${swatch(colour)}<b>${esc(teamShort(name))}</b></span>`;
/** The last season whose calendar ships with the site (assets/data/preseason). It can be opened before it begins. */
export const CALENDAR_TO = 2027;
/** The season under way. A new year has nothing to show before its first races, so until March it is still the last one. */
export const thisSeason = (now = new Date()) => now.getFullYear() - (now.getMonth() < 2 ? 1 : 0);
/** A rating of 0 to 99, more is better: a bar from the left. */
export const gauge = v => `<span class="lean plain" aria-hidden="true"><i style="left:0;width:${fixed(v, 1)}%"></i></span>`;
/** A trait with two sides and no better one: a bar out from the middle, 50. */
export const lean = v => `<span class="lean" aria-hidden="true"><i style="left:${fixed(Math.min(v, 50), 1)}%;width:${fixed(Math.abs(v - 50), 1)}%"></i></span>`;
/** Lets the browser paint and answer a press between two heavy steps. */
export const breathe = () => new Promise(done => { const c = new MessageChannel(); c.port1.onmessage = () => done(); c.port2.postMessage(0); });
/** Runs once the reader is close to an element: what a long page needs only further down is fetched and drawn then. */
export function near(element, run) {
  if (!element) return; const watch = new IntersectionObserver(seen => { if (seen.some(x => x.isIntersecting)) { watch.disconnect(); run(); } }, {rootMargin: '300px 0px'}); watch.observe(element);
}
/** Every name a driver or a team goes by, to the one his charts and tables share, so pointing at him in one card finds him in the others. */
const known = new Map();
export const know = (code, ...names) => { for (const n of [code, ...names]) if (n) known.set(plain(n), code); };
export const nameKey = text => known.get(plain(String(text || ''))) || '';
export const driverCell = (number, colour, name) => `<span class="who">${pill(number, colour)}<b>${esc(name)}</b></span>`;

// ---------- photos (Wikimedia Commons; every page that shows one carries the credit line)
import creditsFile from '../assets/drivers/credits.json' with {type: 'json'};
const photoList = creditsFile.photos || {};
let photoNames;
export function photoId(id, name) {
  if (photoList?.[id]) return id;
  const wanted = plain(name).replace(/[^a-z]+/g, ' ').trim();
  if (!wanted || !photoList) return null;
  if (!photoNames) {
    const exact = new Map(), family = new Map();
    for (const [key, p] of Object.entries(photoList)) {
      const full = plain(p.name), last = full.split(' ').at(-1);
      if (!exact.has(full)) exact.set(full, key);
      if (!family.has(last)) family.set(last, key);
    }
    photoNames = {exact, family};
  }
  if (photoNames.exact.has(wanted)) return photoNames.exact.get(wanted);
  // A surname alone is not enough where a first name is known: Mick Schumacher is not Michael.
  const words = wanted.split(' '), found = photoNames.family.get(words.at(-1)), given = found && plain(photoList[found].name).split(/[^a-z]+/).slice(0, -1);
  return found && (words.length < 2 || words.slice(0, -1).some(w => given.some(g => w.startsWith(g) || g.startsWith(w)))) ? found : null;
}
/** A photo for a picture made outside the page, with what its licence asks to be named. */
export const photoOf = (name, id = '') => { const key = photoId(id, name), p = photoList?.[key]; return p ? {src: `assets/drivers/${encodeURIComponent(key)}.webp`, name: p.name.split(' ').at(-1), author: p.author, licence: p.licence} : null; };
const shown = new Set();
export function photo({id, name, colour, number}, size = 56) {
  const key = photoId(id, name), [fill, text] = pillColours(colour);
  const box = `width:${size}px;height:${size}px;border-radius:${Math.round(size * .27)}px;background:${fill};color:${text};font-size:${Math.round(size * .36)}px`;
  if (!key) return `<span class="photo" style="${box}">${esc(number)}</span>`;
  shown.add(key);
  return `<span class="photo" style="${box}"><img src="assets/drivers/${size > 56 ? '' : 'small/'}${encodeURIComponent(key)}.webp" alt="${esc(name)}" width="${size}" height="${size}"></span>`;
}
/** A driver standing in his team's colour: his place where he has one, his name, and lines under it. */
export function stand(d, {nth = '', lines = [], cls = '', heading = 'strong', name = d.family, side = ''} = {}) {
  const key = photoId(d.id, d.name), [fill, text, white] = pillColours(d.colour); if (key) shown.add(key);
  return `<div class="stand ${cls}${white ? ' rim' : ''}" style="--fill:${fill};--on-fill:${text}"><div class="stand-text">${nth ? `<span class="nth">${nth}</span>` : ''}<${heading}>${side ? mark(side) : ''}${esc(name)}</${heading}>${lines.filter(Boolean).map(x => `<span>${x}</span>`).join('')}</div>${key ? `<img src="assets/drivers/${encodeURIComponent(key)}.webp" alt="" width="256" height="256">` : ''}</div>`;
}
export const resetCredits = () => shown.clear();
export const credits = () => (shown.size ? `<p class="credits">Photos: ${[...shown].map(id => { const p = photoList[id]; return `<a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.name.split(' ').at(-1))}</a> by ${esc(p.author)}, <a href="${esc(p.licence_url)}" target="_blank" rel="noopener">${esc(p.licence)}</a>`; }).join('; ')}. Cropped, background removed.</p>` : '');

// ---------- cards, controls, tables
export const card = (title, body, {right = '', cls = '', style = '', id = '', of = ''} = {}) => `<section class="card ${cls}"${style ? ` style="${style}"` : ''}${id ? ` id="${id}"` : ''}${of ? ` data-of="${of}"` : ''}>${title || right ? `<header><h2>${title}</h2>${right}</header>` : ''}<div class="body">${body}</div></section>`;
/** items: [[value, label], …]. A change fires a bubbling 'choose' event with {name, value}. */
export const segmented = (name, items, current, cls = '') => `<div class="seg ${cls}" role="group" aria-label="${esc(name)}" data-seg="${esc(name)}">${items.map(([value, label, off]) => `<button type="button" data-value="${esc(value)}" data-label="${esc(label)}" aria-pressed="${String(value) === String(current)}"${off ? ' data-off' : ''}>${esc(label)}</button>`).join('')}</div>`;
/** What stands inside a drop-down list: items [value, words, mark, face]. mark: a driver's number, a flag, a team's colour. face: what the closed drop-down says instead while this one is chosen. */
export const options = (items, current) => items.map(([value, text, own = '', face = '']) => `<option value="${esc(value)}"${String(value) === String(current) ? ' selected' : ''}${own ? ` data-mark="${esc(own)}"` : ''}${face ? ` data-face="${esc(face)}"` : ''}>${esc(text)}</option>`).join('');
/** The closed drop-down: the chosen one's mark and words. menu.js draws the list. */
export const faceOf = (text, own = '') => `${own}<span>${esc(text)}</span>`;
/** A drop-down around a select's own attributes and options. The select keeps the value; the button and its list are what is seen. */
export const dropdown = (label, attrs, inside, face, {cls = '', empty = false} = {}) => `<span class="select ${cls}"><button type="button" class="face${empty ? ' empty' : ''}" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}">${face}</button><select ${attrs} aria-label="${esc(label)}" tabindex="-1" aria-hidden="true">${inside}</select>${icon('down', 14)}</span>`;
export const picker = (name, items, current, label = name) => { const own = items.find(x => String(x[0]) === String(current)) || items[0] || ['', '']; return dropdown(label, `data-pick="${esc(name)}"`, options(items, current), faceOf(own[3] || own[1], own[2]), {empty: Boolean(own[3])}); };
/** The first choice of a second driver or team: no one, until the reader adds one. */
export const NO_ONE = ['', 'None', '', 'Compare with'];
/** The two drivers of a comparison: the first is a circle, the second a diamond, on every chart, in every heading and in the key. */
export const mark = side => `<i class="mk ${side}" aria-hidden="true"></i>`;
export const pairKey = (a, b) => `<span class="pair-key"><span>${mark('a')}${esc(a)}</span><span>${mark('b')}${esc(b)}</span></span>`;
export const legend = items => `<div class="legend">${items.map(([name, colour]) => `<span><i style="background:${colour}"></i>${esc(name)}</span>`).join('')}</div>`;
export const stats = (items, cls = '') => `<dl class="stats ${cls}">${items.filter(Boolean).map(([label, value, note]) => `<div><dt>${label}</dt><dd>${value || '<span class="mu">None</span>'}${note ? ` <small>${note.html ?? esc(note)}</small>` : ''}</dd></div>`).join('')}</dl>`;
/** Many figures of one driver as short lists side by side: [[heading, [[label, value, note], …]], …]. Each has a line of its own, so nothing wraps and every list is as even as the next. */
export const factLists = groups => `<div class="fact-lists" style="--of:${groups.length}">${groups.map(([title, rows]) => `<section><h3>${title}</h3><dl>${rows.filter(Boolean).map(([label, value, note]) => `<div><dt>${label}</dt><dd><b>${value === '' || value === null || value === undefined ? '–' : value}</b>${rows.some(r => r?.[2]) ? ` <small>${esc(note || '')}</small>` : ''}</dd></div>`).join('')}</dl></section>`).join('')}</div>`;
/** How dark a cell is: 0 (worst) to 9, by closeness to the column's best. */
export const heatStep = (value, low, high, higherIsBest = false) => { if (!finite(value) || low === high) return 0; const f = (value - low) / (high - low); return Math.round(Math.min(1, Math.max(0, higherIsBest ? f : 1 - f)) ** 1.5 * 9); };
export const cell = (text, state = '') => `<span class="q${state ? ' ' + state : ''}">${text}</span>`;
/** A column of shaded cells. The best value is solid; ties share it; a missing value stays empty, or says why through blank(row). */
export function heatColumn(rows, get, format, {high = false, best: mark = 'k', low, top, tip, blank} = {}) {
  const values = rows.map(get), known = values.filter(finite), lo = low ?? Math.min(...known), hi = top ?? Math.max(...known);
  return values.map((v, i) => {
    if (!finite(v)) return blank?.(rows[i]) || '';
    const isBest = lo !== hi && known.length > 1 && format(v) === format(high ? hi : lo), step = heatStep(v, lo, hi, high);
    const html = cell(format(v), isBest ? mark : step ? 'h' + step : ''), words = tip?.(rows[i]);
    return words ? html.replace('<span', `<span title="${esc(words)}"`) : html;
  });
}
/** A column of signed figures: green is better, red is worse, and anything nearer to zero than `even` has no colour. */
export const signedColumn = (rows, get, digits = 2, {even = .5 * 10 ** -digits, high = false} = {}) => rows.map(r => { const v = get(r); return finite(v) ? cell(signed(v, digits), Math.abs(v) < even ? '' : (v < 0) !== high ? 'g' : 'r') : ''; });
/** columns: [{label, w, cls, sort, title}], rows: arrays of cell HTML. */
const NAMES = /^(Team|Driver|Circuit)$/;
// Rows are always an even height: an 18px number pill then sits on whole pixels, with its digits in the middle.
/** Rounds a table of rounds has room for from the first race on. */
const EARLY = 12;
export function table(columns, rows, {row = 26, selected = [], cls = '', attrs = [], min = 0, head = true, sort = true, gaps = true, groups = null} = {}) {
  // groups: headings over several columns, [[words, how many columns], …]; the first column of each stands a little apart.
  if (groups) { let at = 0; const firsts = new Set(groups.map(([name, n]) => { const i = at; at += n; return name ? i : -1; })); columns = columns.map((c, i) => (firsts.has(i) ? {...c, w: c.w + 13, cls: `${c.cls || ''} lead`} : c)); }
  // A leading column of positions always has room for two digits.
  columns = columns.map((c, i) => (!i && !c.label && c.w < 32 ? {...c, w: 32} : c));
  // Early in a season the few rounds keep their width: the free room stands after them, not inside their cells.
  const last = columns.findLastIndex(c => c.round), few = last < 0 ? 0 : EARLY - columns.filter(c => c.round).length;
  if (few > 0) { columns = columns.toSpliced(last + 1, 0, {label: '', w: few * columns[last].w, cls: 'free'}); rows = rows.map(r => (r.length > last ? r.toSpliced(last + 1, 0, '') : r)); }
  const total = sum(columns.map(c => c.w)), named = columns.filter(c => NAMES.test(c.label)).length;
  // Rows that are teams, drivers or circuits can be put in order of any column by pressing its heading.
  const sortable = sort && head && named === 1 && rows.length > 3 && columns.slice(0, 2).some(c => NAMES.test(c.label)), label = c => (c.cls === 'free' ? '' : !c.label ? '<span class="sr">Position</span>' : sortable && !/class="sr"/.test(c.label) ? `<button type="button" data-sort>${c.label}</button>` : c.label);
  // In a column of shaded values, a value nobody recorded is marked, so it cannot be taken for a fault.
  const show = (c, j) => (gaps && c === '' && columns[j].label && /\bc\b/.test(columns[j].cls || '') ? '<span class="none" title="Not recorded">–</span>' : c ?? '');
  return `<div class="scroll"><table class="t ${cls}" style="--row:${Math.ceil(row / 2) * 2}px;--min:${min || total}px"><colgroup>${columns.map(c => `<col style="width:${(c.w / total * 100).toFixed(2)}%">`).join('')}</colgroup>${head ? `<thead>${groups ? `<tr class="over">${groups.map(([name, n]) => (name ? `<th scope="colgroup" colspan="${n}" class="l lead"><span>${name}</span></th>` : `<td colspan="${n}"></td>`)).join('')}</tr>` : ''}<tr>${columns.map(c => `<th scope="col" class="${c.cls || ''}"${c.title ? ` title="${esc(c.title)}"` : ''}>${label(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map((r, i) => `<tr class="${selected.includes(i) ? 'on' : ''}" ${attrs[i] || ''}>${r.map((c, j) => `<td class="${columns[j].cls || ''}">${show(c, j)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
/** Short rankings side by side. groups: [[label, [[name html, value, share of the best, colour], …]], …]. */
export const leaders = groups => `<div class="leaders">${groups.filter(g => g[1].length).map(([label, rows]) => `<div><h3>${label}</h3><ol>${rows.map(([name, value, share, colour]) => `<li>${name}${bar(share, colour)}<b>${value}</b></li>`).join('')}</ol></div>`).join('')}</div>`;
export const roundHead = event => ({round: true, label: `<span class="round">${flag(event, 14)}${roundCode(event)}</span>`, w: 38, cls: 'c', title: event.name});
export const bar = (share, colour, {from = 0} = {}) => `<span class="bar"><i style="left:${(from * 100).toFixed(1)}%;width:${Math.max(1.5, share * 100).toFixed(1)}%;background:${colour}"></i></span>`;
/** Bars either side of a centre line. */
export const split = (value, widest, up, down) => bar(Math.abs(value) / widest / 2, value >= 0 ? up : down, {from: value >= 0 ? .5 : .5 - Math.abs(value) / widest / 2});
export const TYRES = {SOFT: ['S', 'soft'], MEDIUM: ['M', 'medium'], HARD: ['H', 'hard'], INTERMEDIATE: ['I', 'inter'], WET: ['W', 'wet'], HYPERSOFT: ['HS', 'hyper'], ULTRASOFT: ['US', 'ultra'], SUPERSOFT: ['SS', 'super'], SUPERHARD: ['SH', 'hard']};
/** The letters of the tyres as shapes, from the site's own font, each centred on its own ink: a letter set as text sits where its line box rounds to. */
const LETTERS = {
  S: 'M12.1 17.1Q10.8 17.1 9.9 16.8Q9 16.4 8.5 15.6Q8 14.8 8 13.7H10.2Q10.2 14.2 10.5 14.5Q10.7 14.8 11.1 15Q11.5 15.2 12.1 15.2Q12.6 15.2 12.9 15Q13.3 14.9 13.5 14.7Q13.7 14.4 13.7 14.1Q13.7 13.8 13.5 13.6Q13.3 13.4 12.9 13.2Q12.6 13.1 12 13L11 12.7Q9.7 12.4 8.9 11.8Q8.2 11.1 8.2 10Q8.2 9 8.7 8.3Q9.2 7.6 10.1 7.2Q11 6.9 12.1 6.9Q13.3 6.9 14.1 7.3Q15 7.7 15.4 8.3Q15.9 9.1 15.9 10H13.6Q13.6 9.4 13.2 9.1Q12.8 8.8 12.1 8.8Q11.6 8.8 11.3 8.9Q11 9.1 10.8 9.3Q10.7 9.5 10.7 9.8Q10.7 10.1 10.8 10.3Q11 10.5 11.4 10.7Q11.7 10.8 12.1 10.9L13 11.1Q13.7 11.3 14.3 11.5Q14.9 11.8 15.2 12.2Q15.7 12.5 15.8 13Q16.1 13.5 16.1 14.1Q16.1 15.1 15.6 15.7Q15.1 16.4 14.2 16.8Q13.3 17.1 12.1 17.1Z',
  M: 'M6.6 16.7V7.3H10.1L11.3 11Q11.4 11.3 11.5 11.8Q11.7 12.4 11.8 13Q11.9 13.7 12 14.2Q12.2 14.8 12.2 15.2H11.8Q11.9 14.8 12 14.2Q12.1 13.7 12.2 13Q12.3 12.4 12.5 11.8Q12.6 11.3 12.7 11L13.9 7.3H17.4V16.7H15.1V12.7Q15.1 12.3 15.1 11.8Q15.2 11.3 15.2 10.8Q15.2 10.2 15.2 9.6Q15.2 9 15.2 8.5H15.3Q15.2 9.1 15.1 9.7Q14.9 10.2 14.8 10.8Q14.6 11.4 14.5 11.9Q14.4 12.3 14.3 12.7L12.9 16.7H11.1L9.7 12.7Q9.6 12.3 9.5 11.9Q9.3 11.4 9.2 10.8Q9 10.3 8.9 9.7Q8.7 9.1 8.6 8.5H8.8Q8.8 9 8.8 9.6Q8.8 10.2 8.8 10.8Q8.8 11.3 8.9 11.8Q8.9 12.3 8.9 12.7V16.7Z',
  H: 'M7.8 16.8V7.2H10.1V11H13.9V7.2H16.2V16.8H13.9V12.8H10.1V16.8Z',
  I: 'M13.2 7V17H10.8V7Z',
  W: 'M8.3 16.3 6 7.7H8.3L9.1 11.5Q9.2 12.1 9.3 12.8Q9.4 13.4 9.6 14.1Q9.7 14.8 9.7 15.4H9.4Q9.5 14.8 9.6 14.1Q9.7 13.4 9.8 12.8Q9.9 12.1 10.1 11.5L11 7.7H13L13.9 11.5Q14.1 12.1 14.2 12.8Q14.3 13.4 14.4 14.1Q14.5 14.8 14.6 15.4H14.2Q14.3 14.8 14.4 14.1Q14.5 13.4 14.7 12.8Q14.8 12.1 14.9 11.5L15.7 7.7H18L15.7 16.3H13.4L12.4 12.3Q12.2 11.5 12 10.6Q11.9 9.6 11.7 8.7H12.3Q12.1 9.6 11.9 10.6Q11.8 11.5 11.6 12.3L10.6 16.3Z',
};
/** A tyre from the side: the compound's colour in a whole ring, its letter in the middle. */
export const tyre = (compound, age, size = 20) => {
  const [letter, name] = TYRES[String(compound || '').toUpperCase()] || []; if (!letter) return '';
  return `<span class="tyre" title="${esc(compound[0] + compound.slice(1).toLowerCase())}"><svg width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${esc(compound.toLowerCase())}"><circle cx="12" cy="12" r="12" fill="var(--rubber)"/><circle cx="12" cy="12" r="10.4" fill="none" stroke="var(--${name})" stroke-width="2.8"/>${LETTERS[letter] ? `<path d="${LETTERS[letter]}" fill="var(--rubber-ink)"/>` : `<text x="12" y="15" text-anchor="middle" font-size="8.4" font-weight="700" fill="var(--rubber-ink)">${letter}</text>`}</svg>${finite(age) ? `<span class="age">${age}</span>` : ''}</span>`;
};
const FLAG_FILL = {green: '#17b45b', yellow: '#ffc400', red: '#e8112d', blue: '#1f6bff', white: '#ffffff', black: '#0c0e12'};
export function trackFlag(kind, size = 18) {
  if (kind === 'chequered') return `<svg class="tflag" width="${size}" height="${size * .75}" viewBox="0 0 24 18" aria-hidden="true"><rect width="24" height="18" fill="#fff"/><path fill="#0c0e12" d="${range(6).flatMap(x => range(4).filter(y => (x + y) % 2 === 0).map(y => `M${x * 4},${y * 4.5}h4v4.5h-4z`)).join('')}"/></svg>`;
  if (kind === 'SC' || kind === 'VSC') return `<span class="tflag tag">${kind}</span>`;
  return FLAG_FILL[kind] ? `<span class="tflag" style="width:${size}px;height:${size * .75}px;background:${FLAG_FILL[kind]}"></span>` : '';
}
export const emoji = (mark, label) => `<span class="e" aria-hidden="true">${mark}</span>${label}`;
export const MEDALS = ['🥇', '🥈', '🥉'];
export const nothing = (title, detail = '', action = '') => `<div class="wait"><p><b>${esc(title)}</b></p>${detail ? `<p class="mu">${esc(detail)}</p>` : ''}${action}</div>`;
/** The pressed one of a row of choices. */
export const press = event => { const group = event.target.closest('[data-seg]'); if (group) $$('button', group).forEach(b => b.setAttribute('aria-pressed', String(b === event.target))); };
