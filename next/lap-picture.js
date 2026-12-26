// The saved picture of a comparison: the page's own lap cards and charts, drawn on a canvas so it looks the same everywhere.
import {fixed, finite, signed, pillColours, photoOf} from './core.js';

const PAD = 20, GAP = 12;
let face = null;
/** The site's typeface as text, to travel inside the chart: a chart turned into an image cannot reach the page's fonts. */
const typeface = () => (face ||= fetch('assets/fonts/inter/inter-apex.woff2').then(r => r.blob()).then(b => new Promise((done, fail) => { const f = new FileReader(); f.onload = () => done(`@font-face{font-family:Inter;src:url(${f.result}) format("woff2");font-weight:400 800}`); f.onerror = fail; f.readAsDataURL(b); })).catch(() => { face = null; return ''; }));
const load = async source => { const image = new Image(); image.src = source; await image.decode(); return image; };

/** Whose picture it is: the site's name, with its address once it has one of its own (the canonical link in index.html); a host's working address is left off. */
const signature = () => { const host = new URL(document.querySelector('link[rel=canonical]')?.href || location.href).host; return /chatgpt\.site$|^localhost|^127\./.test(host) ? 'Apex Data' : `Apex Data, ${host.replace(/^www\./, '')}`; };

/**
 * svg: the chart. laps: [{code, name, number, colour, own, photoName, tyre, meta, time, gap, sectors, weather}] (own: the lap's line colour).
 * cards: with full lap cards, or only a line of names and times. Returns the canvas.
 */
