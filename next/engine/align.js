// Lap alignment and timing gaps, taken over unchanged from the site before this one. Only the page state it
// read from globals is supplied here: the compared laps and their samples.
import '../../analysis-core.js';
import '../../corner-position.js';
import {badReadings, mendedDistance} from '../../lib/bad-readings.mjs';
import {filledLines} from '../../lib/fill-gaps.mjs';

let loaded = [], dominanceMapGeometryCache = null, estimateAlignmentCorrection = false;
const telemetryCache = new Map();
const telemetryKey = lap => lap.key;
const updateAlignmentStatus = () => {};

/** Aligns laps on one circuit path. laps: [{key, code, lap, time, real, samples, cornerMarkers}], first = timing reference. */
export function alignLaps(laps, {estimate = false} = {}) {
  estimateAlignmentCorrection = estimate;
  telemetryCache.clear();
  loaded = laps.filter(lap => lap.samples?.length);
  for (const lap of loaded) telemetryCache.set(lap.key, lap.samples);
  prepareTelemetryAlignment();
  return {
    laps: loaded, length: referenceDistance(), sectors: loaded[0]?.samples.alignmentSectors || [],
    path: spatialReferenceTelemetry()?.samples || null, markers: circuitCornerMarkers() || [],
    value: (samples, fraction, field) => traceTelemetryValue(samples, fraction, field),
    /** The gap to the first lap as its model has it: [[fraction, seconds]], the official sector lines and the finish among them. */
    gapLine: samples => { displayDeltaAt(samples, loaded[0].samples, 0); const m = samples.deltaModel; return m ? [...m.values.map((v, i) => [i / m.resolution, v]).filter(([f]) => !m.anchors.some(a => Math.abs(a.fraction - f) < 1e-8)), ...m.anchors.map(a => [a.fraction, a.value])].sort((a, b) => a[0] - b[0]) : Array.from({length: 721}, (_, i) => [i / 720, displayDeltaAt(samples, loaded[0].samples, i / 720)]).filter(([, v]) => Number.isFinite(v)); },
    gap: (samples, fraction) => displayDeltaAt(samples, loaded[0].samples, fraction),
    /** Corner markers placed on this lap, then the timed sections: every corner, and the links between them. */
    place: rows => resolveCornerMarkers(spatialReferenceTelemetry()?.samples || loaded[0].samples, referenceDistance(), rows),
    sections: markers => sessionPerformanceZones(adaptiveCornerZones(markers), referenceDistance()),
    sectionTime: (samples, zone) => performanceSectionDuration(samples, zone.start, zone.end), corner: (samples, zone) => cornerPerformance(samples, zone),
  };
}
/** Raw samples from the data files to the clean, decoded samples the page draws. */
export function cleanSamples(payload, lap, season) {
  const samples = normalizeTelemetry(payload.samples || [], lap, payload.source || 'Unknown');
  const sent = samples.map(p => ({...p})), gone = new Map();
  // A hole in the car's feed: the pedals read over 100 and the speed and gear stand still at their last value. Nothing was measured there, so nothing is kept.
  for (let i = 1; i < samples.length; i++) {
    const held = j => Number(samples[j]?.RawThrottle) > 100 && samples[j].Speed === samples[i - 1].Speed; if (!held(i)) continue;
    let j = i; while (held(j + 1)) j++; const long = samples[j].ElapsedSeconds - samples[i - 1].ElapsedSeconds >= .6; for (let k = i; k <= j; k++) { samples[k].Speed = null; gone.set(k, 'hole'); if (long) samples[k].nGear = null; }
    // Before a long one the last packet can have come more than once already.
    if (samples[j].ElapsedSeconds - samples[i - 1].ElapsedSeconds >= 2) for (let k = i - 1; k > 1 && ['Speed', 'RPM', 'RawThrottle'].every(x => sent[k][x] === sent[k - 1][x]); k--) { samples[k].Speed = null; gone.set(k, 'hole'); }
    i = j;
  }
  // Speeds the car cannot have had are left out too (lib/bad-readings.mjs), and the distance, which is counted from the speed, is put right over both. A packet sent twice loses its revs.
  for (const [i, why] of badReadings(samples)) gone.set(i, why);
  if (gone.size) {
    const distance = mendedDistance(sent, gone), known = i => Number.isFinite(sent[i]?.Speed) && !gone.has(i);
    samples.forEach((p, i) => {
      if (Number.isFinite(distance[i])) p.Distance = distance[i]; if (!gone.has(i)) return; let a = i, b = i; while (a >= 0 && !known(a)) a--; while (b < sent.length && !known(b)) b++; const [u, v] = [sent[a], sent[b]];
      p.Speed = null; p.SpeedInstead = u && v ? u.Speed + (v.Speed - u.Speed) * (p.ElapsedSeconds - u.ElapsedSeconds) / (v.ElapsedSeconds - u.ElapsedSeconds || 1) : (u || v)?.Speed ?? null;
      if (gone.get(i) === 'frozen' && i && sent[i - 1].RPM === p.RPM) p.RPM = null;
    });
  }
  const hasMode = samples.some(p => p.DRS !== null && p.DRS !== undefined && p.DRS !== '');
  for (const p of samples) {
    p.Brake = p.ReconstructionBrake = window.ApexAnalysis.observedBrake(p.Brake, p.RawThrottle ?? p.Throttle);
    p.DRS = season < 2026 && hasMode ? window.ApexAnalysis.observedDRS(p.DRS) : null;
  }
  return samples;
}

const ALIGNMENT_SEARCH_WINDOW = 0.12;

function clampTelemetry(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function telemetryNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function hasTelemetryNumber(value) {
  return telemetryNumber(value) !== null;
}

function medianTelemetry(values) {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) return null;
  const middle = Math.floor(finite.length / 2);
  return finite.length % 2 ? finite[middle] : (finite[middle - 1] + finite[middle]) / 2;
}

function setTelemetryMeta(samples, name, value) {
  Object.defineProperty(samples, name, {
    value,
    writable: true,
    configurable: true,
  });
}

function lapMetadata(lap) {
  return lap?.real || lap || {};
}

// The distance scale is the circuit path's (the spatial reference lap), not the timing reference's: swapping which lap
// is the timing reference keeps every packet at the same physical place and the same metres on the axis.
function referenceDistance() {
  const reference = circuitReferenceTelemetry()?.samples;
  return reference?.length ? (+reference.traceDistance || +reference[reference.length - 1].Distance || 1) : 1;
}

function rawFractionAt(samples, point) {
  const total = +samples?.[samples.length - 1]?.Distance || 1;
  return clampTelemetry((+point?.Distance || 0) / total);
}

function telemetryQuality(samples, source = 'Unknown') {
  const timeSteps = [];
  let repeatedSpeed = 0;
  let positionCount = 0;
  for (let index = 0; index < samples.length; index++) {
    const point = samples[index];
    if (hasTelemetryNumber(point.X) && hasTelemetryNumber(point.Y)) positionCount++;
    if (index > 0) {
      const dt = (+point.ElapsedSeconds || 0) - (+samples[index - 1].ElapsedSeconds || 0);
      if (dt > 0 && dt < 5) timeSteps.push(dt);
      if (hasTelemetryNumber(point.Speed) && hasTelemetryNumber(samples[index - 1].Speed)
        && +point.Speed === +samples[index - 1].Speed) repeatedSpeed++;
    }
  }
  return {
    source,
    samples: samples.length,
    medianInterval: medianTelemetry(timeSteps) || 0,
    repeatSpeedRatio: repeatedSpeed / Math.max(1, samples.length - 1),
    positionCoverage: positionCount / Math.max(1, samples.length),
  };
}

function completePositionGeometry(samples) {
  const valid = samples?.filter(p => ['X','Y','ElapsedSeconds'].every(k => hasTelemetryNumber(p[k]))) || [];
  const origin = samples?.timeOrigin || 0;
  const duration = samples?.lapDuration ?? samples?.at(-1)?.ElapsedSeconds;
  return valid.length >= 2 && valid.length >= samples.length * .98
    && valid[0].ElapsedSeconds + origin >= 0 && valid[0].ElapsedSeconds + origin <= .5
    && Math.abs(valid.at(-1).ElapsedSeconds + origin - duration) <= .5
    && valid.every((p,i) => !i || (p.ElapsedSeconds > valid[i-1].ElapsedSeconds
      && p.ElapsedSeconds - valid[i-1].ElapsedSeconds <= 1.5));
}

