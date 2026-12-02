import {appSource} from './app-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import '../chart-kit.js';

const near = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
function series(speeds, controls = {}) {
  return speeds.map((Speed, i) => ({ Speed, ElapsedSeconds: i * .24,
    AlignedFraction: i / (speeds.length - 1), Distance: i * 20,
    Throttle: 100, Brake: 0, nGear: 7, RPM: null, ...controls }));
}

function appHarness() {
  const elements = new Map();
  const textCalls = [];
  const ctx = new Proxy({}, { get: (_, key) => key === 'measureText' ? text => ({ width: text.length * 6 })
    : key === 'fillText' ? text => textCalls.push(text)
    : key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : (...args) => {
      if (['moveTo', 'lineTo', 'arc', 'fillRect', 'strokeRect', 'bezierCurveTo'].includes(key)) {
        assert.ok(args.every(v => typeof v !== 'number' || Number.isFinite(v)), `${key}: invalid canvas coordinates`);
      }
    }, set: () => true });
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, { style: {}, dataset: {}, textContent: '', innerHTML: '',
      checked: false, value: selector === '#year' ? '2026' : '', width: 1000, height: 320,
      attributes: {}, setAttribute(k, v) { this.attributes[k] = v; }, getBoundingClientRect: () => ({ width: 1000, height: 320 }),
      getContext: () => ctx, classList: { add() {}, remove() {}, toggle() {} } });
    return elements.get(selector);
  }
  const sandbox = { console, DOMException, URL, URLSearchParams, setTimeout, clearTimeout,
    window: { devicePixelRatio: 1 }, document: { querySelector: element, getElementById: id => element('#' + id),
      createElement: () => ({width:0,height:0,getContext:()=>ctx}),
      addEventListener() {}, querySelectorAll: () => [], documentElement: { dataset: { theme: 'dark' } } } };
  vm.createContext(sandbox);
  vm.runInContext(appSource(), sandbox);
  vm.runInContext(readFileSync(new URL('../alignment.js', import.meta.url), 'utf8'), sandbox);
  // The map is available alongside the traces without changing panes.
  return { sandbox, elements, element, textCalls, run: code => vm.runInContext(code, sandbox) };
}

test('source-gap evidence is display-only, excludes measured endpoints and follows remapping',()=>{
  const h=appHarness();
  h.run(`var packetSeries=Array.from({length:20},(_,i)=>({ElapsedSeconds:i*.24,Distance:i*50,Speed:200+i}));
    packetSeries.slice(10).forEach(p=>p.ElapsedSeconds+=.721);
    var originalPackets=JSON.stringify(packetSeries);var ranges=telemetrySourceGapRanges(packetSeries);`);
  const gaps=h.run('ranges');assert.equal(gaps.length,1);near(gaps[0].interval,.961);
  h.sandbox.mid=(gaps[0].start+gaps[0].end)/2;
  assert.equal(h.run('telemetrySourceGapAt(packetSeries,mid).interval'),gaps[0].interval);
  assert.equal(h.run('telemetrySourceGapAt(packetSeries,ranges[0].start)'),null);
  assert.equal(h.run('telemetrySourceGapAt(packetSeries,ranges[0].end)'),null);
  assert.equal(h.run('JSON.stringify(packetSeries)'),h.run('originalPackets'));
  assert.equal(h.run('telemetrySourceGapRanges(packetSeries)===ranges'),true);
  h.run(`packetSeries.forEach((p,i)=>p.AlignedFraction=(i/19)**1.1);packetSeries.alignmentInputs={};`);
  assert.notEqual(h.run('telemetrySourceGapRanges(packetSeries)[0].start'),gaps[0].start);
});

test('delta gap indication includes a hidden reference but never changes the zero baseline',()=>{
  const h=appHarness();
  h.run(`var ref=Array.from({length:20},(_,i)=>({ElapsedSeconds:i*.24+(i>=10?.721:0),Distance:i*50,Speed:200}));
    var other=Array.from({length:20},(_,i)=>({ElapsedSeconds:i*.24,Distance:i*50,Speed:200}));`);
  assert.equal(h.run("telemetryTraceGapRanges(other,ref,'Timing delta',1).length"),1);
  assert.equal(h.run("telemetryTraceGapRanges(other,ref,'Speed trace',1).length"),0);
  assert.equal(h.run("telemetryTraceGapRanges(ref,ref,'Timing delta',0).length"),0);
  assert.equal(h.run("telemetryTraceGapRanges(ref,ref,'Brake application',0).length"),0);
});

