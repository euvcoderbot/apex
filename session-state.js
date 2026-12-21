/* Session analysis: shared state, data requests, caching and small utilities. */
// Consolidated F1 Telemetry Hub Application Logic
let drivers = [];
let selected = [];
let loaded = [];
let openStint = {};
let realDrivers = new Map();
const telemetryCache = new Map();
const telemetryRequests = new Map();
const lapColorOverrides = new Map();
const customSelectValues = new WeakMap();
const cornerPickerMarkup = new WeakMap();
let calendar = [];
let corners = [];
let genericCircuitData = null;
let genericCircuitRequest = null;
let sessionEventName = '';
// Query of the session actually loaded (not the selectors awaiting "Load session").
let loadedSessionQuery = '';
let restoringSessionUrl = false;
let calendarReady = null;
let sessionYear = null;
let sessionCircuitKey = null;
let sessionLocation = '';
let loadedSessionName = '';
let raceResultView = 'points';
let openf1SessionKey = null;
let nominatedCompounds = [];
let selectedCornerIndices = new Set();
let automaticStraightIndices = new Set();
let cornerSort = 'time';
let showCornerNumbers = window.ApexAnalysis?.preference('corner-numbers',true)!==false;
let showDistanceNumbers = window.ApexAnalysis?.preference('distance-numbers',true)!==false;
let showSpeedAnnotations = window.ApexAnalysis?.preference('speed-annotations',false)===true;
// Mini-sector map: grey for segments closer than the timing resolves (on), or every segment to the quicker lap (off).
let showMiniSectorLevels = window.ApexAnalysis?.preference('mini-sector-levels',true)!==false;
// Deliberately opt-in on each page load, never silently restore an estimate.
let estimateAlignmentCorrection = false;
let speedAnnotationCache = null;
// Tint under the main telemetry traces (speed, throttle, brake, rpm): off unless chosen in Display.
let traceTintEnabled = window.ApexAnalysis?.preference('trace-tint', false) === true;
// The wash between each lap's timing delta and zero: on by default, hidden from Display.
let deltaTintEnabled = window.ApexAnalysis?.preference('delta-tint', true) !== false;
const hiddenTraceKeys = new Set();
let dominanceMapHitPoints = [];
let dominanceMapGeometryCache = null;
let mapView = 'guide';
let mapInputsLap = null;   // telemetryKey of the lap the map's Inputs view shows (null: the reference lap)
const apiCircuitGuides = new Map();
const apiCircuitGuideRequests = new Set();

let hoverFraction = null;
let hoveredChartName = null;
let traceZoom = { start: 0, end: 1 };
let timingDeltaZoom = 1;
let zoomDrag = null;
let drawGeneration = 0;
let sessionRequest = null;
let raceResultRefreshTimer = null;
let raceResultRefreshAttempts = 0;
let calendarRequest = null;
let calendarGeneration = 0;
let redrawFrame = 0;
let hoverFrame = 0;
const chartStaticLayers = new WeakMap();
let mapStaticLayer = null;
let toastTimer = 0;
const MIN_TRACE_ZOOM = .004;
const MIN_TIMING_DELTA_ZOOM = .25;
const MAX_TIMING_DELTA_ZOOM = 4;
const TIMING_DELTA_ZOOM_STEP = .05;
const CLIENT_DATA_SCHEMA = 'direct-telemetry-v5';
const API_ORIGIN = String(window.APEX_API_ORIGIN || '').replace(/\/$/, '');

// Attributes the component layer (ui-system.js) adds after render. Keeping
// them stops a one-frame unstyled flash between a patch and re-decoration.
function keepsDecoratedAttribute(node, name) {
  return name.startsWith('data-ui-') || name === 'type'
    || (name === 'title' && node.dataset?.uiTooltip === 'auto');
}

// Inline --ui-* properties (segmented thumb geometry) also belong to that layer.
function decoratedStyle(node) {
  const style = node.style;
  if (!style?.length) return [];
  return [...style].filter(prop => prop.startsWith('--ui-')).map(prop => [prop, style.getPropertyValue(prop)]);
}

function morphAttributes(node, next) {
  const kept = decoratedStyle(node);
  for (const {name} of [...node.attributes]) {
    if (!next.hasAttribute(name) && !keepsDecoratedAttribute(node, name) && !(name === 'style' && kept.length)) node.removeAttribute(name);
  }
  for (const {name, value} of [...next.attributes]) {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }
  for (const [prop, value] of kept) if (node.style.getPropertyValue(prop) !== value) node.style.setProperty(prop, value);
}

// Patch the live tree towards the new markup instead of replacing it, so
// unchanged controls, images and hover state survive a selection change and
// CSS transitions (not a rebuild) show the new state.
function morphChildren(parent, source) {
  const next = [...source.childNodes];
  for (let index = 0; index < next.length; index++) {
    const incoming = next[index], current = parent.childNodes[index];
    const sameElement = current && current.nodeType === 1 && incoming.nodeType === 1
      && current.tagName === incoming.tagName
      && (current.dataset.motionKey || '') === (incoming.dataset.motionKey || '');
    if (sameElement) {
      morphAttributes(current, incoming);
      // Decorated symbol buttons own their glyph; leave it in place.
      if (!(current.querySelector(':scope > [data-ui-symbol]') && !incoming.querySelector('[data-ui-symbol]'))) morphChildren(current, incoming);
    } else if (current && current.nodeType === 3 && incoming.nodeType === 3) {
      if (current.nodeValue !== incoming.nodeValue) current.nodeValue = incoming.nodeValue;
    } else if (current) {
      parent.replaceChild(incoming.cloneNode(true), current);
    } else {
      parent.appendChild(incoming.cloneNode(true));
    }
  }
  while (parent.childNodes.length > next.length) parent.lastChild.remove();
}