function enrichTelemetryPositions(samples, geometry) {
  // ElapsedSeconds has a provider-specific origin: the archive window may
  // begin before the timing line. Only a shared absolute clock can safely
  // attach fallback coordinates to the existing car channels.
  const positioned = (geometry || []).filter(p =>
    ['Timestamp', 'X', 'Y'].every(key => hasTelemetryNumber(p[key])))
    .slice().sort((a, b) => a.Timestamp - b.Timestamp);
  if (!positioned.length) return 0;
  const geometryX = positioned.map(p => +p.X), geometryY = positioned.map(p => +p.Y);
  const diagonal = Math.hypot(Math.max(...geometryX) - Math.min(...geometryX),
    Math.max(...geometryY) - Math.min(...geometryY));
  let cursor = 0;
  let filled = 0;
  const overlaps = [];
  // A shared UTC clock is necessary but does not guarantee that two position
  // feeds use the same spatial clock. Validate their overlap before filling.
  for (const point of samples) {
    if (!hasTelemetryNumber(point.X) || !hasTelemetryNumber(point.Y)) continue;
    const timestamp = telemetryNumber(point.Timestamp);
    if (timestamp === null || timestamp < positioned[0].Timestamp
        || timestamp > positioned.at(-1).Timestamp) continue;
    while (cursor + 1 < positioned.length && positioned[cursor + 1].Timestamp <= timestamp) cursor++;
    const before = positioned[cursor], after = positioned[Math.min(cursor + 1, positioned.length - 1)];
    const nearest = timestamp - before.Timestamp <= after.Timestamp - timestamp ? before : after;
    if (Math.abs(nearest.Timestamp - timestamp) <= .4) {
      overlaps.push(Math.hypot(+point.X - +nearest.X, +point.Y - +nearest.Y));
    }
  }
  if (overlaps.length >= 12 && diagonal > 0
      && medianTelemetry(overlaps) / diagonal > .015) return 0;
  cursor = 0;
  for (const point of samples) {
    // A delayed enrichment must never replace valid original coordinates.
    if (hasTelemetryNumber(point.X) && hasTelemetryNumber(point.Y)) continue;
    const timestamp = telemetryNumber(point.Timestamp);
    if (timestamp === null || timestamp < positioned[0].Timestamp
        || timestamp > positioned.at(-1).Timestamp) continue;
    while (cursor + 1 < positioned.length && positioned[cursor + 1].Timestamp <= timestamp) cursor++;
    const before = positioned[cursor], after = positioned[Math.min(cursor + 1, positioned.length - 1)];
    const nearest = timestamp - before.Timestamp <= after.Timestamp - timestamp ? before : after;
    if (Math.abs(nearest.Timestamp - timestamp) > .4) continue;
    point.X = +nearest.X;
    point.Y = +nearest.Y;
    filled++;
  }
  return filled;
}

function normalizeTelemetry(samples, lap, source = 'Unknown') {
  if (!Array.isArray(samples) || !samples.length) return samples || [];

  const ordered = samples
    .filter(point => hasTelemetryNumber(point.ElapsedSeconds) && hasTelemetryNumber(point.Distance))
    .sort((a, b) => (+a.ElapsedSeconds || 0) - (+b.ElapsedSeconds || 0));
  if (ordered.length < 2) return ordered;

  const firstRawTime = +ordered[0].ElapsedSeconds || 0;
  const officialDuration = Number.isFinite(+lap?.time) && +lap.time > 0 ? +lap.time : null;
  const trimmed = officialDuration
    ? ordered.filter(point => {
        const elapsed = (+point.ElapsedSeconds || 0) - firstRawTime;
        return elapsed >= -0.35 && elapsed <= officialDuration + 0.45;
      })
    : ordered;
  const usable = trimmed.length >= 2 ? trimmed : ordered;
  const firstDistance = +usable[0].Distance || 0;
  const firstTime = +usable[0].ElapsedSeconds || 0;
  let previousDistance = 0;
  let previousTime = 0;

  const normalized = usable.map((point, index) => {
    const distance = Math.max(previousDistance, (+point.Distance || 0) - firstDistance);
    const elapsed = Math.max(previousTime, (+point.ElapsedSeconds || 0) - firstTime);
    previousDistance = distance;
    previousTime = elapsed;
    return {
      ...point,
      Distance: distance,
      ElapsedSeconds: elapsed,
      Speed: telemetryNumber(point.Speed),
      Throttle: window.ApexAnalysis?.observedThrottle ? window.ApexAnalysis.observedThrottle(point.Throttle) : telemetryNumber(point.Throttle),
      RawThrottle: point.Throttle,   // as published, for the brake decoder's placeholder check
      RPM: telemetryNumber(point.RPM),
      nGear: telemetryNumber(point.nGear),
      DRS: point.DRS,
      X: telemetryNumber(point.X),
      Y: telemetryNumber(point.Y),
      SampleIndex: index,
    };
  });

  const rawDuration = +normalized[normalized.length - 1].ElapsedSeconds || 0;
  setTelemetryMeta(normalized, 'lapDuration', officialDuration || rawDuration);
  setTelemetryMeta(normalized, 'timeOrigin', firstTime);
  setTelemetryMeta(normalized, 'rawDuration', rawDuration);
  setTelemetryMeta(normalized, 'lapMeta', lapMetadata(lap));
  setTelemetryMeta(normalized, 'source', source);
  setTelemetryMeta(normalized, 'quality', telemetryQuality(normalized, source));
  setTelemetryMeta(normalized, 'alignmentMethod', 'distance');
  return normalized;
}



function fractionAtElapsed(samples, elapsed) {
  if (!samples?.length || !Number.isFinite(elapsed)) return null;
  if (elapsed <= 0) return 0;
  const total = +samples[samples.length - 1].Distance || 1;
  if (elapsed >= (+samples[samples.length - 1].ElapsedSeconds || 0)) return 1;
  let low = 1;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((+samples[middle].ElapsedSeconds || 0) < elapsed) low = middle + 1;
    else high = middle;
  }
  const after = samples[low];
  const before = samples[low - 1];
  const ratio = (elapsed - before.ElapsedSeconds) / (after.ElapsedSeconds - before.ElapsedSeconds || 1);
  return clampTelemetry((before.Distance + (after.Distance - before.Distance) * ratio) / total);
}

function sectorFractions(samples, lap) {
  const meta = lapMetadata(lap);
  const s1 = Number(meta.s1);
  const s2 = Number(meta.s2);
  const result = [];
  if (Number.isFinite(s1) && s1 > 0) result.push(fractionAtElapsed(samples, s1));
  if (Number.isFinite(s1) && Number.isFinite(s2) && s1 > 0 && s2 > 0) {
    result.push(fractionAtElapsed(samples, s1 + s2));
  }
  return result.filter(value => Number.isFinite(value) && value > 0 && value < 1);
}

function alignedSectorFractions(samples, lap) {
  return Array.isArray(samples?.alignmentSectors) && samples.alignmentSectors.length
    ? samples.alignmentSectors
    : sectorFractions(samples, lap);
}

// One lap supplies the circuit path (the projection target, distance scale and corner markers). It is chosen from the
// laps' own evidence, never from their order: the most complete position coverage, then the faster lap, then driver code
// and lap number. The timing reference (loaded[0]) only decides which lap the gaps are measured against.
function rankSpatialCandidates(items) {
  const time = item => { const value = +(item.lap?.real?.time ?? item.lap?.time); return value > 0 ? value : Infinity; };
  return items.sort((left, right) =>
    ((right.samples.quality?.positionCoverage || 0) - (left.samples.quality?.positionCoverage || 0))
      || ((time(left) - time(right)) || 0)
      || String(left.lap?.code || '').localeCompare(String(right.lap?.code || ''))
      || ((+left.lap?.lap || 0) - (+right.lap?.lap || 0)));
}

let spatialReferenceChoice = null;   // set by prepareTelemetryAlignment for the laps it aligned

function alignedSpatialChoice() {
  const choice = spatialReferenceChoice;
  if (!choice || choice.key !== loaded.map(lap => telemetryKey(lap)).sort().join('|')) return undefined;
  if (choice.result && telemetryCache.get(telemetryKey(choice.result.lap)) !== choice.result.samples) return undefined;
  return choice.result;
}

// The lap whose positions draw the circuit (the map uses it even when alignment fell back to distance).
function spatialReferenceTelemetry() {
  const aligned = alignedSpatialChoice();
  if (aligned) return aligned;
  return rankSpatialCandidates(loaded
    .map(lap => ({ lap, samples: telemetryCache.get(telemetryKey(lap)) }))
    .filter(item => item.samples?.length && completePositionGeometry(item.samples)))[0] || null;
}

// The lap that set the alignment: the circuit path when one was usable, otherwise the first lap with telemetry
// (distance alignment, which follows the timing reference).
function circuitReferenceTelemetry() {
  const aligned = alignedSpatialChoice();
  const spatial = aligned === undefined ? spatialReferenceTelemetry() : aligned;
  if (spatial) return spatial;
  const lap = loaded.find(item => telemetryCache.get(telemetryKey(item))?.length);
  return lap ? { lap, samples: telemetryCache.get(telemetryKey(lap)) } : null;
}

// Corner markers of the circuit path (projected against that lap), falling back to the timing reference's.
function circuitCornerMarkers() {
  const lap = circuitReferenceTelemetry()?.lap;
  return lap?.cornerMarkers?.length ? lap.cornerMarkers : loaded[0]?.cornerMarkers;
}