test('COTA source-gap markings preserve all telemetry and delta values',()=>{
  const h=appHarness();
  h.sandbox.fixture=JSON.parse(gunzipSync(readFileSync('scripts/cota-fp2-evidence.json.gz')));
  h.run(`loaded=fixture.map(e=>e.lap);fixture.forEach(e=>telemetryCache.set(telemetryKey(e.lap),normalizeTelemetry(e.payload.samples,e.lap,e.payload.source)));prepareTelemetryAlignment();
    var ant=telemetryCache.get('ANT:8'),ver=telemetryCache.get('VER:9');
    var beforeDelta=Array.from({length:1001},(_,i)=>displayDeltaAt(ver,ant,i/1000));
    var beforeSamples=JSON.stringify([ant,ver]);var antGaps=telemetrySourceGapRanges(ant);var verGaps=telemetrySourceGapRanges(ver);`);
  const gap=h.run('antGaps.find(g=>Math.abs(g.from-60.052)<.001)');
  assert.ok(gap);near(gap.interval,.961);near(gap.to,61.013);
  assert.equal(h.run('JSON.stringify([ant,ver])===beforeSamples'),true);
  assert.equal(h.run('Array.from({length:1001},(_,i)=>displayDeltaAt(ver,ant,i/1000)).every((v,i)=>v===beforeDelta[i])'),true);
  near(h.run('displayDeltaAt(ver,ant,1)'),.147);
});

test('alignment estimate integrates native time-linear speed, including irregular cadence and clock origin',()=>{
  const h=appHarness();
  h.run(`var lap={time:12,real:{s1:4,s2:4,s3:4}};
    var data=Array.from({length:49},(_,i)=>({ElapsedSeconds:i*.25,Speed:144+3.6*i*.25,Distance:i*10}));
    var before=JSON.stringify(data);var estimate=estimatedSectorDistance(data,lap,[.3,.65]);`);
  assert.equal(h.run('estimate.used'),true);
  // v(t)=40+t m/s, exact integral 40t+t²/2. Sector lengths 168,184,200m.
  assert.deepEqual(Array.from(h.run('estimate.sectorDistances')), [168,184,200]);
  near(h.run('estimate.fractions[16]'),.3);near(h.run('estimate.fractions[32]'),.65);
  near(h.run('estimate.fractions[8]'),82/168*.3);
  assert.equal(h.run('JSON.stringify(data)===before'),true);
  h.run(`data.forEach(p=>p.ElapsedSeconds-=.25);setTelemetryMeta(data,'timeOrigin',.25);
    var offsetEstimate=estimatedSectorDistance(data,lap,[.3,.65]);`);
  assert.deepEqual(Array.from(h.run('offsetEstimate.fractions')),Array.from(h.run('estimate.fractions')));
});

test('alignment estimate rejects unsupported laps instead of forcing corrections',()=>{
  const h=appHarness();
  h.run(`var lap={time:12,real:{s1:4,s2:4,s3:4}};
    var make=()=>Array.from({length:49},(_,i)=>({ElapsedSeconds:i*.25,Speed:180,Distance:i*12.5}));
    var cases=[{lap:{...lap,real:{...lap.real,out_lap:true}}},
      {lap:{...lap,real:{...lap.real,in_lap:true}}},
      {lap:{time:12,real:{s1:4}}}, {lap:{time:12,real:{s1:6,s2:6}}},
      {edit:s=>s[20].Speed=null},{edit:s=>s[20].ElapsedSeconds=s[19].ElapsedSeconds},
      {edit:s=>s.splice(15,7)},{edit:s=>s.splice(0,4)},
      {edit:s=>s.forEach(p=>p.Speed=0)},{edit:s=>s[20].Speed=900}];`);
  assert.equal(h.run('cases.every(c=>{const s=make();c.edit?.(s);return !estimatedSectorDistance(s,c.lap||lap,[.3,.65]).used})'),true);
  assert.equal(h.run('estimatedSectorDistance(make(),lap,[]).used'),false);
  assert.equal(h.run('estimatedSectorDistance(make(),lap,[.7,.3]).used'),false);
});

