// Car performance: number formatting, small statistics and HTML escaping.
// No page state: safe to import anywhere. Statistics come from chart-kit.js, shared with the classic-script views.
import './chart-kit.js';
const kit = globalThis.ApexChartKit;
export const $ = id => document.getElementById(id);
export const escape = kit.escapeHtml;
export const finite = value => typeof value === 'number' && Number.isFinite(value);
export const avg = kit.mean;
export const median = kit.median;
export const percentile = kit.percentile;
export const quantileSorted = kit.quantileSorted;
export const niceTicks = kit.niceTicks;
export const lapClock = kit.lapClock;
export const stepDecimals = kit.stepDecimals;
export const summarize = (values, mode) => mode==='median' ? median(values) : mode==='p75' ? percentile(values,.75) : avg(values);
export const wilsonInterval = kit.wilsonInterval;
export const medianInterval = kit.medianInterval;
export const seededRandom = kit.seededRandom;
export const fmt = (n, digits=3, suffix='') => finite(n) ? `${n.toFixed(digits)}${suffix}` : '—';
export const exactSeconds = n => finite(n) ? `${n} s` : '—';
// Team colours are drawn as formula1.com shows them (team-colours.js); without that script (tests, prerender) the data's colour is used.
export const color = value => /^#[a-f\d]{6}$/i.test(value || '') ? (globalThis.apexTeamColour?.(value) ?? value) : '#888888';
export const signed = (n, digits=3, suffix='%') => kit.signed(n, digits, suffix);
export const parseUtc = kit.parseUtc;

// A season score gives each field member equal weight, including self at zero.
// Every pair needs direct
// support on enough of the selected weekends. Event centering cancels out.
export function matchedRivalScores(series, minimum, estimate = median) {
  if (series.length < 3) return null;
  const contrasts = series.map(() => []);
  let minimumOverlap = Infinity, maximumOverlap = 0;
  for (const [i, own] of series.entries()) {
    for (let j=i+1; j<series.length; j++) {
      const other = series[j];
      const gaps = [], events = [];
      for (const [event, value] of own) if (other.has(event)) {
        events.push(event);
        gaps.push(value-other.get(event));
      }
      if (gaps.length < minimum) return null;
      minimumOverlap = Math.min(minimumOverlap, gaps.length);
      maximumOverlap = Math.max(maximumOverlap, gaps.length);
      const gap = estimate(gaps, events);
      contrasts[i].push(gap);
      contrasts[j].push(-gap);
    }
  }
  return {values: contrasts.map(gaps=>gaps.reduce((total,gap)=>total+gap,0)/series.length),
    overlap: [minimumOverlap,maximumOverlap]};
}

/** Compare the entrants with measurements on one shared set of GPs. Each draw resamples
 *  that set together and compares every entrant with the leader in that draw. */