function positionMotionConsistent(samples) {
  if (!samples?.length) return false;
  const revision=samples.positionRevision || 0;
  if (samples.positionMotionCheck?.revision===revision) return samples.positionMotionCheck.accepted;
  // A place whose speed was left out is still a place: without it the path between its neighbours would be cut short and look wrong.
  const spots=samples.filter(p=>['ElapsedSeconds','X','Y'].every(k=>hasTelemetryNumber(p[k]))),points=spots.filter(p=>hasTelemetryNumber(p.Speed));
  // This checks the position channel against this lap's own speed, never
  // against another driver's extrema. Coordinate units are calibrated out.
  if (points.length<30) return true;
  const at=(time,key)=>{
    const from=key==='Speed'?points:spots;let lo=1,hi=from.length-1;
    if(time<from[0].ElapsedSeconds || time>from.at(-1).ElapsedSeconds)return null;
    while(lo<hi){const mid=(lo+hi)>>1;if(from[mid].ElapsedSeconds<time)lo=mid+1;else hi=mid;}
    const a=from[lo-1],b=from[lo],dt=b.ElapsedSeconds-a.ElapsedSeconds;
    if(dt<=0 || dt>1.5)return null;
    return +a[key]+(+b[key]-+a[key])*(time-a.ElapsedSeconds)/dt;
  };
  const rows=[];
  for(let t=+points[0].ElapsedSeconds+.5;t<=+points.at(-1).ElapsedSeconds-.5;t+=.5){
    const x0=at(t-.5,'X'),x1=at(t+.5,'X'),y0=at(t-.5,'Y'),y1=at(t+.5,'Y');
    const speed=[-.5,-.25,0,.25,.5].map(offset=>at(t+offset,'Speed'));
    if([x0,x1,y0,y1,...speed].some(v=>v===null))continue;
    const travel=(speed[0]+2*speed[1]+2*speed[2]+2*speed[3]+speed[4])/8/3.6;
    if(travel<15)continue;
    rows.push({travel,chord:Math.hypot(x1-x0,y1-y0)});
  }
  if(rows.length<20)return true;
  const scale=medianTelemetry(rows.map(r=>r.chord/r.travel));
  const errors=rows.map(r=>Math.abs(r.chord/scale-r.travel)/r.travel).sort((a,b)=>a-b);
  const p90=errors[Math.floor((errors.length-1)*.9)];
  // Usual laps score about .11; China 2026, where both feeds skip, .29 to .35, and its places still put the gap nearer the truth than distance alone.
  const accepted=Number.isFinite(scale) && scale>0 && p90<=.36;
  setTelemetryMeta(samples,'positionMotionCheck',{revision,accepted,p90,samples:rows.length});
  return accepted;
}

function referencePositionPath(reference) {
  if (!positionMotionConsistent(reference)) return null;
  const total = +reference?.[reference.length - 1]?.Distance || 0;
  const positioned = reference?.filter(point => hasTelemetryNumber(point.X) && hasTelemetryNumber(point.Y)) || [];
  if (!total || positioned.length < 12) return null;
  const xs = positioned.map(point => +point.X);
  const ys = positioned.map(point => +point.Y);
  const diagonal = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (!diagonal) return null;
  const minimumStep = diagonal * 0.00035;
  const points = [];
  positioned.forEach(point => {
    const candidate = { x: +point.X, y: +point.Y, fraction: rawFractionAt(reference, point) };
    const previous = points[points.length - 1];
    if (!previous || Math.hypot(candidate.x - previous.x, candidate.y - previous.y) >= minimumStep) {
      points.push(candidate);
    }
  });
  if (points.length < 12) return null;
  const segments = points.slice(0, -1).map((point, index) => ({
    a: point,
    b: points[index + 1],
    middle: (point.fraction + points[index + 1].fraction) / 2,
  }));
  return { points, segments, diagonal };
}

function projectPosition(path, x, y, expectedFraction) {
  let best = null;
  let bestDistanceSq = Infinity;
  const search = path.segments.filter(segment => Math.abs(segment.middle - expectedFraction) <= ALIGNMENT_SEARCH_WINDOW);
  const candidates = search.length ? search : path.segments;
  candidates.forEach(segment => {
    const dx = segment.b.x - segment.a.x;
    const dy = segment.b.y - segment.a.y;
    const lengthSq = dx * dx + dy * dy || 1;
    const amount = clampTelemetry(((x - segment.a.x) * dx + (y - segment.a.y) * dy) / lengthSq);
    const projectedX = segment.a.x + dx * amount;
    const projectedY = segment.a.y + dy * amount;
    const distanceSq = (x - projectedX) ** 2 + (y - projectedY) ** 2;
    if (distanceSq < bestDistanceSq) {
      bestDistanceSq = distanceSq;
      best = {
        fraction: segment.a.fraction + (segment.b.fraction - segment.a.fraction) * amount,
        error: Math.sqrt(distanceSq) / path.diagonal,
      };
    }
  });
  return best;
}

function interpolateControls(controls, input, inputField = 'raw', outputField = 'mapped') {
  if (input <= controls[0][inputField]) return controls[0][outputField];
  if (input >= controls[controls.length - 1][inputField]) return controls[controls.length - 1][outputField];
  let low = 1;
  let high = controls.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (controls[middle][inputField] < input) low = middle + 1;
    else high = middle;
  }
  const after = controls[low];
  const before = controls[low - 1];
  const ratio = (input - before[inputField]) / (after[inputField] - before[inputField] || 1);
  return before[outputField] + (after[outputField] - before[outputField]) * ratio;
}

function regularizedPositionControls(controls) {
  if (!controls?.length) return null;
  const gridSize = 100;
  const window = 0.025;
  const minimumSlope = 0.7;
  const maximumSlope = 1.3;
  const source = controls.map(control => ({
    ...control,
    correction: control.mapped - control.raw,
  }));
  source.unshift({ raw: 0, mapped: 0, correction: 0, error: 0 });
  source.push({ raw: 1, mapped: 1, correction: 0, error: 0 });

  const nodes = Array.from({ length: gridSize + 1 }, (_, index) => {
    const raw = index / gridSize;
    const local = source
      .filter(control => Math.abs(control.raw - raw) <= window)
      .map(control => control.correction);
    const correction = local.length
      ? medianTelemetry(local)
      : interpolateControls(source, raw, 'raw', 'correction');
    return { raw, mapped: clampTelemetry(raw + correction) };
  });
  nodes[0].mapped = 0;
  nodes[gridSize].mapped = 1;

  // Smooth the GPS correction, rather than the telemetry itself. A roughly
  // 100 m support window removes repeated/jumping OpenF1 location samples but
  // still follows the gradual distance difference caused by racing lines.
  for (let pass = 0; pass < 3; pass++) {
    const correction = nodes.map(node => node.mapped - node.raw);
    for (let index = 1; index < gridSize; index++) {
      const filtered = (correction[index - 1] + 2 * correction[index]
        + correction[index + 1]) / 4;
      nodes[index].mapped = clampTelemetry(nodes[index].raw + filtered);
    }
  }

  // Limit local distance compression/expansion. GPS remains responsible for
  // the broad physical alignment, while speed-integrated distance preserves
  // the shape and spacing of acceleration and braking samples.
  for (let pass = 0; pass < 6; pass++) {
    nodes[0].mapped = 0;
    for (let index = 1; index <= gridSize; index++) {
      const rawStep = nodes[index].raw - nodes[index - 1].raw;
      nodes[index].mapped = clampTelemetry(
        nodes[index].mapped,
        nodes[index - 1].mapped + minimumSlope * rawStep,
        nodes[index - 1].mapped + maximumSlope * rawStep,
      );
    }
    nodes[gridSize].mapped = 1;
    for (let index = gridSize - 1; index >= 0; index--) {
      const rawStep = nodes[index + 1].raw - nodes[index].raw;
      nodes[index].mapped = clampTelemetry(
        nodes[index].mapped,
        nodes[index + 1].mapped - maximumSlope * rawStep,
        nodes[index + 1].mapped - minimumSlope * rawStep,
      );
    }
  }
  nodes[0].mapped = 0;
  nodes[gridSize].mapped = 1;
  return nodes;
}

function positionAlignment(reference, samples) {
  const path = referencePositionPath(reference);
  if (!path || samples.quality?.positionCoverage < 0.55 || !positionMotionConsistent(samples)) return null;
  const total = +samples[samples.length - 1].Distance || 0;
  if (!total) return null;
  const controls = [];
  let lastCoordinate = null;
  const minimumStep = path.diagonal * 0.0005;
  samples.forEach(point => {
    if (!hasTelemetryNumber(point.X) || !hasTelemetryNumber(point.Y)) return;
    if (lastCoordinate && Math.hypot(+point.X - lastCoordinate.x, +point.Y - lastCoordinate.y) < minimumStep) return;
    const raw = clampTelemetry((+point.Distance || 0) / total);
    const projected = projectPosition(path, +point.X, +point.Y, raw);
    lastCoordinate = { x: +point.X, y: +point.Y };
    if (projected && projected.error <= 0.075) {
      controls.push({ raw, mapped: projected.fraction, error: projected.error });
    }
  });
  if (controls.length < 12) return null;
  controls.sort((a, b) => a.raw - b.raw);
  const unique = controls.filter((control, index) => index === 0 || control.raw - controls[index - 1].raw > 0.0001);
  const errors = unique.map(control => control.error);
  if (unique.length < 12 || (medianTelemetry(errors) || 1) > 0.035) return null;
  const regularized = regularizedPositionControls(unique);
  if (!regularized) return null;
  return samples.map(point => interpolateControls(regularized, rawFractionAt(samples, point)));
}