test('COTA estimate is opt-in, native channels remain immutable, OFF restores the exact original mapping/delta', async()=>{
  const h=appHarness();
  h.sandbox.fixture=JSON.parse(gunzipSync(readFileSync('scripts/cota-fp2-evidence.json.gz')));
  h.run(`loaded=fixture.map(e=>e.lap);fixture.forEach(e=>telemetryCache.set(telemetryKey(e.lap),normalizeTelemetry(e.payload.samples,e.lap,e.payload.source)));
    prepareTelemetryAlignment();var ant=telemetryCache.get('ANT:8'),ver=telemetryCache.get('VER:9');
    var capture=()=>({fractions:[ant,ver].map(s=>s.map(p=>p.AlignedFraction)),delta:Array.from({length:1001},(_,i)=>displayDeltaAt(ver,ant,i/1000))});
    var baseline=capture();var native=JSON.stringify([ant,ver].map(s=>s.map(({AlignedFraction,...p})=>p)));`);
  assert.equal(h.run('alignmentCorrectionEnabled()'),false);
  // Golden from the untouched pre-checkbox production algorithm, not a
  // comparison of two executions of the modified implementation.
  const digest=createHash('sha256').update(JSON.stringify(h.run('baseline'))).digest('hex');
  assert.equal(digest,'bddf9efc7614133527d4281332c705f8d57bc2f12728e9cf7617ad98e3155cd9');
  h.run("mapView='comparison';paintReadyTelemetry();var originalGeometry=dominanceMapGeometryCache;var originalMap=JSON.stringify(originalGeometry.canvasGeometry)");
  h.run('estimateAlignmentCorrection=true;prepareTelemetryAlignment()');
  assert.equal(h.run("[ant,ver].every(s=>s.alignmentMethod==='speed-time+sectors-estimated')"),true);
  assert.equal(h.run('JSON.stringify([ant,ver].map(s=>s.map(({AlignedFraction,...p})=>p)))===native'),true);
  assert.equal(h.run('JSON.stringify(capture().fractions)!==JSON.stringify(baseline.fractions)'),true);
  assert.equal(h.run('[ant,ver].every(s=>s.every((p,i)=>Number.isFinite(p.AlignedFraction)&&(!i||p.AlignedFraction>=s[i-1].AlignedFraction)))'),true);
  const gaps=Array.from(h.run('[0,...ant.alignmentSectors,1].map(f=>displayDeltaAt(ver,ant,f))'));
  [0,-.141,.330,.147].forEach((v,i)=>near(gaps[i],v));
  // The whole UI uses the same mapping, not a separate smoothed delta plot.
  await h.run('paintReadyTelemetry()');
  assert.equal(h.element('#alignmentCorrectionNotice').hidden,true,'no note when every lap was corrected');
  assert.equal(h.run('dominanceMapGeometryCache===originalGeometry'),false,'map must not retain the old distance registration');
  h.run('loaded.reverse();prepareTelemetryAlignment()');
  const reversed=Array.from(h.run('[0,...ver.alignmentSectors,1].map(f=>displayDeltaAt(ant,ver,f))'));
  [0,.141,-.330,-.147].forEach((v,i)=>near(reversed[i],v));
  h.run('loaded.reverse();prepareTelemetryAlignment()');
  h.run('estimateAlignmentCorrection=false;prepareTelemetryAlignment()');
  assert.equal(h.run('JSON.stringify(capture())===JSON.stringify(baseline)'),true);
  h.run('paintReadyTelemetry()');
  assert.equal(h.run('JSON.stringify(dominanceMapGeometryCache.canvasGeometry)===originalMap'),true);
  assert.equal(h.element('#alignmentCorrectionNotice').hidden,true);
  // Repeated switches must not accumulate warping or stale interpolators.
  h.run('for(let i=0;i<3;i++){estimateAlignmentCorrection=true;prepareTelemetryAlignment();estimateAlignmentCorrection=false;prepareTelemetryAlignment()}');
  assert.equal(h.run('JSON.stringify(capture())===JSON.stringify(baseline)'),true);
});

test('estimated mapping never matches another driver’s braking pattern; failures retain original mapping',()=>{
  const h=appHarness();
  h.run(`var lap={time:12,real:{s1:4,s2:4,s3:4}};
    var a=Array.from({length:49},(_,i)=>({ElapsedSeconds:i*.25,Speed:i>=20&&i<=24?90:240,Distance:i*12.5}));
    var b=a.map((p,i)=>({...p,Speed:i>=24&&i<=28?90:240}));
    var ea=estimatedSectorDistance(a,lap,[.3,.65]),eb=estimatedSectorDistance(b,lap,[.3,.65]);`);
  assert.ok(h.run('Math.abs(ea.fractions[22]-eb.fractions[26])')>.02,'different braking locations must remain different');
  h.sandbox.fixture=JSON.parse(gunzipSync(readFileSync('scripts/cota-fp2-evidence.json.gz')));
  h.run(`loaded=fixture.map(e=>e.lap);fixture.forEach(e=>telemetryCache.set(telemetryKey(e.lap),normalizeTelemetry(e.payload.samples,e.lap,e.payload.source)));
    loaded[1].real={...loaded[1].real,in_lap:true};prepareTelemetryAlignment();var ver=telemetryCache.get('VER:9');
    var original=ver.map(p=>p.AlignedFraction);estimateAlignmentCorrection=true;prepareTelemetryAlignment();`);
  assert.equal(h.run('ver.alignmentCorrection.used'),false);
  assert.deepEqual(Array.from(h.run('ver.map(p=>p.AlignedFraction)')),Array.from(h.run('original')));
  assert.match(h.element('#alignmentCorrectionNotice').textContent,/Original distance kept: VER L9 \(pit or partial lap\)/);
});

test('session straight classification needs GPS evidence and rejects flat-out bends',()=>{
  const h=appHarness();
  h.run(`spatialReferenceTelemetry=()=>({samples:[{},{}]});
    alignedValue=(s,f,key)=>key==='X'?f*5000:0;`);
  assert.equal(h.run('sessionStraightEvidence(.2,.4,5000)'),true);
  h.run(`alignedValue=(s,f,key)=>key==='X'?200*Math.cos(f*5000/200):200*Math.sin(f*5000/200)`);
  assert.equal(h.run('sessionStraightEvidence(.2,.4,5000)'),false);
  h.run('alignedValue=()=>null');
  assert.equal(h.run('sessionStraightEvidence(.2,.4,5000)'),false);
});

