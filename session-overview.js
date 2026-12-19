/* Session overview and "where the time went".

   Overview (above the telemetry): a readout of the loaded session (fastest lap, best ideal lap, best execution, most time
   left on the table, top speed trap) and a lap chart: lap time against lap number for the chosen drivers (or the top three),
   where clicking a point adds that lap to the comparison, as the lap list does.

   Where the time went (under the sector times): for each compared lap against the reference, the corners and straights where
   it lost and gained the most, measured as elapsed time over the same distance windows the corner analysis uses. The windows
   come from the reference lap's corners (adaptiveCornerZones / sessionPerformanceZones), so every lap is measured over the
   same stretch of track.

   Classic script: uses the session globals (realDrivers, loaded, selected, telemetryCache...) at call time only. */
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const esc = globalThis.ApexChartKit.escapeHtml;
  const kit = globalThis.ApexChartKit;
  const fmtLap = t => kit.lapClock(t);
  const signedS = v => globalThis.ApexChartKit.signed(v, 3, ' s');
  let showSlowLaps = false, renderedOverview = '', drawnWidth = 0;
  // Draw at the card's live width, so axis labels stay readable as the page narrows.
  const chartWidth = () => {
    const root = document.getElementById('sessionOverview');
    const inner = (root?.clientWidth || 672) - 34;
    return Math.round(Math.max(200, inner));
  };
  const lapAxisStep = (range, width, limit) =>
    Math.max(1, Math.ceil(range / Math.max(1, Math.min(limit, Math.floor(width / 28)))));

  // A lap that counts as a representative timed lap: timed, not deleted, not a pit in- or out-lap.
  const timed = ApexLapRules.timed;
  const bestOf = (laps, field) => { const v = laps.map(l => l[field]).filter(x => Number.isFinite(x) && x > 0); return v.length ? Math.min(...v) : null; };

  /** Per driver: best lap, ideal lap (sum of their best sectors), best speed trap. Exported for tests. */
  function driverSummary(driver) {
    const laps = (driver.laps || []).filter(l => !l.deleted);
    const best = bestOf(laps.filter(timed), 'time');
    const sectors = ['s1', 's2', 's3'].map(f => bestOf(laps, f));
    const ideal = sectors.every(Number.isFinite) ? sectors.reduce((a, b) => a + b, 0) : null;
    const trap = bestOf(laps, 'speed_st') && Math.max(...laps.map(l => l.speed_st).filter(Number.isFinite));
    // The ideal can only be at or below the best lap; a gap above a second means the sector bests came from different
    // conditions (or a mis-timed sector) and is not a fair "time left" figure.
    const left = Number.isFinite(best) && Number.isFinite(ideal) && best - ideal >= -0.0005 && best - ideal < 1 ? Math.max(0, best - ideal) : null;
    // Timed laps with all three sectors: with one, the ideal is that lap and "time left" is a trivial 0.000.
    const sectoredLaps = laps.filter(lap => timed(lap) && ['s1', 's2', 's3'].every(f => Number.isFinite(lap[f]) && lap[f] > 0)).length;
    return {code: driver.code, team: driver.team, number: driver.number, best, ideal, trap: Number.isFinite(trap) ? trap : null, left, sectoredLaps};
  }

  // Session summary: every driver in one table. Representative laps are timed, not in/out laps and within 107% of that
  // driver's best (a lap behind a safety car or in traffic is not their pace). Consistency is the spread of the middle half
  // of those laps (interquartile range): smaller is steadier.
  const compactPhone=typeof matchMedia==='function'?matchMedia('(max-width: 700px)'):null;
  let timeSummaryOpen;
  compactPhone?.addEventListener?.('change',()=>{
    const details=document.querySelector('#timeSummary .time-summary-disclosure');
    if(details && timeSummaryOpen===undefined)details.open=!compactPhone.matches;
  });
  const summarySortLabels = {best: 'Best', ideal: 'Ideal', spread: 'Consistency', trap: 'Trap km/h', median: 'Median', clean: 'Clean', laps: 'Laps', stints: 'Stints'};
  let summarySort = {key: 'best', descending: false};
  function sessionSummary() {
    const qualifying = /^(Qualifying|Q|Sprint Qualifying|Sprint Shootout|SQ)$/i.test(loadedSessionName);
    const phases = ['Q1', 'Q2', 'Q3'];
    const phaseLabel = phase => /^(Sprint|SQ)/i.test(loadedSessionName) ? 'S' + phase : phase;
    const labels = {...summarySortLabels};
    const rows = [...realDrivers.values()].map(d => {
      const base = driverSummary(d), laps = (d.laps || []).filter(l => !l.deleted);
      const flying = laps.filter(timed);
      const bestLap = flying.find(lap => lap.time === base.best);
      if (qualifying) {
        const times = Object.fromEntries(phases.map(key => [key, bestOf(flying.filter(l => l.phase === key), 'time')]));
        const sectors = Object.fromEntries(['s1', 's2', 's3'].map(key => [key, bestOf(flying, key)]));
        return {...base, ...times, ...sectors, bestLap: bestLap?.lap, phase: bestLap?.phase};
      }
      const rep = flying.map(l => l.time).filter(t => Number.isFinite(base.best) && t <= base.best * 1.07).sort((a, b) => a - b);
      const q = f => rep.length ? rep[Math.min(rep.length - 1, Math.floor(f * (rep.length - 1)))] : null;
      const stints = new Set(laps.map(l => l.stint).filter(v => v != null)).size;
      return {...base, bestLap: bestLap?.lap, median: q(.5), spread: rep.length >= 4 ? q(.75) - q(.25) : null, clean: laps.length ? rep.length / laps.length : null, laps: laps.length, stints};
    }).filter(r => Number.isFinite(r.best)).sort((a, b) => a.best - b.best);
    if (!rows.length) return '<p class="section-empty">No timed laps recorded yet.</p>';
    // A session without speed-trap readings drops the column rather than showing a column of dashes.
    const hasTrap = rows.some(r => Number.isFinite(r.trap));
    const lead = rows[0].best, best = key => Math.min(...rows.map(r => r[key]).filter(Number.isFinite));
    const top = {ideal: best('ideal'), median: best('median'), spread: best('spread')}, trapTop = Math.max(...rows.map(r => r.trap).filter(Number.isFinite));
    const rounds = qualifying ? phases.filter(key => rows.some(r => Number.isFinite(r[key]))) : [];
    const splits = rounds.length ? rounds : ['s1', 's2', 's3'].filter(key => rows.some(r => Number.isFinite(r[key])));
    if (qualifying) {
      for (const key of splits) {
        labels[key] = rounds.length ? phaseLabel(key) : key.toUpperCase();
        top[key] = best(key);
      }
      labels.gap = rounds.length ? 'Phase gap' : 'Gap';
      labels.left = 'To ideal';
      for (const row of rows) {
        row.gap = !rounds.length ? row.best - lead : rounds.includes(row.phase) ? row.best - top[row.phase] : null;
        if (row.sectoredLaps < 2) row.left = null;
      }
    }
    const fields = qualifying ? ['best', 'gap', ...splits, 'ideal', 'left'] : ['best', 'ideal', 'median', 'spread', 'clean', 'laps', 'stints'];
    if (hasTrap) fields.push('trap');
    if (!fields.includes(summarySort.key)) summarySort = {key: 'best', descending: false};
    const maxGap = rows.at(-1).best - lead;
    const ranked = rows.map((row, i) => ({...row, rank: i + 1})).sort((a, b) => {
      const x = a[summarySort.key], y = b[summarySort.key];
      if (!Number.isFinite(x)) return Number.isFinite(y) ? 1 : 0;
      if (!Number.isFinite(y)) return -1;
      return summarySort.descending ? y - x : x - y;
    });
    const sortable = (key, tip = '') => {
      const active = summarySort.key === key;
      const direction = summarySort.descending ? 'descending' : 'ascending';
      return `<th scope="col" class="num"${active ? ` aria-sort="${direction}"` : ''}${tip ? ` title="${tip}"` : ''}><button type="button" class="session-summary-sort" data-summary-sort="${key}">${labels[key]}<span class="sort-mark" aria-hidden="true">${active ? (summarySort.descending ? '↓' : '↑') : '↕'}</span></button></th>`;
    };
    const mark = (v, b, digits = 3) => (Number.isFinite(v) ? `<td class="num${Math.abs(v - b) < 1e-6 ? ' is-best' : ''}">${typeof digits === 'function' ? digits(v) : v.toFixed(digits)}</td>` : '<td class="num">—</td>');
    const compareBest = row => {
      const value = fmtLap(row.best);
      if (!Number.isInteger(row.bestLap)) return value;
      const pressed = loaded.some(lap => !lap.origin && lap.code === row.code && lap.lap === row.bestLap);
      return `<button type="button" class="session-best-lap" data-best-driver="${esc(row.code)}" data-best-lap="${row.bestLap}" aria-pressed="${pressed}" aria-label="${value}, ${esc(row.code)} fastest lap, lap ${row.bestLap}">${value}</button>`;
    };
    const identity = r => `<tr><td class="num season-muted">${r.rank}</td><th scope="row"><span class="session-summary-driver">${teamLogoMarkup(r.team, r.number)}${esc(r.code)}</span></th>`
      + `<td class="num${r.best === lead ? ' is-best' : ''}">${compareBest(r)}</td>`;
    const trapCell = r => hasTrap ? mark(r.trap, trapTop, v => String(Math.round(v))) : '';
    const body = qualifying ? ranked.map(r => identity(r)
      + `<td class="num">${rounds.includes(r.phase) ? phaseLabel(r.phase) + ' ' : ''}${Number.isFinite(r.gap) ? signedS(r.gap).replace(' s', '') : '—'}</td>`
      + splits.map(key => mark(r[key], top[key], rounds.length ? fmtLap : 3)).join('')
      + mark(r.ideal, top.ideal, fmtLap) + mark(r.left, Infinity) + trapCell(r) + '</tr>').join('')
      : ranked.map(r => identity(r) + `<td class="num summary-meter" style="--fraction:${maxGap ? (r.best - lead) / maxGap : 0}">${r.rank === 1 ? '—' : signedS(r.best - lead).replace(' s', '')}</td>`
      + mark(r.ideal, top.ideal, fmtLap) + mark(r.median, top.median, fmtLap) + mark(r.spread, top.spread)
      + `<td class="num summary-meter is-clean" style="--fraction:${r.clean ?? 0}">${Number.isFinite(r.clean) ? Math.round(r.clean * 100) + '%' : '—'}</td>`
      + trapCell(r) + `<td class="num">${r.laps}</td><td class="num">${r.stints || '—'}</td></tr>`).join('');
    return `<section class="session-summary" aria-label="${qualifying ? 'Qualifying lap comparison' : 'Best lap, ultimate lap and consistency'}">
      <div class="session-summary-wrap" tabindex="0" role="region" aria-label="Session summary"><table class="session-summary-table">
      <thead><tr><th scope="col" class="num" aria-label="Fastest lap rank">#</th><th scope="col">Driver</th>${sortable('best')}${qualifying ? `
      ${sortable('gap', rounds.length ? 'Gap to the fastest lap in the same qualifying round' : 'Gap to the session best')}
      ${splits.map(key => sortable(key, rounds.length ? 'Best timed lap in ' + labels[key] : 'Best sector on a timed lap')).join('')}
      ${sortable('ideal', 'Sum of the driver’s best sectors')}${sortable('left', 'Best minus ideal in seconds, with at least two complete laps')}${hasTrap ? sortable('trap') : ''}`
      : `<th scope="col" class="num">Gap</th>
      ${sortable('ideal', 'Sum of the driver’s best sectors')}${sortable('median', 'Median representative lap')}
      ${sortable('spread', 'Spread of the middle half of representative laps, in seconds')}
      ${sortable('clean', 'Share of laps that were representative')}${hasTrap ? sortable('trap') : ''}${sortable('laps')}${sortable('stints')}`}</tr></thead>
      <tbody>${body}</tbody></table></div>
      <p class="session-summary-note">${qualifying ? 'Ranked by fastest lap across qualifying. ' + (rounds.length ? 'Phase gap compares that lap with the fastest in the same qualifying phase. ' : '') : ''}Select a best time to add or remove that lap. Underlined times are in the comparison. <span class="explanation-only">${qualifying ? 'Ideal combines personal best sectors. To ideal shows seconds left across multiple complete laps.' : `Representative laps are timed, within 107% of the driver’s best, and exclude in- and out-laps. Consistency is the spread of the middle half of them (seconds).`}</span></p></section>`;
  }

  function readout(rows) {
    const pick = (key, better) => rows.filter(r => Number.isFinite(r[key])).sort((a, b) => better(a[key], b[key]))[0];
    const fastest = pick('best', (a, b) => a - b);
    const ideal = pick('ideal', (a, b) => a - b);
    // Execution only among drivers within 2% of the fastest lap: a slow car's tidy lap is not the session's best execution.
    // ...and only among drivers with at least two complete timed laps (one lap is always its own ideal).
    const quick = rows.filter(r => Number.isFinite(r.left) && r.sectoredLaps >= 2 && fastest && r.best <= fastest.best * 1.02);
    const execution = quick.sort((a, b) => a.left - b.left)[0];
    const leftOver = rows.filter(r => Number.isFinite(r.left)).sort((a, b) => b.left - a.left)[0];
    const trap = pick('trap', (a, b) => b - a);
    const tile = (label, row, value, note, stat = false) => row ? `<div class="overview-tile" style="--entrant:${esc(colourOf(row.code))}"><small>${label}</small><b>${esc(value)}</b><span>${teamLogoMarkup(row.team, row.number)}${esc(row.code)}${note ? `<em class="${stat ? 'overview-stat' : 'overview-explanation'}">${esc(note)}</em>` : ''}</span></div>` : '';
    return [
      tile('Fastest lap', fastest, fastest && fmtLap(fastest.best)),
      tile('Best ideal lap', ideal, ideal && fmtLap(ideal.ideal), 'sum of best sectors'),
      tile('Best execution', execution, execution && signedS(execution.left).replace('+', ''), 'best lap to ideal'),
      tile('Most time left', leftOver, leftOver && signedS(leftOver.left).replace('+', ''), leftOver && `ideal ${fmtLap(leftOver.ideal)}`, true),
      tile('Top speed trap', trap, trap && `${Math.round(trap.trap)} km/h`),
    ].join('');
  }

  // Teammates share a team colour: the second driver of a colour in a chart is drawn dashed with hollow points, so the two
  // can be told apart without leaving the team's colour (identity) for something arbitrary. A colour picked from a legend
  // dot (chartColours) replaces the team colour for that driver, and then the line is solid.
  const chartColours = new Map();
  const colourOf = code => chartColours.get(code) || getDriverColor(code);
  function styleFor(codes) {
    const seen = new Set(), out = new Map();
    for (const code of codes) { const c = colourOf(code); out.set(code, {colour: c, dashed: seen.has(c)}); seen.add(c); }
    return out;
  }
  // A legend entry: the dot is a colour picker (the native input sits on top of it, invisible), the name says who.
  // The dot is the driver's photo on the series colour where there is one (the colour still keys the line).
  const faceOf = code => window.apexDriverFaces?.img(realDrivers.get(code)?.name) || '';
  const legendItem = (code, style) => `<span class="overview-legend-item"><label class="overview-swatch${style.dashed ? ' is-dashed' : ''}${faceOf(code) ? ' has-face' : ''}" style="--c:${esc(style.colour)}" title="Change ${esc(code)}’s colour">${faceOf(code)}<input type="color" value="${esc(toHex(style.colour))}" data-chart-colour="${esc(code)}" aria-label="Change ${esc(code)}’s chart colour"></label>${esc(code)}</span>`;
  function toHex(colour) {
    if (/^#[0-9a-f]{6}$/i.test(colour)) return colour;
    if (/^#[0-9a-f]{3}$/i.test(colour)) return '#' + [...colour.slice(1)].map(c => c + c).join('');
    const m = String(colour).match(/rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/);
    return m ? '#' + m.slice(1, 4).map(v => Number(v).toString(16).padStart(2, '0')).join('') : '#777777';
  }

  // Slow laps (hidden unless asked for): over 107% of the driver's best lap on the same kind of tyre (intermediates and
  // wets against the best wet-tyre lap, slicks against the best slick lap). In a race a lap must also be over 107% of the
  // fastest lap anyone set on that lap, so laps everyone ran slowly (rain arriving on slicks, a drying track) stay; a
  // safety car, red flag or virtual safety car always counts as slow.
  const tyreKind = lap => (/INTER|WET/i.test(String(lap.compound || '')) ? 'wet' : 'slick');
  const isPit = ApexLapRules.pit;
  const neutralised = ApexLapRules.neutralised; // SC, VSC or red: yellows are judged by pace, not excluded
  let fieldBest = null;   // lap number -> fastest timed lap of the race on that lap; rebuilt each render
  function representative(laps) {
    const best = {wet: bestOf(laps.filter(l => tyreKind(l) === 'wet'), 'time'), slick: bestOf(laps.filter(l => tyreKind(l) === 'slick'), 'time')};
    return lap => {
      if (lap.time <= (best[tyreKind(lap)] ?? Infinity) * 1.07) return true;
      if (!fieldBest || neutralised(lap)) return false;
      return lap.time <= (fieldBest.get(lap.lap) ?? Infinity) * 1.07;
    };
  }

  // ---------- hover readout shared by the three charts ----------
  // Each chart registers, per lap, a line for every driver shown; hovering anywhere over the plot picks the nearest lap,
  // draws a guide line there and lists the values, sorted as the chart reads (fastest, nearest the leader, best place first).
  const hoverCharts = new Map();
  function registerHover(id, spec) { hoverCharts.set(id, spec); return `data-hover="${id}"`; }

  // ---------- lap chart ----------
  function chartDrivers() {
    const chosen = selected.filter(code => realDrivers.has(code));
    if (chosen.length) return chosen.slice(0, 6);
    return [...realDrivers.values()].filter(d => Number.isFinite(d.position)).sort((a, b) => a.position - b.position).slice(0, 3).map(d => d.code);
  }

  function lapChart() {
    const codes = chartDrivers();
    fieldBest = null;
    if (/^(race|sprint)$/i.test(loadedSessionName || '')) {
      fieldBest = new Map();
      for (const d of realDrivers.values()) for (const l of (d.laps || []).filter(timed)) if (!(fieldBest.get(l.lap) <= l.time)) fieldBest.set(l.lap, l.time);
    }
    const styles = styleFor(codes);
    const series = codes.map(code => {
      // Every lap with a time is a candidate. The driver's bests come from representative laps only. In a race the pit
      // in- and out-laps are always drawn, so a stop never breaks the line; the scale is set by the other laps and a pit
      // lap beyond it sits on the top edge (marked, with its real time in the hover card).
      const d = realDrivers.get(code), laps = (d?.laps || []).filter(l => ApexLapRules.hasTime(l) && !l.deleted);
      const keep = representative(laps.filter(timed));
      return {code, colour: styles.get(code).colour, dashed: styles.get(code)?.dashed, laps: laps.filter(l => showSlowLaps || keep(l) || (fieldBest && isPit(l)))};
    }).filter(s => s.laps.length);
    if (!series.length) return '<p class="section-empty">No timed laps for these drivers.</p>';
    const all = series.flatMap(s => s.laps);
    const scaled = showSlowLaps || !fieldBest ? all : all.filter(l => !isPit(l));
    const lapLo = Math.min(...all.map(l => l.lap)), lapHi = Math.max(...all.map(l => l.lap));
    const tLo = Math.min(...(scaled.length ? scaled : all).map(l => l.time)), tHi = Math.max(...(scaled.length ? scaled : all).map(l => l.time));
    // Round second ticks that enclose the data.
    const span = Math.max(0.5, tHi - tLo), step = [0.25, 0.5, 1, 2, 5, 10, 20].find(s => span / s <= 5) || 30;
    const yLo = Math.floor(tLo / step) * step, yHi = Math.ceil(tHi / step) * step;
    // Height follows the width (240 px on a phone, up to 420 on a wide screen), so a desktop chart is not a flat strip
    // with the rest of the view empty below it.
    const W = chartWidth(), H = Math.round(Math.min(420, Math.max(240, W * .34))), L = 48, R = 12, T = 10, B = 26;
    const x = lap => L + (lapHi === lapLo ? (W - L - R) / 2 : (lap - lapLo) / (lapHi - lapLo) * (W - L - R));
    const y = t => T + (yHi - Math.min(t, yHi)) / ((yHi - yLo) || 1) * (H - T - B);
    const hover = registerHover('laps', {W, H, L, R, T, B, lapLo, lapHi, title: lap => `Lap ${lap}`, rows: lap => series.map(s => {
      const l = s.laps.find(z => z.lap === lap);
      return l && {code: s.code, colour: s.colour, hollow: s.dashed, value: l.time, text: `${fmtLap(l.time)}${l.compound && l.compound !== 'UNKNOWN' ? ` · ${String(l.compound).charAt(0)}${Number.isFinite(l.tyre_life) ? ` ${l.tyre_life}` : ''}` : ''}${l.in_lap ? ' · pit in' : l.out_lap ? ' · pit out' : ''}`};
    }).filter(Boolean).sort((a, b) => a.value - b.value)});
    // Many laps: small points (full size on hover) so overlapping lines stay readable.
    const dense = (W - L - R) / Math.max(1, lapHi - lapLo) < 16;
    let svg = `<svg class="overview-lap-chart${dense ? ' is-dense' : ''}" ${hover} viewBox="0 0 ${W} ${H}" role="group" aria-label="Lap times by lap for ${esc(codes.join(', '))}">`;  // a group: its lap points are buttons
    // Tick labels carry only the decimals the step needs: 1:16 for whole seconds, 1:16.5 for halves, 1:16.25 for quarters.
    const decimals = step >= 1 ? 0 : step >= .5 ? 1 : 2;
    const tick = t => kit.lapClock(t, decimals);
    for (let t = yLo; t <= yHi + 1e-9; t += step) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${esc(tick(t))}</text>`;
    // One guide per selected lap, even when two drivers share the lap number.
    // Keep the hit regions and the underlying distance/time scales intact.
    const selectedLaps = new Set();
    for (const item of loaded) {
      if (series.some(s => s.code === item.code && s.laps.some(l => l.lap === item.lap))) selectedLaps.add(item.lap);
    }
    for (const lap of selectedLaps) {
      const px = x(lap).toFixed(1);
      svg += `<line class="compared-guide" x1="${px}" x2="${px}" y1="${T}" y2="${H - B}" aria-hidden="true"/>`;
    }
    const lapStep = lapAxisStep(lapHi - lapLo, W - L - R, 10);
    for (let lap = lapLo; lap <= lapHi; lap += lapStep) svg += `<text class="axis" x="${x(lap).toFixed(1)}" y="${H - 8}" text-anchor="middle">${lap}</text>`;
    for (const s of series) {
      const pts = s.laps.map(l => `${x(l.lap).toFixed(1)},${y(l.time).toFixed(1)}`).join(' ');
      svg += `<polyline class="line${s.dashed ? ' is-dashed' : ''}" points="${pts}" style="stroke:${esc(s.colour)}"/>`;
      for (const l of s.laps) {
        const isLoaded = loaded.some(item => item.code === s.code && item.lap === l.lap);
        if (l.time > yHi + 1e-9) {
          // Off the scale (a pit lap): a small triangle on the top edge pointing up.
          const px = x(l.lap), py = y(yHi);
          svg += `<path class="point is-off-scale${s.dashed ? ' is-hollow' : ''}" style="--c:${esc(s.colour)}" d="M${(px - 3.5).toFixed(1)} ${(py + 3).toFixed(1)}L${px.toFixed(1)} ${(py - 2.5).toFixed(1)}L${(px + 3.5).toFixed(1)} ${(py + 3).toFixed(1)}Z" data-code="${esc(s.code)}" data-lap="${l.lap}" tabindex="0" role="button" aria-label="${esc(`${s.code} lap ${l.lap}, ${fmtLap(l.time)}, ${l.in_lap ? 'pit in-lap' : l.out_lap ? 'pit out-lap' : 'off the scale'}. Select to compare`)}"/>`;
          continue;
        }
        svg += `<circle class="point${isLoaded ? ' is-loaded' : ''}${s.dashed ? ' is-hollow' : ''}" style="--c:${esc(s.colour)}" cx="${x(l.lap).toFixed(1)}" cy="${y(l.time).toFixed(1)}" r="${isLoaded ? 5 : 3.5}" data-code="${esc(s.code)}" data-lap="${l.lap}" tabindex="0" role="button" aria-label="${esc(`${s.code} lap ${l.lap}, ${fmtLap(l.time)}${l.compound ? `, ${l.compound}` : ''}. ${isLoaded ? 'In the comparison; select to remove' : 'Select to compare'}`)}"/>`;
      }
    }
    // Each driver's personal best is ringed and labelled with its time (three drivers or fewer, so labels stay legible).
    // Labels never overlap each other: each takes the first free spot of above, below, left and right of its ring.
    if (series.length <= 3) {
      const placed = [], overlaps = box => placed.some(o => box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0);
      for (const s of series) {
        const onScale = s.laps.filter(l => l.time <= yHi + 1e-9);
        if (!onScale.length) continue;
        const pb = onScale.reduce((a, b) => (b.time < a.time ? b : a));
        const px = x(pb.lap), py = y(pb.time), text = fmtLap(pb.time), w = text.length * 6.4, h = 12;
        placed.push({x0: px - 9, x1: px + 9, y0: py - 9, y1: py + 9});   // the ring itself
        const spots = [
          {x: px, y: py - 13, anchor: 'middle'}, {x: px, y: py + 21, anchor: 'middle'},
          {x: px - 12, y: py + 4, anchor: 'end'}, {x: px + 12, y: py + 4, anchor: 'start'},
          {x: px - 12, y: py - 12, anchor: 'end'}, {x: px - 12, y: py + 20, anchor: 'end'},
        ].map(spot => {
          let ax = spot.x;
          if (spot.anchor === 'middle') ax = Math.min(W - R - w / 2, Math.max(L + w / 2, ax));
          const x0 = spot.anchor === 'end' ? ax - w : spot.anchor === 'start' ? ax : ax - w / 2;
          return {...spot, x: ax, box: {x0, x1: x0 + w, y0: spot.y - h + 2, y1: spot.y + 2}};
        }).filter(spot => spot.box.x0 >= L - 2 && spot.box.x1 <= W && spot.box.y0 >= 0 && spot.box.y1 <= H - B);
        const spot = spots.find(c => !overlaps(c.box)) || spots[0];
        if (!spot) continue;
        placed.push(spot.box);
        svg += `<circle class="pb-ring" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="8" style="stroke:${esc(s.colour)}" aria-hidden="true"/>`
          + `<text class="pb-label" x="${spot.x.toFixed(1)}" y="${spot.y.toFixed(1)}" text-anchor="${spot.anchor}" style="fill:${esc(s.colour)}" aria-hidden="true">${esc(text)}</text>`;
      }
    }
    svg += '</svg>';
    const legend = series.map(s => legendItem(s.code, styles.get(s.code))).join('');
    return `<div class="overview-legend">${legend}<button type="button" class="overview-slow-toggle" aria-pressed="${showSlowLaps}">${showSlowLaps ? 'Hide slow laps' : 'Show slow laps'}</button></div>${svg}
      <p class="overview-note">${selected.length ? 'The drivers chosen in the list' : 'With no driver chosen in the list, the top three finishers'}; laps over 107% of a driver’s best on the same kind of tyre (slick or wet)${fieldBest ? ', and of the fastest lap anyone set on that lap,' : ''} are ${showSlowLaps ? 'shown' : 'hidden'}${fieldBest ? '; pit stops are always drawn, a ▲ on the top edge when off the scale' : ''}. Select a point to add that lap to the comparison; select a colour dot to change a driver’s colour.</p>`;
  }

  // ---------- lap distribution: every driver's representative laps ----------
  // The usual F1 lap-time distribution: one column per driver in classification order; a violin (the density of the
  // driver's laps, Gaussian kernel) faintly tinted and outlined in the team colour, every lap a dot in its tyre's colour
  // near the centre line, the median a cyan diamond (joined driver to driver by a dotted line), and a dashed line at the
  // session's fastest representative lap. Lap time runs up the chart as in the lap chart (quicker lower). Same slow-lap rule
  // as the lap chart; safety car and pit laps always left out. Hover a column for the stints.
  const tyreColour = c => kit.tyreColour(c, 'var(--ui-tertiary)');
  const quantile = kit.quantileSorted;
  const mean = kit.mean;
  let distRows = [], distGeometry = null;
  function lapDistribution() {
    const chosen = new Set(selected);
    distRows = [...realDrivers.values()].map(d => {
      const laps = (d.laps || []).filter(timed), keep = representative(laps);
      const rep = laps.filter(l => keep(l) && !neutralised(l));
      if (!rep.length) return null;
      const stints = new Map();
      for (const l of rep) { const k = l.stint ?? l.compound; if (!stints.has(k)) stints.set(k, {compound: l.compound, laps: []}); stints.get(k).laps.push(l.time); }
      const sorted = rep.map(l => l.time).sort((a, b) => a - b);
      return {code: d.code, position: Number.isFinite(d.position) ? d.position : 99, colour: getDriverColor(d.code), laps: rep, best: sorted[0], median: quantile(sorted, .5), q1: quantile(sorted, .25), q3: quantile(sorted, .75),
        stints: [...stints.values()].map(st => ({...st, average: mean(st.laps)}))};
    }).filter(Boolean).sort((a, b) => a.position - b.position || a.median - b.median);
    if (!distRows.length) return '<p class="section-empty">No representative laps yet.</p>';
    // The scale stops at the 98th percentile of every lap shown, so a few slow laps do not squash the rest; laps beyond
    // sit on the top edge as hollow dots (exact on hover of the column's stints).
    const times = distRows.flatMap(r => r.laps.map(l => l.time)).sort((a, b) => a - b), tLo = times[0], tHi = quantile(times, .98);
    const span = Math.max(0.5, tHi - tLo), step = [0.25, 0.5, 1, 2, 5, 10].find(st => span / st <= 6) || 20;
    const yLo = Math.floor(tLo / step) * step, yHi = Math.ceil(tHi / step) * step;
    // Laps slower than the scale get their own band above it (T), apart from the violins, rather than sitting on their tips.
    const anyBeyond = times.at(-1) > yHi;
    // Each driver needs 58 px (the median time under the code is 52 px at 12 px); a narrower layout scrolls sideways (22
    // columns in 340 px ran the codes together), a 1440 px desktop fits the whole field without scrolling.
    const plotWidth = chartWidth(), required = 60 + distRows.length * 58;
    const minW = required > plotWidth ? required : 0;
    const W = Math.max(plotWidth, minW), H = 360, L = 52, R = 8, T = anyBeyond ? 30 : 10, B = 8, n = distRows.length, col = (W - L - R) / n, half = Math.min(18, col * .46);
    const y = t => T + (yHi - Math.min(t, yHi)) / ((yHi - yLo) || 1) * (H - T - B);
    const cx = i => L + col * (i + .5);
    distGeometry = {W, L, col};
    const decimals = step >= .5 ? 1 : 2;
    const tick = t => kit.lapClock(t, decimals);
    const f = v => v.toFixed(1);
    let svg = `<svg class="overview-lap-chart overview-dist" data-dist="1" viewBox="0 0 ${W} ${H}" role="img" aria-label="Lap time distribution of every driver">`;
    for (let t = yLo; t <= yHi + 1e-9; t += step) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${f(y(t))}" y2="${f(y(t))}"/><text class="axis" x="${L - 8}" y="${f(y(t) + 3.5)}" text-anchor="end">${esc(tick(t))}</text>`;
    const beyondY = 12;   // the band's centre line
    if (anyBeyond) svg += `<text class="axis" x="${L - 8}" y="${beyondY + 3.5}" text-anchor="end">Slower</text><line class="grid dist-beyond-edge" x1="${L}" x2="${W - R}" y1="${beyondY + 9}" y2="${beyondY + 9}"/>`;
    distRows.forEach((r, i) => {
      const x0 = cx(i), faint = chosen.size && !chosen.has(r.code);
      const v = r.laps.map(l => l.time), m = mean(v), sd = Math.sqrt(mean(v.map(t => (t - m) ** 2))) || .2;
      const bw = Math.max(.06, 1.06 * sd * v.length ** -.2), from = Math.max(yLo, Math.min(...v) - bw), to = Math.min(yHi, Math.max(...v) + bw), N = 40;
      const density = t => v.reduce((s, u) => s + Math.exp(-(((t - u) / bw) ** 2) / 2), 0);
      const dens = Array.from({length: N + 1}, (_, k) => { const t = from + (to - from) * k / N; return [t, density(t)]; });
      const top = Math.max(...dens.map(d => d[1])), w = val => top ? val / top * half : 0;
      svg += `<g class="dist-col${faint ? ' is-faint' : ''}">`;
      if (v.length > 1 && from < to) svg += `<path class="dist-violin" style="--c:${esc(r.colour)}" d="M${dens.map(d => `${f(x0 - w(d[1]))} ${f(y(d[0]))}`).join('L')}L${[...dens].reverse().map(d => `${f(x0 + w(d[1]))} ${f(y(d[0]))}`).join('L')}Z"/>`;
      // Dots spread across the violin's width at their height, evenly by rank among laps of a similar time.
      const order = r.laps.map((l, k) => [l, k]).sort((a, b) => a[0].time - b[0].time);
      // Laps beyond the scale sit in the Slower band centred on their column, 6 units apart (one lap: on the centre line).
      const beyond = order.filter(([l]) => l.time > yHi), gap = Math.min(6, (half * 2) / Math.max(1, beyond.length));
      const placed = [];
      order.forEach(([l], k) => {
        const spread = Math.max(0, Math.min(half-2,w(density(l.time))*.85));
        const possible = [0];
        for (let offset=4;offset<=spread;offset+=4) possible.push(-offset,offset);
        const cy = y(l.time);
        const dx = possible.find(v=>placed.every(p=>Math.hypot(p.x-v,p.y-cy)>=4)) ?? (((k*.618034)%1)*2-1)*spread;
        placed.push({x:dx,y:cy});
        const b = beyond.findIndex(([x]) => x === l), bx = x0 + (b - (beyond.length - 1) / 2) * gap;
        svg += `<circle class="dist-dot${b >= 0 ? ' is-beyond' : ''}" cx="${f(b >= 0 ? bx : x0 + dx)}" cy="${f(b >= 0 ? beyondY : y(l.time))}" r="${b >= 0 ? 2.5 : 2}" style="--c:${esc(tyreColour(l.compound))}"/>`;
      });
      svg += '</g>';
    });
    // The fastest representative lap of the session, and the medians joined left to right, drawn over the columns.
    const fastest = Math.min(...distRows.map(r => r.best));
    svg += `<line class="dist-fastest" x1="${L}" x2="${W - R}" y1="${f(y(fastest))}" y2="${f(y(fastest))}"/><text class="dist-fastest-label" x="${W - R}" y="${f(y(fastest) - 5)}" text-anchor="end">Fastest</text>`;
    svg += `<path class="dist-median-line" d="${distRows.map((r, i) => `${i ? 'L' : 'M'}${f(cx(i))} ${f(y(r.median))}`).join('')}"/>`;
    distRows.forEach((r, i) => { const mx = cx(i), my = y(r.median); svg += `<path class="dist-median-mark${chosen.size && !chosen.has(r.code) ? ' is-faint' : ''}" d="M${f(mx)} ${f(my - 4.5)}L${f(mx + 4.5)} ${f(my)}L${f(mx)} ${f(my + 4.5)}L${f(mx - 4.5)} ${f(my)}Z"/>`; });
    svg += '</svg>';
    const used = [...new Set(distRows.flatMap(r => r.laps.map(l => String(l.compound || '').trim().toUpperCase().replace(/^INTER$/, 'INTERMEDIATE'))))].filter(c => kit.tyreColour(c));
    const legend = used.map(c => `<span class="overview-legend-item"><span class="overview-swatch is-static" style="--c:${kit.tyreColour(c)}"></span>${esc(c.charAt(0) + c.slice(1).toLowerCase())}</span>`).join('');
    // Under each column the driver's photo on the team colour (the code when there is no photo) and the code.
    const faces = distRows.map(r => {
      const photo = window.apexDriverFaces?.img(realDrivers.get(r.code)?.name) || `<b>${esc(r.code)}</b>`;
      return `<span class="dist-face${chosen.has(r.code) ? ' is-compared' : ''}" tabindex="${r === distRows[0] ? 0 : -1}" role="img" aria-label="${esc(r.code)} median ${fmtLap(r.median)}, best ${fmtLap(r.best)}"><span class="dist-avatar" style="--team:${esc(r.colour)}">${photo}</span><small>${esc(r.code)}</small><span class="dist-time">${fmtLap(r.median)}</span></span>`;
    }).join('');
    const body = `${svg}<div class="dist-faces" style="padding:0 ${R}px 0 ${L}px;grid-template-columns:repeat(${n},minmax(0,1fr))">${faces}</div>`;
    return `<div class="overview-legend dist-key">${legend}<span class="dist-key-median">Median</span><span class="dist-key-best">Fastest</span></div>${minW ? `<div class="dist-scroll" tabindex="0" role="region" aria-label="Driver distributions" style="overflow-x:auto"><div style="width:${W}px">${body}</div></div>` : body}<p class="overview-note">Each driver’s representative laps, in classification order: the shape is how their laps spread (wider where more laps fell), each dot a lap in its tyre’s colour, the cyan diamond the median (the dotted line joins them) and the dashed line the session’s fastest representative lap. Laps slower than the scale sit in the Slower band above it as hollow dots. The lap chart’s slow-lap rule applies; safety car and pit laps are left out. Median times appear below the driver codes. Hover a column for the stint averages.</p>`;
  }
  function distTip(svg, event) {
    const box = svg.getBoundingClientRect(), g = distGeometry;
    if (!g) return null;
    const vx = (event.clientX - box.left) * g.W / box.width, r = distRows[Math.floor((vx - g.L) / g.col)];
    if (!r) return null;
    return {title: `${r.code} · median ${fmtLap(r.median)}`, rows: [{code: 'Best', colour: 'var(--ui-tertiary)', text: fmtLap(r.best)},
      {code: 'Middle half', colour: r.colour, text: `${fmtLap(r.q1)} – ${fmtLap(r.q3)}`},
      ...r.stints.map((st, n) => ({code: `Stint ${n + 1}`, colour: tyreColour(st.compound), text: `${String(st.compound || '?').charAt(0)} · ${st.laps.length} lap${st.laps.length === 1 ? '' : 's'} · avg ${fmtLap(st.average)}`}))]};
  }

  // End labels (docs/linear-components.md, Chart): the driver code in its colour, at least 13 px apart.
  function endKey(entries, labelX) {
    const list = [...entries].sort((a, b) => a.y - b.y);
    list.forEach((e, i) => { e.ly = i ? Math.max(e.y, list[i - 1].ly + 13) : e.y; });
    return list.map(e => `<text class="label" style="fill:${e.colour}" x="${(labelX + 4).toFixed(1)}" y="${(e.ly + 3.5).toFixed(1)}">${esc(e.code)}</text>`).join('');
  }

  // ---------- race: gap to the leader and position, lap by lap ----------
  // When each driver finished each lap, on the session clock: the lap's own end, or the next lap's start.
  function lapEnds(driver, utc) {
    const laps = [...(driver.laps || [])].sort((x, y) => x.lap - y.lap), out = new Map();
    laps.forEach((l, i) => {
      const next = laps[i + 1]?.lap === l.lap + 1 ? laps[i + 1] : null;
      const start = row => utc ? Date.parse(row?.date_start) : row?.lap_start_seconds;
      let end = utc ? null : l.lap_end_seconds;
      if (!Number.isFinite(end)) end = start(next);
      // The last lap has no following start. Use only a measured duration.
      if (!Number.isFinite(end) && Number.isFinite(start(l)) && Number.isFinite(l.time) && l.time > 0)
        end = start(l) + (utc ? Math.round(l.time * 1000) : l.time);
      if (Number.isFinite(end)) out.set(l.lap, end);
    });
    return out;
  }
  /** {laps, rows: [{code, gaps: Map(lap -> s behind the leader), positions: Map(lap -> place)}]}. Exported for tests. */
  function raceProgress(driverList) {
    // Published snapshots use UTC dates. Never subtract a session offset from a UTC timestamp.
    const ends = driverList.map(d => ({code: d.code, ends: lapEnds(d, false), utc: lapEnds(d, true)}));
    const maxLap = Math.max(0, ...ends.flatMap(e => [...e.ends.keys(), ...e.utc.keys()]));
    const rows = ends.map(e => ({code: e.code, gaps: new Map(), positions: new Map()}));
    for (let lap = 1; lap <= maxLap; lap++) {
      // Running order at the line: more laps first is implicit (only drivers who completed this lap are ranked).
      const utc = ends.filter(e => e.utc.has(lap)).length > ends.filter(e => e.ends.has(lap)).length;
      const done = ends.map((e, i) => [i, (utc ? e.utc : e.ends).get(lap)]).filter(([, t]) => Number.isFinite(t)).sort((x, y) => x[1] - y[1]);
      if (!done.length) continue;
      const leader = done[0][1];
      done.forEach(([i, t], place) => { rows[i].gaps.set(lap, (t - leader) / (utc ? 1000 : 1)); rows[i].positions.set(lap, place + 1); });
    }
    return {laps: maxLap, rows};
  }

  function raceCharts() {
    if (!/^(race|sprint)$/i.test(loadedSessionName || '')) return '';
    const progress = raceProgress([...realDrivers.values()]);
    if (progress.laps < 2) return '';
    const codes = chartDrivers();
    const shown = progress.rows.filter(r => codes.includes(r.code));
    const styles = styleFor(codes);
    const W = chartWidth(), L = 58, R = 40, T = 10, B = 24;
    const x = lap => L + (lap - 1) / Math.max(1, progress.laps - 1) * (W - L - R);
    const lapAxis = H => { let out = ''; const step = lapAxisStep(progress.laps, W - L - R, 12); for (let lap = 1; lap <= progress.laps; lap += step) out += `<text class="axis" x="${x(lap).toFixed(1)}" y="${H - 7}" text-anchor="middle">${lap}</text>`; return out; };
    const path = (map, y) => { let d = '', open = false; for (let lap = 1; lap <= progress.laps; lap++) { const v = map.get(lap); if (v == null) { open = false; continue; } d += `${open ? 'L' : 'M'}${x(lap).toFixed(1)} ${y(v).toFixed(1)}`; open = true; } return d; };
    // Gap to the leader: the leader on the top line; capped at 60 s so one lapped car does not flatten the rest.
    const H1 = 220, cap = Math.min(60, Math.max(5, ...shown.flatMap(r => [...r.gaps.values()]).filter(Number.isFinite)));
    const step1 = [1, 2, 5, 10, 20].find(st => cap / st <= 6) || 30, top1 = Math.ceil(cap / step1) * step1;
    const y1 = v => T + Math.min(v, top1) / top1 * (H1 - T - B);
    const span = {W, L, R, T, B, lapLo: 1, lapHi: progress.laps, title: lap => `Lap ${lap}`};
    const gapHover = registerHover('gap', {...span, H: H1, rows: lap => shown.map(r => r.gaps.has(lap) && {code: r.code, colour: colourOf(r.code), hollow: styles.get(r.code)?.dashed, value: r.gaps.get(lap), text: r.gaps.get(lap) < .0005 ? 'Leader' : `+${r.gaps.get(lap).toFixed(3)} s`}).filter(Boolean).sort((a, b) => a.value - b.value)});
    const gapKeys = [], posKeys = [];
    let gap = `<svg class="overview-lap-chart" ${gapHover} viewBox="0 0 ${W} ${H1}" role="img" aria-label="Gap to the race leader by lap">`;
    for (let v = 0; v <= top1 + 1e-9; v += step1) gap += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y1(v).toFixed(1)}" y2="${y1(v).toFixed(1)}"/><text class="axis" x="${L - 6}" y="${(y1(v) + 3.5).toFixed(1)}" text-anchor="end">${v ? `+${v}s` : 'Leader'}</text>`;
    for (const r of shown) {
      const colour = esc(colourOf(r.code)), last = [...r.gaps.entries()].at(-1), dash = styles.get(r.code)?.dashed ? ' is-dashed' : '';
      gap += `<path class="line is-solid${dash}" d="${path(r.gaps, y1)}" style="stroke:${colour}"/>`;
      if (last) gapKeys.push({code: r.code, colour, x: x(last[0]), y: y1(last[1])});
    }
    gap += endKey(gapKeys, W - R + 2) + lapAxis(H1) + '</svg>';
    // Position by lap, every driver in the session, the chosen ones in full colour.
    const n = progress.rows.length, H2 = Math.max(200, n * 12 + T + B);
    const y2 = p => T + (p - 1) / Math.max(1, n - 1) * (H2 - T - B);
    const posHover = registerHover('position', {...span, H: H2, rows: lap => shown.map(r => r.positions.has(lap) && {code: r.code, colour: colourOf(r.code), hollow: styles.get(r.code)?.dashed, value: r.positions.get(lap), text: `P${r.positions.get(lap)}`}).filter(Boolean).sort((a, b) => a.value - b.value)});
    let pos = `<svg class="overview-lap-chart" ${posHover} viewBox="0 0 ${W} ${H2}" role="img" aria-label="Position by lap">`;
    for (const p of [1, 5, 10, 15, 20].filter(p => p <= n)) pos += `<text class="axis" x="${L - 6}" y="${(y2(p) + 3.5).toFixed(1)}" text-anchor="end">P${p}</text>`;
    for (const r of [...progress.rows].sort((a, b) => codes.includes(a.code) - codes.includes(b.code))) {
      const colour = esc(codes.includes(r.code) ? colourOf(r.code) : getDriverColor(r.code)), chosen = codes.includes(r.code), last = [...r.positions.entries()].at(-1);
      pos += `<path class="line is-solid${chosen ? (styles.get(r.code)?.dashed ? ' is-dashed' : '') : ' is-faint'}" d="${path(r.positions, y2)}" style="stroke:${colour}"/>`;
      if (last && chosen) posKeys.push({code: r.code, colour, x: x(last[0]), y: y2(last[1])});
    }
    pos += endKey(posKeys, W - R + 2) + lapAxis(H2) + '</svg>';
    return `<div class="overview-chart"><h3>Gap to the leader</h3>${gap}<p class="overview-note">Time behind the car leading at the line on each lap, from when each lap ended on the session clock; capped at ${top1} s.</p></div>
      <div class="overview-chart"><h3>Position by lap</h3>${pos}</div>`;
  }

  let overviewView = 'laps';
  function renderSessionOverview() {
    const root = document.getElementById('sessionOverview');
    if (!root) return;
    if (!realDrivers?.size) { root.hidden = true; root.innerHTML = ''; renderedOverview = ''; return; }
    root.hidden = false;
    const rows = [...realDrivers.values()].map(driverSummary);
    // Rendered from many places (every renderAll): replace the markup only when it changed, so a point being clicked is
    // never swapped out between mouse down and up.
    const views = [['laps', 'Lap times'], ['spread', 'Distribution'], ['field', 'Driver summary']];
    if (/^(race|sprint)$/i.test(loadedSessionName || '')) views.push(['race', 'Race order']);
    if (!views.some(([key]) => key === overviewView)) overviewView = 'laps';
    const buttons = views.map(([key, label]) => `<button type="button" data-overview-view="${key}" aria-pressed="${overviewView === key}">${label}</button>`).join('');
    let content;
    if (overviewView === 'spread') content = `<div class="overview-chart"><h3>Lap time distribution</h3>${lapDistribution()}</div>`;
    else if (overviewView === 'race') content = raceCharts() || '<p class="section-empty">Race order needs at least two recorded laps.</p>';
    else if (overviewView === 'field') content = sessionSummary();
    else content = `<div class="overview-chart overview-laps"><h3>Lap times</h3>${lapChart()}</div>`;
    const html = `<div class="section-heading analysis-heading overview-heading"><h2 id="sessionOverviewTitle">Session overview</h2>
      <div class="performance-scope-toggle" role="group" aria-label="Session evidence">${buttons}</div></div>
      <div class="overview-readout">${readout(rows)}</div>
      ${content}`;
    if (renderedOverview !== html || !root.firstChild) {
      root.innerHTML = html; renderedOverview = html;
      const faces = [...root.querySelectorAll('.dist-face')];
      root.querySelector('.dist-scroll')?.addEventListener('scroll', () => {
        if (!document.activeElement?.matches('.dist-face')) hideHover();
      });
      faces.forEach((face, i) => {
        face.addEventListener('focus', () => {
          face.scrollIntoView({block: 'nearest', inline: 'nearest'});
          const box = face.getBoundingClientRect();
          const svg = root.querySelector('svg[data-dist]');
          showHover({target: svg, clientX: box.left + box.width / 2, clientY: box.top, keyboard: true});
        });
        face.addEventListener('blur', hideHover);
        face.addEventListener('keydown', event => {
          if (event.key === 'Escape') { hideHover(); return; }
          if (!kit.NAV_KEYS.includes(event.key)) return;
          event.preventDefault();
          const last = faces.length - 1;
          const index = event.key === 'Home' ? 0 : event.key === 'End' ? last : i + (['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1);
          const next = faces[Math.max(0, Math.min(last, index))];
          kit.rovingTabStop(faces, next);
          next.focus();
        });
      });
      // One tab stop per plot (a loaded lap if there is one); arrow keys, Home and End step through the points.
      for (const svg of root.querySelectorAll('svg.overview-lap-chart')) {
        const points = [...svg.querySelectorAll('.point[data-lap]')];
        if (points.length) kit.rovingTabStop(points, points.find(p => p.classList.contains('is-loaded')) || points[0]);
      }
    }
    drawnWidth = chartWidth();
  }

  // ---------- where the time went ----------
  function timeBreakdown(referenceSamples, samples, zones) {
    return zones.map((z, index) => {
      if (z.end <= z.start || z.kind === 'transition') return null;
      const ref = performanceSectionDuration(referenceSamples, z.start, z.end), own = performanceSectionDuration(samples, z.start, z.end);
      return Number.isFinite(ref) && Number.isFinite(own) ? {index, label: z.kind === 'corner' ? cornerLabel(z) : (z.label || '').replace(/^Straight /, ''), kind: z.kind, delta: own - ref} : null;
    }).filter(Boolean);
  }

  // Why a section changed hands, read from both laps over the same stretch of track: where the brakes go on, the
  // minimum speed and where full throttle returns for a corner; top speed for a straight. Car data comes about four times
  // a second (some 20 m apart at 300 km/h), so brake and throttle points count only from 10 m and read "about"; the
  // traces are interpolated the same way for both laps. Only reasons that point the same way as the time are given.
  function sectionReasons(reference, samples, zone, totalDistance) {
    if (!(zone.end > zone.start) || !(totalDistance > 0)) return [];
    const value = (lap, fraction, field) => traceTelemetryValue(lap, fraction, field);
    const step = 2 / totalDistance, metres = fraction => fraction * totalDistance;
    const first = (lap, from, to, test) => {
      for (let f = from; f <= to; f += step) { const v = value(lap, f, test.field); if (Number.isFinite(v) && test.ok(v)) return f; }
      return null;
    };
    const reasons = [];
    if (zone.kind === 'corner') {
      const own = cornerSpeedMinimum(samples, zone), ref = cornerSpeedMinimum(reference, zone);
      if (!own || !ref) return [];
      const brake = {field: 'Brake', ok: v => v >= 50}, full = {field: 'Throttle', ok: v => v >= 95};
      const ownBrake = first(samples, zone.start, own.fraction, brake), refBrake = first(reference, zone.start, ref.fraction, brake);
      if (ownBrake != null && refBrake != null) {
        const later = metres(ownBrake - refBrake);
        if (Math.abs(later) >= 10) reasons.push({good: later > 0, text: `brakes about ${Math.round(Math.abs(later))} m ${later > 0 ? 'later' : 'earlier'}`});
      }
      const faster = own.speed - ref.speed;
      if (Math.abs(faster) >= 2) reasons.push({good: faster > 0, text: `${Math.round(Math.abs(faster))} km/h ${faster > 0 ? 'faster' : 'slower'} at the slowest point`});
      const ownPower = first(samples, own.fraction, zone.end, full), refPower = first(reference, ref.fraction, zone.end, full);
      if (ownPower != null && refPower != null) {
        const sooner = metres(refPower - ownPower);
        if (Math.abs(sooner) >= 10) reasons.push({good: sooner > 0, text: `full throttle about ${Math.round(Math.abs(sooner))} m ${sooner > 0 ? 'sooner' : 'later'}`});
      }
    } else {
      const top = lap => { let best = -Infinity; for (let f = zone.start; f <= zone.end; f += step) best = Math.max(best, value(lap, f, 'Speed') ?? -Infinity); return best; };
      const quicker = top(samples) - top(reference);
      if (Number.isFinite(quicker) && Math.abs(quicker) >= 2) reasons.push({good: quicker > 0, text: `${Math.round(Math.abs(quicker))} km/h ${quicker > 0 ? 'higher' : 'lower'} top speed`});
    }
    return reasons;
  }

  // Cumulative section contributions. Transitions are not timed and are not interpolated.
  function sectionSteps(parts, zones) {
    let total = 0;
    const steps = [...parts].sort((a,b)=>zones[a.index].start-zones[b.index].start).map(part => {
      const start = total;
      total += part.delta;
      return {...part,start,end:total};
    });
    const low = Math.min(0,...steps.map(p=>p.end)), high = Math.max(0,...steps.map(p=>p.end));
    const pos = t => 92 - 82*(t-low)/Math.max(.001,high-low);
    return `<details class="lap-diagnostic"><summary>Section waterfall · ${signedS(total)} across timed sections</summary>
      <small>Up = loss · down = gain. Short links are excluded. Select a section to inspect it.</small>
      <div class="step-strip" style="--zero:${pos(0)}%">${steps.map(p=>`<button type="button" data-inspect-zone="${p.index}" title="${esc(p.label)} · ${signedS(p.delta)} · running total ${signedS(p.end)}">
        <span>${esc(p.label)}</span><span class="step-track"><i style="top:${Math.min(pos(p.start),pos(p.end))}%;height:${Math.abs(pos(p.end)-pos(p.start))}%;background:var(--ui-${p.delta>0?'negative':'positive'})"></i><b style="top:${pos(p.end)}%"></b></span>
        <span>${signedS(p.delta)}</span></button>`).join('')}</div></details>`;
  }

  function lapDiagnostics(loaded, zones, length, gapIn) {
    const runs = loaded.map(lap => {
      const samples = telemetryCache.get(telemetryKey(lap)) || [], bins = new Map(), braking = [];
      // Time-weighted change in speed over consecutive full-throttle samples, in 20 km/h bins.
      for (let i=1; i<samples.length; ++i) {
        const a = samples[i-1], b = samples[i], dt = b.ElapsedSeconds-a.ElapsedSeconds;
        if (![a.Speed,b.Speed,a.ElapsedSeconds,b.ElapsedSeconds].every(Number.isFinite) ||
            !(dt>0 && dt<=.6 && a.Throttle>=95 && b.Throttle>=95) || a.Brake || b.Brake) continue;
        const speed = Math.floor((a.Speed+b.Speed)/40)*20;
        const bin = bins.get(speed) || {time:0,dv:0};
        bin.time += dt; bin.dv += (b.Speed-a.Speed)/3.6;
        bins.set(speed,bin);
      }
      const accel = [...bins].filter(([,b])=>b.time>=.5).map(([x,b])=>({x:x+10,y:b.dv/b.time,label:x+'–'+(x+20)+' km/h'})).sort((a,b)=>a.x-b.x);
      for (const zone of zones) {
        if (zone.kind!=='corner' || !samples.length || gapIn(zone,[lap])) continue;
        const apex = cornerSpeedMinimum(samples,zone);
        if (!apex) continue;
        for(let i=1;i<samples.length;i++) {
          const p=samples[i], prev=samples[i-1];
          if (!(p.Brake>=50 && prev.Brake<50 && Number.isFinite(p.Speed))) continue;
          const f=traceSampleFraction(samples,p);
          if (!(f>=zone.start && f<apex.fraction)) continue;
          braking.push({x:p.Speed,y:(apex.fraction-f)*length,label:cornerLabel(zone)});
          break;
        }
      }
      return {lap,accel,braking};
    });
    function plot(key,title,note,unit) {
      const data = runs.flatMap(r=>r[key]);
      if (!data.length) return '';
      const xmin=Math.floor(Math.min(...data.map(p=>p.x))/50)*50;
      const xmax=Math.max(xmin+50,Math.ceil(Math.max(...data.map(p=>p.x))/50)*50);
      const ymin=Math.min(0,Math.floor(Math.min(...data.map(p=>p.y))));
      const ymax=Math.max(1,Math.ceil(Math.max(...data.map(p=>p.y))));
      const x=v=>42+350*(v-xmin)/(xmax-xmin), y=v=>154-132*(v-ymin)/(ymax-ymin);
      let first=true;
      const lines=runs.map(({lap,...values},n)=>{
        const colour=esc(getLapColor(lap)), points=values[key];
        return points.map((p,i)=>{
          const prev=points[i-1],name=esc(lap.code+' L'+lap.lap+' · '+p.label+' · '+(key==='braking'?Math.round(p.x)+' km/h · ':'')+p.y.toFixed(key==='braking'?0:2)+' '+unit);
          const segment=key==='accel' && prev && p.x-prev.x===20 ?
            `<line x1="${x(prev.x)}" y1="${y(prev.y)}" x2="${x(p.x)}" y2="${y(p.y)}" stroke="${colour}" stroke-width="2" stroke-dasharray="${n?'5 2':'none'}"/>`:'';
          const tab=first?0:-1; first=false;
          return segment+`<circle role="img" tabindex="${tab}" data-chart-value="${key}:${name}" aria-label="${name}" cx="${x(p.x)}" cy="${y(p.y)}" r="4" fill="${colour}"><title>${name}</title></circle>`;
        }).join('');
      }).join('');
      return `<details class="lap-diagnostic"><summary>${title}</summary><small>${note}</small>
        <p>${runs.filter(r=>r[key].length).map(({lap})=>`<span><i class="diagnostic-dot" style="background:${esc(getLapColor(lap))}"></i> ${esc(lap.code)} L${lap.lap}</span>`).join('　')}</p>
        <svg viewBox="0 0 420 184" role="group" aria-label="${title}" fill="var(--ui-secondary)" font-size="12">
        ${[0,.5,1].map(f=>{const v=ymin+f*(ymax-ymin);return `<line x1="42" x2="392" y1="${y(v)}" y2="${y(v)}" stroke="var(--ui-separator)"/><text x="35" y="${y(v)+4}" text-anchor="end">${v}</text><text x="${x(xmin+f*(xmax-xmin))}" y="176" text-anchor="middle">${xmin+f*(xmax-xmin)}</text>`;}).join('')}${lines}</svg><output aria-live="polite"></output></details>`;
    }
    return plot('accel','Full-throttle acceleration','m/s² by speed (km/h) · timed samples at ≥95% throttle, at least 0.5 s per band. Gear changes and gradient affect this estimate.','m/s²')
      +plot('braking','Brake onset to minimum speed','Estimated metres by speed at first brake application (km/h) inside each turn. Inspect a dot for the corner.','m');
  }

  function renderTimeSummary() {
    const content = document.querySelector('#telemetryContent > .telemetry-analysis-grid');
    if (!content) return;
    let root = document.getElementById('timeSummary');
    if (!root || root.nextElementSibling !== content) {
      root?.remove();
      root = document.createElement('section');
      root.id = 'timeSummary';
      root.className = 'time-summary';
      root.setAttribute('aria-label', 'Where the time went');
      content.before(root);
    }
    const reference = loaded[0] && telemetryCache.get(telemetryKey(loaded[0]));
    if (loaded.length < 2 || !reference?.length || typeof adaptiveCornerZones !== 'function') { root.hidden = true; root.innerHTML = ''; return; }
    const circuit = typeof circuitReferenceTelemetry === 'function' ? circuitReferenceTelemetry() : null;
    const totalDistance = circuit ? referenceDistance() : reference[reference.length - 1].Distance || 1;
    const zones = sessionPerformanceZones(adaptiveCornerZones(resolveCornerMarkers(circuit?.samples || reference, totalDistance, circuitCornerMarkers?.() || loaded[0].cornerMarkers)), totalDistance);
    // Gaps of a second or more in a lap's car data: the trace is drawn straight (dashed) across them, so a brake point or
    // the slowest point inside one can be missed. Named on the panel, and a section that holds one says so.
    const zoneAt = fraction => zones.find(z => z.end > z.start && fraction >= z.start && fraction < z.end);
    const zoneName = z => !z ? '' : z.kind === 'corner' ? cornerLabel(z) : (z.label || '').replace(/^Straight /, '');
    const longGaps = lap => (typeof telemetrySourceGapRanges === 'function' ? telemetrySourceGapRanges(telemetryCache.get(telemetryKey(lap)) || []) : [])
      .filter(gap => gap.interval >= 1);
    const gapsOf = new Map(loaded.map(lap => [lap, longGaps(lap)]));
    const gapIn = (zone, laps) => laps.some(lap => (gapsOf.get(lap) || []).some(gap => gap.end > zone.start && gap.start < zone.end));
    const readouts = loaded.slice(1).flatMap(lap => {
      const samples = telemetryCache.get(telemetryKey(lap));
      if (!samples?.length || lap.real?.out_lap || loaded[0].real?.out_lap) return [];
      const parts = timeBreakdown(reference, samples, zones);
      if (!parts.length) return [];
      const explain = part => ({...part, why: gapIn(zones[part.index], [loaded[0], lap]) ? ['⚠ Data gap']
        : sectionReasons(reference, samples, zones[part.index], totalDistance).filter(reason => reason.good === part.delta < 0).slice(0, 2).map(reason => reason.text)});
      const losses = parts.filter(p => p.delta > 0.005).sort((a, b) => b.delta - a.delta).slice(0, 3).map(explain);
      const gains = parts.filter(p => p.delta < -0.005).sort((a, b) => a.delta - b.delta).slice(0, 3).map(explain);
      const corners = parts.filter(p => p.kind === 'corner').reduce((a, p) => a + p.delta, 0);
      const straights = parts.filter(p => p.kind === 'straight').reduce((a, p) => a + p.delta, 0);
      return [{lap, parts, losses, gains, corners, straights}];
    });
    const largestShown = Math.max(0, ...readouts.flatMap(({losses, gains}) => [...losses, ...gains].map(part => Math.abs(part.delta))));
    const list = (items, tone) => items.length ? items.map(part => {
      const share = (100 * Math.abs(part.delta) / largestShown).toFixed(2);
      const why = part.why.length ? `<small class="time-summary-why">${esc(part.why.join(' · '))}</small>` : '';
      return `<li class="${tone}"><button type="button" data-inspect-zone="${part.index}"><b>${esc(part.label)}</b><span class="time-summary-meter" aria-hidden="true"><i style="width:${share}%"></i></span><span>${signedS(part.delta)}</span><span class="visually-hidden">: show it on the charts and the map</span></button>${why}</li>`;
    }).join('') : '<li class="is-none">None over 0.005 s</li>';
    const cards = readouts.map(({lap, parts, losses, gains, corners, straights}) => {
      return `<article class="time-summary-card" style="--team:${esc(getLapColor(lap))}">
        <header>
          <div class="time-summary-pair"><b>${esc(lap.code)} L${lap.lap}</b> vs ${esc(loaded[0].code)} L${loaded[0].lap}</div>
          <dl class="time-summary-totals"><div><dt>Corners</dt><dd>${signedS(corners)}</dd></div><div><dt>Straights</dt><dd>${signedS(straights)}</dd></div></dl>
        </header>
        ${sectionSteps(parts,zones)}
        <div class="time-summary-lists"><div><small>Loses most</small><ol>${list(losses, 'is-loss')}</ol></div><div><small>Gains most</small><ol>${list(gains, 'is-gain')}</ol></div></div>
      </article>`;
    });
    const inspect = event => {
      const mark = event.target.closest('[data-chart-value]');
      if (!mark) return;
      const plot = mark.closest('svg');
      globalThis.ApexChartKit.rovingTabStop(plot.querySelectorAll('[data-chart-value]'),mark);
      plot.nextElementSibling.textContent = mark.getAttribute('aria-label');
    };
    if (!root.dataset.inspectBound) {
      root.addEventListener('focusin', inspect);
      root.dataset.inspectBound = 'true';
    }
    root.onpointerover = inspect;
    root.onkeydown = event => {
      const mark = event.target.closest('[data-chart-value]');
      if (!mark) return;
      const plot = mark.closest('svg');
      if (event.key === 'Escape') plot.nextElementSibling.textContent = '';
      else globalThis.ApexChartKit.stepMarks(event,[...plot.querySelectorAll('[data-chart-value]')],mark);
    };
    root.onclick = event => {
      const action = event.target.closest('[data-inspect-zone]');
      if (!action) { inspect(event); return; }
      const index = Number(action.dataset.inspectZone);
      if (!zones[index]) return;
      selectedCornerIndices = new Set([index]);
      automaticStraightIndices.clear();
      const disclosure = document.getElementById('cornerAnalysisToggle');
      if (disclosure?.getAttribute('aria-expanded') === 'false') disclosure.click();
      renderCornerAnalysis();
      renderMiniSectorMap();
      // Zoom the traces to the section with some track either side; Full lap returns to the whole lap.
      const zone = zones[index], pad = Math.max(.01, (zone.end - zone.start) * .35);
      if (!(typeof setTraceZoom === 'function' && setTraceZoom(zone.start - pad, zone.end + pad))) drawAll();
      const picker = document.getElementById('cornerPickerRow');   // not in Live's telemetry frame
      if (picker) picker.open = true;
    };
    root.hidden = !cards.length;
    const gapNotes = loaded.flatMap(lap => (gapsOf.get(lap) || []).map(gap => {
      const place = zoneName(zoneAt((gap.start + gap.end) / 2));
      const where = !place ? '' : /^(before|after) /.test(place) ? ` ${place}` : place.includes('–') ? ` on ${place}` : ` at ${place}`;
      return `${lapName(lap)} L${lap.lap} ${gap.interval.toFixed(1)} s${where}`;
    }));
    const compact = readouts.map(({lap,corners,straights})=>`<span class="compact-split">${esc(lapName(lap))} L${lap.lap} · Corners ${signedS(corners)} · Straights ${signedS(straights)}</span>`).join('');
    const trust = gapNotes.length ? `<p class="data-trust-note" role="note"><b>⚠ Data gaps · dashed trace</b> ${gapNotes.map(note=>'<span>'+esc(note)+'</span>').join(' ')}<span class="explanation-only">A brake point or minimum may be missed.</span></p>` : '';
    const html = cards.length ? `${trust}<details class="session-summary time-summary-disclosure"><summary>Where the time went${compact}</summary><div class="time-summary-cards">${cards.join('')}</div>${lapDiagnostics(loaded,zones,totalDistance,gapIn)}<p class="overview-note explanation-only">Bars share a scale across the comparison. Deltas use the reference lap’s corner and straight windows. Short links between corners are left out, so the parts do not add up exactly to the lap gap.</p></details>` : '';
    if (root.dataset.summaryHtml !== html) {
      root.dataset.summaryHtml = html;
      root.innerHTML = html;
      const disclosure = root.querySelector('.time-summary-disclosure');
      if (disclosure) {
        disclosure.open = timeSummaryOpen ?? !compactPhone?.matches;
        disclosure.querySelector('summary').addEventListener('click',()=>{timeSummaryOpen=!disclosure.open;});
      }
    }
  }

  // Bound on the section itself: page-level handlers elsewhere stop some clicks before they reach the document.
  const host = document.getElementById('sessionOverview') || document;
  host.addEventListener('click', event => {
    const view = event.target.closest?.('[data-overview-view]');
    if (view) {
      overviewView = view.dataset.overviewView;

      renderSessionOverview();
      host.querySelector(`[data-overview-view="${overviewView}"]`)?.focus({preventScroll: true});
      return;
    }
    const point = event.target.closest?.('#sessionOverview .point');
    if (point) { toggleLoadedLap(point.dataset.code, Number(point.dataset.lap)); return; }
    const sort = event.target.closest?.('[data-summary-sort]');
    if (sort) {
      const key = sort.dataset.summarySort;
      summarySort = {key, descending: summarySort.key === key ? !summarySort.descending : ['trap', 'clean', 'laps', 'stints'].includes(key)};
      const left = sort.closest('.session-summary-wrap').scrollLeft;
      renderSessionOverview();
      const replacement = host.querySelector(`[data-summary-sort="${CSS.escape(key)}"]`);
      if (replacement) {
        replacement.closest('.session-summary-wrap').scrollLeft = left;
        replacement.focus({preventScroll: true});
      }
      return;
    }
    const best = event.target.closest?.('[data-best-driver]');
    if (best) {
      const {bestDriver: code, bestLap} = best.dataset;
      const left = best.closest('.session-summary-wrap').scrollLeft;
      if (best.getAttribute('aria-pressed') === 'false' && !selected.includes(code)) {
        selected.push(code);
        renderDrivers();
      }
      toggleLoadedLap(code, Number(bestLap));
      const replacement = host.querySelector(`[data-best-driver="${CSS.escape(code)}"]`);
      if (replacement) {
        replacement.closest('.session-summary-wrap').scrollLeft = left;
        replacement.focus({preventScroll: true});
      }
      return;
    }
    if (event.target.closest?.('#sessionOverview .overview-slow-toggle')) { showSlowLaps = !showSlowLaps; renderSessionOverview(); }
  });
  host.addEventListener('change', event => {
    const input = event.target.closest?.('#sessionOverview input[data-chart-colour]');
    if (input) { chartColours.set(input.dataset.chartColour, input.value); renderSessionOverview(); }
  });
  // The hover card: nearest lap under the pointer, a guide line on that lap and the values of every driver shown.
  let tip = null;
  const hideHover = () => { if (tip) tip.hidden = true; host.querySelectorAll?.('.hover-guide').forEach(g => g.remove()); };
  const showHover = event => {
    const dist = event.target.closest?.('#sessionOverview svg[data-dist]');
    if (dist) {
      const d = distTip(dist, event);
      if (!d) { hideHover(); return; }
      if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip overview-tip'; tip.setAttribute('role', 'tooltip'); document.body.append(tip); }
      tip.innerHTML = `<b>${esc(d.title)}</b>${d.rows.map(r => `<span><i style="--c:${esc(r.colour)}"></i>${esc(r.code)}<em>${esc(r.text)}</em></span>`).join('')}`;
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, event.clientX + 14 + w > innerWidth - 8 ? event.clientX - 14 - w : event.clientX + 14))}px`;
      tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, event.keyboard ? event.clientY - h - 8 : event.clientY - h / 2))}px`;
      return;
    }
    const svg = event.target.closest?.('#sessionOverview svg[data-hover]'), spec = svg && hoverCharts.get(svg.dataset.hover);
    if (!spec) { hideHover(); return; }
    const box = svg.getBoundingClientRect(), vx = (event.clientX - box.left) * spec.W / box.width;
    const span = spec.W - spec.L - spec.R, laps = spec.lapHi - spec.lapLo;
    const lap = Math.round(spec.lapLo + Math.min(1, Math.max(0, (vx - spec.L) / span)) * laps);
    const rows = spec.rows(lap);
    if (!rows.length) { hideHover(); return; }
    const gx = spec.L + (laps ? (lap - spec.lapLo) / laps * span : span / 2);
    let guide = svg.querySelector('.hover-guide');
    if (!guide) { guide = document.createElementNS(SVG, 'line'); guide.setAttribute('class', 'hover-guide'); svg.prepend(guide); }
    for (const [k, v] of Object.entries({x1: gx, x2: gx, y1: spec.T, y2: spec.H - spec.B})) guide.setAttribute(k, v.toFixed(1));
    if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip overview-tip'; tip.setAttribute('role', 'tooltip'); document.body.append(tip); }
    tip.innerHTML = `<b>${esc(spec.title(lap))}</b>${rows.map(r => `<span><i class="${r.hollow ? 'is-hollow' : ''}" style="--c:${esc(r.colour)}"></i>${esc(r.code)}<em>${esc(r.text)}</em></span>`).join('')}`;
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight, px = box.left + gx * box.width / spec.W;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, px + 14 + w > innerWidth - 8 ? px - 14 - w : px + 14))}px`;
    tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, event.clientY - h / 2))}px`;
  };
  host.addEventListener('pointermove', showHover);
  host.addEventListener('focusin', event => {
    const point = event.target.closest?.('#sessionOverview .point');
    if (!point) return;
    const box = point.getBoundingClientRect(); showHover({target: point, clientX: box.left + box.width / 2, clientY: box.top});
  });
  host.addEventListener('focusout', hideHover);
  host.addEventListener('pointerleave', hideHover);
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape') hideHover();
    const point = event.target.closest?.('#sessionOverview .point');
    if (point && kit.stepMarks(event, [...point.closest('svg').querySelectorAll('.point[data-lap]')], point)) return;
    if (point && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggleLoadedLap(point.dataset.code, Number(point.dataset.lap)); }
  });

  // Redraw when the card's width changes (window resize, sidebar toggled), so the charts keep their real pixel size.
  if (typeof ResizeObserver === 'function') {
    const host = document.getElementById('sessionOverview');
    // Redraw on the next frame: drawing inside the callback changes the observed size and WebKit reports a ResizeObserver loop.
    if (host) new ResizeObserver(() => requestAnimationFrame(() => { if (!host.hidden && Math.abs(chartWidth() - drawnWidth) > 8) renderSessionOverview(); })).observe(host);
  }

  window.addEventListener?.('apex-driver-photos', () => { renderedOverview = ''; if (realDrivers?.size) renderSessionOverview(); });
  window.ApexSessionOverview = {driverSummary, timeBreakdown, raceProgress, render: renderSessionOverview, renderTimeSummary};
})();