function remapWithSectorAnchors(samples, fractions, lap, targetSectors) {
  const sourceSectors = sectorFractions(samples, lap);
  if (sourceSectors.length !== targetSectors.length || !sourceSectors.length) {
    return { fractions, used: false };
  }
  const controls = [{ current: 0, target: 0 }];
  sourceSectors.forEach((sourceFraction, index) => {
    const current = interpolateControls(
      samples.map((point, pointIndex) => ({ raw: rawFractionAt(samples, point), mapped: fractions[pointIndex] })),
      sourceFraction
    );
    const target = targetSectors[index];
    if (Number.isFinite(current) && Number.isFinite(target)) controls.push({ current, target });
  });
  controls.push({ current: 1, target: 1 });
  controls.sort((a, b) => a.current - b.current);
  if (controls.some((control, index) => index > 0 && control.current <= controls[index - 1].current)) {
    return { fractions, used: false };
  }
  return {
    fractions: fractions.map(fraction => interpolateControls(controls, fraction, 'current', 'target')),
    used: true,
  };
}

function alignmentCorrectionEnabled() {
  return typeof estimateAlignmentCorrection !== 'undefined' && estimateAlignmentCorrection === true;
}

// Alternative distance registration only. No cross-driver pattern matching,
// no edited channel values, and no source timestamp/position replacement.
function estimatedSectorDistance(samples, lap, targetSectors) {
  const unavailable = reason => ({ used: false, reason });
  const meta = lapMetadata(lap);
  if (meta.out_lap || meta.in_lap || meta.is_pit_out_lap) return unavailable('pit or partial lap');
  const duration = telemetryNumber(lap?.time ?? meta.time ?? samples?.lapDuration);
  const s1 = telemetryNumber(meta.s1), s2 = telemetryNumber(meta.s2);
  if (!(duration > 0 && s1 > 0 && s2 > 0 && s1 + s2 < duration)
      || targetSectors?.length !== 2 || !(targetSectors[0] > 0
        && targetSectors[1] > targetSectors[0] && targetSectors[1] < 1)) {
    return unavailable('complete sector timing unavailable');
  }
  if (!samples || samples.length < 12) return unavailable('insufficient speed samples');
  const origin = telemetryNumber(samples.timeOrigin) ?? 0;
  const points = samples.map(p => ({ t: (telemetryNumber(p.ElapsedSeconds) ?? NaN) + origin,
    v: telemetryNumber(p.Speed) ?? telemetryNumber(p.SpeedInstead) }));
  if (points.some(p => !Number.isFinite(p.t) || p.v === null || p.v < 0 || p.v > 450)) {
    return unavailable('missing or invalid speed/time');
  }
  // A small missing boundary interval uses a held endpoint, and is explicitly
  // part of the estimate. Larger missing intervals must not be invented.
  if (Math.abs(points[0].t) > .5 || Math.abs(points.at(-1).t - duration) > .5) {
    return unavailable('incomplete start/finish coverage');
  }
  const cumulative = [0];
  let maximumGap = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dt = b.t - a.t;
    if (!(dt > 0 && dt <= 1.5)) return unavailable('duplicate time or source gap over 1.5 s');
    maximumGap = Math.max(maximumGap, dt);
    // Exact integral of the piecewise-linear v(t), not a moving speed average.
    cumulative.push(cumulative[i - 1] + dt * (a.v + b.v) / 7.2);
  }
  const distanceAt = time => {
    if (time <= points[0].t) return (time - points[0].t) * points[0].v / 3.6;
    if (time >= points.at(-1).t) return cumulative.at(-1)
      + (time - points.at(-1).t) * points.at(-1).v / 3.6;
    let lo = 1, hi = points.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid].t < time) lo = mid + 1; else hi = mid; }
    const a = points[lo - 1], b = points[lo], dt = time - a.t;
    const speedHere = a.v + (b.v - a.v) * dt / (b.t - a.t);
    return cumulative[lo - 1] + dt * (a.v + speedHere) / 7.2;
  };
  const times = [0, s1, s1 + s2, duration];
  const distances = times.map(distanceAt), targets = [0, ...targetSectors, 1];
  if (distances.some((d, i) => i && !(d > distances[i - 1]))) return unavailable('stationary or invalid sector');
  const controls = distances.map((distance, i) => ({ distance, fraction: targets[i] }));
  const fractions = points.map(p => clampTelemetry(interpolateControls(controls, distanceAt(p.t), 'distance', 'fraction')));
  return { used: true, fractions, maximumGap, sectorDistances: distances.slice(1).map((d, i) => d - distances[i]),
    boundaryHold: Math.max(0, points[0].t, duration - points.at(-1).t) };
}

function setAlignedFractions(samples, fractions, method) {
  let previous = 0;
  samples.forEach((point, index) => {
    const aligned = index === samples.length - 1
      ? 1
      : Math.max(previous, clampTelemetry(fractions[index] ?? rawFractionAt(samples, point)));
    point.AlignedFraction = aligned;
    previous = aligned;
  });
  if (samples.length) samples[0].AlignedFraction = 0;
  setTelemetryMeta(samples, 'alignmentMethod', method);
  setTelemetryMeta(samples, 'deltaModel', null);
  setTelemetryMeta(samples, 'performanceTimeModel', undefined);
  setTelemetryMeta(samples, 'deltaCache', null);
}

function alignedValue(samples, fraction, field) {
  if (!samples?.length) return null;
  const target = clampTelemetry(fraction);
  if (samples.alignmentMethod === 'live-distance' &&
      (target < samples[0].AlignedFraction || target > samples.at(-1).AlignedFraction)) return null;
  if (target <= 0) return samples[0][field];
  if (target >= 1) return samples[samples.length - 1][field];
  let low = 1;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    const current = Number.isFinite(samples[middle].AlignedFraction)
      ? samples[middle].AlignedFraction
      : rawFractionAt(samples, samples[middle]);
    if (current < target) low = middle + 1;
    else high = middle;
  }
  let beforeIndex = low - 1;
  let afterIndex = low;
  if (field === 'nGear' || field === 'DRS' || field === 'Brake') {
    const before=samples[beforeIndex],after=samples[afterIndex];
    const afterFraction=Number.isFinite(after.AlignedFraction)?after.AlignedFraction:rawFractionAt(samples,after);
    if(Math.abs(target-afterFraction)<1e-9)return hasTelemetryNumber(after[field])?after[field]:null;
    if(!hasTelemetryNumber(before[field])||!hasTelemetryNumber(after[field])||after.ElapsedSeconds-before.ElapsedSeconds>1)return null;
    return before[field];
  }
  while (beforeIndex >= 0 && !hasTelemetryNumber(samples[beforeIndex][field])) beforeIndex--;
  while (afterIndex < samples.length && !hasTelemetryNumber(samples[afterIndex][field])) afterIndex++;
  if (beforeIndex < 0 && afterIndex >= samples.length) return null;
  if (beforeIndex < 0) return samples[afterIndex][field];
  if (afterIndex >= samples.length) return samples[beforeIndex][field];
  const before = samples[beforeIndex];
  const after = samples[afterIndex];
  const beforeFraction = Number.isFinite(before.AlignedFraction) ? before.AlignedFraction : rawFractionAt(samples, before);
  const afterFraction = Number.isFinite(after.AlignedFraction) ? after.AlignedFraction : rawFractionAt(samples, after);
  const ratio = clampTelemetry((target - beforeFraction) / (afterFraction - beforeFraction || 1));
  return (+before[field]) + ((+after[field]) - (+before[field])) * ratio;
}

function interpolate(samples, targetDistance, field) {
  const fraction = clampTelemetry(targetDistance / referenceDistance());
  return alignedValue(samples, fraction, field);
}