test('corner lines cover every compared lap’s braking, and the phase split adds up',()=>{
  const h=appHarness();
  h.run(`loaded=[{code:'A',lap:1},{code:'B',lap:1}];referenceDistance=()=>5000;
    const lap=()=>Array.from({length:1001},(_,i)=>({Distance:i*5,Speed:250,Throttle:100,Brake:0,X:i*5,Y:0}));
    telemetryCache.set('A:1',lap());telemetryCache.set('B:1',lap());
    spatialReferenceTelemetry=()=>({samples:telemetryCache.get('A:1')});
    // B brakes from 880 m, A only from 960 m: the early braker sets the line.
    traceTelemetryValue=(s,f,key)=>{const d=f*5000,early=s===telemetryCache.get('B:1');
      if(key==='Brake')return d>=(early?880:960)&&d<1040?1:0;
      if(key==='Throttle')return d>=(early?880:960)&&d<1150?20:100;
      return 250;};
    alignedValue=(s,f,key)=>{const d=f*5000,a=1000,r=100,e=a+r*Math.PI/2;
      if(d<a)return key==='X'?d:0;
      if(d<=e)return key==='X'?a+r*Math.sin((d-a)/r):r*(1-Math.cos((d-a)/r));
      return key==='X'?a+r:r+d-e;};
    performanceSectionDuration=(s,a,b)=>(b-a)*5000/(250/3.6);`);
  const zone=h.run("adaptiveCornerZones([{number:'1',fraction:.215}])[0]");
  assert.ok(zone.start*5000<=872,`start line ${zone.start*5000} m must be before B's braking at 880 m`);
  assert.ok(zone.releaseFraction>zone.start&&zone.releaseFraction<=zone.apex);
  const split=h.run("cornerPhaseBreakdown(telemetryCache.get('B:1'),telemetryCache.get('A:1'),adaptiveCornerZones([{number:'1',fraction:.215}])[0],400)");
  assert.equal(split.entrySaving,0);assert.equal(split.exitCredit,0);
  assert.ok(Math.abs(split.braking+split.mid+split.exit-split.raw)<1e-12);
});

test('flat-out turning envelope uses the bend rather than a fixed-distance window',()=>{
  const h=appHarness();
  h.run(`loaded=[{code:'A',lap:1}];referenceDistance=()=>5000;
    telemetryCache.set('A:1',Array.from({length:1001},(_,i)=>({Distance:i*5,Speed:250,Throttle:100,Brake:0,X:i*5,Y:0})));
    spatialReferenceTelemetry=()=>({samples:telemetryCache.get('A:1')});
    traceTelemetryValue=(s,f,key)=>key==='Speed'?250:key==='Throttle'?100:0;
    alignedValue=(s,f,key)=>{const d=f*5000,a=1000,r=100,e=a+r*Math.PI/2;
      if(d<a)return key==='X'?d:0;
      if(d<=e)return key==='X'?a+r*Math.sin((d-a)/r):r*(1-Math.cos((d-a)/r));
      return key==='X'?a+r:r+d-e;};`);
  const zone=h.run("adaptiveCornerZones([{number:'1',fraction:.215}])[0]");
  assert.match(zone.boundaryMethod,/GPS turn envelope/);
  assert.ok(zone.metres>=120&&zone.metres<=200,`turn envelope is ${zone.metres} m`);
  assert.ok(zone.start*5000>=990&&zone.start*5000<=1020);
  assert.ok(zone.end*5000>=1140&&zone.end*5000<=1180);
  h.sandbox.firstZone=zone;
  assert.equal(h.run("adaptiveCornerZones([{number:'1',fraction:.215}])[0]===firstZone"),true,'unchanged selection uses cached geometry');
  h.run("telemetryCache.get('A:1').positionRevision=1");
  assert.equal(h.run("adaptiveCornerZones([{number:'1',fraction:.215}])[0]===firstZone"),false,'late GPS invalidates corner boundaries');
});

test('whole chart stack and map render; a redraw preserves official delta anchors and the measured trace', async () => {
  const h = appHarness();
  h.run("mapView = 'comparison'");
  h.sandbox.fixture = series(Array.from({ length: 80 }, (_, i) => 210 + 50 * Math.sin(i / 15)));
  h.sandbox.fixture.forEach((p, i) => { p.X = Math.cos(i / 79 * Math.PI * 2) * 1000; p.Y = Math.sin(i / 79 * Math.PI * 2) * 1000; });
  h.run(`loaded = [{code:'NOR',lap:1,time:19,real:{time:19,s1:6,s2:6,s3:7}},
    {code:'VER',lap:2,time:19.5,real:{time:19.5,s1:6.1,s2:6.2,s3:7.2}}];
    drivers = [['NOR',1,'Norris','#ff8000'],['VER',3,'Verstappen','#4781d7']];
    for (const lap of loaded) telemetryCache.set(telemetryKey(lap), normalizeTelemetry(fixture.map(p=>({...p})),lap,'test'));
    prepareTelemetryAlignment();`);
  await h.run('drawAll()');
  assert.match(h.element('#dominanceTitle').innerHTML, /Mini-sector dominance/);
  assert.equal(h.element('#dominanceEmpty').style.display, 'none');
  const values = h.run(`(() => { const s=telemetryCache.get('VER:2'),r=telemetryCache.get('NOR:1');
    return [0,...alignedSectorFractions(r,loaded[0]),1].map(x=>[x,displayDeltaAt(s,r,x)]); })()`);
  const axis = { ...h.element('[data-chart="Timing delta"]').attributes };
  await h.run('drawAll()');
  for (const [x, expected] of values) near(h.run(`displayDeltaAt(telemetryCache.get('VER:2'),telemetryCache.get('NOR:1'),${x})`), expected);
  near(h.run("displayDeltaAt(telemetryCache.get('VER:2'),telemetryCache.get('NOR:1'),1)"), .5);
  assert.equal(h.element('[data-chart="Timing delta"]').attributes['data-axis-min'], axis['data-axis-min']);
  assert.equal(h.element('[data-chart="Timing delta"]').attributes['data-axis-max'], axis['data-axis-max']);
  h.run('hoverFraction = .41327');
  h.run('drawRealChart("Speed trace")');
  // The drawn speed trace passes through the hover value (both are the measured samples).
  near(h.run(`renderedTraceValue(measuredContinuousTrace(telemetryCache.get('VER:2'),'Speed',0,1),hoverFraction)`),
    h.run(`traceTelemetryValue(telemetryCache.get('VER:2'),hoverFraction,'Speed')`), 1e-6);
  assert.equal(h.run('typeof enhancedInterpolationEnabled'), 'undefined', 'the retired enhanced mode stays removed');
});

