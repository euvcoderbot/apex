// The replay's controls. Built once and kept: only its values change, so a drag or an open menu is never interrupted.
import {$, dropdown, esc, faceOf, icon, segmented} from '../core.js';
import {syncMenu} from '../menu.js';

const SPEEDS = [1, 2, 5, 10, 30, 60];
const time = v => { const t = Math.max(0, Math.floor(v)); return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const FLAGS = {'Safety car': ['yellow', 'Safety Car'], 'Virtual safety car': ['yellow', 'VSC'], 'Red flag': ['red', 'Red flag']};

export function player(host, service, {quali, wanted}) {
  host.innerHTML = `<div class="player"><div class="keys"><button class="round-btn" data-act="back" aria-label="Back 30 seconds" title="Back 30 s">−30</button><button class="round-btn play" data-act="play"></button><button class="round-btn" data-act="on" aria-label="Forward 30 seconds" title="Forward 30 s">+30</button></div>
    <span class="at"><b></b><span class="mu"></span></span><div class="line"><div class="marks" aria-hidden="true"></div><input type="range" min="0" step="1" aria-label="Position in the session"></div>
    ${dropdown('Go to', '', '', faceOf('Go to'), {cls: 'flat jump'})}${segmented('speed', SPEEDS.map(v => [v, v + '×']), 10)}</div>`;
  const range = $('input', host), play = $('.play', host), now = $('.at b', host), all = $('.at .mu', host), marks = $('.marks', host), jump = $('select', host); let dragging = false, made = '', shown = null;
  /** The session's parts, laps and flags along the line, and in the Go to list. */
  function build(r) {
    const key = [r.path, Math.round(r.duration), r.markers?.length, r.laps?.length, quali()].join(); if (key === made) return; made = key; range.max = Math.round(r.duration);
    const of = v => (v / r.duration * 100).toFixed(2) + '%', starts = (r.markers || []).filter(m => m[1] === 'Session started').map((m, i) => [m[0], quali() ? `Q${i + 1}` : i ? 'Restart' : 'Start']), events = (r.markers || []).filter(m => FLAGS[m[1]] || m[1] === 'Green track');
    const bands = events.flatMap((m, i) => (FLAGS[m[1]] ? [[m[0], events[i + 1]?.[0] ?? r.duration, ...FLAGS[m[1]]]] : [])), laps = r.laps || [];
    marks.innerHTML = bands.map(([a, b, c]) => `<i class="band" style="left:${of(a)};width:${of(b - a)};background:var(--${c})"></i>`).join('') + laps.filter(([n]) => n === 1 || n % 10 === 0).map(([n, v]) => `<i class="tick" style="left:${of(v)}"><small>${n === 1 ? 'Lap 1' : n}</small></i>`).join('') + (laps.length ? '' : starts.map(([v, t]) => `<i class="tick" style="left:${of(v)}"><small>${t}</small></i>`).join(''));
    const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</optgroup>` : '');
    jump.innerHTML = '<option value="" hidden>Go to</option>' + group('Session', [...starts, ...bands.map(([a, , , t]) => [a, t])].sort((a, b) => a[0] - b[0]).map(([v, t]) => [v, `${t}, ${time(v)}`])) + group('Laps', laps.map(([n, v]) => [v, `Lap ${n}`])); jump.parentElement.hidden = !starts.length && !laps.length;
  }
  function draw() {
    const r = service.s.source; const hidden = !(wanted() && r?.kind === 'replay' && r.duration);
    if (host.hidden !== hidden) host.hidden = hidden;
    if (hidden) return; build(r);
    const v = dragging ? Number(range.value) : service.position(), paused = Boolean(r.paused);
    if (!dragging) range.value = v; range.style.setProperty('--at', (v / r.duration * 100).toFixed(2) + '%');
    const label = time(v), total = time(r.duration);
    if (now.textContent !== label) { range.setAttribute('aria-valuetext', label); now.textContent = label; }
    if (all.textContent !== total) all.textContent = total;
    if (shown !== paused) { shown = paused; play.innerHTML = icon(paused ? 'play' : 'pause', 15); play.setAttribute('aria-label', paused ? 'Play' : 'Pause'); }
    host.firstElementChild.classList.toggle('moving', Boolean(r.seeking));
    for (const b of host.querySelectorAll('[data-seg=speed] button')) {
      const on = String(Number(b.dataset.value) === r.speed);
      if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
    }
  }
  const step = d => service.control({position: Math.max(0, Math.min(service.s.source.duration, service.position() + d))}), toggle = () => service.control({paused: !service.s.source?.paused});
  range.addEventListener('input', () => { dragging = true; draw(); });
  range.addEventListener('change', () => { dragging = false; void service.control({position: Number(range.value)}); });
  range.addEventListener('pointercancel', () => { dragging = false; });
  jump.addEventListener('change', () => { if (jump.value) void service.control({position: Number(jump.value)}); jump.value = ''; syncMenu(jump); });
  host.addEventListener('click', e => { const act = e.target.closest('[data-act]')?.dataset.act; if (act === 'play') void toggle(); if (act === 'back') void step(-30); if (act === 'on') void step(30); });
  host.addEventListener('choose', e => { e.stopPropagation(); void service.control({speed: Number(e.detail.value)}); });
  const key = e => { if (e.key !== ' ' || host.hidden || e.target.closest?.('button,input,select,a,[tabindex],dialog[open]')) return; e.preventDefault(); void toggle(); };
  document.addEventListener('keydown', key); const timer = setInterval(draw, 250);
  return {draw, close() { clearInterval(timer); document.removeEventListener('keydown', key); }};
}