function buildTimeCalibration(samples, lap, referenceSectors) {
  const meta = lapMetadata(lap);
  const officialDuration = Number(lap?.time ?? meta.time ?? samples.lapDuration);
  const controls = [{ fraction: 0, raw: 0, official: 0 }];
  const officialSectorEnds = [];
  if (Number.isFinite(+meta.s1) && +meta.s1 > 0) officialSectorEnds.push(+meta.s1);
  if (Number.isFinite(+meta.s1) && Number.isFinite(+meta.s2) && +meta.s1 > 0 && +meta.s2 > 0) {
    officialSectorEnds.push(+meta.s1 + +meta.s2);
  }
  referenceSectors.forEach((fraction, index) => {
    const official = officialSectorEnds[index];
    const raw = alignedValue(samples, fraction, 'ElapsedSeconds');
    if (Number.isFinite(raw) && Number.isFinite(official)) controls.push({ fraction, raw, official });
  });
  const finalRaw = alignedValue(samples, 1, 'ElapsedSeconds');
  controls.push({
    fraction: 1,
    raw: Number.isFinite(finalRaw) ? finalRaw : samples.rawDuration,
    official: Number.isFinite(officialDuration) && officialDuration > 0 ? officialDuration : samples.rawDuration,
  });
  setTelemetryMeta(samples, 'timeCalibration', controls.filter((control, index) => {
    if (index === 0) return true;
    const previous = controls[index - 1];
    return control.fraction > previous.fraction && control.raw > previous.raw && control.official > previous.official;
  }));
}

// The displayed trace, hover values and timing integration all read the measured samples. (The smoothed
// "enhanced interpolation" mode and its reconstruction model were retired with their toggle in October 2026.)
function traceTelemetryValue(samples, fraction, field) {
  return alignedValue(samples, fraction, field);
}

function calibratedElapsed(samples, fraction) {
  if (!samples?.length) return null;
  const raw = alignedValue(samples, fraction, 'ElapsedSeconds');
  if (!Number.isFinite(raw)) return null;
  const controls = samples.timeCalibration;
  if (!Array.isArray(controls) || controls.length < 2) {
    const rawDuration = samples.rawDuration || samples[samples.length - 1].ElapsedSeconds;
    return rawDuration > 0 ? raw / rawDuration * (samples.lapDuration || rawDuration) : raw;
  }
  const target = clampTelemetry(fraction);
  let afterIndex = controls.findIndex(control => control.fraction >= target);
  if (afterIndex <= 0) afterIndex = 1;
  const after = controls[Math.min(afterIndex, controls.length - 1)];
  const before = controls[Math.max(0, afterIndex - 1)];
  const ratio = clampTelemetry((raw - before.raw) / (after.raw - before.raw || 1));
  return before.official + (after.official - before.official) * ratio;
}

// Build a physical time curve from the measured speed trace. Each sector is then scaled back to its official
// duration so sector and finish deltas remain exact.
function buildPerformanceTimeModel(samples) {
  if (!samples?.length) return null;
  const totalDistance = referenceDistance();
  if (!Number.isFinite(totalDistance) || totalDistance <= 0) return null;
  const resolution = Math.max(600, Math.min(1800, Math.ceil(totalDistance / 4)));
  const raw = new Array(resolution + 1).fill(0), filled = filledLines(samples, p => p.AlignedFraction);
  const speedAt = f => { for (const line of filled) if (f > line[0][0] && f < line.at(-1)[0]) { let i = 1; while (line[i][0] < f) i++; const [a, b] = [line[i - 1], line[i]]; return a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0] || 1); } return alignedValue(samples, f, 'Speed'); };
  for (let index = 1; index <= resolution; index++) {
    const beforeSpeed = speedAt((index - 1) / resolution);
    const afterSpeed = speedAt(index / resolution);
    if (!Number.isFinite(beforeSpeed) || !Number.isFinite(afterSpeed)) return null;
    const meanSpeed = Math.max(10, (beforeSpeed + afterSpeed) / 2);
    raw[index] = raw[index - 1] + (totalDistance / resolution) / (meanSpeed / 3.6);
  }

  const rawAt = fraction => {
    const index = clampTelemetry(fraction) * resolution;
    const lower = Math.floor(index);
    const upper = Math.min(resolution, Math.ceil(index));
    const ratio = index - lower;
    return raw[lower] + (raw[upper] - raw[lower]) * ratio;
  };
  const controls = (samples.timeCalibration || [])
    .map(control => ({ fraction: control.fraction, official: control.official }))
    .filter(control => Number.isFinite(control.fraction) && Number.isFinite(control.official))
    .sort((a, b) => a.fraction - b.fraction)
    .filter((control, index, array) => index === 0 || control.fraction > array[index - 1].fraction);
  if (controls.length < 2) {
    controls.splice(0, controls.length,
      { fraction: 0, official: 0 },
      { fraction: 1, official: samples.lapDuration || raw[resolution] });
  }
  // Where the speed is missing for 1.2 s or more it says little about the time, but the readings on both sides have theirs: the curve goes through them.
  if (samples.some(p => hasTelemetryNumber(p.SpeedInstead))) {
    const has = p => hasTelemetryNumber(p.Speed) && Number.isFinite(p.AlignedFraction), edges = []; let was = null;
    for (const p of samples) { if (!has(p)) continue; if (was && p.ElapsedSeconds - was.ElapsedSeconds >= 1.2) edges.push(was, p); was = p; }
    for (const p of edges) { const f = p.AlignedFraction, official = calibratedElapsed(samples, f), i = controls.findIndex(c => c.fraction > f); if (i > 0 && Number.isFinite(official) && f - controls[i - 1].fraction > 1e-4 && controls[i].fraction - f > 1e-4 && official > controls[i - 1].official && official < controls[i].official) controls.splice(i, 0, {fraction: f, official}); }
  }
  controls.forEach(control => { control.integrated = rawAt(control.fraction); });

  const values = raw.map((integrated, index) => {
    const fraction = index / resolution;
    let afterIndex = controls.findIndex(control => control.fraction >= fraction);
    if (afterIndex <= 0) afterIndex = 1;
    const after = controls[Math.min(afterIndex, controls.length - 1)];
    const before = controls[Math.max(0, afterIndex - 1)];
    const ratio = clampTelemetry((integrated - before.integrated) /
      (after.integrated - before.integrated || 1));
    return before.official + (after.official - before.official) * ratio;
  });
  return { resolution, values, controls };
}

function performanceElapsed(samples, fraction) {
  if (!samples?.length) return null;
  if (!Object.hasOwn(samples, 'performanceTimeModel') || samples.performanceTimeModel === undefined) setTelemetryMeta(samples, 'performanceTimeModel', buildPerformanceTimeModel(samples));
  const model = samples.performanceTimeModel;
  if (!model) return calibratedElapsed(samples, fraction);
  const target = clampTelemetry(fraction);
  const exact = model.controls.find(control => Math.abs(control.fraction - target) < 1e-8);
  if (exact) return exact.official;
  const index = target * model.resolution;
  const lower = Math.floor(index);
  const upper = Math.min(model.resolution, Math.ceil(index));
  const ratio = index - lower;
  return model.values[lower] + (model.values[upper] - model.values[lower]) * ratio;
}

function performanceSectionDuration(samples, start, end) {
  const startTime = performanceElapsed(samples, start);
  const endTime = performanceElapsed(samples, end);
  return Number.isFinite(startTime) && Number.isFinite(endTime) ? endTime - startTime : null;
}

function deltaAt(samples, reference, targetDistance) {
  const fraction = clampTelemetry(targetDistance / referenceDistance());
  const timeHere = calibratedElapsed(samples, fraction);
  const referenceHere = calibratedElapsed(reference, fraction);
  if (!Number.isFinite(timeHere) || !Number.isFinite(referenceHere)) return null;
  return timeHere - referenceHere;
}

function buildDeltaModel(samples, reference) {
  // As fine as the time curves it is made from, about every 4 m.
  performanceElapsed(samples, 0); performanceElapsed(reference, 0);
  const resolution = samples.performanceTimeModel?.resolution || 720;
  const raw = Array.from({ length: resolution + 1 }, (_, index) => {
    const fraction = index / resolution;
    const timeHere = performanceElapsed(samples, fraction);
    const referenceHere = performanceElapsed(reference, fraction);
    return Number.isFinite(timeHere) && Number.isFinite(referenceHere) ? timeHere - referenceHere : null;
  });
  if (!raw.every(Number.isFinite)) return null;

  // Put official start, sector and finish deltas back exactly. Integration
  // makes the curve continuous without an arbitrary low-pass filter.
  const referenceLap = loaded.find(lap => telemetryCache.get(telemetryKey(lap))?.length);
  if (!referenceLap) { updateAlignmentStatus(); return; }
  const anchors = [0, ...alignedSectorFractions(reference, referenceLap), 1].map(fraction => {
    const index = clampTelemetry(fraction) * resolution;
    const lower = Math.floor(index);
    const upper = Math.min(resolution, Math.ceil(index));
    const ratio = index - lower;
    const filteredValue = raw[lower] + (raw[upper] - raw[lower]) * ratio;
    const officialValue = deltaAt(samples, reference, referenceDistance() * fraction);
    return { fraction, correction: officialValue - filteredValue };
  });
  const corrected = raw.map((value, index) => {
    const fraction = index / resolution;
    return value + interpolateControls(anchors, fraction, 'fraction', 'correction');
  });
  return {
    resolution,
    values: corrected,
    anchors: anchors.map(anchor => ({
      fraction: anchor.fraction,
      value: deltaAt(samples, reference, referenceDistance() * anchor.fraction),
    })),
  };
}

