// The last race again, a lap at a time: who was where, how far behind and on which tyres. Made from the published laps, so it needs no timing service.
import {$, card, cell, driverCell, esc, finite, fixed, flag, icon, lapTime, place, range, table, tyre} from '../core.js';
import {lines, placeScale, plot} from '../charts.js';
import {readSession} from '../sessions.js';
import {eventful} from './laps.js';

/** How long a lap stands while it plays, ms. */
const LAP = 700;
/** The order after each lap: [[{d, t}, …], …], the leader first; t is when he ended it. */
const orders = (drivers, numbers) => { const ends = drivers.map(d => [d, new Map(d.laps.map(l => [l.lap, l.lap_end_seconds]))]); return numbers.map(n => ends.map(([d, at]) => ({d, t: at.get(n)})).filter(x => finite(x.t)).sort((a, b) => a.t - b.t)); };
/** The card's place, filled once the laps are here. {html, mount, leave}; html is empty before the season's first race. */
export function lastRace({data, href}, year, season) {
  const r = [...(season?.rounds || [])].reverse().find(x => x.status === 'done'); if (!r) return {html: '', mount() {}, leave() {}};
  let timer = 0; const stop = () => { clearInterval(timer); timer = 0; }, to = (page, view, more = {}) => href(page, view, {year, round: r.round, ...more});
  return {leave: stop,
    html: card(`Last race ${flag(r, 18)} ${esc(place(r))}`, '<div class="last-laps"></div>', {id: 'last-race', right: `<div class="note"><a class="link" href="${to('season', 'weekend')}">Race weekend</a><a class="link" href="${to('laps', '', {session: 'Race'})}">Laps</a></div>`}),
    async mount(root) {
      const box = $('.last-laps', root), event = (await data.events(year).catch(() => [])).find(e => e.round === r.round), raw = event && await data.session(year, event, 'Race').catch(() => null); if (!box.isConnected) return;
      const session = raw && readSession({...raw, session: 'Race'}), drivers = session?.drivers || [], last = Math.max(0, ...drivers.flatMap(d => d.laps.map(l => l.lap))), numbers = range(last).map(i => i + 1), order = orders(drivers, numbers);
      if (!order.some(o => o.length > 1)) { $('#last-race', root).remove(); return; }
      box.innerHTML = `<div class="player"><div class="keys"><button class="round-btn play" data-play></button></div><span class="at"><b></b><span class="mu">of ${last}</span></span><div class="line"><input type="range" min="1" max="${last}" step="1" value="${last}" aria-label="Lap"></div></div><div class="laps-two"><div data-tower></div><div data-course></div></div>`;
      const slider = $('input', box), play = $('[data-play]', box), said = $('.at b', box); let at = last;
      const lapOf = (d, n) => d.laps.findLast(l => l.lap <= n), rows = n => {
        const now = order[n - 1], left = drivers.filter(d => !now.some(x => x.d === d)).sort((a, b) => b.laps.length - a.laps.length || (a.position ?? 99) - (b.position ?? 99));
        return [...now.map(({d, t}, i) => { const l = lapOf(d, n); return [i + 1, driverCell(d.number, d.colour, d.family), i ? '+' + fixed(t - now[0].t) : 'Leader', i ? '+' + fixed(t - now[i - 1].t) : '', l?.compound && l.compound !== 'UNKNOWN' ? tyre(l.compound, l.tyre_life) : '', l?.in_lap || l?.out_lap ? cell(l.in_lap ? 'In lap' : 'Out lap', 'n') : finite(l?.time) ? lapTime(l.time) : '']; }),
          ...left.map(d => { const behind = last - (d.laps.at(-1)?.lap || 0), ran = finite(d.position) && n > last - 5; return [ran ? d.position : '', driverCell(d.number, d.colour, d.family), ran ? `+${behind} lap${behind === 1 ? '' : 's'}` : 'Out', '', '', '']; })];
      };
      const course = n => eventful(lines(drivers.map((d, i) => ({name: d.code, tag: d.code, colour: d.colour, dash: drivers.slice(0, i).some(o => o.team === d.team), values: order.map((o, k) => { const p = k < n ? o.findIndex(x => x.d === d) : -1; return p < 0 ? null : p + 1; })})), numbers.map(String), {height: drivers.length * 24 + 40, ...placeScale(drivers.length), format: v => 'P' + v, titles: numbers.map(k => 'Lap ' + k)}), drivers, numbers, session, n);
      const draw = () => {
        said.textContent = `Lap ${at}`; slider.value = at; slider.style.setProperty('--at', `${(at - 1) / (last - 1 || 1) * 100}%`); slider.setAttribute('aria-valuetext', `Lap ${at} of ${last}`);
        play.innerHTML = icon(timer ? 'pause' : 'play'); play.setAttribute('aria-label', timer ? 'Pause' : 'Play the race');
        $('[data-tower]', box).innerHTML = table([{label: '', w: 34, cls: 'c'}, {label: 'Driver', w: 124, cls: 'l'}, {label: 'Gap, s', w: 72}, {label: 'Interval, s', w: 72}, {label: 'Tyre', w: 58, cls: 'c'}, {label: 'Lap time', w: 74}], rows(at), {row: 24, sort: false, gaps: false});
        plot($('[data-course]', box), `Positions to lap ${at}, ${place(r)}`, course(at));
      };
      play.onclick = () => { if (timer) stop(); else { if (at >= last) at = 0; timer = setInterval(() => { if (!box.isConnected) return stop(); at++; if (at >= last) stop(); draw(); }, LAP); at++; } draw(); };
      slider.oninput = () => { stop(); at = Number(slider.value); draw(); };
      draw();
    }};
}