test('timing delta vertical scale is neutral at 100% and supports compression and magnification', () => {
  const h = appHarness();
  h.sandbox.fixture = series(Array.from({ length: 80 }, (_, i) => 210 + i / 2));
  h.run(`loaded = [{code:'NOR',lap:1,time:19,real:{time:19,s1:6,s2:6,s3:7}},
    {code:'VER',lap:2,time:19.5,real:{time:19.5,s1:6.1,s2:6.2,s3:7.2}}];
    drivers = [['NOR',1,'Norris','#ff8000'],['VER',3,'Verstappen','#4781d7']];
    for (const lap of loaded) telemetryCache.set(telemetryKey(lap), normalizeTelemetry(fixture.map(p=>({...p})),lap,'test'));
    prepareTelemetryAlignment(); drawRealChart('Timing delta');`);
  const canvas = h.element('[data-chart="Timing delta"]');
  const normalMax = Number(canvas.attributes['data-axis-max']);
  assert.equal(h.run('timingDeltaZoom'), 1);
  // Every 5 percentage-point step must change the actual plotted range.
  // Re-snapping zoomed limits to nice ticks previously swallowed these steps.
  h.run('setTimingDeltaZoom(1.05)');
  near(Number(canvas.attributes['data-axis-max']), normalMax / 1.05);
  assert.equal(h.element('#timingDeltaZoomReadout').textContent, '105%');
  h.run('setTimingDeltaZoom(.95)');
  near(Number(canvas.attributes['data-axis-max']), normalMax / .95);
  assert.equal(h.run('TIMING_DELTA_ZOOM_STEP'), .05);
  h.run('setTimingDeltaZoom(.5)');
  const compressedMax = Number(canvas.attributes['data-axis-max']);
  assert.ok(compressedMax > normalMax, `${compressedMax} should exceed ${normalMax}`);
  assert.equal(h.element('#timingDeltaZoomReadout').textContent, '50%');
  h.run('setTimingDeltaZoom(2)');
  const magnifiedMax = Number(canvas.attributes['data-axis-max']);
  assert.ok(magnifiedMax < normalMax, `${magnifiedMax} should be below ${normalMax}`);
  assert.equal(h.element('#timingDeltaZoomReadout').textContent, '200%');
  h.run('setTimingDeltaZoom(1)');
  assert.equal(Number(canvas.attributes['data-axis-max']), normalMax);
});

test('rendering starts before the slowest lap and unchanged alignment is not recomputed', async () => {
  const h=appHarness();
  h.sandbox.fixture=series(Array.from({length:80},(_,i)=>210+i/2));
  h.sandbox.fixture.forEach((p,i)=>{p.X=Math.cos(i/79*Math.PI*2)*1000;p.Y=Math.sin(i/79*Math.PI*2)*1000;});
  h.run(`loaded=[{code:'NOR',lap:1,time:19,real:{time:19,s1:6,s2:6,s3:7}},
    {code:'VER',lap:2,time:19.5,real:{time:19.5,s1:6.1,s2:6.2,s3:7.2}}];
    drivers=[['NOR',1,'Norris','#ff8000'],['VER',3,'Verstappen','#4781d7']];
    mapView='comparison'; var finishSlow;
    fetchTelemetry=async lap=>{if(lap.code==='VER')await new Promise(resolve=>finishSlow=resolve);
      const samples=normalizeTelemetry(fixture.map(p=>({...p})),lap,'test');telemetryCache.set(telemetryKey(lap),samples);return samples;};`);
  const pending=h.run('drawAll()');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.run("telemetryCache.has('VER:2')"),false);
  assert.equal(h.element('#dominanceEmpty').style.display,'none');
  h.run('finishSlow()');
  await pending;
  assert.match(h.element('#dominanceTitle').innerHTML,/Mini-sector dominance/);
  h.run("var existingInputs=telemetryCache.get('NOR:1').alignmentInputs; prepareTelemetryAlignment()");
  assert.equal(h.run("existingInputs===telemetryCache.get('NOR:1').alignmentInputs"),true);
});

