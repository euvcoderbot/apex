// A race at a glance: its podium and what stood out. Home shows the last one, Race weekend any.
import {card, clock, esc, fixed, flag, stand, place, stats, tag, teamHex, trackFlag} from './core.js';

/** The first three of a race or sprint, each standing in his team's colour. */
export const podiumOf = (s, rows, to) => `<div class="podium">${(rows || []).filter(x => x.position && x.position <= 3).sort((a, b) => a.position - b.position).map(x => { const d = s.driver(x.driver), made = stand({...d, colour: teamHex(s.year, x.team)}, {nth: x.position, lines: [esc(s.team(x.team).name), `<b>${esc(x.gap || '')}</b>`]}); return to ? `<a href="${to('drivers', '', {driver: x.driver})}">${made}</a>` : made; }).join('')}</div>`;

export function raceCard(s, r, {cls = '', right = '', name = `${flag(r, 20)}${esc(place(r))} ${trackFlag('chequered')}`, to} = {}) {
  const who = ids => ({html: ids.map(id => tag(s.driver(id).code, s.driver(id).colour)).join('')}), rows = [...r.race].sort((a, b) => a.position - b.position), margin = s.winners.find(x => x.round === r.round)?.margin;
  const climb = rows.filter(x => x.position && x.grid > 0).sort((a, b) => b.grid - b.position - a.grid + a.position)[0], fast = rows.find(x => x.fastest_lap_rank === 1), out = rows.filter(x => /^R|^D/.test(x.position_text)), pole = r.qualifying?.[0];
  return card(name, `${podiumOf(s, rows, to)}${stats([pole && ['Pole', clock(pole.q3 || pole.q2 || pole.q1), who([pole.driver])], fast && ['Fastest lap', fast.fastest_lap_time ? esc(String(fast.fastest_lap_time)) : ' ', who([fast.driver])], ['Won by', fixed(margin) + (margin ? ' s' : '')], climb && climb.grid > climb.position && ['Most places gained', '+' + (climb.grid - climb.position), who([climb.driver])], ['DNFs', String(out.length), who(out.slice(0, 4).map(x => x.driver))]], 'race-facts')}`, {cls: `${cls} last-race`, right});
}