// Animate user-driven updates, not telemetry redraws. Keep keyboard focus
// on replacement controls without scrolling the page to their new position.
function replaceUI(root, html) {
  const motion = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const oldNodes = [...(root.querySelectorAll?.('[data-motion-key]') || [])];
  const previous = new Map(oldNodes.map(node => [node.dataset.motionKey, {
    rect: node.getBoundingClientRect(),
  }]));
  const focusedKey = document.activeElement?.dataset?.motionKey;
  // A look can set how re-rendered items move: --flip-duration (ms), --flip-easing and --flip-enter-offset (px a new item rises from).
  const look = typeof getComputedStyle === 'function' && document.documentElement ? getComputedStyle(document.documentElement) : null;
  const flipDuration = parseFloat(look?.getPropertyValue('--flip-duration')) || 280;
  const flipEasing = look?.getPropertyValue('--flip-easing').trim() || 'cubic-bezier(.22,.68,0,1)';
  const flipEnter = look?.getPropertyValue('--flip-enter-offset').trim();
  const enterOffset = flipEnter ? parseFloat(flipEnter) : 6;
  if (typeof document.createElement === 'function' && root.childNodes) {
    const template = document.createElement('template');
    template.innerHTML = html;
    morphChildren(root, template.content);
  } else {
    root.innerHTML = html;
  }
  for (const node of [...(root.querySelectorAll?.('[data-motion-key]') || [])]) {
    if (node.matches('button:not(.remove)')) node.setAttribute('aria-pressed', String(node.classList.contains('selected') || node.classList.contains('reference')));
    if (node.dataset.motionKey === focusedKey && document.activeElement !== node) node.focus({ preventScroll: true });
    if (!motion || !node.animate) continue;
    const ancestor = node.parentElement?.closest('[data-motion-key]');
    const old = previous.get(node.dataset.motionKey);
    // Nested controls change state in place; their CSS transition is the feedback.
    if (ancestor && root.contains(ancestor)) continue;
    const next = node.getBoundingClientRect();
    if (!next.width || !next.height) continue;
    // Rects include the page zoom; transforms are applied in layout px.
    const page = document.documentElement;
    const pageZoom = page?.offsetWidth ? page.getBoundingClientRect().width / page.offsetWidth || 1 : 1;
    const dx = old ? (old.rect.left - next.left) / pageZoom : 0;
    const dy = old ? (old.rect.top - next.top) / pageZoom : enterOffset;
    if (!old || Math.abs(dx) + Math.abs(dy) > 1) {
      const frames = [{ opacity: old ? 1 : 0, transform: `translate(${dx}px, ${dy}px)` }, { opacity: 1, transform: 'none' }];
      const timing = { duration: flipDuration, easing: flipEasing };
      if (window.ApexMotion) window.ApexMotion.animate(node, frames, timing, 'flip'); else node.animate(frames, timing);
    }
  }
}

function canvasFont(size = 12, weight = 450) {
  // Canvas labels use the same font as the surrounding interface.
  const family = typeof getComputedStyle === 'function' ? getComputedStyle(document.body).fontFamily : '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro", Inter, "Segoe UI", system-ui, sans-serif';
  return `${weight} ${size + 1}px ${family}`;
}

function updateCornerPicker(root, markup, selection, automatic) {
  // Keep the actual buttons in place for selection-only updates. Replacing a
  // focused, wrapped picker made focus and browser scroll anchoring jump.
  if (cornerPickerMarkup.get(root) !== markup) {
    const focusedIndex = root.contains(document.activeElement)
      ? document.activeElement?.dataset?.cornerIndex : null;
    root.innerHTML = markup;
    cornerPickerMarkup.set(root, markup);
    if (focusedIndex != null) root.querySelector(`[data-corner-index="${focusedIndex}"]`)?.focus({preventScroll:true});
  }
  for (const button of root.querySelectorAll('[data-corner-index]')) {
    const index = Number(button.dataset.cornerIndex), pressed = selection.has(index);
    button.classList.toggle('selected', pressed);
    button.setAttribute('aria-pressed', String(pressed));
    button.title = button.title.replace(/ · automatically included link$/, '')
      + (automatic.has(index) ? ' · automatically included link' : '');
  }
}

// This PC's compute service, once the person has chosen to use it and it answered (local-compute.js). Published and
// saved data is still read first; only what is not there yet is calculated on the PC.
const computeOrigin = () => String(window.APEX_COMPUTE_ORIGIN || '').replace(/\/$/, '');
function apiUrl(path) {
  return `${computeOrigin() || API_ORIGIN}${path}`;
}

function sharedDataURL(url) {
  const parsed=new URL(url,window.location?.href||'http://localhost'),compute=computeOrigin();
  const onCompute=Boolean(compute)&&parsed.origin===compute;
  if(!onCompute&&parsed.origin!==new URL(API_ORIGIN||window.location?.href||'http://localhost').origin)return url;
  if(!['/api/events','/api/session','/api/telemetry','/api/performance','/api/performance/trace-batch','/api/performance/pits','/api/season','/api/season/upgrades','/api/season/power-units'].includes(parsed.pathname))return url;
  const fresh=parsed.searchParams.get('fresh')==='true';parsed.searchParams.delete('fresh');
  return (onCompute?compute:'')+'/api/data?'+new URLSearchParams({path:parsed.pathname+'?'+parsed.searchParams,...(fresh?{refresh:'1'}:{})});
}

// A 5xx whose body is not JSON comes from the hosting platform, not our API
// (which always answers JSON): typically its request time limit while the
// data Worker is still computing a cold session. The Worker keeps going and
// caches the result, so waiting and asking again usually succeeds.
function platformErrorResponse(response) {
  return response.status >= 500 && !/json/i.test(response.headers?.get?.('content-type') || '');
}
const PLATFORM_RETRY_DELAYS_MS = [5000, 15000];

function dataRequestTimeout(url) {
  if (window.APEX_LOCAL_MODE || computeOrigin()) return 180000;
  const path = new URL(url, window.location?.href || 'http://localhost').pathname;
  // Calendar metadata can wait on the same upstream rate limiter as telemetry.
  // It is the bootstrap for both views: cancelling it at 30 s strands the
  // whole page. Match the Worker's 290 s budget, plus response delivery time.
  return /^\/api\/(?:events|session|telemetry|performance(?:\/.*)?|season(?:\/.*)?|race-corners|qualifying-corners)$/.test(path) ? 310000 : 30000;
}