export function sharedPace(entries, mode, draws = 600) {
  const measured = entries.map(entry => new Map(entry.filter(row => finite(row.value)&&row.value>-100).map(row => [row.event, row])));
  // An entrant measured in fewer than half of the GPs anyone was measured in stays unranked: it would otherwise shrink the
  // shared set for everyone (one missing team at nine of ten GPs would leave a single race to compare).
  // All teams get the same weight per GP, including in bootstrap draws.
  const weights = new Map(entries.flat().filter(r=>finite(r.weight)&&r.weight>0).map(r=>[r.event,r.weight]));
  const centre = (values,events) => {
    if (!weights.size) return summarize(values,mode);
    const pairs=values.map((v,i)=>[v,weights.get(events[i])??1]);
    const total=pairs.reduce((sum,[,w])=>sum+w,0);
    if(mode==='mean')return pairs.reduce((sum,[v,w])=>sum+v*w,0)/total;
    pairs.sort((a,b)=>a[0]-b[0]);
    let cumulative=0;
    for(const [i,[v,w]] of pairs.entries()){
      cumulative+=w;
      if(Math.abs(cumulative-total/2)<1e-10)return (v+pairs[i+1][0])/2;
      if(cumulative>total/2)return v;
    }
    return pairs.at(-1)[0];
  };
  const seen = new Set(measured.flatMap(series => [...series.keys()])).size;
  const eligible = measured.map((series, index) => ({series, index})).filter(row => row.series.size && row.series.size >= seen / 2);
  const shared = [...(eligible[0]?.series.keys() || [])].filter(event => eligible.every(row => row.series.has(event)));
  const result = entries.map((_, i) => ({value: null, range: null, count: 0, provisional: 0, own: measured[i].size, seen}));
  const minimum = Math.ceil(seen/2);
  if (seen>=4 && shared.length<minimum) {
    // Logs make relative lap-time ratios symmetric when a pair is reversed.
    const ratios = eligible.map(({series}) => new Map([...series].map(([gp,row])=>[gp,Math.log1p(row.value/100)])));
    const estimateFn = centre;
    const matched = matchedRivalScores(ratios,minimum,estimateFn);
    if (!matched) return result;
    const best = Math.min(...matched.values);
    const seenEvents = [...new Set(eligible.flatMap(({series}) => [...series.keys()]))];
    const bootMin = Math.max(2, Math.floor(minimum / 2));
    const samples = eligible.map(() => []);
    const random = seededRandom(0x9e3779b9 ^ seenEvents.length);
    if (seenEvents.length >= 4) {
      const drawsCount = Math.min(draws, 300);
      for (let d = 0; d < drawsCount; d++) {
        const picked = seenEvents.map(() => seenEvents[Math.floor(random() * seenEvents.length)]);
        const contrasts = ratios.map(() => []);
        let ok = true;
        for (let i = 0; i < ratios.length && ok; i++) {
          for (let j = i + 1; j < ratios.length && ok; j++) {
            const events=picked.filter(gp=>ratios[i].has(gp)&&ratios[j].has(gp));
            const gaps=events.map(gp=>ratios[i].get(gp)-ratios[j].get(gp));
            if (gaps.length < bootMin) ok = false;
            else { const g = estimateFn(gaps,events); contrasts[i].push(g); contrasts[j].push(-g); }
          }
        }
        if (!ok) continue;
        const raw = contrasts.map(gs => gs.reduce((s, x) => s + x, 0) / ratios.length);
        const b = Math.min(...raw);
        raw.forEach((v, i) => samples[i].push(Math.expm1(v - b) * 100));
      }
    }
    eligible.forEach(({index,series},i)=>{
      const used=[...series].filter(([gp])=>eligible.some(rival=>rival.index!==index&&rival.series.has(gp)));
      result[index]={...result[index],value:Math.expm1(matched.values[i]-best)*100,
        // Same 90% GP-resample range as the shared-weekend case below, so the chart draws it (it read `range`).
        range:samples[i].length>=30?[percentile(samples[i],.05),percentile(samples[i],.95)]:null,
        count:used.length,provisional:used.filter(([,row])=>row.provisional).length,rivalOverlap:matched.overlap};
    });
    return result;
  }
  if (!shared.length || eligible.length < 2) return result;
  const rows = eligible.map(({series}) => shared.map(event => series.get(event)));
  const score = indices => {
    const centres = rows.map(series => centre(indices.map(index => series[index].value),indices.map(index=>shared[index])));
    const best = Math.min(...centres);
    return centres.map(value => ((value - best) / (100 + best)) * 100);
  };
  const values = score(shared.map((_, i) => i));
  const samples = rows.map(() => []);
  const random = seededRandom(0x2545f491 ^ shared.length);
  if (shared.length >= 4) {
    for (let draw = 0; draw < draws; draw++) {
      const indices = shared.map(() => Math.floor(random() * shared.length));
      score(indices).forEach((gap, i) => samples[i].push(gap));
    }
  }
  eligible.forEach(({index}, i) => {
    result[index] = {...result[index], value: values[i], range: samples[i].length ? [percentile(samples[i], .05), percentile(samples[i], .95)] : null,
      count: shared.length, provisional: rows[i].filter(row => row.provisional).length};
  });
  return result;
}
