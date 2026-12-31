// The colours of the compared laps. A driver keeps the team's colour; a lap that could be mistaken for one already in the
// comparison (a teammate, or two teams with nearly the same colour) takes a clearly different one.
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const linear = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const light = hex => { const [r, g, b] = channels(hex).map(linear); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => (Math.max(light(a), light(b)) + .05) / (Math.min(light(a), light(b)) + .05);
const mix = (a, b, k) => '#' + channels(a).map((v, i) => Math.round(v + (channels(b)[i] - v) * k).toString(16).padStart(2, '0')).join('');
function oklab(hex) {
  const [r, g, b] = channels(hex).map(linear), l = Math.cbrt(.4122 * r + .5363 * g + .0515 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
  return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
}
/** How different two colours look: hue counts more than lightness, because thin lines are told apart by hue. */
export const apart = (a, b) => { const p = oklab(a), q = oklab(b); return Math.hypot((p[0] - q[0]) * .7, p[1] - q[1], p[2] - q[2]); };
const GROUND = {dark: '#141414', light: '#ffffff'}, CLOSE = .105, CLEAR = .16;
const SPARE = {dark: ['#ffffff', '#ffd23f', '#ff5fc4', '#4cc9f0', '#7ee081', '#b388ff', '#ff9d5c'], light: ['#15171c', '#c2188b', '#7a3ff2', '#a86a00', '#0b7fa8', '#2c8a3d', '#c4412a']};
/**
 * The team's colour exactly as formula1.com shows it. Only one that could not be seen on the card moves: near-black teams of
 * past seasons on black, near-white ones on white (Haas uses formula1.com's own darker colour there).
 */
export function onCard(hex, theme) {
  hex = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex.toLowerCase() : '#8b8b93'; if (theme === 'light' && hex === '#dee1e2') return '#667175';
  for (let i = 0; i < 60 && contrast(hex, GROUND[theme]) < (theme === 'dark' ? 2.5 : 1.7); i++) hex = mix(hex, theme === 'dark' ? '#ffffff' : '#000000', .03);
  return hex;
}
/** Beyond the spare colours, for comparisons of a dozen laps and more: lighter and darker ones of each, tried in turn. */
const more = (theme, ground) => [.35, .6].flatMap(k => SPARE[theme].slice(1).map(c => mix(c, ground, k)));
/** One colour per lap. Every first car of a team is placed before any spare colour, so a teammate never takes a rival's colour. */
export function lapColours(teams, theme) {
  const out = teams.map(() => null), free = (c, least = CLOSE) => out.every(o => !o || apart(o, c) >= least);
  teams.forEach((hex, i) => { const c = onCard(hex, theme); if (free(c)) out[i] = c; });
  teams.forEach((_, i) => { if (!out[i]) out[i] = SPARE[theme].find(c => free(c, CLEAR)) || [...SPARE[theme], ...more(theme, theme === 'dark' ? '#ffffff' : '#000000')].reduce((a, c) => { const gap = x => Math.min(...out.filter(Boolean).map(o => apart(o, x))); return gap(c) > gap(a) ? c : a; }); });
  return out;
}

// ---------- on the page: --lap1, --lap2 and so on
export const colourOf = i => `var(--lap${i + 1})`;
/** The same colour for small words, strengthened towards the text colour. */
export const wordOf = i => `color-mix(in oklab, ${colourOf(i)} 54%, var(--ink))`;
/** Two drivers: each in his team's colour. A teammate, or a team too close to the first one's, is white on black and black on white, or grey beside a team that is itself nearly that. */
export function pairColours([a, b], theme) {
  const first = onCard(a, theme), own = onCard(b, theme), ink = SPARE[theme][0]; return [first, apart(first, own) >= CLOSE ? own : apart(first, ink) >= .12 ? ink : theme === 'dark' ? '#7d828b' : '#a9adb4'];
}
let laps = [], two = null; const chosen = new Map();
function apply() {
  const root = document.documentElement, theme = root.dataset.theme === 'dark' ? 'dark' : 'light', list = lapColours(laps.map(l => l.colour), theme);
  if (two) pairColours(two, theme).forEach((c, i) => { root.style.setProperty(`--pair${i + 1}`, c); root.style.setProperty(`--pair${i + 1}-ink`, contrast('#ffffff', c) >= 3 ? '#ffffff' : '#0b0d10'); });
  list.forEach((own, i) => { const c = chosen.get(laps[i].key) || own; root.style.setProperty(`--lap${i + 1}`, c); root.style.setProperty(`--lap${i + 1}-ink`, contrast('#ffffff', c) >= 3 ? '#ffffff' : '#0b0d10'); });
}
/** laps: [{key, colour}] in the order they are drawn. */
export function setLaps(list) { laps = list; apply(); }
export function chooseColour(i, hex) { if (laps[i]) { chosen.set(laps[i].key, hex); apply(); } }
/** The two drivers of a page inside .pair, where --a and --s are theirs. */
export function setPair(a, b) { two = [a, b]; apply(); }
if (typeof document !== 'undefined') new MutationObserver(apply).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