/** The published site answers 503 for a result that was never published. Retrying cannot change that. */
const notPublished = async response => response.status === 503 && /not been published/i.test((await response.clone().json().catch(() => ({}))).detail || '');
async function fetchSessionData(url, options = {}) {
  const local = window.APEX_LOCAL_MODE || Boolean(computeOrigin());
  const attempts = local ? 2 : window.APEX_SNAPSHOT_MODE ? 1 : 1 + PLATFORM_RETRY_DELAYS_MS.length;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, dataRequestTimeout(url));
    try {
      const shared=sharedDataURL(url),longQuery=/(^|:\d+)\/api\/data\?/.test(shared)&&shared.length>12000;
      const query=longQuery?new URLSearchParams(shared.slice(shared.indexOf('?')+1)):null;
      const response = await fetch(longQuery?shared.slice(0,shared.indexOf('?')):shared, { ...options, signal: controller.signal,
        ...(longQuery?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:query.get('path'),refresh:query.get('refresh')==='1'})}:{}) });
      const retryable = [408, 429, 502, 503, 504].includes(response.status) || platformErrorResponse(response);
      if (!retryable || attempt === attempts - 1 || await notPublished(response)) return response;
      await response.text();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (attempt === attempts - 1) throw new Error(error.name === 'AbortError' ? 'The server took too long. Please retry.' : error.message);
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', abort);
    }
    const delay = local ? 700 * (attempt + 1) : PLATFORM_RETRY_DELAYS_MS[attempt];
    await new Promise((resolve, reject) => {
      const stop = () => { clearTimeout(timer); reject(options.signal.reason || new DOMException('Aborted', 'AbortError')); };
      const timer = setTimeout(() => { options.signal?.removeEventListener('abort', stop); resolve(); }, delay);
      options.signal?.addEventListener('abort', stop, { once: true });
    });
  }
}