// One delta model per lap, for the current reference; rebuilt when the reference changes.
function cachedDeltaModel(samples, reference) {
  if (!samples?.length || !reference?.length) return null;
  if (samples.deltaCache?.reference !== reference) {
    const model = buildDeltaModel(samples, reference) || null;
    if (model) model.reference = reference;
    setTelemetryMeta(samples, 'deltaCache', {reference, model});
  }
  return samples.deltaCache.model;
}

function displayDeltaAt(samples, reference, fraction) {
  if (samples === reference) return 0;
  if (!samples?.length || !reference?.length) return null;
  setTelemetryMeta(samples, 'deltaModel', cachedDeltaModel(samples, reference));
  if (!samples.deltaModel) return deltaAt(samples, reference, referenceDistance() * fraction);
  const target = clampTelemetry(fraction);
  const exactAnchor = samples.deltaModel.anchors?.find(anchor => Math.abs(anchor.fraction - target) < 1e-8);
  if (exactAnchor) return exactAnchor.value;
  const index = target * samples.deltaModel.resolution;
  const lower = Math.floor(index);
  const upper = Math.min(samples.deltaModel.resolution, Math.ceil(index));
  const ratio = index - lower;
  return samples.deltaModel.values[lower]
    + (samples.deltaModel.values[upper] - samples.deltaModel.values[lower]) * ratio;
}

// Direction change over a 36 m chord. Use the shared GPS reference, never
// throttle alone: a flat-out bend is still a corner. Units are radians/metre.
function sessionTrackCurvature(fraction, totalDistance, reference=spatialReferenceTelemetry()?.samples) {
  if(!reference?.length||!(totalDistance>0))return null;
  const arm=18/totalDistance;
  const point=offset=>({x:alignedValue(reference,clampTelemetry(fraction+offset),'X'),y:alignedValue(reference,clampTelemetry(fraction+offset),'Y')});
  const a=point(-arm),b=point(0),c=point(arm);
  if(![a.x,a.y,b.x,b.y,c.x,c.y].every(Number.isFinite))return null;
  const u={x:b.x-a.x,y:b.y-a.y},v={x:c.x-b.x,y:c.y-b.y};
  const length=Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y);
  return length>0?Math.acos(clampTelemetry((u.x*v.x+u.y*v.y)/length,-1,1))/36:null;
}

function sessionStraightEvidence(start,end,totalDistance) {
  const reference=spatialReferenceTelemetry()?.samples;
  const count=Math.max(8,Math.ceil((end-start)*totalDistance/10));
  const curvature=Array.from({length:count},(_,i)=>sessionTrackCurvature(start+(end-start)*(i+.5)/count,totalDistance,reference)).filter(Number.isFinite);
  if(curvature.length<count*.8)return false;
  // Allow small GPS noise, not sustained lateral loading. At 250 km/h,
  // 0.001 rad/m already corresponds to roughly 0.5 g lateral acceleration.
  return curvature.filter(value=>value<.001).length/curvature.length>=.85;
}

const CORNER_BRAKE_REACH_M=250,CORNER_EXIT_REACH_M=150,CORNER_LINE_MARGIN_M=10,CORNER_EXIT_CREDIT_MAX_M=500;
let adaptiveZoneMemo=null;
function adaptiveCornerZones(markers) {
  const totalDistance = referenceDistance();
  if (!totalDistance || !markers?.length) return [];
  const ordered = [...markers]
    .filter(marker => Number.isFinite(marker.fraction))
    .sort((a, b) => a.fraction - b.fraction);
  const series = loaded.map(lap => telemetryCache.get(telemetryKey(lap))).filter(samples => samples?.length);
  const memoKey=totalDistance+'|'+JSON.stringify(ordered);
  if(adaptiveZoneMemo?.key===memoKey&&adaptiveZoneMemo.series.length===series.length
    &&series.every((samples,i)=>{const old=adaptiveZoneMemo.series[i];return old.samples===samples&&old.revision===(samples.positionRevision||0)&&old.alignment===samples.alignmentInputs;}))return adaptiveZoneMemo.zones;
  const reference = spatialReferenceTelemetry()?.samples;
  const ensembleSpeed = fraction => medianTelemetry(series
    .map(samples => traceTelemetryValue(samples, fraction, 'Speed'))
    .filter(Number.isFinite));
  const geometryCurvature = fraction => sessionTrackCurvature(fraction,totalDistance,reference);
  const positioned=globalThis.APEXCornerPosition?.refineCornerPositions(reference||[],ordered,totalDistance,
    point=>traceSampleFraction(reference,point))||ordered.map(m=>({...m,apexFraction:m.fraction,apexMethod:'map-marker fallback',apexConfidence:'uncertain'}));

  const descriptors = ordered.map((marker, index) => {
    const previousGap = index ? (marker.fraction - ordered[index - 1].fraction) * totalDistance : Infinity;
    const nextGap = index < ordered.length - 1 ? (ordered[index + 1].fraction - marker.fraction) * totalDistance : Infinity;
    const complex = Math.min(previousGap, nextGap) < 185;
    const searchMetres = Math.min(complex ? 62 : 125, previousGap * .46, nextGap * .46);
    const searchHalf = Math.max(24, searchMetres) / totalDistance;
    const searchStart = Math.max(0, marker.fraction - searchHalf,
      index ? (ordered[index - 1].fraction + marker.fraction) / 2 : 0);
    const searchEnd = Math.min(1, marker.fraction + searchHalf,
      index < ordered.length - 1 ? (marker.fraction + ordered[index + 1].fraction) / 2 : 1);
    const position=positioned[index];
    const apex = position.apexFraction;
    let minimumSpeed = Infinity;
    const searchSteps = Math.max(12, Math.ceil((searchEnd - searchStart) * totalDistance / 4));
    for (let step = 0; step <= searchSteps; step++) {
      const fraction = searchStart + (searchEnd - searchStart) * step / searchSteps;
      const speed = ensembleSpeed(fraction);
      if (Number.isFinite(speed) && speed < minimumSpeed) minimumSpeed = speed;
    }

    const threshold = minimumSpeed + (minimumSpeed < 145 ? 14 : minimumSpeed < 220 ? 11 : 8);
    const stepFraction = 5 / totalDistance;
    let basinStart = apex;
    let basinEnd = apex;
    for (let fraction = apex; fraction >= searchStart; fraction -= stepFraction) {
      if (ensembleSpeed(fraction) > threshold) break;
      basinStart = fraction;
    }
    for (let fraction = apex; fraction <= searchEnd; fraction += stepFraction) {
      if (ensembleSpeed(fraction) > threshold) break;
      basinEnd = fraction;
    }
    const basinMetres = Math.max(0, (basinEnd - basinStart) * totalDistance);
    const longRadius = !complex && basinMetres >= 75;
    const type = complex ? 'CHICANE / COMPLEX' : longRadius ? 'LONG RADIUS' : minimumSpeed < 145 ? 'SLOW CORNER' : minimumSpeed > 225 ? 'HIGH SPEED' : 'MEDIUM SPEED';
    const apexHalfMetres = complex ? 26 : longRadius ? Math.min(105, Math.max(52, basinMetres * .62))
      : minimumSpeed < 145 ? 42 : minimumSpeed > 225 ? 34 : 38;
    const sectorReach = longRadius ? 220 : complex ? 175 : 190;
    return { ...marker, ...position, apex, minimumSpeed, type, apexHalfMetres, sectorReach, previousGap, nextGap };
  });

  const zones=descriptors.map((descriptor, index) => {
    const previous = descriptors[index - 1];
    const next = descriptors[index + 1];
    const leftDistance = previous ? (descriptor.apex - previous.apex) * totalDistance : Infinity;
    const rightDistance = next ? (next.apex - descriptor.apex) * totalDistance : Infinity;
    let start = Math.max(0, descriptor.apex - (previous && leftDistance <= descriptor.sectorReach + previous.sectorReach
      ? leftDistance / 2 : descriptor.sectorReach) / totalDistance);
    let end = Math.min(1, descriptor.apex + (next && rightDistance <= descriptor.sectorReach + next.sectorReach
      ? rightDistance / 2 : descriptor.sectorReach) / totalDistance);
    const midpointStart=previous?(previous.apex+descriptor.apex)/2:0;
    const midpointEnd=next?(next.apex+descriptor.apex)/2:1;
    // Locate the actual turning envelope near this official marker. A settled
    // 30 m low-curvature stretch ends the turn; brief gaps inside an S-bend do
    // not. Add only the local braking/traction transition (maximum 100 m),
    // rather than timing an arbitrary fixed 380 m around every corner.
    const curvature=geometryCurvature(descriptor.apex);
    let boundaryMethod='Marker-centred fallback';
    if(Number.isFinite(curvature)&&curvature>.001){
      const edge=direction=>{
        let last=descriptor.apex,settled=0;
        const limit=direction<0?Math.max(midpointStart,descriptor.apex-300/totalDistance):Math.min(midpointEnd,descriptor.apex+300/totalDistance);
        for(let f=descriptor.apex;direction<0?f>=limit:f<=limit;f+=direction*5/totalDistance){
          const k=geometryCurvature(f);
          if(!Number.isFinite(k))break;
          settled=k<.001?settled+5:0;
          if(k>=.001)last=f;
          if(settled>=30)break;
        }
        // The lines must contain every compared lap's own braking and its
        // return to full throttle, not the median lap's: otherwise an early
        // braker's braking is timed as straight and a late one is flattered.
        // Throttle lifts count only near the turn, because 2026 cars also
        // lift and coast for energy far down the straight.
        const brakeReach=direction<0?CORNER_BRAKE_REACH_M:100,liftReach=direction<0?100:CORNER_EXIT_REACH_M;
        let result=last;
        for(let offset=5;offset<=Math.max(brakeReach,liftReach);offset+=5){
          const f=last+direction*offset/totalDistance;
          if(f<midpointStart||f>midpointEnd)break;
          const braking=offset<=brakeReach&&series.some(s=>traceTelemetryValue(s,f,'Brake')>0);
          const lifting=offset<=liftReach&&series.some(s=>{const t=traceTelemetryValue(s,f,'Throttle');return Number.isFinite(t)&&t<95;});
          if(!braking&&!lifting)break;
          result=f;
        }
        if(result===last)return result;  // flat out: the bend's geometry is the line
        return Math.min(midpointEnd,Math.max(midpointStart,result+direction*CORNER_LINE_MARGIN_M/totalDistance));
      };
      start=Math.max(midpointStart,Math.min(edge(-1),descriptor.apex-20/totalDistance));
      end=Math.min(midpointEnd,Math.max(edge(1),descriptor.apex+20/totalDistance));
      boundaryMethod='GPS turn envelope + every compared lap\'s braking and return to full throttle';
    }
    // Shared phase line: where the compared laps release the brake (median).
    const releases=series.map(samples=>{
      let last=null;
      for(let f=start;f<=Math.min(end,descriptor.apex);f+=5/totalDistance)if(traceTelemetryValue(samples,f,'Brake')>0)last=f;
      return last;
    }).filter(Number.isFinite);
    const releaseFraction=releases.length?Math.min(Math.max(medianTelemetry(releases),start),Math.min(end,Math.max(start,descriptor.apex))):start;
    const apexStart = Math.max(start, descriptor.apex - descriptor.apexHalfMetres / totalDistance);
    const apexEnd = Math.min(end, descriptor.apex + descriptor.apexHalfMetres / totalDistance);
    return {
      ...descriptor,
      boundaryMethod,
      start,
      end,
      releaseFraction,
      apexStart,
      apexEnd,
      metres: Math.round((end - start) * totalDistance),
      apexMetres: Math.round((apexEnd - apexStart) * totalDistance),
    };
  });
  adaptiveZoneMemo={key:memoKey,series:series.map(samples=>({samples,revision:samples.positionRevision||0,alignment:samples.alignmentInputs})),zones};
  return zones;
}