test('slow first lap, partial map, late geometry and a session switch remain independent', async () => {
  for (const switchSession of [false,true]) {
    const h=appHarness();
    const full=Array.from({length:361},(_,i)=>({ElapsedSeconds:i/4,Timestamp:1800000000+i/4,Distance:i*15,Speed:200+i/100,
      Throttle:100,Brake:0,nGear:6,DRS:null,X:i*10,Y:Math.sin(i/20)*1000}));
    const partial=full.map((p,i)=>({...p,...(i>=90&&i<230?{X:null,Y:null}:{})}));
    const late=full.slice(1); // first geometry packet is t=.25, not t=0
    let finishFirst, finishGeometry;
    const requested=[];
    const response=payload=>({ok:true,text:async()=>JSON.stringify(payload)});
    h.sandbox.fetchSessionData=async url=>{
      const query=new URL(url,'https://test.example').searchParams;
      requested.push(query);
      if(query.get('geometry')==='true')return new Promise(resolve=>finishGeometry=()=>resolve(response({samples:late,position_complete:true,source:'FastF1'})));
      if(query.get('driver')==='NOR')return new Promise(resolve=>finishFirst=()=>resolve(response({samples:full,position_complete:true,source:'OpenF1'})));
      // Even an older backend's permissive flag must not suppress recovery.
      return response({samples:partial,position_complete:true,source:'OpenF1'});
    };
    h.run(`currentQuery=()=>new URLSearchParams('year=2026'); sessionRequest={signal:undefined};
      loaded=[{code:'NOR',lap:1,time:90,real:{time:90,s1:30,s2:30,s3:30}},
        {code:'VER',lap:2,time:90,real:{time:90,s1:30,s2:30,s3:30}}];
      drivers=[['NOR',1,'Norris','#ff8000'],['VER',3,'Verstappen','#4781d7']];
      mapView='comparison'; var paints=0, originalPaint=paintReadyTelemetry;
      paintReadyTelemetry=()=>{paints++;originalPaint();};`);
    const pending=h.run('drawAll()');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(h.run("telemetryCache.has('NOR:1')"),false);
    assert.ok(h.run('paints')>0,'ready second lap paints before first');
    assert.ok(h.textCalls.includes('Waiting for reference lap…'));
    assert.ok(h.element('[data-chart="Speed trace"]').attributes['data-axis-max']);
    assert.equal(h.element('[data-chart="Speed trace"]').attributes['data-axis-min'],'0','the speed axis starts at zero, leaving room below the slow corners');
    assert.ok(requested.some(q=>q.get('geometry')==='true'));
    assert.equal(h.run('spatialReferenceTelemetry()'),null,'incomplete geometry not rendered as complete');
    const before=h.run("JSON.stringify(telemetryCache.get('VER:2').map(({X,Y,...p})=>p))");
    if(switchSession) {
      h.run("clearBeforeSessionLoad();sessionRequest={signal:undefined};var paintsBefore=paints");
      finishGeometry();finishFirst();await pending;
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(h.run('telemetryCache.size'),0);
      assert.equal(h.run('sessionSectorGuide'),null);
      assert.equal(h.run('paints'),h.run('paintsBefore'));
    } else {
      finishGeometry();await new Promise(resolve=>setImmediate(resolve));
      assert.equal(h.run("telemetryCache.get('VER:2')[100].X"),1000,'geometry remains on its original clock');
      assert.equal(h.run("JSON.stringify(telemetryCache.get('VER:2').map(({X,Y,...p})=>p))"),before);
      assert.equal(h.element('#dominanceEmpty').style.display,'none');
      assert.ok(h.run('loaded[1].sectorGuide'),'enriched second lap retains its own guide');
      assert.equal(h.run('sessionSectorGuide'),null,'never label the pending reference with another lap’s DRS');
      finishFirst();await pending;
      assert.equal(h.run('sessionSectorGuide===loaded[0].sectorGuide'),true);
      h.run('loaded.reverse();paintReadyTelemetry()');
      assert.equal(h.run('sessionSectorGuide===loaded[0].sectorGuide'),true,'reference changes update the guide');
      assert.match(h.element('#dominanceTitle').innerHTML,/Mini-sector dominance/);
    }
  }
});

test('late geometry uses UTC and leaves existing track coordinates untouched', () => {
  const h=appHarness();
  h.run(`var original=Array.from({length:80},(_,i)=>({ElapsedSeconds:i*.25,Timestamp:1800000000+i*.25,
    X:i>=25&&i<45?null:i*100,Y:i>=25&&i<45?null:Math.sin(i/10)*200}));
    var geometry=original.map((p,i)=>({...p,ElapsedSeconds:p.ElapsedSeconds+1.2,
      X:i*100,Y:Math.sin(i/10)*200}));
    var incompatible=geometry.map(p=>({...p,X:p.X+1200}));`);
  assert.equal(h.run('enrichTelemetryPositions(original,incompatible)'),0);
  assert.equal(h.run('original[30].X'),null);
  assert.equal(h.run('enrichTelemetryPositions(original,geometry)'),20);
  assert.equal(h.run('original[30].X'),3000);
  assert.equal(h.run('original[24].X'),2400);
  assert.equal(h.run('original[30].ElapsedSeconds'),7.5);
});

