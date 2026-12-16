/* Session analysis: track map and mini-sector dominance. */
// Numbered corner markers touching the road, shared by both track maps. They sit beside the road so its colours stay visible. Crowded corners
// choose first, a corner with no room slides along the road, and only then does one step away with a line back. Every corner keeps its number.
function placeRoadBeads(ctx, items, {road, pointAt, width, height, roadHalf, isFree = () => true}) {
  const beads = [];
  const roadLength = road.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - road[i - 1].x, p.y - road[i - 1].y) : 0, 0) || 1;
  const roadDistance = (x, y) => {
    let best = Infinity;
    for (let i = 0; i < road.length; i++) {
      const a = road[i], b = road[(i + 1) % road.length];
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(a.x + dx * t - x, a.y + dy * t - y));
    }
    return best;
  };
  const free = (x, y, radius) => x >= radius + 2 && y >= radius + 2 && x <= width - radius - 2 && y <= height - radius - 2
    && beads.every(b => Math.hypot(b.x - x, b.y - y) >= b.radius + radius + 1) && roadDistance(x, y) >= radius + roadHalf && isFree(x, y, radius);
  const crowding = item => {
    const here = pointAt(item.fraction);
    return here ? Math.min(Infinity, ...items.filter(other => other !== item).map(other => { const there = pointAt(other.fraction); return there ? Math.hypot(there.x - here.x, there.y - here.y) : Infinity; })) : Infinity;
  };
  [...items].sort((a, b) => crowding(a) - crowding(b)).forEach(item => {
    const point = pointAt(item.fraction);
    if (!point) return;
    const radius = Math.max(6.5, ctx.measureText(item.label).width / 2 + 2);
    let spot = null;
    for (const slide of [0, 5, -5, 10, -10, 15, -15, 20, -20, 26, -26, 32, -32]) {
      const fraction = Math.max(0, Math.min(1, item.fraction + slide / roadLength));
      const here = pointAt(fraction), before = pointAt(Math.max(0, fraction - 4 / roadLength)), after = pointAt(Math.min(1, fraction + 4 / roadLength));
      if (!here || !before || !after) continue;
      const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
      const normal = {x: -(after.y - before.y) / length, y: (after.x - before.x) / length};
      const outward = item.outward || {x: 0, y: -1};
      const first = normal.x * outward.x + normal.y * outward.y >= 0 ? 1 : -1;
      for (const gap of [0, 3, 7, 12]) for (const side of [first, -first]) {
        const x = here.x + normal.x * side * (radius + roadHalf + gap), y = here.y + normal.y * side * (radius + roadHalf + gap);
        if (!spot && free(x, y, radius)) spot = {x, y};
      }
      if (spot) break;
    }
    if (!spot) {
      for (const distance of [24, 30, 38, 48, 60, 76]) {
        for (let step = 0; step < 16 && !spot; step++) {
          const theta = step * Math.PI / 8, x = point.x + Math.cos(theta) * distance, y = point.y + Math.sin(theta) * distance;
          if (free(x, y, radius)) spot = {x, y};
        }
        if (spot) break;
      }
    }
    // A tiny map can have no free place at all; the number still shows, at the corner.
    if (!spot) spot = {x: point.x, y: point.y};
    beads.push({...spot, radius, label: item.label, point});
  });
  return beads;
}