function cornerSpeedMinimum(samples, zone) {
  if (!samples?.length || !zone) return null;
  const totalDistance = referenceDistance();
  // Measure the same geometry-defined turn for every lap, excluding the
  // approach/exit used for timing. Retain every native trace knot: a grid of
  // bin centres and a median of the lowest bins can miss the actual minimum.
  const start = Math.max(zone.start, zone.turnStartFraction ?? zone.apexStart);
  const end = Math.min(zone.end, zone.turnEndFraction ?? zone.apexEnd);
  if (!(end > start)) return null;
  const fractions = samples.map(p => traceSampleFraction(samples, p)).filter(f => f >= start && f < end);
  const interpolated = fractions.length < 2;
  fractions.push(start, end - Math.min(1e-9, (end-start)/1000));
  const points = fractions.map(fraction => ({fraction, speed:traceTelemetryValue(samples,fraction,'Speed')}))
    .filter(p => Number.isFinite(p.speed));
  if (points.length < 2) return null;
  const minimumPoint = points.reduce((a,b)=>b.speed<a.speed?b:a);
  return {...minimumPoint, start, end, samples:points.length, interpolated,
    atBoundary:Math.min(minimumPoint.fraction-start,end-minimumPoint.fraction)*totalDistance<5};
}

function cornerPerformance(samples, zone) {
  const minimum = cornerSpeedMinimum(samples, zone);
  if (!minimum) return null;
  const sectionTime = performanceSectionDuration(samples, zone.start, zone.end);
  return {
    minimumSpeed: minimum.speed,
    rawMinimum: minimum.speed,
    apexFraction: minimum.fraction,
    minimumAtBoundary: minimum.atBoundary,
    minimumInterpolated: minimum.interpolated,
    minimumStart: minimum.start,
    minimumEnd: minimum.end,
    sectionTime,
    method: zone.type,
    samples: minimum.samples,
  };
}


// Braking / mid-corner / exit times between the zone's shared lines, plus the
// two speed corrections used by the season cornering metric (car_physics.py):
// time saved only by arriving faster than the reference, held until the two
// speed traces meet, and the credit for exit speed carried onto the next
// straight, assumed to fade linearly over it.
function cornerPhaseBreakdown(samples, reference, zone, exitStraightMetres) {
  if (!samples?.length || !reference?.length || !zone) return null;
  const totalDistance = referenceDistance();
  const apex = Math.min(Math.max(zone.apex ?? zone.start, zone.start), zone.end);
  const release = Math.min(Math.max(zone.releaseFraction ?? zone.start, zone.start), apex);
  const phases = [[zone.start, release], [release, apex], [apex, zone.end]].map(([a, b]) => b > a ? performanceSectionDuration(samples, a, b) : 0);
  if (!phases.every(Number.isFinite) || !(totalDistance > 0)) return null;
  const speed = (s, f) => traceTelemetryValue(s, f, 'Speed') / 3.6;
  const vIn = speed(samples, zone.start), vOut = speed(samples, zone.end), refOut = speed(reference, zone.end);
  if (![vIn, vOut, refOut].every(v => Number.isFinite(v) && v > 0)) return null;
  let saving = 0, previous = null;
  const step = 5 / totalDistance, first = speed(reference, zone.start);
  for (let f = zone.start; f <= apex && Number.isFinite(first); f += step) {
    const v = speed(reference, f);
    if (!Number.isFinite(v)) break;
    if (vIn >= first ? v < first - .5 : v <= vIn) break;
    const gain = 1 / Math.max(v, 1) - 1 / vIn;
    if (previous !== null) saving += (previous + gain) / 2 * 5;
    previous = gain;
  }
  const metres = Math.min(CORNER_EXIT_CREDIT_MAX_M, Math.max(0, exitStraightMetres || 0));
  const along = Array.from({ length: 11 }, (_, i) => speed(reference, Math.min(1, zone.end + metres * i / 10 / totalDistance))).filter(Number.isFinite);
  const mean = along.length ? along.reduce((a, b) => a + b, 0) / along.length : refOut;
  const credit = .5 * (vOut - refOut) * metres / Math.max(mean, 1) ** 2;
  return { braking: phases[0] + saving, mid: phases[1], exit: phases[2] - credit, raw: phases.reduce((a, b) => a + b, 0),
    entrySaving: saving, exitCredit: credit, entryKmh: vIn * 3.6, exitKmh: vOut * 3.6 };
}