test('active telemetry loader sends existing lap context and creates the sector guide', async () => {
  const h=appHarness();
  let requested;
  const samples=Array.from({length:361},(_,i)=>({ElapsedSeconds:i/4,Distance:i*15,Speed:200,
    Throttle:100,Brake:0,nGear:6,DRS:null,X:Math.cos(i/360*Math.PI*2)*1000,Y:Math.sin(i/360*Math.PI*2)*1000}));
  h.sandbox.fetchSessionData=async url=>{
    requested=new URL(url,'https://test.example');
    return {ok:true,text:async()=>JSON.stringify({samples,source:'OpenF1',position_complete:true,corners:[]})};
  };
  h.run(`currentQuery=()=>new URLSearchParams('year=2026'); openf1SessionKey=11365;
    var lap={code:'VER',lap:17,time:90,real:{time:90,s1:30,s2:30,s3:30,date_start:'2026-09-12T14:10:00Z',lap_start_seconds:3600,lap_end_seconds:3690}};
    realDrivers.set('VER',{number:'3',laps:[lap.real]});`);
  await h.run('fetchTelemetry(lap)');
  assert.equal(requested.searchParams.get('fresh'),null,'normal lap loads reuse the versioned cache');
  assert.equal(requested.searchParams.get('session_key'),'11365');
  assert.equal(requested.searchParams.get('driver_number'),'3');
  assert.equal(requested.searchParams.get('lap_start'),'2026-09-12T14:10:00Z');
  assert.equal(requested.searchParams.get('lap_start_seconds'),'3600');
  assert.equal(requested.searchParams.get('lap_end_seconds'),'3690');
  assert.equal(requested.searchParams.get('lap_time'),'90');
  assert.equal(h.run('lap.sectorGuide.segmentSectors.length'),360);
  h.run('var reopened={...lap,sectorGuide:null}');
  await h.run('fetchTelemetry(reopened)');
  assert.equal(h.run('reopened.sectorGuide===lap.sectorGuide'),true,'reopening a cached lap keeps its own DRS guide');
});

test('complete map geometry accepts a bounded provider interval but rejects corruption', () => {
  const h=appHarness();
  h.run(`var bounded=Array.from({length:361},(_,i)=>({ElapsedSeconds:i/4,X:i,Y:i}));
    bounded.splice(100,4); setTelemetryMeta(bounded,'lapDuration',90); setTelemetryMeta(bounded,'timeOrigin',0);
    var damaged=Array.from({length:361},(_,i)=>({ElapsedSeconds:i/4,X:i,Y:i}));
    damaged.splice(100,6); setTelemetryMeta(damaged,'lapDuration',90); setTelemetryMeta(damaged,'timeOrigin',0);
    var baku=Array.from({length:361},(_,i)=>({ElapsedSeconds:i/4+(i>=101?1.03:0),X:i,Y:i}));
    setTelemetryMeta(baku,'lapDuration',91.03); setTelemetryMeta(baku,'timeOrigin',0);`);
  assert.equal(h.run('completePositionGeometry(bounded)'),true);
  assert.equal(h.run('completePositionGeometry(baku)'),true);
  assert.equal(h.run('completePositionGeometry(damaged)'),false);
});

test('mixed GPS coverage retains the map, single-trace hover and full chart rendering', async () => {
  const h = appHarness();
  h.run("mapView = 'comparison'");
  const files = existsSync('.apex-cache') ? readdirSync('.apex-cache').filter(f => f.startsWith('telemetry-')) : [];
  const payload = files.map(f => JSON.parse(gunzipSync(readFileSync('.apex-cache/' + f))))
    .find(p => p.driver === 'VER' && p.lap === 13 && p.corners?.length === 14);
  const source = payload?.samples || series(Array.from({length:80},(_,i)=>200+30*Math.sin(i/10)))
    .map((p,i)=>({...p,X:1000*Math.cos(i/79*2*Math.PI),Y:1000*Math.sin(i/79*2*Math.PI)}));
  h.sandbox.gps = source;
  h.run(`loaded=[{code:'NOR',lap:20},{code:'VER',lap:13}];
    drivers=[['NOR',1,'Norris','#ff8000'],['VER',3,'Verstappen','#4781d7']];
    for (const lap of loaded) {
      const data=gps.map(p=>({...p,...(lap.code==='NOR'?{X:null,Y:null}: {})}));
      const time=data[data.length-1].ElapsedSeconds;
      lap.time=time;lap.real={time,s1:time/3,s2:time/3,s3:time/3};
      telemetryCache.set(telemetryKey(lap),normalizeTelemetry(data,lap,'test'));
    }`);
  h.element('#interpolationToggle').checked=true;
  await h.run('drawAll()');
  assert.equal(h.element('#dominanceEmpty').style.display,'none');
  h.run('hoverFraction=.6; renderMiniSectorMap()');
});