const recentData = new Map();
const pendingApiData = new Map();
let preparedSessionIndex;
let dataStorePromise;
function dataStore() {
  if (!dataStorePromise) dataStorePromise = new Promise(resolve => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const request = indexedDB.open('euv2-data-v1', 2);
    request.onupgradeneeded = () => {
      const store = request.result.objectStoreNames.contains('responses')
        ? request.transaction.objectStore('responses')
        : request.result.createObjectStore('responses', { keyPath: 'url' });
      if (!store.indexNames.contains('stored')) store.createIndex('stored', 'stored');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  });
  return dataStorePromise;
}
async function storedData(url) {
  const memory = recentData.get(url);
  if (memory && memory.expires > Date.now()) return memory.data;
  const db = await dataStore();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = db.transaction('responses').objectStore('responses').get(url);
      request.onsuccess = () => resolve(request.result?.expires > Date.now() ? request.result.data : null);
      request.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function cacheData(url, data, ttl) {
  const record = { url, data, expires: Date.now() + ttl, stored: Date.now() };
  recentData.delete(url); recentData.set(url, record);
  if (recentData.size > 48) recentData.delete(recentData.keys().next().value);
  const db = await dataStore();
  if (!db) return;
  try {
    const transaction = db.transaction('responses', 'readwrite');
    const store = transaction.objectStore('responses');
    store.put(record);
    let count = 0;
    const cursor = store.index('stored').openKeyCursor(null, 'prev');
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      if (++count > 80) store.delete(item.primaryKey);
      item.continue();
    };
    transaction.onerror = () => {};
  } catch { /* Storage is optional, including private browsing and full disks. */ }
}
// Settled car-performance data pre-rendered at build time (scripts/prerender.mjs).
// Used only when it was computed with this page's methodology revision.
let prerenderedIndex = null;
let nativeTelemetryIndex = null;
let localTelemetryIndex = null;
let localCaptureIndex = null;
const nativeTelemetryPacks = new Map();
let snapshotCheckedAt = 0;
let snapshotGeneration = 0;
function invalidateSnapshotData(now = Date.now()) {
  prerenderedIndex = null; localCaptureIndex = null;
  nativeTelemetryIndex = null; localTelemetryIndex = null;
  nativeTelemetryPacks.clear();
  snapshotCheckedAt = now;
  snapshotGeneration++;
}
async function readSavedJson(response) {
  // Some hosts send .json.gz with Content-Encoding: gzip; fetch has already
  // decoded those bytes. Other hosts deliver the gzip file unchanged.
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes[0]===0x1f&&bytes[1]===0x8b)
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function preparedTelemetryData(parsed) {
  if (window.APEX_LOCAL_MODE || typeof DecompressionStream === 'undefined' || (parsed.searchParams.get('fresh') === 'true' && !window.APEX_SNAPSHOT_MODE)
      || parsed.searchParams.get('pit_out') === 'true') return null;
  const session=({Q:'Qualifying',SQ:'Sprint Qualifying',S:'Sprint',R:'Race'})[parsed.searchParams.get('session')] || parsed.searchParams.get('session');
  const identity=[parsed.searchParams.get('year'),parsed.searchParams.get('gp'),session,parsed.searchParams.get('driver')].join(':');
  let directory='telemetry',index;
  const compatibleSource = revision => revision===window.APEX_SOURCE_VERSION ||
    Boolean(window.APEX_SNAPSHOT_MODE && window.APEX_SNAPSHOT_COMPATIBILITY?.sourceRevision?.includes(revision));
  if(window.APEX_SNAPSHOT_MODE){
    localTelemetryIndex ||= fetch('assets/data/local-telemetry/index.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);
    const local=await localTelemetryIndex;
    if(compatibleSource(local?.entrySourceRevisions?.[identity]||local?.sourceRevision)&&local?.entries?.[identity]){directory='local-telemetry';index=local;}
  }
  if(!index){nativeTelemetryIndex ||= fetch('assets/data/telemetry/index.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);index=await nativeTelemetryIndex;}
  // Exact revision pair changes only raw archive storage, not packet maths.
  const compatibleArchive=window.APEX_SNAPSHOT_MODE&&window.APEX_SOURCE_VERSION==='5b02cc1bb2a6daf808ad'&&index?.sourceRevision==='debb63ddadd0fabe2d70';
  if(!compatibleSource(index?.entrySourceRevisions?.[identity]||index?.sourceRevision) && !compatibleArchive) return null;
  const file=index.entries?.[identity];
  if(!file)return null;
  const packKey=directory+'/'+file;
  if(!nativeTelemetryPacks.has(packKey)) {
    const pending=fetch(`assets/data/${directory}/${file}`,{cache:'no-cache'}).then(async r=>{
      if(!r.ok||!r.body)throw new Error('Saved telemetry pack unavailable');
      return readSavedJson(r);
    }).catch(error=>{nativeTelemetryPacks.delete(packKey);throw error;});
    nativeTelemetryPacks.set(packKey,pending);
    if(nativeTelemetryPacks.size>24)nativeTelemetryPacks.delete(nativeTelemetryPacks.keys().next().value);
  }
  const pack=await nativeTelemetryPacks.get(packKey);
  const key=parsed.searchParams.get('session_key');
  if(key&&String(pack.sessionKey)!==key)return null;
  const data=pack.laps?.[parsed.searchParams.get('lap')];
  if(!data?.samples?.length||data.driver!==parsed.searchParams.get('driver'))return null;
  const duration=Number(parsed.searchParams.get('lap_time'));
  if(duration>0&&Math.abs(data.samples.at(-1).ElapsedSeconds-duration)>.005)return null;
  // The alignment layer normalizes/decodes its own copy; never mutate a pack
  // that another selected lap or a later re-selection will read.
  return structuredClone(data);
}
const PRERENDERED_PATHS = new Set(['/api/performance', '/api/performance/trace-batch', '/api/performance/pits', '/api/performance/sprint', '/api/session']);
function prerenderedKey(parsed) {
  // Same identity as lib/data-cache.mjs normalizeDataPath for these paths.
  const query = new URLSearchParams(parsed.search);
  for (const key of ['fresh', 'refresh', '_t', 't']) query.delete(key);
  if (parsed.pathname === '/api/session') for (const key of ['status', 'data_schema']) query.delete(key);
  query.sort();
  return parsed.pathname + '?' + query;
}
async function prerenderedData(parsed) {
  if (!PRERENDERED_PATHS.has(parsed.pathname) || typeof DecompressionStream === 'undefined') return null;
  prerenderedIndex ||= fetch('assets/data/prerendered/index.json',{cache:'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null);
  const index = await prerenderedIndex;
  // Session summaries follow the source revision; car performance the backend's.
  const revision = parsed.pathname === '/api/session' ? index?.sourceRevision : index?.revision;
  const expected = parsed.pathname === '/api/session' ? window.APEX_SOURCE_VERSION : window.APEX_BACKEND_VERSION;
  const compatibleArchive=window.APEX_SNAPSHOT_MODE && ((window.APEX_SNAPSHOT_COMPATIBILITY?.[parsed.pathname==='/api/session'?'sourceRevision':'backendRevision']||[]).includes(revision) || (parsed.pathname==='/api/session'
    ? expected==='5b02cc1bb2a6daf808ad'&&revision==='debb63ddadd0fabe2d70'
    : expected==='1af2a5e364d242f1b28d'&&revision==='8168b392ef2edc130d33'));
  if (!index || !revision || (revision !== expected&&!compatibleArchive)) return null;
  const file = index.entries?.[prerenderedKey(parsed)];
  if (!file) return null;
  const response = await fetch(`assets/data/prerendered/${file}`,{cache:'no-cache'});
  if (!response.ok || !response.body) return null;
  const data=await readSavedJson(response);
  if(compatibleArchive){
    const valid=parsed.pathname==='/api/session'?Array.isArray(data.drivers)&&data.drivers.length>0:
      parsed.pathname==='/api/performance'?data.method==='car-performance-v13-supported-recovery'&&Array.isArray(data.teams):
      parsed.pathname==='/api/performance/trace-batch'?data.methodology_version==='car-measurements-v18-trace-integral':
      parsed.pathname==='/api/performance/pits'?Array.isArray(data.visits):
      parsed.pathname==='/api/performance/sprint'?Array.isArray(data.drivers):false;
    if(!valid)return null;
  }
  if(window.APEX_SNAPSHOT_MODE)data.published_snapshot={generated_at:index.generated||null,source_revision:revision,kind:'retained'};
  return data;
}
async function preparedData(url) {
  if (window.APEX_LOCAL_MODE) return null; // Local disk/API owns freshness, not published snapshots.
  const parsed = new URL(url, window.location?.href || 'http://localhost');
  if(window.APEX_SNAPSHOT_MODE && typeof DecompressionStream !== 'undefined') {
    localCaptureIndex ||= fetch('assets/data/local-captures/index.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);
    const index=await localCaptureIndex;
    const family=/^\/api\/(events|session)$/.test(parsed.pathname)?'sourceRevision':/^\/api\/(qualifying|race)-corners$/.test(parsed.pathname)?'measurementRevision':'backendRevision';
    const expected={sourceRevision:window.APEX_SOURCE_VERSION,backendRevision:window.APEX_BACKEND_VERSION,measurementRevision:window.APEX_MEASUREMENT_VERSION}[family];
    const candidate=index?.entries?.[prerenderedKey(parsed)];
    const capturedRevision=candidate?.[family]||index?.[family];
    const entry=capturedRevision===expected||(window.APEX_SNAPSHOT_COMPATIBILITY?.[family]||[]).includes(capturedRevision)?candidate:null;
    if(entry?.file && /^[a-f0-9]{24}\.json\.gz$/.test(entry.file) && Number.isFinite(Date.parse(entry.capturedAt))) {
      const response=await fetch(`assets/data/local-captures/${entry.file}`,{cache:'no-cache'});
      if(response.ok && response.body){
        const data=await readSavedJson(response);
        if(parsed.pathname==='/api/events'&&Array.isArray(data))return data.map(event=>({...event,calendar_status_source:'captured-schedule',calendar_captured_at:entry.capturedAt}));
        if(data && typeof data==='object' && !Array.isArray(data))data.published_snapshot={captured_at:entry.capturedAt,kind:'locally-prepared',calculation_revision:capturedRevision,retained_methodology:capturedRevision!==expected};
        return data;
      }
    }
  }
  const prerendered = await prerenderedData(parsed).catch(() => null);
  if (prerendered) return prerendered;
  const year = Number(parsed.searchParams.get('year'));
  if (parsed.pathname === '/api/events' && year >= 2014 && year <= new Date().getFullYear() + 1) {
    // The current calendar carries live OpenF1 completion/cancellation state.
    // Do not let a build-time snapshot hide a red flag, restart or correction.
    if (year === new Date().getFullYear()&&!window.APEX_SNAPSHOT_MODE) return null;
    const response = await fetch(`assets/data/events/${year}.json`);
    if (!response.ok) return null;
    const calendar=await response.json();
    return window.APEX_SNAPSHOT_MODE?calendar.map(event=>({...event,calendar_status_source:'saved-schedule'})):calendar;
  }
  if (parsed.pathname !== '/api/session' || year >= new Date().getFullYear()) return null;
  preparedSessionIndex ||= fetch('assets/data/sessions/index.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
  const index = await preparedSessionIndex;
  const key = `${year}:${parsed.searchParams.get('gp')}:${parsed.searchParams.get('session')}`;
  if (!index[key]) return null;
  const response = await fetch(`assets/data/sessions/${index[key]}`);
  return response.ok ? response.json() : null;
}
async function requestApiData(url, options = {}) {
  // If the person uses compute on their PC, its quick check (at most 1.5 s) decides where requests go.
  if (window.apexComputeReady) { await window.apexComputeReady.catch(() => false); if (window.APEX_COMPUTE_ORIGIN && !/^https?:/.test(url)) url = apiUrl(url.replace(/^https?:\/\/[^/]+/, '')); }
  if(window.APEX_SNAPSHOT_MODE && Date.now()-snapshotCheckedAt>=60000)invalidateSnapshotData();
  const parsed = new URL(url, window.location?.href || 'http://localhost');
  const refreshing=parsed.searchParams.get('fresh')==='true'||parsed.searchParams.get('refresh')==='1';
  const identity=new URL(parsed);identity.searchParams.delete('fresh');identity.searchParams.delete('refresh');identity.searchParams.sort();
  const family=/^\/api\/(events|session|telemetry)$/.test(parsed.pathname)?window.APEX_SOURCE_VERSION:/^\/api\/(race|qualifying)-corners$/.test(parsed.pathname)?window.APEX_MEASUREMENT_VERSION:window.APEX_BACKEND_VERSION;
  const cacheKey='source-'+(family||window.APEX_DATA_VERSION||'unversioned')+':'+(window.APEX_SNAPSHOT_MODE?snapshotGeneration+':':'')+identity.href;
  const liveCalendar = parsed.pathname === '/api/events'
    && Number(parsed.searchParams.get('year')) >= new Date().getFullYear();
  const cached = liveCalendar||refreshing ? null : await storedData(cacheKey);
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (cached) return cached; // loadApiData clones once per consumer.
  if(refreshing&&window.APEX_SNAPSHOT_MODE)invalidateSnapshotData();
  const prepared = refreshing&&!window.APEX_SNAPSHOT_MODE?null:await preparedData(url).catch(() => null);
  if (prepared?.availability === 'unavailable') {
    const error = new Error(prepared.detail || 'The timing source is unavailable for this measurement.');
    error.status = 422;
    throw error;
  }
  if (prepared) { void cacheData(cacheKey, structuredClone(prepared), 120000); return prepared; }
  let response, data;
  try {
    response = await fetchSessionData(url, options);
    data = await readApiResponse(response);
    if (!response.ok) { const error=new Error(data.detail || `Data unavailable (${response.status})`);error.status=response.status;throw error; }
  } catch(error) {
    if(parsed.pathname!=='/api/events'||options.signal?.aborted||error.name==='AbortError')throw error;
    // A saved schedule must remain usable during an upstream outage. Never
    // cache it as fresh live status: the next calendar load retries the API.
    const year=Number(parsed.searchParams.get('year'));
    if(!Number.isInteger(year)||year<2014||year>new Date().getFullYear()+1)throw error;
    const snapshot=await fetch(`assets/data/events/${year}.json`,{signal:options.signal,cache:'no-cache'});
    if(!snapshot.ok)throw error;
    const calendar=await snapshot.json();
    if(!Array.isArray(calendar)||!calendar.length)throw error;
    return calendar.map(event=>({...event,calendar_status_source:'saved-schedule'}));
  }
  if (!liveCalendar && !/no-store/i.test(response.headers.get('cache-control') || '') && data.position_complete !== false) {
    const year = Number(new URL(url, window.location?.href || 'http://localhost').searchParams.get('year'));
    const historical = year > 0 && year < new Date().getFullYear();
    const suppliedTTL=Number(response.headers.get('x-data-ttl'));
    const ttl=Number.isFinite(suppliedTTL)&&suppliedTTL>0?Math.min(suppliedTTL,30*86400)*1000:historical?30*86400000:120000;
    void cacheData(cacheKey, structuredClone(data), ttl);
  }
  return data;
}
// This is a schedule, never evidence that a session has finished.
window.apexCalendarThrough = 2027;
const futureCalendars = new Map();
async function preseasonCalendar(year) {
  if (!Number.isInteger(year) || year < 2027 || year > new Date().getFullYear()+1) return null;
  if (!futureCalendars.has(year)) {
    const request = fetch('assets/data/preseason/' + year + '.json', {cache:'no-cache'})
      .then(r => r.ok ? r.json() : null)
      .then(data => data?.year === year && data.rounds?.length ? data : null).catch(() => null);
    futureCalendars.set(year, request);
    request.then(data => { if (!data) futureCalendars.delete(year); });
  }
  const data = structuredClone(await futureCalendars.get(year));
  if (data) {
    const next = data.rounds.find(r => Date.parse(r.sessions.find(s => s.name === 'Race')?.end || r.start) > Date.now());
    for (const r of data.rounds) r.status = r === next ? 'next' : r.round < (next?.round ?? Infinity) ? 'pending' : 'upcoming';
  }
  return data;
}
window.apexPreseason = preseasonCalendar;

let testingIndex;
async function testingEvents(year) {
  if (year >= 2027) {
    const schedule = await preseasonCalendar(year);
    return (schedule?.testing || []).map((event, i) => ({
      round:90+i, name:event.name, testing:true, location:event.locality, country:event.country,
      sessions:event.sessions.map(s=>s.name), session_dates:Object.fromEntries(event.sessions.map(s=>[s.name,s.start]))
    }));
  }
  if (year < 2018) return [];
  testingIndex ||= fetch('assets/data/testing/index.json',{cache:'no-cache'}).then(r=>{
    if (!r.ok) throw new Error('Testing calendar unavailable');
    return r.json();
  }).catch(error=>{ testingIndex=null; throw error; });
  return (await testingIndex)[year] || [];
}
window.apexTestingEvents=testingEvents;

const testingFiles=new Map();
async function testingFile(name) {
  if (!testingFiles.has(name)) {
    if (testingFiles.size>=5) testingFiles.delete(testingFiles.keys().next().value);
    const file=(await testingIndex)?.files?.[name];
    const url=file ? 'assets/data/local-telemetry/'+encodeURIComponent(file) : 'assets/data/testing/'+encodeURIComponent(name)+'.json.gz';
    testingFiles.set(name,fetch(url).then(r=>{
      if (!r.ok) throw new Error('Could not load testing data. Retry.');
      return readSavedJson(r);
    }).catch(error=>{testingFiles.delete(name);throw error;}));
  }
  return testingFiles.get(name);
}
async function testingData(params) {
  const event=(await testingEvents(+params.get('year'))).find(e=>e.round===+params.get('round') && e.name===params.get('gp'));
  const file=event?.packs?.[params.get('session')];
  if (!file) throw new Error('Calendar only. No recorded testing session is available for this day.');
  return testingFile(file);
}
async function testingTrace(params) {
  const data=await testingData(params);
  const name=data.traces[params.get('driver')];
  const lap=name && (await testingFile(name))[params.get('lap')];
  if (!lap) throw new Error('No car telemetry recorded for this test lap.');
  const [start,rows]=lap;
  let distance=0;
  const samples=rows.map(([ms,Speed,Throttle,Brake,RPM,nGear,DRS,X,Y],i)=>{
    if (i) distance+=Speed*(ms-rows[i-1][0])/3600;
    return {ElapsedSeconds:ms/1000,Timestamp:(start+ms)/1000,Distance:distance,Speed,Throttle,Brake,RPM,nGear,DRS,X,Y};
  });
  return {samples,source:'FastF1',corners:data.corners};
}
function archivedTest(params) {
  return +params.get('round')>=90 && +params.get('year')<2027 && /^Day \d+$/.test(params.get('session'));
}


async function withSchedule(url) {
  const parsed = new URL(url, window.location?.href || "http://localhost");
  const year = Number(parsed.searchParams.get('year'));
  if (parsed.pathname === '/api/session' && archivedTest(parsed.searchParams)) return testingData(parsed.searchParams);
  if (parsed.pathname !== '/api/events' || year < 2027) return requestApiData(url);
  let events, failure;
  try { events = await requestApiData(url); } catch (error) { failure = error; }
  const schedule = await preseasonCalendar(year);
  if (!schedule) {
    if (failure) throw failure;
    return events;
  }
  const convert = (r, round) => ({round, name:r.name, country:r.country, location:r.locality,
    date:r.date || r.sessions.at(-1).start.slice(0,10), sessions:r.sessions.map(s=>s.name),
    session_dates:Object.fromEntries(r.sessions.map(s=>[s.name,s.start])), calendar_status_source:'saved-schedule'});
  const races = events?.length ? events : schedule.rounds.map(r => convert(r, r.round));
  const tests = schedule.testing.map((t,i)=>({
    ...convert(t,90+i), ...races.find(r=>r.name===t.name && +r.round===90+i), testing:true
  }));
  return [...tests, ...races.filter(r=>!tests.some(t=>t.name===r.name))];
}

async function loadApiData(url, options = {}) {
  if (!pendingApiData.has(url)) {
    const pending = withSchedule(url).finally(() => pendingApiData.delete(url));
    pendingApiData.set(url, pending);
  }
  const pending=pendingApiData.get(url);
  const data = options.signal?await new Promise((resolve,reject)=>{
    const abort=()=>reject(new DOMException('Aborted','AbortError'));
    options.signal.addEventListener('abort',abort,{once:true});
    if(options.signal.aborted)abort();
    pending.then(resolve,reject).finally(()=>options.signal.removeEventListener('abort',abort));
  }):await pending;
  if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return structuredClone(data);
}
window.apexDataRequest=(path,signal)=>loadApiData(apiUrl(path),{signal});
// Optional, versioned snapshot. A missing expanded batch must not trigger a
// live computation from the published dashboard.
window.apexPreparedSpeedBatch=path=>preparedData(apiUrl(path));
window.apexMeasurementRequest=(path,signal)=>loadApiData(new URL(path,window.location.href).href,{signal});

function notify(message, tone = 'error') {
  const toast = $('#appToast');
  if (!toast) return;
  window.clearTimeout(toastTimer);
  const text=document.createElement('span'),dismiss=document.createElement('button');
  text.textContent=String(message || 'Something went wrong.');
  dismiss.type='button';dismiss.textContent='Dismiss';dismiss.setAttribute('aria-label','Dismiss notification');
  const hide=()=>{toast.classList.remove('is-visible');toast.hidden=true;};dismiss.onclick=hide;toast.replaceChildren(text,dismiss);
  toast.dataset.tone = tone;
  toast.hidden=false;toast.classList.add('is-visible');
  // Errors remain until dismissed; there is no reading-time deadline.
  if(tone!=='error')toastTimer = window.setTimeout(hide, 8000);
}

function scheduleDrawAll() {
  if (redrawFrame) return;
  redrawFrame = window.requestAnimationFrame(() => {
    redrawFrame = 0;
    if (loaded.length) drawAll();
  });
}

const COUNTRY_FLAG_CODES = Object.freeze({
  australia: 'AU',
  austria: 'AT',
  azerbaijan: 'AZ',
  bahrain: 'BH',
  belgium: 'BE',
  brazil: 'BR',
  canada: 'CA',
  china: 'CN',
  france: 'FR',
  germany: 'DE',
  'great britain': 'GB',
  hungary: 'HU',
  india: 'IN',
  italy: 'IT',
  japan: 'JP',
  korea: 'KR',
  malaysia: 'MY',
  mexico: 'MX',
  monaco: 'MC',
  netherlands: 'NL',
  portugal: 'PT',
  qatar: 'QA',
  russia: 'RU',
  'saudi arabia': 'SA',
  singapore: 'SG',
  'south korea': 'KR',
  spain: 'ES',
  turkey: 'TR',
  'united arab emirates': 'AE',
  'united kingdom': 'GB',
  'united states': 'US',
  usa: 'US',
});

const GRAND_PRIX_FLAG_RULES = Object.freeze([
  ['70th anniversary', 'GB'],
  ['abu dhabi', 'AE'],
  ['australian', 'AU'],
  ['austrian', 'AT'],
  ['azerbaijan', 'AZ'],
  ['bahrain', 'BH'],
  ['belgian', 'BE'],
  ['brazilian', 'BR'],
  ['british', 'GB'],
  ['canadian', 'CA'],
  ['chinese', 'CN'],
  ['dutch', 'NL'],
  ['eifel', 'DE'],
  ['emilia romagna', 'IT'],
  ['european', 'AZ'],
  ['french', 'FR'],
  ['german', 'DE'],
  ['hungarian', 'HU'],
  ['indian', 'IN'],
  ['italian', 'IT'],
  ['japanese', 'JP'],
  ['korean', 'KR'],
  ['las vegas', 'US'],
  ['malaysian', 'MY'],
  ['mexico', 'MX'],
  ['miami', 'US'],
  ['monaco', 'MC'],
  ['pacific', 'JP'],
  ['portuguese', 'PT'],
  ['qatar', 'QA'],
  ['russian', 'RU'],
  ['sakhir', 'BH'],
  ['san marino', 'IT'],
  ['saudi arabian', 'SA'],
  ['singapore', 'SG'],
  ['sao paulo', 'BR'],
  ['spanish', 'ES'],
  ['styrian', 'AT'],
  ['turkish', 'TR'],
  ['tuscan', 'IT'],
  ['united states', 'US'],
]);

function normalizedPlaceName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}



function grandPrixCountryCode(event) {
  const country = normalizedPlaceName(event?.country);
  const eventName = normalizedPlaceName(event?.name);
  return COUNTRY_FLAG_CODES[country]
    || GRAND_PRIX_FLAG_RULES.find(([name]) => eventName.includes(name))?.[1];
}

function escapeUI(value) {
  return ApexChartKit.escapeHtml(value);
}

// Every dropdown shows a flag for a Grand Prix and a face for a driver: from the option's data-country / data-driver when
// the page sets them, otherwise from its text ("Abu Dhabi Grand Prix · Sprint", "R20 · Brazilian Grand Prix",
// "HAD · P1", "Andrea Kimi Antonelli · Mercedes"). Anything else (teams, measures, years) stays plain text.
function selectOptionIcon(option) {
  const text = String(option?.textContent || '').trim(), data = option?.dataset || {};
  let country = data.country || '';
  if (!country && /grand prix|\bgp\b/i.test(text)) country = grandPrixCountryCode({name: text.replace(/^R\d+\s*·\s*/, '')}) || '';
  if (/^[A-Z]{2}$/.test(country)) return `<img class="gp-flag" src="assets/flags/${country.toLowerCase()}.svg" alt="" width="24" height="18">`;
  const faces = window.apexDriverFaces;
  if (!faces || /grand prix/i.test(text)) return '';
  const first = text.split(' · ')[0].trim();
  let src = null;
  if (data.driver) src = /^[A-Z]{3}$/.test(data.driver) ? faces.srcByCode(data.driver) : faces.src(data.driver);
  else if (/^[A-Z]{3}$/.test(first)) src = faces.srcByCode(first);
  else if (/^\p{Lu}[\p{L}'’-]+(?: [\p{L}'’-]+)+$/u.test(first) && faces.id(first)) src = faces.src(first);
  return src ? `<span class="select-option-face" aria-hidden="true"><img src="${src}" alt="" loading="lazy" decoding="async"></span>` : '';
}

function selectOptionContent(option) {
  return `${selectOptionIcon(option)}<span class="select-option-text">${escapeUI(option?.textContent || 'Select')}</span>`;
}



const $ = s => document.querySelector(s);

function lightThemeActive() {
  return document.documentElement.dataset.theme === 'light';
}

function canvasTheme() {
  // A look other than the default (skins.css) supplies its own chart colours as --chart-* tokens.
  if (typeof document !== 'undefined' && document.documentElement.dataset.skin) {
    const css = getComputedStyle(document.documentElement), v = name => css.getPropertyValue(name).trim();
    if (v('--chart-grid')) return {text: v('--chart-text'), textStrong: v('--chart-text-strong'), grid: v('--chart-grid'), gridStrong: v('--chart-grid-strong'),
      panel: v('--chart-panel'), outline: v('--chart-outline'), mapBase: v('--chart-map-base'), labelStroke: v('--chart-label-stroke'),
      labelFill: v('--chart-label-fill'), crosshair: v('--chart-crosshair')};
  }
  return lightThemeActive() ? {
    text: '#67676e',
    textStrong: 'rgba(20, 25, 32, .82)',
    grid: 'rgba(20, 25, 32, .09)',
    gridStrong: 'rgba(20, 25, 32, .24)',
    panel: '#ffffff',
    outline: 'rgba(20, 25, 32, .22)',
    mapBase: 'rgba(20, 25, 32, .16)',
    labelStroke: 'rgba(250, 251, 252, .96)',
    labelFill: 'rgba(20, 25, 32, .92)',
    crosshair: 'rgba(20, 25, 32, .6)',
  } : {
    text: '#a1a1aa',
    textStrong: 'rgba(255, 255, 255, .72)',
    grid: 'rgba(255, 255, 255, .05)',
    gridStrong: 'rgba(255, 255, 255, .25)',
    panel: '#191a1b',  // Linear card
    outline: 'rgba(255, 255, 255, .22)',
    mapBase: 'rgba(255, 255, 255, .12)',
    labelStroke: '#191a1b',
    labelFill: 'rgba(255,255,255,.92)',
    crosshair: 'rgba(255, 255, 255, .65)',
  };
}

// Timing formatter: seconds -> M:SS.SSS
function time(t) {
  return ApexChartKit.lapClock(t);
}

// Convert Hex to RGBA for canvas gradients
function hexToRgba(hex, alpha = 1) {
  hex = hex.replace('#', '');
  if (hex.length === 3) {
    hex = hex.split('').map(c => c + c).join('');
  }
  const r = parseInt(hex.substring(0, 2), 16);
  const g = parseInt(hex.substring(2, 4), 16);
  const b = parseInt(hex.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Get driver team color
function getDriverColor(code) {
  const display = drivers.find(item => item[0] === code);
  if (!display) return '#777777';
  // Drawn as formula1.com shows it (team-colours.js); the stored colour stays the feed's.
  return typeof window !== 'undefined' && window.apexTeamColour ? window.apexTeamColour(display[3]) : display[3];
}

// Teammates (and two laps by one driver) share a team colour, which made their traces impossible to tell apart. In load
// order, the second lap on a colour takes a lighter shade and the third a darker one; a colour the person chose wins.
function shadeColour(hex, toward, share) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  const n = parseInt(m[1], 16), mix = c => Math.round(c + (toward - c) * share);
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('');
}
function getLapColor(lap) {
  const chosen = lapColorOverrides.get(telemetryKey(lap));
  if (chosen) return chosen;
  const base = lapBaseColour(lap), key = telemetryKey(lap);
  const index = loaded.findIndex(item => telemetryKey(item) === key);
  if (index <= 0) return base;
  const before = loaded.slice(0, index).filter(item => !lapColorOverrides.has(telemetryKey(item)) && lapBaseColour(item) === base).length;
  return before === 0 ? base : before === 1 ? shadeColour(base, 255, .45) : shadeColour(base, 0, .35);
}

function currentQuery() {
  const selectedVal = selectValue($('#gp'));
  const event = calendar.find(item => String(item.round) === String(selectedVal) || item.name === selectedVal) || calendar[0];
  const params = new URLSearchParams();
  params.set('year', selectValue($('#year')));
  if (event) {
    params.set('gp', event.name);
    params.set('round', event.round);
  } else if (selectedVal) {
    params.set('gp', selectedVal);
  }
  params.set('session', selectValue($('#session')));
  // Keep the URL identity in step with lap-boundary and lap-context changes.
  // The API ignores this field, while browsers cannot reuse an older payload.
  params.set('data_schema', CLIENT_DATA_SCHEMA);
  return params;
}

async function readApiResponse(response) {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    // Never show a raw HTML error page as the message.
    const error = platformErrorResponse(response)
      ? new Error(`The hosted server stopped before this session finished computing (HTTP ${response.status}). It usually finishes in the background: retry in a minute.`)
      : new Error(`Server returned ${response.status}: ${/^\s*</.test(body) ? 'an HTML error page' : body.replace(/\s+/g, ' ').trim().slice(0, 140) || 'empty response'}`);
    error.status = response.status;
    throw error;
  }
}

// A lap kept from another year at the same circuit (session-loader.js, carriedLaps) has an `origin`: its year, session,
// driver and sector bests, frozen when it was loaded. Its key names the year, so VER lap 12 of 2024 and of 2025 are two laps.
function telemetryKey(lap) {
  return `${lap.origin ? `${lap.origin.year}${lap.origin.week || ''}${lap.origin.session ? ' ' + lap.origin.session : ''}/` : ''}${lap.code}:${lap.lap}`;
}
// Short session names for kept laps: "Practice 2" → FP2, "Sprint Qualifying" → SQ.
function shortSessionName(name) {
  const text = String(name || '');
  const practice = /^Practice (\d)$/i.exec(text);
  return practice ? 'FP' + practice[1] : ({'Qualifying': 'Q', 'Sprint Qualifying': 'SQ', 'Sprint Shootout': 'SQ'})[text] || text;
}
// How a lap's driver is written wherever laps from two sessions can meet: "VER" in its own session, "VER 2024" when kept
// from another year, "VER FP2" from another session of this year, "VER 2024 Q" when both differ.
function lapName(lap) {
  if (!lap.origin) return lap.code;
  const parts = [lap.code];
  if (lap.origin.year !== sessionYear) parts.push(lap.origin.year);
  if (lap.origin.week) parts.push(lap.origin.week);
  if (lap.origin.session && (lap.origin.week || lap.origin.session !== loadedSessionName)) parts.push(shortSessionName(lap.origin.session));
  return parts.length > 1 ? parts.join(' ') : `${lap.code} ${lap.origin.year}`;
}
// The driver as entered in the lap's own session (a kept lap's team can differ from this year's).
function lapDriver(lap) {
  return lap.origin ? lap.origin.driver : realDrivers.get(lap.code);
}
function lapBaseColour(lap) {
  if (!lap.origin) return getDriverColor(lap.code);
  const colour = lap.origin.driver?.team_color;
  if (!colour) return '#777777';
  const hex = /^#/.test(colour) ? colour : '#' + colour;
  return typeof window !== 'undefined' && window.apexTeamColour ? window.apexTeamColour(hex) : hex;
}

// Team marks are resolved by the session's team, never by a driver's current team: a historical session keeps its team's
// mark. They are drawn by team-marks.js (the teams' own logos are trademarks the site does not publish).
function teamLogoMarkup(teamName, number) {
  // A driver of the loaded session with a photo: the photo on the team colour; otherwise the team mark with the number.
  const driver = number != null && number !== '' && typeof realDrivers !== 'undefined' ? [...realDrivers.values()].find(d => String(d.number) === String(number) && (!teamName || String(d.team || '').toLowerCase() === String(teamName).toLowerCase())) : null;
  const src = driver && window.apexDriverFaces?.src(driver.name);
  // One element: the photo itself on the team colour (its background shows through the cut-out).
  if (src) return `<img class="driver-face" src="${src}" alt="" aria-hidden="true" loading="lazy" decoding="async" style="--team:${escapeUI(window.apexTeamColour?.(driver.team_color) || driver.team_color || '#777')}">`;
  return window.ApexTeamMarks?.teamMarkMarkup(teamName, number) || '<span class="team-logo" aria-hidden="true"><i class="team-logo-fallback"></i></span>';
}

function compoundBadgeMarkup(compound) {
  const name = String(compound || '').trim().toLowerCase();
  const letter = ({soft:'S', medium:'M', hard:'H', intermediate:'I', inter:'I', wet:'W'})[name];
  const spec = letter && [letter, ApexChartKit.tyreColour(name)];
  if (!spec) return `<span class="compound-label">${escapeUI(compound || 'Unknown')}</span>`;
  return `<svg class="compound-badge" viewBox="0 0 32 32" role="img" aria-label="${name}" width="26" height="26"><title>${name}</title><circle cx="16" cy="16" r="15" fill="#202124"/><circle cx="16" cy="16" r="12" fill="none" stroke="${spec[1]}" stroke-width="3" stroke-dasharray="31.7 6" transform="rotate(-76 16 16)"/><text x="16" y="16.5" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="15" font-weight="700">${spec[0]}</text></svg>`;
}


function traceLapIsVisible(lap) {
  return !hiddenTraceKeys.has(telemetryKey(lap));
}

function visibleTraceLaps() {
  return loaded.map((lap, index) => ({ lap, index })).filter(({ lap }) => traceLapIsVisible(lap));
}