// A smooth curve through a polyline: quadratic segments between successive midpoints, passing exactly through the first and
// last points so neighbouring runs meet. Straight chords between sparse position samples read as a jagged line at 7 px.
function traceSmoothPath(ctx, points) {
  if (!points.length) return;
  ctx.moveTo(points[0].x, points[0].y);
  if (points.length < 3) { for (const point of points.slice(1)) ctx.lineTo(point.x, point.y); return; }
  for (let index = 1; index < points.length - 1; index++) {
    const point = points[index], next = points[index + 1];
    ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

// The pedal states in the Tracks page's colours (season.css [data-pedal]), read from the look's tokens as canvasTheme does.
function pedalColours() {
  const css = typeof getComputedStyle === 'function' && document.documentElement.dataset.skin ? getComputedStyle(document.documentElement) : null;
  const v = (name, fallback) => css?.getPropertyValue(name).trim() || fallback;
  return {f: v('--ui-positive', '#4cb782'), p: v('--ui-warning', '#f2c94c'), b: v('--ui-negative', '#eb5757'), c: v('--ui-rain', '#64b5ff')};
}

// The Inputs key, after the map canvas (created on first use; empty in the other modes).
function mapInputKey(canvas) {
  let key = document.getElementById('mapInputKey');
  if (!key && canvas?.after) { key = document.createElement('div'); key.id = 'mapInputKey'; key.className = 'legend map-input-key'; canvas.after(key); }
  return key || {innerHTML: ''};
}

// Drawing geometry only. Do not change alignment, timings or the selected laps.
const mapProfiles = new Map();
function mapOutline(track) {
  if (!track?.map?.outline || !(track.length > 0)) return null;
  const points = [];
  let distance = 0;
  for (const [X,Y] of track.map.outline) {
    if (!Number.isFinite(X) || !Number.isFinite(Y)) return null;
    const prev = points.at(-1);
    if (prev) {
      const step = Math.hypot(X-prev.X, Y-prev.Y);
      if (step < 1) continue;
      distance += step;
    }
    points.push({X,Y,Distance:distance});
  }
  if (points.length < 50 || Math.hypot(points[0].X-points.at(-1).X,points[0].Y-points.at(-1).Y) > distance * .05) return null;
  for (const p of points) p.AlignedFraction = p.Distance / distance;
  return {points, length:track.length};
}
function mapProfileForSession() {
  if (typeof sessionYear === 'undefined' || !sessionYear || !sessionEventName) return null;
  const year = sessionYear, event = sessionEventName;
  const circuit = sessionCircuitKey;
  const key = year + ':' + event + ':' + circuit;
  if (!mapProfiles.has(key)) {
    mapProfiles.set(key, 'loading');
    const read = async season => {
      const r = await fetch('assets/data/track-profiles/' + season + '.json', {signal: AbortSignal.timeout(8000)});
      const data = r.ok ? await r.json() : null;
      return +data?.year === +season ? data.tracks?.[event] : null;
    };
    const find = async () => {
      const current = mapOutline(await read(year));
      if (current) return {...current, year};
      // The last two 2026 events predate their profile refresh. Never infer a venue from GP name alone.
      const venue = {70: 'Yas Marina Circuit', 150: 'Losail'}[circuit];
      if (year === 2026 && venue) {
        const prior = await read(year - 1);
        if (prior?.circuit === venue) {
          const shape = mapOutline(prior);
          if (shape) return {...shape, year: year - 1};
        }
      }
      return null;
    };
    find().then(shape => mapProfiles.set(key, shape))
      .catch(() => mapProfiles.set(key, null))
      .finally(() => { if (year === sessionYear && event === sessionEventName && mapView !== 'guide') renderMiniSectorMap(); });
  }
  return mapProfiles.get(key);
}

function renderMiniSectorMap() {
  mapStaticLayer=null;
  if (document.getElementById?.('mapInputKey')) document.getElementById('mapInputKey').innerHTML = '';
  const canvas = $('#dominanceCanvas');
  const empty = $('#dominanceEmpty');
  const legend = $('#dominanceLegend');
  const title = $('#dominanceTitle');
  if (!canvas || !empty || !legend || !title) return;
  if ($('#cornerAnalysis')?.hidden) return;
  legend.onclick = null;
  if (!loaded.length) mapView = 'guide';
  // Dominance needs two laps with telemetry; Inputs needs one. A choice that cannot be shown falls back without being
  // forgotten: Dominance returns as soon as a second lap arrives.
  const withTrace = loaded.length ? visibleTraceLaps().filter(({lap})=>telemetryCache.get(telemetryKey(lap))?.length) : [];
  const shownView = mapView === 'guide' || !loaded.length ? 'guide' : mapView === 'comparison' && withTrace.length < 2 ? (withTrace.length ? 'inputs' : 'comparison') : mapView;
  document.querySelectorAll('[data-map-view]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.mapView === shownView));
    button.disabled = (button.dataset.mapView === 'comparison' && withTrace.length < 2) || (button.dataset.mapView === 'inputs' && !withTrace.length);
    button.title = button.disabled ? (button.dataset.mapView === 'comparison' ? 'Dominance compares two or more laps with telemetry' : 'Inputs needs a lap with telemetry') : '';
  });
  if (shownView === 'guide') {
    // Every map title has the same two lines, so switching Guide / Lap comparison never moves the map or the panels below it.
    title.innerHTML = 'Circuit guide <small>sectors and corners</small>';
    dominanceMapHitPoints = [];
    clearDominanceMapCanvas(canvas);
    renderGenericCircuit(canvas, empty);
    return;
  }

  const mapEntries = withTrace;
  const inputs = shownView === 'inputs';
  const comparative = !inputs && mapEntries.length >= 2;
  // Inputs shows one lap: the one chosen in its legend, else the reference (first) lap.
  const inputEntry = inputs ? (mapEntries.find(({lap}) => telemetryKey(lap) === mapInputsLap) || mapEntries[0]) : null;
  canvas.setAttribute('aria-label', comparative
    ? 'Track map showing the fastest loaded lap in each mini-sector'
    : inputs ? `Track map showing pedal use on ${lapName(inputEntry.lap)} lap ${inputEntry.lap.lap}`
    : 'Circuit map for the visible telemetry trace');
  title.innerHTML = !mapEntries.length
    ? 'Track map <small>no lap loaded</small>'
    : comparative
      ? 'Mini-sector dominance <small>25 m segments</small>'
      : inputs ? 'Driver inputs <small>pedal use on the selected lap</small>'
      : 'Track map <small>single trace</small>';
  if (!mapEntries.length) {
    clearDominanceMapCanvas(canvas);
    canvas.style.display = 'block';
    empty.style.display = 'grid';
    empty.textContent = 'Load a lap to generate the track map.';
    legend.innerHTML = '';
    dominanceMapHitPoints = [];
    if (selected.length) renderGenericCircuit(canvas, empty);
    return;
  }
  const spatial = typeof spatialReferenceTelemetry === 'function'
    ? spatialReferenceTelemetry()
    : null;
  const reference = spatial?.samples || telemetryCache.get(telemetryKey(mapEntries[0].lap));
  const profile = spatial?.samples ? null : mapProfileForSession();
  const outline = profile?.points && Math.abs(profile.length / referenceDistance() - 1) < .05 ? profile.points : null;
  const allSeries = mapEntries.map(({ lap }) => telemetryCache.get(telemetryKey(lap)));
  const trackSamples = outline || spatial?.samples?.filter(point => point.X != null && point.Y != null && Number.isFinite(+point.X) && Number.isFinite(+point.Y)) || [];
  if (!reference?.length || !allSeries.every(series => series?.length) || trackSamples.length < 2) {
    clearDominanceMapCanvas(canvas);
    canvas.style.display = 'block';
    empty.style.display = 'grid';
    empty.textContent = profile === 'loading' ? 'Loading circuit outline…'
      : 'No matching circuit path for these laps. Select Guide for the circuit outline.';
    legend.innerHTML = '';
    dominanceMapHitPoints = [];
    return;
  }

  // The stylesheet hides the canvas until a comparison exists. Reveal it
  // before measuring: a hidden canvas reports a 0 × 0 drawing area.
  canvas.style.display = 'block';
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    empty.style.display = 'none';
    return;
  }
  // Render the vector map above display density so it stays sharp at Windows
  // fractional scaling, browser zoom and high-density mobile screens.
  const dpr = Math.min(4, Math.max(3, (window.devicePixelRatio || 1) * 1.5));
  const backingWidth = Math.round(rect.width * dpr);
  const backingHeight = Math.round(rect.height * dpr);
  if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
    canvas.width = backingWidth;
    canvas.height = backingHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.lineJoin = 'round';
  ctx.clearRect(0, 0, rect.width, rect.height);
  const theme = canvasTheme();

  // OpenF1/FastF1 position axes are used north-up here. CircuitInfo.rotation is
  // a presentation rotation, not a compass bearing, so applying it made the
  // old compass rotate with the artwork. Build one gently regularised geometry
  // for the map, corner markers and hover hit-testing instead.
  const totalDistance = referenceDistance();
  const geometryKey = `${telemetryKey(loaded[0])}:${reference.length}:${rect.width.toFixed(2)}:${rect.height.toFixed(2)}:${totalDistance.toFixed(1)}`;
  let geometrySteps;
  let canvasGeometry;
  if (dominanceMapGeometryCache?.key === geometryKey && dominanceMapGeometryCache.reference === reference && dominanceMapGeometryCache.outline === outline
      && dominanceMapGeometryCache.alignment === reference.alignmentInputs
      && dominanceMapGeometryCache.positionRevision === (reference.positionRevision || 0)) {
    ({ geometrySteps, canvasGeometry } = dominanceMapGeometryCache);
  } else {
    geometrySteps = Math.max(1600, Math.min(4200, Math.ceil(totalDistance / 1.8)));
    const sourceDistance = +reference[reference.length - 1]?.Distance || totalDistance;
    const spatialControls = trackSamples.map(point => ({
      fraction: Math.max(0, Math.min(1, Number.isFinite(point.AlignedFraction)
        ? point.AlignedFraction
        : (+point.Distance || 0) / sourceDistance)),
      x: +point.X,
      y: +point.Y,
    }))
      .sort((a, b) => a.fraction - b.fraction)
      // OpenF1 may hold one location packet across many faster car-channel
      // samples. Treat the repeated coordinates as one geometry control;
      // otherwise the map becomes a staircase of long flats and sharp jumps.
      .filter((point, index, array) => index === 0 || (
        point.fraction - array[index - 1].fraction > 1e-6
        && Math.hypot(point.x - array[index - 1].x, point.y - array[index - 1].y) > 1
      ));
    const controlCount = spatialControls.length;
    const cyclicControl = index => {
      const wrapped = ((index % controlCount) + controlCount) % controlCount;
      const cycle = Math.floor(index / controlCount);
      return { ...spatialControls[wrapped], fraction: spatialControls[wrapped].fraction + cycle };
    };
    const hermiteCoordinate = (p0, p1, p2, p3, ratio, key) => {
      if (controlCount < 4) return p1[key] + (p2[key] - p1[key]) * ratio;
      const width = Math.max(1e-7, p2.fraction - p1.fraction);
      const tangent1 = (p2[key] - p0[key]) * width / Math.max(1e-7, p2.fraction - p0.fraction);
      const tangent2 = (p3[key] - p1[key]) * width / Math.max(1e-7, p3.fraction - p1.fraction);
      const t2 = ratio * ratio;
      const t3 = t2 * ratio;
      return (2 * t3 - 3 * t2 + 1) * p1[key]
        + (t3 - 2 * t2 + ratio) * tangent1
        + (-2 * t3 + 3 * t2) * p2[key]
        + (t3 - t2) * tangent2;
    };
    let spatialCursor = 0;
    const mapGeometry = Array.from({ length: geometrySteps }, (_, index) => {
      const fraction = index / geometrySteps;
      while (spatialCursor < controlCount && spatialControls[spatialCursor].fraction < fraction) {
        spatialCursor++;
      }
      const p0 = cyclicControl(spatialCursor - 2);
      const before = cyclicControl(spatialCursor - 1);
      const after = cyclicControl(spatialCursor);
      const p3 = cyclicControl(spatialCursor + 1);
      const ratio = Math.max(0, Math.min(1,
        (fraction - before.fraction) / (after.fraction - before.fraction || 1)
      ));
      return {
        fraction,
        x: hermiteCoordinate(p0, before, after, p3, ratio, 'x'),
        y: hermiteCoordinate(p0, before, after, p3, ratio, 'y'),
      };
    });

    const minX = Math.min(...mapGeometry.map(point => point.x));
    const maxX = Math.max(...mapGeometry.map(point => point.x));
    const minY = Math.min(...mapGeometry.map(point => point.y));
    const maxY = Math.max(...mapGeometry.map(point => point.y));
    const padding = 22;
    const scale = Math.min((rect.width - padding * 2) / (maxX - minX || 1), (rect.height - padding * 2) / (maxY - minY || 1));
    const offsetX = (rect.width - (maxX - minX) * scale) / 2;
    const offsetY = (rect.height - (maxY - minY) * scale) / 2;
    const toCanvas = (x, y) => ({
      x: offsetX + (x - minX) * scale,
      y: rect.height - offsetY - (y - minY) * scale,
    });
    canvasGeometry = mapGeometry.map(point => ({ ...point, ...toCanvas(point.x, point.y) }));
    dominanceMapGeometryCache = { key: geometryKey, reference, outline, alignment: reference.alignmentInputs,
      positionRevision: reference.positionRevision || 0, geometrySteps, canvasGeometry };
  }
  const pointAt = fraction => {
    const wrapped = Math.max(0, Math.min(1, fraction)) * canvasGeometry.length;
    const beforeIndex = Math.floor(wrapped) % canvasGeometry.length;
    const afterIndex = (beforeIndex + 1) % canvasGeometry.length;
    const ratio = wrapped - Math.floor(wrapped);
    const before = canvasGeometry[beforeIndex];
    const after = canvasGeometry[afterIndex];
    return {
      x: before.x + (after.x - before.x) * ratio,
      y: before.y + (after.y - before.y) * ratio,
    };
  };
  dominanceMapHitPoints = canvasGeometry
    .filter((_, index) => index % 2 === 0)
    .map(point => ({ x: point.x, y: point.y, fraction: point.fraction }));

  // Re-sample the circuit by distance instead of drawing the sparse raw X/Y
  // packets.  This keeps long-radius corners smooth without raster scaling.
  ctx.strokeStyle = theme.mapBase;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const strokePoints = [];
  for (let index = 0; index <= geometrySteps; index++) {
    const pos = pointAt(index / geometrySteps);
    if (pos) strokePoints.push(pos);
  }
  traceSmoothPath(ctx, strokePoints);
  ctx.stroke();

  // Mark section boundaries without obscuring the track's dominance colours.
  const markerCorners = resolveCornerMarkers(reference, totalDistance, spatial?.lap?.cornerMarkers);
  let highlightedCornerWindows = [];
  if (typeof adaptiveCornerZones === 'function') {
    highlightedCornerWindows = selectedCornerWindows(sessionPerformanceZones(adaptiveCornerZones(markerCorners), totalDistance));
  }

  // Paint the selected union behind the track, not over dominance colours.
  ctx.save();
  ctx.strokeStyle = theme.labelFill;
  ctx.globalAlpha = .65;
  ctx.lineWidth = 11;
  for (const window of highlightedCornerWindows) {
    ctx.beginPath();
    traceSmoothPath(ctx, miniSectorGeometryPoints(canvasGeometry, window.start, window.end, pointAt));
    ctx.stroke();
  }
  ctx.restore();

  let unavailableSegments = 0, levelSegments = 0;
  if (comparative) {
    // Consecutive mini-sectors won by the same lap are one run: one smooth stroke with flat ends, so neighbouring colours meet
    // edge to edge instead of overlapping round caps at every 25 m boundary. The winners themselves are unchanged.
    // A level segment (closer than the timing resolves) is drawn neutral; one without a comparable time for every lap is
    // dashed over the bare outline, so missing data never reads as either lap's colour or as a tie.
    const runs = [];
    for (const {start, end, winner, level, missing} of miniSectorDominanceSegments(allSeries, totalDistance)) {
      const key = missing ? 'missing' : level && showMiniSectorLevels ? 'level' : winner;
      if (missing) unavailableSegments++;
      else if (level && showMiniSectorLevels) levelSegments++;
      const last = runs[runs.length - 1];
      if (last && last.key === key && Math.abs(last.end - start) < 1e-9) last.end = end;
      else runs.push({start, end, key});
    }
    ctx.save();
    ctx.lineJoin = 'round';
    for (const {start, end, key} of runs) {
      ctx.lineCap = 'butt';
      ctx.setLineDash(key === 'missing' ? [3, 4] : []);
      ctx.lineWidth = key === 'missing' ? 2 : 7;
      ctx.strokeStyle = key === 'missing' ? theme.gridStrong : key === 'level' ? theme.text : getLapColor(mapEntries[key].lap);
      ctx.beginPath();
      traceSmoothPath(ctx, miniSectorGeometryPoints(canvasGeometry, start, end, pointAt));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }
  let inputCodes = '';
  if (inputs) {
    // Each sample's pedal state (track-pedals.js, the Tracks page's definition) from its aligned position to the next
    // sample's; equal neighbours are one stroke. Unknown stretches are dashed over the outline, never given a state.
    const series = telemetryCache.get(telemetryKey(inputEntry.lap));
    const last = +series[series.length - 1]?.Distance || totalDistance;
    const at = point => Math.max(0, Math.min(1, Number.isFinite(point.AlignedFraction) ? point.AlignedFraction : (+point.Distance || 0) / last));
    const COLOURS = pedalColours();
    const runs = [];
    for (let i = 0; i < series.length - 1; i++) {
      const code = ApexPedals.pedalCode(series, i), start = at(series[i]), end = at(series[i + 1]);
      if (!(end > start)) continue;
      inputCodes += code;
      const run = runs[runs.length - 1];
      if (run && run.code === code && Math.abs(run.end - start) < 1e-9) run.end = end; else runs.push({start, end, code});
    }
    ctx.save();
    ctx.lineJoin = 'round';
    for (const {start, end, code} of runs) {
      ctx.lineCap = 'butt';
      ctx.setLineDash(code === '?' ? [3, 4] : []);
      ctx.lineWidth = code === '?' ? 2 : 7;
      ctx.strokeStyle = code === '?' ? theme.gridStrong : COLOURS[code];
      ctx.beginPath();
      traceSmoothPath(ctx, miniSectorGeometryPoints(canvasGeometry, start, end, pointAt));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  if (highlightedCornerWindows.length) {
    ctx.save();
    for (const fraction of highlightedCornerWindows.flatMap(window => [window.start, window.end])) {
      const center = pointAt(fraction);
      const before = pointAt(Math.max(0, fraction - 5 / totalDistance));
      const after = pointAt(Math.min(1, fraction + 5 / totalDistance));
      if (!center || !before || !after) continue;
      const dx = after.x - before.x, dy = after.y - before.y;
      const length = Math.hypot(dx, dy);
      if (length < .001) continue;
      const nx = -dy / length * 8, ny = dx / length * 8;
      ctx.beginPath();
      ctx.moveTo(center.x - nx, center.y - ny);
      ctx.lineTo(center.x + nx, center.y + ny);
      ctx.strokeStyle = document.documentElement.dataset.theme === 'light' ? '#1d1d1f' : '#f5f5f7';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Corner markers rendered ON TOP of mini-sector dominance lines
  if ($('#cornerToggle').checked) {
    // Numbered beads touching the road, the same marks as the circuit guide. They sit beside it rather than on it so the dominance colour at
    // the corner stays visible. A crowded corner slides along the road instead of flying away on a long line, and every corner keeps its number.
    ctx.font = canvasFont(8, 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const light = lightThemeActive(), roadHalf = 3.5;
    const beads = placeRoadBeads(ctx, markerCorners.map(corner => {
      const angle = Number(corner.angle) * Math.PI / 180;
      return {fraction: corner.fraction, label: cornerLabel(corner).replace(/^T/, ''), outward: Number.isFinite(angle) ? {x: Math.cos(angle), y: -Math.sin(angle)} : {x: 0, y: -1}};
    }), {road: canvasGeometry, pointAt, width: rect.width, height: rect.height, roadHalf});
    for (const {x, y, radius, point} of beads) {
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance <= radius + roadHalf + 14) continue;
      ctx.beginPath();
      ctx.moveTo(point.x, point.y);
      ctx.lineTo(x, y);
      ctx.strokeStyle = theme.labelFill;
      ctx.globalAlpha = .5;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const {x, y, radius, label} of beads) {
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = canvasTheme().panel || (light ? '#ffffff' : '#191a1b');  // the card the map sits on (Linear tokens)
      ctx.fill();
      ctx.strokeStyle = light ? '#1d1d1f' : '#e5e5ea';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = light ? '#1d1d1f' : '#f2f2f4';
      ctx.fillText(label, x, y + .5);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  // Ball Tracker indicator when hovering (telemetry charts or track map)
  const staticMap=document.createElement('canvas');staticMap.width=canvas.width;staticMap.height=canvas.height;
  staticMap.getContext('2d').drawImage(canvas,0,0);
  const cursorLap = (inputEntry || mapEntries[0]).lap;
  mapStaticLayer={image:staticMap,canvas,rect,dpr,pointAt,color:getLapColor(cursorLap)};
  if (hoverFraction !== null) {
    const hPoint = pointAt(hoverFraction);
    if (hPoint) {
      const refColor = getLapColor(cursorLap);
      ctx.fillStyle = hexToRgba(refColor, 0.35);
      ctx.beginPath();
      ctx.arc(hPoint.x, hPoint.y, 10, 0, 2 * Math.PI);
      ctx.fill();
      
      ctx.fillStyle = lightThemeActive() ? '#161b22' : '#ffffff';
      ctx.beginPath();
      ctx.arc(hPoint.x, hPoint.y, 4.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = refColor;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // The compass is fixed in the conventional screen orientation and the map
  // remains north-up: N top, E right, S bottom, W left. WindDirection is
  // meteorological, so its arrow travels from the reported bearing.
  const referenceConditions = loaded[0]?.real?.conditions || {};
  const windDegrees = referenceConditions.wind_direction == null ? NaN : Number(referenceConditions.wind_direction);
  const windSpeed = referenceConditions.wind_speed == null ? NaN : Number(referenceConditions.wind_speed);
  let windText = '';
  if (Number.isFinite(windDegrees)) {
    const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const windLabel = directions[Math.round((((windDegrees % 360) + 360) % 360) / 45) % directions.length];
    windText = `<span class="map-wind">Wind from ${windLabel}${Number.isFinite(windSpeed) ? ` · ${windSpeed.toFixed(1)} m/s` : ''}</span>`;
  }

  empty.style.display = 'none';
  empty.textContent = '';
  const note = outline ? '<small>Approximate positions · ' + profile.year + ' qualifying outline by distance</small>' : '';
  if (outline) canvas.setAttribute('aria-label', canvas.getAttribute('aria-label') + ', approximate positions by distance');
  const north = note + `<span class="map-north" aria-label="North is up"><svg viewBox="0 0 16 20" width="12" height="16" aria-hidden="true"><path d="M8 1 14 18 8 14 2 18Z" fill="currentColor"/></svg>N</span>${windText}`;
  if (inputs) {
    // The lap is chosen here: one button per visible lap, the shown one pressed. Then the key, states present only.
    legend.innerHTML = north + `<span class="map-input-laps" role="group" aria-label="Lap shown">${mapEntries.map(({lap}) =>
      `<button type="button" class="map-input-lap" data-input-lap="${escapeUI(telemetryKey(lap))}" aria-pressed="${lap === inputEntry.lap}"><i class="legend-color" style="--team:${getLapColor(lap)}"></i>${lapName(lap)} L${lap.lap}</button>`).join('')}</span>`;
    // The key sits under the map, so switching modes never moves the map itself.
    mapInputKey(canvas).innerHTML = Object.entries(ApexPedals.PEDAL_KEY).filter(([code]) => inputCodes.includes(code))
      .map(([code, label]) => `<span class="legend-item"><i class="legend-color is-pedal" data-pedal="${code}" aria-hidden="true"></i>${label}</span>`).join('');
    legend.onclick = event => {
      const button = event.target.closest?.('[data-input-lap]');
      if (!button) return;
      mapInputsLap = button.dataset.inputLap; renderMiniSectorMap();
      legend.querySelector?.(`[data-input-lap="${CSS.escape(mapInputsLap)}"]`)?.focus();
    };
    return;
  }
  const legendIndexes = comparative ? mapEntries.map((_, index) => index) : [0];
  legend.innerHTML = north + legendIndexes.map(index => {
    const lap = mapEntries[index]?.lap;
    if (!lap) return '';
    return `<span class="legend-item"><i class="legend-color" style="--team:${getLapColor(lap)}"></i>${lapName(lap)} L${lap.lap}</span>`;
  }).join('') + (levelSegments ? `<span class="legend-item" title="The quickest two laps are closer than the telemetry can separate over this segment (5 ms or more, by length).">${levelSegments} level <i class="legend-color is-level" aria-hidden="true"></i></span>` : '')
    + (unavailableSegments ? `<span class="legend-item" title="Every selected lap needs a supported positive timing for a segment to be compared.">${unavailableSegments} unavailable <i class="legend-color is-missing" aria-hidden="true"></i></span>` : '');
}

function drawMapHover() {
  if(!mapStaticLayer)return;
  const {canvas,image,dpr,pointAt,color}=mapStaticLayer,ctx=canvas.getContext('2d');
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0);ctx.setTransform(dpr,0,0,dpr,0,0);
  if(hoverFraction===null)return;
  const point=pointAt(hoverFraction);if(!point)return;
  ctx.fillStyle=hexToRgba(color,.35);ctx.beginPath();ctx.arc(point.x,point.y,10,0,2*Math.PI);ctx.fill();
  ctx.fillStyle=lightThemeActive()?'#161b22':'#fff';ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();ctx.arc(point.x,point.y,4.5,0,2*Math.PI);ctx.fill();ctx.stroke();
}

// Appearance: Light, Dark, Black (dark on true black for OLED screens) or System. Black keeps data-theme="dark", so every
// dark rule applies, and adds data-surface="black" for its surfaces (skins.css). No stored choice follows the system.
const APPEARANCES = {system: 'System', light: 'Light', dark: 'Dark', black: 'Black'};
function appearanceMenu() {
  let menu = document.getElementById('appearanceMenu');
  const button = document.getElementById('themeToggle');
  if (menu || !button?.after) return menu;
  menu = document.createElement('div');
  menu.id = 'appearanceMenu'; menu.setAttribute('popover', ''); menu.setAttribute('aria-label', 'Appearance');
  menu.innerHTML = '<strong>Appearance</strong><div class="appearance-options" role="group" aria-label="Appearance">'
    + Object.entries(APPEARANCES).map(([value, name]) => `<button type="button" data-appearance="${value}" aria-pressed="false">${name}</button>`).join('')
    + '</div><p>Black is the dark appearance on true black, for OLED screens.</p>';
  button.after(menu);
  menu.querySelectorAll('[data-appearance]').forEach(option => option.addEventListener('click', () => {
    applyTheme(option.dataset.appearance); menu.hidePopover?.(); button.focus();
  }));
  menu.addEventListener('toggle', event => button.setAttribute('aria-expanded', String(event.newState === 'open')));
  const choice = storedAppearance();
  menu.querySelectorAll('[data-appearance]').forEach(option => option.setAttribute('aria-pressed', String(option.dataset.appearance === choice)));
  return menu;
}
function storedAppearance() {
  try { const value = localStorage.getItem('apex-theme'); return value in APPEARANCES ? value : 'system'; } catch (_) { return 'system'; }
}
function applyTheme(theme, persist = true) {
  const choice = theme in APPEARANCES ? theme : 'dark';
  const systemLight = choice === 'system' && !!window.matchMedia?.('(prefers-color-scheme: light)').matches;
  const nextTheme = choice === 'light' || systemLight ? 'light' : 'dark';
  const root = document.documentElement;
  root.dataset.theme = nextTheme;
  if (choice === 'black') root.dataset.surface = 'black'; else delete root.dataset.surface;
  // The phone's browser bar follows the page: black with Black, the page's own colours otherwise.
  document.querySelectorAll?.('meta[name="theme-color"]').forEach(meta => {
    meta.dataset.colour ??= meta.content;
    meta.content = choice === 'black' ? '#000000' : meta.dataset.colour;
  });
  const button = $('#themeToggle');
  if (button) {
    button.setAttribute('aria-label', `Appearance: ${APPEARANCES[choice]}`);
    button.title = `Appearance: ${APPEARANCES[choice]}`;
    const label = button.querySelector('span');
    if (label) label.textContent = `Appearance: ${APPEARANCES[choice]}`;
  }
  document.querySelectorAll?.('[data-appearance]').forEach(option => option.setAttribute('aria-pressed', String(option.dataset.appearance === choice)));
  if (persist) {
    try { if (choice === 'system') localStorage.removeItem('apex-theme'); else localStorage.setItem('apex-theme', choice); } catch (_) { /* storage can be disabled */ }
  }
  if (loaded.length) drawAll();
  else if (selected.length) renderMiniSectorMap();
  // Some colours depend on the background (team-colours.js); views drawn outside the canvas redraw on this.
  if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent('apex-theme', {detail: nextTheme}));
}