export async function lapPicture(svg, laps, {heading, flag, note, cards}) {
  const CARD = laps.some(l => l.weather.length) ? 158 : 130;
  const css = getComputedStyle(document.documentElement), resolve = q => { for (let i = 0; i < 5 && q.includes('var('); i++) q = q.replace(/var\((--[\w-]+)\)/g, (_, n) => css.getPropertyValue(n).trim()); return q; };
  const [, , w, h] = svg.getAttribute('viewBox').split(' ').map(Number), across = Math.max(1, Math.min(laps.length, Math.floor((w + GAP) / 440))), columns = laps.length === 4 && across === 3 ? 2 : across, rows = cards ? Math.ceil(laps.length / columns) : 0;
  const image = async (text, extra = '') => load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(resolve(text).replace(/(<svg[^>]*>)/, `$1${extra}`)));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('font-family', 'Inter, sans-serif');
  await document.fonts.load('600 15px Inter').catch(() => {});
  const photos = cards ? laps.map(l => photoOf(l.photoName, l.photoId)) : [], [chart, flagImage, pictures, tyres] = await Promise.all([
    typeface().then(f => image(new XMLSerializer().serializeToString(svg), `<style>${f}</style>`)), flag ? load(flag).catch(() => null) : null,
    Promise.all(photos.map(p => (p ? load(p.src).catch(() => null) : null))),
    Promise.all(laps.map(l => (cards && l.tyre ? image(l.tyre.match(/<svg[^]*<\/svg>/)[0].replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg" font-family="Inter, sans-serif"')).catch(() => null) : null)))]);
  const credit = [...new Set(photos.map((p, i) => (p && pictures[i] ? `${p.name} by ${p.author}, ${p.licence}` : '')).filter(Boolean))];
  const top = PAD + 46, chartTop = top + rows * (CARD + GAP), W = w + PAD * 2 + 24, k = 2, canvas = document.createElement('canvas'), c = canvas.getContext('2d');
  const font = (size, weight) => { c.font = `${weight} ${size}px Inter, "Segoe UI", "Segoe UI Emoji", "Apple Color Emoji", sans-serif`; };
  // The credit line is broken to the picture's width.
  font(10, 400); const lines = []; for (const part of credit) { const next = lines.length ? `${lines.at(-1)}; ${part}` : `Photos: ${part}`; if (lines.length && c.measureText(next).width > W - PAD * 2) lines.push(part); else lines[Math.max(0, lines.length - 1)] = next; }
  if (lines.length) lines[lines.length - 1] += '. Cropped, background removed.';
  const H = chartTop + h + 28 + (lines.length ? lines.length * 14 + 8 : 0) + PAD; canvas.width = W * k; canvas.height = H * k; c.scale(k, k);
  const box = (x, y, wide, tall, radius, fill) => { c.fillStyle = resolve(fill); c.beginPath(); c.roundRect(x, y, wide, tall, radius); c.fill(); };
  const write = (words, x, y, size, weight, colour, align = 'left') => { font(size, weight); c.fillStyle = resolve(colour); c.textAlign = align; c.fillText(words, x, y); return c.measureText(words).width; };
  const tone = v => (Math.abs(v) < .0005 ? 'var(--muted)' : v < 0 ? 'var(--green)' : 'var(--b-text)');
  const tag = (words, colour, x, y) => { const [fill, ink] = pillColours(colour); font(10.5, 700); const wide = Math.max(26, c.measureText(words).width + 10); box(x, y, wide, 18, 5, fill); write(words, x + wide / 2, y + 12.8, 10.5, 700, ink, 'center'); return wide; };

  c.fillStyle = resolve('var(--ground)'); c.fillRect(0, 0, W, H);
  let x = PAD + 2; if (flagImage) { c.save(); c.beginPath(); c.roundRect(x, PAD + 4, 30, 22, 4); c.clip(); c.drawImage(flagImage, x, PAD + 4, 30, 22); c.restore(); x += 41; }
  x += write(heading, x, PAD + 23, 21, 650, 'var(--ink)') + 14; if (note) x += write(note, x, PAD + 22, 13, 400, 'var(--muted)') + 14; if (!cards) write(signature(), x, PAD + 22, 13, 600, 'var(--muted)');
  if (cards) write(signature(), W - PAD - 2, PAD + 22, 13, 600, 'var(--muted)', 'right');
  else { let right = W - PAD - 2; for (const l of [...laps].reverse()) { font(12, 600); const gap = finite(l.gap) ? signed(l.gap) : ''; if (gap) right -= write(gap, right, PAD + 22, 12, 600, tone(l.gap), 'right') + 7; right -= write(l.time, right, PAD + 22, 14, 600, 'var(--ink)', 'right') + 8; font(10.5, 700); right -= Math.max(26, c.measureText(l.code).width + 10); tag(l.code, l.own || l.colour, right, PAD + 8); right -= 20; } }

  const wide = (W - PAD * 2 - (columns - 1) * GAP) / columns;
  if (cards) laps.forEach((l, i) => {
    const x0 = PAD + (i % columns) * (wide + GAP), y0 = top + Math.floor(i / columns) * (CARD + GAP), left = x0 + 16, right = x0 + wide - 16; box(x0, y0, wide, CARD, 18, 'var(--card)');
    // Photo in its team colour, ringed in the colour of the lap's line.
    box(left - 1, y0 + 13, 50, 50, 15, l.own); box(left + 1, y0 + 15, 46, 46, 13.5, 'var(--card)'); box(left + 3, y0 + 17, 42, 42, 12, l.colour);
    const picture = pictures[i]; if (picture) { c.save(); c.beginPath(); c.roundRect(left + 3, y0 + 17, 42, 42, 12); c.clip(); const s = Math.max(42 / picture.width, 42 / picture.height); c.drawImage(picture, left + 3 + (42 - picture.width * s) / 2, y0 + 17, picture.width * s, picture.height * s); c.restore(); } else write(l.number || l.code, left + 24, y0 + 43, 15, 700, pillColours(l.colour)[1], 'center');
    let at = left + 60; at += tag(String(l.number || l.code), l.colour, at, y0 + 18) + 8; write(l.name, at, y0 + 32.5, 15, 600, 'var(--ink)');
    at = left + 60; if (tyres[i]) { c.drawImage(tyres[i], at, y0 + 43, 17, 17); at += 24; } for (const words of l.meta) at += write(words, at, y0 + 56, 12, 400, 'var(--muted)') + 9;
    write(l.time, right, y0 + 39, 26, 600, 'var(--ink)', 'right'); if (finite(l.gap)) write(signed(l.gap), right, y0 + 57, 13, 600, tone(l.gap), 'right'); else if (i === 0 && laps.length > 1) write('Reference', right, y0 + 57, 12, 400, 'var(--muted)', 'right');
    const each = (wide - 32 - 12) / 3;
    l.sectors.forEach((s, j) => {
      const sx = left + j * (each + 6), sy = y0 + 74, strong = Boolean(s.tone); box(sx, sy, each, 42, 11, strong ? `var(--${s.tone}-tint)` : 'var(--well)');
      const lead = write(`S${j + 1}`, sx + 9, sy + 21, 11.5, 400, 'var(--muted)'); write(finite(s.time) ? fixed(s.time) : 'No time', sx + 16 + lead, sy + 21, 15, 600, strong ? `var(--${s.tone}${s.tone === 'yellow' ? '-text' : ''})` : finite(s.time) ? 'var(--ink)' : 'var(--muted)');
      if (finite(s.gap)) write(signed(s.gap), sx + each - 9, sy + 21, 11.5, 600, tone(s.gap), 'right');
      const minis = s.minis.length ? s.minis : [s.tone || 'track'], step = (each - 18 + 1.5) / minis.length; minis.forEach((m, n) => box(sx + 9 + n * step, sy + 30, step - 1.5, 4, 1, `var(--${m})`));
    });
    at = left; for (const [mark, label, value, extra] of l.weather) { font(12, 400); at += write(mark, at, y0 + 139, 12, 400, 'var(--ink)') + 5; at += write(label, at, y0 + 139, 12, 400, 'var(--muted)') + 5; at += write(value, at, y0 + 139, 12, 600, 'var(--ink)'); if (extra) at += 4 + write(extra, at + 4, y0 + 139, 11.5, 400, 'var(--muted)'); at += 14; }
  });
  box(PAD, chartTop, w + 24, h + 28, 18, 'var(--card)'); c.drawImage(chart, PAD + 12, chartTop + 14, w, h);
  lines.forEach((l, i) => write(l, PAD + 2, chartTop + h + 28 + 18 + i * 14, 10, 400, 'var(--muted)'));
  return canvas;
}