function prepareTelemetryAlignment() {
  if (!loaded.length) {
    updateAlignmentStatus();
    return;
  }
  const referenceLap = loaded[0];
  const reference = telemetryCache.get(telemetryKey(referenceLap));
  if (!reference?.length) {
    updateAlignmentStatus();
    return;
  }
  const candidates = rankSpatialCandidates(loaded
    .map(lap => ({ lap, samples: telemetryCache.get(telemetryKey(lap)) }))
    .filter(item => item.samples?.length));
  const spatial = candidates.find(item =>
    completePositionGeometry(item.samples)
      && referencePositionPath(item.samples));
  spatialReferenceChoice = { key: loaded.map(lap => telemetryKey(lap)).sort().join('|'), result: spatial || null };
  const spatialLap = spatial?.lap || referenceLap;
  const spatialReference = spatial?.samples || reference;
  const referenceSectors = sectorFractions(spatialReference, spatialLap);
  const correctionEnabled = alignmentCorrectionEnabled();

  // Corner markers are physical track locations. If the timing-reference lap
  // lacks them, borrow the projected markers from the best-positioned lap.
  if ((!Array.isArray(referenceLap.cornerMarkers) || !referenceLap.cornerMarkers.length)
      && Array.isArray(spatialLap.cornerMarkers) && spatialLap.cornerMarkers.length) {
    referenceLap.cornerMarkers = spatialLap.cornerMarkers.map(marker => ({ ...marker }));
  }

  loaded.forEach(lap => {
    const samples = telemetryCache.get(telemetryKey(lap));
    if (!samples?.length) return;
    const inputs=samples.alignmentInputs;
    const sectorIdentity=referenceSectors.join(':');
    if(inputs && inputs.reference===spatialReference && inputs.referenceLap===spatialLap
        && inputs.referenceRevision===(spatialReference.positionRevision || 0)
        && inputs.sectors===sectorIdentity && inputs.meta===lap.real
        && inputs.correctionEnabled===correctionEnabled) return;
    let fractions = samples === spatialReference
      ? samples.map(point => rawFractionAt(samples, point))
      : positionAlignment(spatialReference, samples);
    let method = samples === spatialReference
      ? (spatial ? 'position-reference' : 'reference')
      : fractions ? 'position' : 'distance';
    if (!fractions) fractions = samples.map(point => rawFractionAt(samples, point));
    // Position projection already identifies the same physical place on the
    // circuit. Sector-warping that result can move real corners by tens of
    // metres when the first source sample arrives just after the timing line.
    // Use sector warping only for the coordinate-free distance fallback.
    if (method === 'distance') {
      const sectorRemap = remapWithSectorAnchors(samples, fractions, lap, referenceSectors);
      fractions = sectorRemap.fractions;
      if (sectorRemap.used) method += '+sectors';
    }
    const correction = correctionEnabled
      ? estimatedSectorDistance(samples, lap, referenceSectors) : { used: false, reason: 'off' };
    if (correction.used) {
      correction.maximumShiftMetres = Math.max(...fractions.map((f, i) => Math.abs(f - correction.fractions[i]))) * referenceDistance();
      fractions = correction.fractions;
      method = 'speed-time+sectors-estimated';
    }
    // Keep diagnostics small; fractions live only in the shared mapping.
    const { fractions: estimatedFractions, ...diagnostics } = correction;
    setTelemetryMeta(samples, 'alignmentCorrection', diagnostics);
    setAlignedFractions(samples, fractions, method);
    setTelemetryMeta(samples, 'alignmentSectors', referenceSectors);
    buildTimeCalibration(samples, lap, referenceSectors);
    setTelemetryMeta(samples,'alignmentInputs',{reference:spatialReference,referenceLap:spatialLap,referenceRevision:spatialReference.positionRevision || 0,sectors:sectorIdentity,meta:lap.real,correctionEnabled});
  });
  updateAlignmentStatus();
}

// Corner placement, from session-charts.js and session-corners.js.
let corners = [];
const markerRowsForCurrentCircuit = rows => rows, isSepangCircuit = () => false, projectSepangCorners = () => [];
const cornerLabel = zone => zone.label ?? zone.number ?? '';
function traceSampleFraction(series, point) {
  return Number.isFinite(point?.AlignedFraction)
    ? point.AlignedFraction
    : (+point?.Distance || 0) / (+series?.[series.length - 1]?.Distance || 1);
}
function resolveCornerMarkers(samples, totalDistance, suppliedMarkers = null) {
  if (!samples?.length || !Number.isFinite(totalDistance) || totalDistance <= 0) return [];
  // Telemetry responses carry corner fractions projected against this exact
  // reference lap. Only use the session-level rows as a fallback for older
  // responses, where a client-side X/Y projection remains useful.
  const markerRows = markerRowsForCurrentCircuit(Array.isArray(suppliedMarkers) && suppliedMarkers.length
    ? suppliedMarkers
    : corners);
  if (markerRows.length && isSepangCircuit() && markerRows.every(row => row.source === 'official_map_estimate')) {
    return projectSepangCorners(samples);
  }
  const positionSamples = samples.filter(point => point.X != null && point.Y != null && Number.isFinite(+point.X) && Number.isFinite(+point.Y));
  const xs = positionSamples.map(point => +point.X);
  const ys = positionSamples.map(point => +point.Y);
  const diagonal = positionSamples.length > 1
    ? Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    : 0;

  // A circuit can pass close to itself (Baku T20 is beside T5/T6).
  // Project in turn order so a later corner cannot snap to an earlier pass.
  let previousFraction = 0;
  const orderedRows = [...markerRows].sort((a, b) =>
    Number(a.number) - Number(b.number) || String(a.letter || '').localeCompare(String(b.letter || '')));
  const resolved = orderedRows.map(corner => {
    const suppliedFraction = corner.fraction;
    let fraction = suppliedFraction == null || suppliedFraction === ''
      ? NaN
      : Number(suppliedFraction);
    let source = corner.source || 'distance';
    if (!Number.isFinite(fraction)) {
      const distance = corner.distance == null || corner.distance === ''
        ? NaN
        : Number(corner.distance);
      fraction = Number.isFinite(distance) ? distance / totalDistance : NaN;
    }

    // CircuitInfo's Distance is only present when FastF1 could load a car
    // stream. Otherwise project the official corner X/Y onto this actual lap.
    if (!Number.isFinite(fraction) || fraction <= previousFraction + .001 || fraction > 1.02) {
      const x = Number(corner.x), y = Number(corner.y);
      let nearest = null;
      let nearestDistance = Infinity;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        positionSamples.forEach(point => {
          if ((+point.Distance || 0) / totalDistance <= previousFraction + .001) return;
          const distance = Math.hypot(+point.X - x, +point.Y - y);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = point;
          }
        });
      }
      // Reject mismatched coordinate systems rather than putting labels on
      // arbitrary parts of the graph.
      if (nearest && diagonal > 0 && nearestDistance / diagonal <= 0.12) {
        fraction = (+nearest.Distance || 0) / totalDistance;
        source = 'position';
      } else {
        fraction = NaN;
      }
    }

    if (Number.isFinite(fraction) && fraction > previousFraction) previousFraction = fraction;
    const rawFraction = fraction;
    // Corner fractions arrive in the source lap's distance coordinates; the
    // charts and map use the registered comparison grid after alignment.
    if (Number.isFinite(samples[0]?.AlignedFraction) && Number.isFinite(fraction)) {
      const target = fraction * (+samples[samples.length - 1]?.Distance || totalDistance);
      const afterIndex = samples.findIndex(p => +p.Distance >= target);
      if (afterIndex >= 0) {
        const before = samples[Math.max(0,afterIndex-1)], after = samples[afterIndex];
        if (Number.isFinite(before.AlignedFraction) && Number.isFinite(after.AlignedFraction)) {
          const ratio = Math.max(0,Math.min(1,(target-before.Distance)/(after.Distance-before.Distance||1)));
          fraction = before.AlignedFraction + (after.AlignedFraction-before.AlignedFraction)*ratio;
        }
      }
    }
    return {
      ...corner,
      key: `${corner.number}:${corner.letter || ''}`,
      fraction,
      rawFraction,
      source,
    };
  }).filter(marker => Number.isFinite(marker.fraction) && marker.fraction > 0 && marker.fraction <= 1);

  // MultiViewer occasionally has duplicate labels. Keep only one marker per
  // turn, sorted into lap order so every chart shares the same geometry.
  return [...new Map(resolved.map(marker => [marker.key, marker])).values()]
    .sort((a, b) => a.fraction - b.fraction);
}
function sessionPerformanceZones(zones, totalDistance) {
  if (!zones.length) return [];
  const corners = zones.map(zone => ({...zone,kind:'corner'}));
  // Short links are transitions belonging to the adjacent corner complex,
  // not selectable 5 m "straights". Split at a common boundary, count once.
  for(let index=1;index<corners.length;index++){
    const gap=(corners[index].start-corners[index-1].end)*totalDistance;
    if(gap>=0&&gap<100){
      const boundary=gap<1e-6?corners[index-1].end:(corners[index].start+corners[index-1].end)/2;
      corners[index-1].end=boundary;corners[index].start=boundary;
    }
  }
  if(corners[0].start*totalDistance<100)corners[0].start=0;
  if((1-corners.at(-1).end)*totalDistance<100)corners.at(-1).end=1;
  corners.forEach(zone=>zone.metres=Math.round((zone.end-zone.start)*totalDistance));
  for(let index=1;index<corners.length;index++){
    // Canonicalise numerical dust at an already shared boundary. Otherwise
    // a 10^-16-lap "straight" has zero elapsed time and blocks comparisons.
    if(Math.abs(corners[index].start-corners[index-1].end)<1e-9)corners[index].start=corners[index-1].end;
  }
  // Keep stable indices even where two corner windows already meet. Empty
  // links are not offered as selectable zones or counted as measurements.
  const straights = Array.from({length:zones.length+1},(_,index)=>{
    const before=corners[index-1],after=corners[index];
    const start=before?.end??0,end=Math.max(start,after?.start??1);
    const straight=(end-start)*totalDistance>=100&&typeof sessionStraightEvidence==='function'&&sessionStraightEvidence(start,end,totalDistance);
    const prefix=straight?'Straight':'Link';
    const label=before&&after?`${prefix} ${cornerLabel(before)}–${cornerLabel(after)}`
      :before?`${prefix} after ${cornerLabel(before)}`:`${prefix} before ${cornerLabel(after)}`;
    return {kind:straight?'straight':'transition',type:straight?'LOW-CURVATURE STRAIGHT':'TRANSITION / UNVERIFIED GEOMETRY',label,start,end,
      between:[index-1,index],metres:Math.round((end-start)*totalDistance)};
  });
  return [...corners,...straights];
}
