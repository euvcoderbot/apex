// A race at a glance: its podium, places 4 to 10 and what stood out. Home shows the last one, Season any.
import {card, clock, esc, fixed, flag, MEDALS, photo, pill, place, tag, teamHex, trackFlag} from './core.js';
import {finishGap} from './season-model.js';

/** The first three of a race or sprint. */
export const podiumOf = (s, rows) => `<div class="podium">${(rows || []).filter(x => x.position && x.position <= 3).sort((a, b) => a.position - b.position).map((x, i) => { const d = s.driver(x.driver), colour = teamHex(s.year, x.team); return `<div><span class="medal">${photo({...d, colour}, 92)}<span aria-hidden="true">${MEDALS[i]}</span></span><div style="min-width:0"><strong>${esc(d.family)}</strong><div class="who">${pill(d.number, colour)}<span class="mu">${esc(s.team(x.team).name)}</span></div><b>${esc(x.gap || '')}</b></div></div>`; }).join('')}</div>`;

export function raceCard(s, r, {cls = '', right = '', name = `${flag(r, 20)}${esc(place(r))} ${trackFlag('chequered')}`} = {}) {
  const who = ids => ids.map(id => tag(s.driver(id).code, s.driver(id).colour)).join(''), rows = [...r.race].sort((a, b) => a.position - b.position), margin = s.winners.find(x => x.round === r.round)?.margin;
  const climb = rows.filter(x => x.position && x.grid > 0).sort((a, b) => b.grid - b.position - a.grid + a.position)[0], fast = rows.find(x => x.fastest_lap_rank === 1), out = rows.filter(x => /^R|^D/.test(x.position_text)), pole = r.qualifying?.[0];
  const facts = [pole && ['Pole', clock(pole.q3 || pole.q2 || pole.q1), [pole.driver]], fast && ['Fastest lap', fast.fastest_lap_time ? esc(String(fast.fastest_lap_time)) : '', [fast.driver]], ['Winning margin', fixed(margin) + (margin ? ' s' : ''), []], climb && climb.grid > climb.position && ['Places gained', '+' + (climb.grid - climb.position), [climb.driver]], ['DNFs', String(out.length), out.slice(0, 4).map(x => x.driver)]];
  return card(name, `${podiumOf(s, rows)}<div class="rest"><ol class="order">${rows.filter(x => x.position > 3 && x.position <= 10).map(x => `<li><span class="mu">${x.position}</span>${tag(s.driver(x.driver).code, teamHex(s.year, x.team))}<span>${esc(s.driver(x.driver).family)}</span><b>${esc(finishGap(rows, x) || '')}</b></li>`).join('')}</ol><dl class="race-facts">${facts.filter(f => f && (f[1] || f[2].length)).map(([label, value, ids]) => `<div><dt>${label}</dt><dd>${who(ids)}<b>${value}</b></dd></div>`).join('')}</dl></div>`, {cls: `${cls} last-race`, right});
}