test('Sepang FP3 rejects inconsistent GPS without snapping driver braking points', () => {
  const h=appHarness();
  h.sandbox.fixture=JSON.parse(gunzipSync(readFileSync('scripts/sepang-fp3-alignment.json.gz')));
  h.run(`loaded=fixture.map(e=>e.lap);
    fixture.forEach(e=>telemetryCache.set(telemetryKey(e.lap),normalizeTelemetry(e.payload.samples,e.lap,e.payload.source)));
    prepareTelemetryAlignment();`);
  assert.equal(h.run("telemetryCache.get('ANT:8').positionMotionCheck.accepted"),true);
  assert.equal(h.run("telemetryCache.get('RUS:7').positionMotionCheck.accepted"),false);
  assert.equal(h.run("telemetryCache.get('RUS:7').alignmentMethod"),'distance+sectors');
  const gap=h.run(`(()=>{const extrema=loaded.map(l=>{
    const s=telemetryCache.get(telemetryKey(l));
    return s.filter(p=>p.AlignedFraction>.26 && p.AlignedFraction<.3).reduce((a,b)=>b.Speed<a.Speed?b:a);
  });return Math.abs(extrema[0].AlignedFraction-extrema[1].AlignedFraction)*referenceDistance();})()`);
  assert.ok(gap<15,`T4 positional error ${gap} metres`);
  h.run('loaded.reverse(); prepareTelemetryAlignment()');
  assert.equal(h.run("telemetryCache.get('ANT:8').alignmentMethod"),'position-reference');
  assert.equal(h.run("telemetryCache.get('RUS:7').alignmentMethod"),'distance+sectors');
  // Speeds remain native; only the distance axis is corrected.
  for(const entry of h.sandbox.fixture) {
    h.sandbox.entry=entry;
    assert.equal(h.run('telemetryCache.get(telemetryKey(entry.lap)).every((p,i)=>p.Speed===entry.payload.samples[i].Speed)'),true);
  }
});

test('swapping the timing reference keeps every packet on the same circuit path and reverses the gap, ties included', () => {
  const h=appHarness();
  h.sandbox.fixture=JSON.parse(gunzipSync(readFileSync('scripts/cota-fp2-evidence.json.gz')));
  h.run(`loaded=fixture.map(e=>e.lap);fixture.forEach(e=>telemetryCache.set(telemetryKey(e.lap),normalizeTelemetry(e.payload.samples,e.lap,e.payload.source)));
    var ant=telemetryCache.get('ANT:8'),ver=telemetryCache.get('VER:9');
    var capture=()=>({fractions:[ant,ver].map(s=>s.map(p=>p.AlignedFraction)),distance:referenceDistance(),path:circuitReferenceTelemetry().lap.code});`);
  for (const tie of [false, true]) {
    if (tie) h.run('[ant,ver].forEach(s=>setTelemetryMeta(s,"quality",{...s.quality,positionCoverage:1}));[ant,ver].forEach(s=>setTelemetryMeta(s,"alignmentInputs",null))');
    h.run('prepareTelemetryAlignment();var first=capture();var gap=Array.from({length:201},(_,i)=>displayDeltaAt(ver,ant,i/200))');
    h.run('loaded.reverse();prepareTelemetryAlignment();var swapped=capture();var reversed=Array.from({length:201},(_,i)=>displayDeltaAt(ant,ver,i/200))');
    assert.equal(h.run('first.path===swapped.path'),true,'one circuit path whichever lap is the reference');
    assert.equal(h.run('first.distance===swapped.distance'),true,'one distance scale');
    assert.equal(h.run('first.fractions.every((s,k)=>s.every((f,i)=>Math.abs(f-swapped.fractions[k][i])<1e-12))'),true,'packets keep their place');
    assert.equal(h.run('gap.every((g,i)=>!Number.isFinite(g)||Math.abs(g+reversed[i])<.002)'),true,'the gap reverses');
    h.run('loaded.reverse()');
  }
  // A tie on coverage goes to the faster lap, never to whichever lap is loaded first.
  assert.equal(h.run('circuitReferenceTelemetry().lap.code'), h.run('[...loaded].sort((a,b)=>(+a.real?.time||+a.time)-(+b.real?.time||+b.time))[0].code'));
});

test('mini-sectors closer than the timing resolves are level, missing ones are not a winner, and the threshold grows with length', () => {
  const h=appHarness();
  near(h.run('miniSectorTieSeconds(25)'),.005);near(h.run('miniSectorTieSeconds(230)'),.01955);
  h.run(`var durationsFor=new Map();performanceSectionDuration=(samples,start)=>durationsFor.get(samples)[Math.round(start*4)];
    var a=[{}],b=[{}];durationsFor.set(a,[1,1,1,1]);durationsFor.set(b,[1.003,1.02,null,.99]);`);
  const segments=h.run('miniSectorDominanceSegments([a,b],100)').map(({winner,level,missing})=>({winner,level,missing}));
  assert.deepEqual(JSON.parse(JSON.stringify(segments)),[{winner:0,level:true,missing:false},{winner:0,level:false,missing:false},
    {winner:-1,level:false,missing:true},{winner:1,level:false,missing:false}]);
});
