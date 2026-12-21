/* Session analysis: custom selects, race calendar and the session loader. */
// Populate select utilities
function selectValue(select) {
  return select && customSelectValues.has(select) ? customSelectValues.get(select) : (select?.value || '');
}

function selectCustomOption(optionButton) {
  const shell = optionButton.closest('.select-shell');
  const select = shell?.querySelector('select');
  const trigger = shell?.querySelector('.select-trigger');
  const ownerId = shell?.parentElement?.closest('[id]')?.id;
  const fieldName = select?.getAttribute('aria-label');
  const optionIndex = Number(optionButton.getAttribute('data-select-index'));
  if (!select || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= select.options.length) return;
  if (select.disabled || select.options[optionIndex].disabled) return;
  customSelectValues.set(select, select.options[optionIndex].value);
  select.selectedIndex = optionIndex;
  closeSelectMenu(shell);
  syncSelectUI(select);
  if (select.id !== 'session') select.dispatchEvent(new Event('change', { bubbles: true }));
  // The session menu does not fire change (choosing one is not loading it), so the Load button's label is updated here.
  else if (typeof markPendingSelection === 'function') markPendingSelection();
  // A change handler may rebuild its view and replace this selector before focus returns.
  const owner = (ownerId && document.getElementById(ownerId)) || document;
  const replacement = trigger?.isConnected ? trigger :
    (document.getElementById(select.id) || [...owner.querySelectorAll('select')].find(node => fieldName && node.getAttribute('aria-label') === fieldName))?.closest('.select-shell')?.querySelector('.select-trigger');
  replacement?.focus({preventScroll: true});
}

/**
 * Driver codes, numbers and colours reach HTML attributes and inline styles throughout the page, so they are
 * reduced to what they can legitimately contain where the data comes in. Names are escaped where they are shown.
 */
function safeDriver(driver) {
  if (!driver || typeof driver !== 'object') return null;
  const code = String(driver.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (!code) return null;
  const color = /^#?[0-9a-f]{6}$/i.test(String(driver.team_color ?? '')) ? '#' + String(driver.team_color).replace('#', '') : '#8b8b93';
  const number = /^\d{1,3}$/.test(String(driver.number ?? '')) ? driver.number : '';
  return {...driver, code, number, team_color: color};
}

function populate(select, values, valueFor = x => x, labelFor = x => x, selectedValue = null) {
  customSelectValues.delete(select);
  select.innerHTML = values.map(val => `<option value="${escapeUI(valueFor(val))}">${escapeUI(labelFor(val))}</option>`).join('');
  if (selectedValue !== null) select.value = selectedValue;
  syncSelectUI(select);
}

function syncSelectUI(select) {
  const shell = select?.closest('.select-shell');
  const trigger = shell?.querySelector('.select-trigger');
  const menu = shell?.querySelector('.select-menu');
  if (!trigger || !menu) return;
  const options = [...select.options];
  const selectedOption = options.find(option => option.value === selectValue(select)) || options[0];
  trigger.querySelector('span').innerHTML = selectOptionContent(selectedOption);
  trigger.disabled = select.disabled;
  trigger.setAttribute('aria-expanded', String(shell.classList.contains('is-open')));
  // Keep one native source of truth. Build the duplicate list only when the popup opens.
  if (!shell.classList.contains('is-open')) {
    menu.replaceChildren();
    return;
  }
  menu.innerHTML = options.map((option, optionIndex) => `
    <button type="button" role="option" tabindex="-1" aria-selected="${option === selectedOption}" ${option.disabled ? 'disabled aria-disabled="true"' : ''} data-select-index="${optionIndex}" data-select-value="${encodeURIComponent(option.value)}" onclick="selectCustomOption(this)">
      ${selectOptionContent(option)}
    </button>`).join('');
}

function closeSelectMenu(shell) {
  const menu = shell?.querySelector('.select-menu');
  if (typeof menu?.hidePopover === 'function' && menu.matches(':popover-open')) menu.hidePopover();
  shell?.classList.remove('is-open');
  shell?.querySelector('.select-trigger')?.setAttribute('aria-expanded', 'false');
}

function positionSelectMenu(shell) {
  const menu = shell.querySelector('.select-menu'), trigger = shell.querySelector('.select-trigger');
  if (!menu?.hasAttribute('popover')) return;
  // The trigger is the value part of a chip ("Season 2026"); the menu lines up with the whole chip.
  const chip = trigger.closest('.control-field');
  const anchor = (chip || trigger).getBoundingClientRect(), gutter = 8;
  if (anchor.bottom < gutter || anchor.top > innerHeight - gutter) { closeSelectMenu(shell); return; }
  // Measurements include the page zoom; inline styles are applied in layout px.
  const page = document.documentElement;
  const zoom = page?.offsetWidth ? page.getBoundingClientRect().width / page.offsetWidth || 1 : 1;
  menu.style.minWidth = Math.min(anchor.width, innerWidth - gutter * 2) / zoom + 'px';
  // A chip's menu is exactly as wide as the chip, so both edges line up; long names shorten with an ellipsis.
  if (chip) menu.style.width = Math.min(anchor.width, innerWidth - gutter * 2) / zoom + 'px';
  else menu.style.removeProperty('width');
  menu.style.maxHeight = Math.max(80, innerHeight - gutter * 2) / zoom + 'px';
  // Opening animations scale the painted rectangle. Position from the final
  // layout size so a long menu remains inside the viewport after it animates.
  const width = menu.offsetWidth * zoom, height = menu.offsetHeight * zoom;
  const below = innerHeight - anchor.bottom - gutter - 4;
  const top = height <= below ? anchor.bottom + 4 : height + gutter + 4 <= anchor.top ? anchor.top - height - 4 : Math.max(gutter, innerHeight - height - gutter);
  menu.style.left = Math.max(gutter, Math.min(anchor.left, innerWidth - width - gutter)) / zoom + 'px';
  menu.style.top = top / zoom + 'px';
}

function enhanceSelect(select) {
  const shell = select.closest('.select-shell');
  if (!shell || shell.dataset.enhanced === 'true') return;
  shell.dataset.enhanced = 'true';
  select.classList.add('native-select-proxy');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  shell.insertAdjacentHTML('beforeend', `
    <button class="select-trigger" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false"><span>Select</span><i aria-hidden="true"></i></button>
    <div class="select-menu" role="listbox"></div>`);
  const trigger = shell.querySelector('.select-trigger');
  const menu = shell.querySelector('.select-menu');
  // The top layer lets all four rounded corners escape the sidebar's clipping.
  if (typeof menu.showPopover === 'function') menu.setAttribute('popover', 'manual');
  const label = document.querySelector(`label[for="${select.id}"]`);
  if (label) {
    label.id = `${select.id}Label`;
    trigger.setAttribute('aria-labelledby', label.id);
    menu.setAttribute('aria-labelledby', label.id);
  }
  menu.id = `${select.id}Options`;
  trigger.setAttribute('aria-controls', menu.id);
  const close = () => closeSelectMenu(shell);
  // A value set by code (a command, a link handler) changes the native select without the menu: the remembered pick
  // would otherwise win in selectValue() and the button keep the old label. Capture runs before the page's handlers.
  select.addEventListener('change', () => {
    if (customSelectValues.has(select) && customSelectValues.get(select) !== select.value) customSelectValues.delete(select);
    syncSelectUI(select);
  }, true);
  trigger.addEventListener('click', event => {
    event.stopPropagation();
    document.querySelectorAll('.select-shell.is-open').forEach(openShell => {
      if (openShell !== shell) {
        closeSelectMenu(openShell);
      }
    });
    const open = shell.classList.toggle('is-open');
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      syncSelectUI(select);
      // A report refresh can replace the picker during this click.
      if (!menu.isConnected) return;
      if (typeof menu.showPopover === 'function') menu.showPopover();
      positionSelectMenu(shell);
      const selected = menu.querySelector('[aria-selected="true"]');
      selected?.focus({ preventScroll: true });
      if (selected) menu.scrollTop = selected.offsetTop - (menu.clientHeight - selected.offsetHeight) / 2;
    } else close();
  });
  let searchPrefix = '', lastSearchAt = 0;
  menu.addEventListener('keydown', event => {
    const items = [...menu.querySelectorAll('[data-select-value]:not(:disabled)')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + direction + items.length) % items.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      close();
      trigger.focus({ preventScroll: true });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
      trigger.focus();
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== ' ') {
      event.preventDefault();
      const now = Date.now();
      searchPrefix = now - lastSearchAt < 700 ? searchPrefix + event.key : event.key;
      lastSearchAt = now;
      const labels = items.map(item => item.textContent.trim().toLocaleLowerCase());
      // Search in display order after the focused option, cycling repeated keys.
      const order = items.map((_, offset) => (index + 1 + offset) % items.length);
      let match = order.find(i => labels[i].startsWith(searchPrefix.toLocaleLowerCase()));
      if (match === undefined && searchPrefix.length > 1) {
        searchPrefix = event.key;
        match = order.find(i => labels[i].startsWith(searchPrefix.toLocaleLowerCase()));
      }
      if (match !== undefined) items[match].focus();
    }
  });
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!shell.classList.contains('is-open')) trigger.click();
      else menu.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    } else if (event.key === 'Escape') close();
  });
  syncSelectUI(select);
}

window.enhanceSelect = enhanceSelect;
window.syncSelectUI = syncSelectUI;
window.selectCustomOption = selectCustomOption;

// Calendar API Loader
async function loadCalendar() {
  const generation = ++calendarGeneration;
  if (calendarRequest) calendarRequest.abort();
  calendarRequest = new AbortController();
  const year = selectValue($('#year'));
  queueMicrotask(() => syncSelectUI($('#gp')));
  customSelectValues.delete($('#gp'));
  $('#gp').innerHTML = '<option>Loading calendar…</option>';
  try {
    const payload = await loadApiData(apiUrl(`/api/events?year=${year}`), { signal: calendarRequest.signal });
    if (generation !== calendarGeneration || year !== selectValue($('#year'))) return;
    const tests = +year < 2027 && typeof testingEvents === 'function' ? await testingEvents(+year).catch(()=>[]) : [];
    if (generation !== calendarGeneration || year !== selectValue($('#year'))) return;
    calendar = tests.length ? [...tests,...payload.filter(event=>!event.testing)] : payload;
    $('#gp').innerHTML = calendar.map(event => `<option value="${event.round}" data-country="${grandPrixCountryCode(event) || ''}">${event.testing ? "" : "R"+event.round+" · "}${escapeUI(event.name)}</option>`).join('');
    syncSelectUI($('#gp'));
    if (!selectLoadedCircuit()) selectLatestCompletedEvent();
  } catch (error) {
    if (generation !== calendarGeneration || error.name === 'AbortError') return;
    $('#gp').innerHTML = '<option value="">Calendar unavailable — retry season</option>';
    syncSelectUI($('#gp'));
    notify(`Could not load calendar. ${error.message}`);
    throw error;
  }
}

// Session timestamps are UTC; one without an offset must not be read as the visitor's local time (chart-kit.js).
function parsedSessionTimestamp(value) {
  return ApexChartKit.parseUtc(value);
}

function latestCompletedSelection(events, now = Date.now()) {
  let latest = null;
  (events || []).forEach((event, eventIndex) => {
    (event.sessions || []).forEach((session, sessionIndex) => {
      const status = String(event.session_statuses?.[session] || '').toLowerCase();
      if (['cancelled', 'interrupted', 'aborted', 'suspended'].includes(status)) return;
      const timestamp = parsedSessionTimestamp(
        event.session_end_dates?.[session] || event.session_dates?.[session]
      );
      // A calendar saved before the weekend still says "upcoming" after the session has run: three hours past its scheduled end,
      // the clock wins over that stale status.
      if (status === 'upcoming' && !(timestamp < now - 3 * 3600000)) return;
      // A missing finish flag can leave a published weekend marked unknown, and a red-flagged session can stay "live" past its
      // scheduled end. After 36 hours, it is safe to offer either as the default; this only changes the selection and never
      // fetches its data automatically.
      if ((status === 'unknown' || status === 'live') && !(timestamp < now - 36 * 3600000)) return;
      if (!Number.isFinite(timestamp) || timestamp > now) return;
      if (!latest || timestamp > latest.timestamp) {
        latest = { event, session, timestamp, eventIndex, sessionIndex };
      }
    });
  });
  if (latest) return latest;

  // Older calendars can lack session timestamps. Use only weekends whose
  // event date has passed, and keep future seasons on their opening session.
  const completedEvents = (events || []).filter(event => {
    const eventDate = parsedSessionTimestamp(`${event.date || ''}T23:59:59Z`);
    return Number.isFinite(eventDate) && eventDate <= now
      && !Object.keys(event.session_dates || {}).length
      && !Object.keys(event.session_end_dates || {}).length;
  });
  const event = completedEvents.at(-1) || events?.find(candidate =>
    candidate.sessions?.some(session => !['cancelled', 'interrupted', 'aborted', 'suspended'].includes(
      String(candidate.session_statuses?.[session] || '').toLowerCase()
    ))) || events?.[0] || null;
  const sessions = (event?.sessions || []).filter(session =>
    !['cancelled', 'interrupted', 'aborted', 'suspended'].includes(
      String(event.session_statuses?.[session] || '').toLowerCase()
    ));
  return event ? {
    event,
    session: completedEvents.length ? sessions.at(-1) : sessions[0],
    timestamp: NaN,
  } : null;
}

function verifiedTireNominations(year, eventName, reported) {
  if (year !== 2026) return reported;
  const name = String(eventName || '').toLowerCase();
  // Pirelli's confirmed 2026 allocations override older venue heuristics in
  // the separately deployed telemetry API.
  if (['barcelona', 'catalunya', 'dutch', 'netherlands', 'zandvoort',
    'spanish', 'madrid', 'bahrain', 'sepang'].some(venue => name.includes(venue))) {
    return ['C2', 'C3', 'C4'];
  }
  return reported;
}

function orderedWeekendSessions(event, year = Number(selectValue($('#year')))) {
  const sprint = (event?.sessions || []).some(name => /sprint/i.test(name));
  const order = sprint
    ? year >= 2024
      ? ['Practice 1','Sprint Qualifying','Sprint Shootout','Sprint','Qualifying','Race']
      : year === 2023
        ? ['Practice 1','Qualifying','Sprint Shootout','Sprint Qualifying','Sprint','Race']
        : ['Practice 1','Qualifying','Practice 2','Sprint','Race']
    : ['Practice 1','Practice 2','Practice 3','Qualifying','Race'];
  const rank = name => { const index = order.indexOf(name); return index < 0 ? 99 : index; };
  return [...(event?.sessions || [])].sort((a,b) => {
    const startA = parsedSessionTimestamp(event.session_dates?.[a]);
    const startB = parsedSessionTimestamp(event.session_dates?.[b]);
    return Number.isFinite(startA) && Number.isFinite(startB) && startA !== startB
      ? startA - startB : rank(a) - rank(b);
  });
}

// The published site has no live API: it can open only the sessions that were prepared and published.
// Sessions it does not have are labelled in the menu instead of failing after Load is pressed.
const SESSION_ALIASES = {q: 'qualifying', r: 'race', fp1: 'practice 1', fp2: 'practice 2', fp3: 'practice 3', sq: 'sprint qualifying', s: 'sprint'};
const publishedSessionId = (year, gp, session) => {
  const name = String(session).toLowerCase();
  return [year, String(gp).toLowerCase(), SESSION_ALIASES[name] || name].join('|');
};
let publishedSessions = null; // Set of ids once known; null while unknown or when the page is not a snapshot.
// Share the readers' promises. Only inspect publication metadata when the disclosure opens.
if(typeof window!=='undefined')window.apexWeekendAvailability=async(year,gp,sessions)=>{
  const read=path=>fetch('assets/data/'+path+'/index.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);
  const [captures,prerendered,prepared,local,native]=await Promise.all([
    localCaptureIndex ||= read('local-captures'), prerenderedIndex ||= read('prerendered'),
    preparedSessionIndex ||= read('sessions'),localTelemetryIndex ||= read('local-telemetry'),nativeTelemetryIndex ||= read('telemetry')
  ]);
  const revisions={source:window.APEX_SOURCE_VERSION,compatible:window.APEX_SNAPSHOT_COMPATIBILITY?.sourceRevision};
  const laps=publishedSessionIds({captures,prerendered,prepared},revisions);
  const traces=new Set(), performance=new Set();
  for(const index of [local,native])for(const key of Object.keys(index?.entries||{})){
    const revision=index.entrySourceRevisions?.[key]||index.sourceRevision;
    if(revision===revisions.source||revisions.compatible?.includes(revision))traces.add(publishedSessionId(...key.split(':').slice(0,3)));
  }
  for(const index of [captures,prerendered])for(const [key,entry] of Object.entries(index?.entries||{})){
    if(!key.startsWith('/api/performance'))continue;
    const revision=entry.backendRevision||index.backendRevision;
    if(revision!==window.APEX_BACKEND_VERSION&&!window.APEX_SNAPSHOT_COMPATIBILITY?.backendRevision?.includes(revision))continue;
    const params=new URLSearchParams(key.split('?')[1]);
    if(params.has('session'))performance.add(publishedSessionId(params.get('year'),params.get('gp'),params.get('session')));
  }
  return sessions.map(s=>{
    const id=publishedSessionId(year,gp,s.name);
    return [s.name,laps.has(id)?'Published':captures&&prerendered&&prepared?'Unlisted':'Unknown',
      traces.has(id)?'Listed':local&&native?'Unlisted':'Unknown',
      performance.has(id)?'Listed':!['Race','Sprint','Qualifying','Sprint Qualifying'].includes(s.name)?'—':captures&&prerendered?'Unlisted':'Unknown'];
  });
};
function publishedSessionIds(indexes, revisions) {
  const ids = new Set();
  const add = key => {
    const [path, query] = String(key).split('?');
    if (path !== '/api/session') return;
    const params = new URLSearchParams(query);
    if (params.get('year') && params.get('gp') && params.get('session')) ids.add(publishedSessionId(params.get('year'), params.get('gp'), params.get('session')));
  };
  const {captures, prerendered, prepared} = indexes;
  const compatible = revision => revision===revisions.source || revisions.compatible?.includes(revision);
  for(const [key,entry] of Object.entries(captures?.entries||{}))
    if(compatible(entry.sourceRevision||captures.sourceRevision))add(key);
  if (compatible(prerendered?.sourceRevision)) Object.keys(prerendered.entries || {}).forEach(add);
  for (const key of Object.keys(prepared || {})) { // "year:gp:session"
    const [year, gp, session] = key.split(':');
    if (year && gp && session) ids.add(publishedSessionId(year, gp, session));
  }
  return ids;
}
let publishedSessionsChecked = false;
let publicationCheck = null;
async function loadPublishedSessions() {
  if (!window.APEX_SNAPSHOT_MODE || window.APEX_LOCAL_MODE) return;
  if (publicationCheck) return publicationCheck;
  publicationCheck = checkPublishedIndexes().finally(() => { publicationCheck = null; });
  return publicationCheck;
}
async function checkPublishedIndexes() {
  if (!snapshotCheckedAt) snapshotCheckedAt = Date.now();
  const get = path => fetch(path, {cache: 'no-cache'}).then(r => r.ok ? r.json() : null).catch(() => null);
  // The capture and prerendered indexes are the ones the data reader (session-state.js) loads: the first check shares its
  // download (they are 2 MB and 0.6 MB of JSON, and every page used to fetch the capture index twice); a later check (the
  // minute's refresh) fetches them afresh and hands the new copies to the reader too.
  const refresh = publishedSessionsChecked; publishedSessionsChecked = true;
  if (refresh || !localCaptureIndex) localCaptureIndex = get('assets/data/local-captures/index.json');
  if (refresh || !prerenderedIndex) prerenderedIndex = get('assets/data/prerendered/index.json');
  const [captures, prerendered, prepared] = await Promise.all([localCaptureIndex, prerenderedIndex, get('assets/data/sessions/index.json')]);
  if (!captures && !prerendered && !prepared) return;
  const next=publishedSessionIds({captures, prerendered, prepared}, {source: window.APEX_SOURCE_VERSION, compatible: window.APEX_SNAPSHOT_COMPATIBILITY?.sourceRevision});
  const changed=publishedSessions && (next.size!==publishedSessions.size || [...next].some(id=>!publishedSessions.has(id)));
  publishedSessions = next;
  if(changed){
    invalidateSnapshotData();
    localCaptureIndex = captures ? Promise.resolve(captures) : null;
    prerenderedIndex = prerendered ? Promise.resolve(prerendered) : null;
    notify('New session data is available. Choose the session and load it; your current comparison is unchanged.', 'info');
  }
  if (calendar.length) populateSessions($('#session').value || null);
}
function sessionMenuLabel(event, year, session) {
  if (event?.packs) return event.packs[session] ? session : session+' · calendar only';
  return publishedSessions && !publishedSessions.has(publishedSessionId(year, event?.name, session)) ? `${session} · not published` : session;
}

function populateSessions(preferredSession = null) {
  const selectedVal = selectValue($('#gp'));
  const event = calendar.find(item => String(item.round) === String(selectedVal) || item.name === selectedVal) || calendar[0];
  const sessions = orderedWeekendSessions(event);
  const year = Number(selectValue($('#year')));
  populate($('#session'), sessions, name => name, name => sessionMenuLabel(event, year, name));
  if (!sessions.length) return;

  const latestForEvent = latestCompletedSelection([event]);
  const target = sessions.includes(preferredSession)
    ? preferredSession
    : sessions.includes(latestForEvent?.session) ? latestForEvent.session : sessions[0];
  $('#session').value = target;
  syncSelectUI($('#session'));
}

function selectLatestCompletedEvent() {
  // Compare timestamps directly instead of relying on calendar ordering. A
  // weekend in progress therefore selects its latest completed session.
  const latest = latestCompletedSelection(calendar);
  if (latest?.event) {
    customSelectValues.delete($('#gp'));
    $('#gp').value = String(latest.event.round);
  }
  syncSelectUI($('#gp'));
  populateSessions(latest?.session || null);
}

// A new season keeps the menus on the circuit on screen (same event name, else the same venue), with the same session, so
// another year of it is one Load away; the laps on screen then stay to compare (carriedLaps).
function selectLoadedCircuit() {
  if (!sessionEventName) return false;
  const event = calendar.find(item => item.name === sessionEventName)
    || (sessionLocation && calendar.find(item => item.location === sessionLocation && !!item.testing === /^Day \d+$/.test(loadedSessionName)));
  if (!event) return false;
  customSelectValues.delete($('#gp'));
  $('#gp').value = String(event.round);
  syncSelectUI($('#gp'));
  populateSessions(loadedSessionName || null);
  return true;
}

// UI State Resets
function clearBeforeSessionLoad() {
  clearTimeout(raceResultRefreshTimer);
  raceResultRefreshAttempts=0;
  drawGeneration++;
  drivers.splice(0, drivers.length);
  realDrivers.clear();
  selected = [];
  loaded = [];
  openStint = {};
  corners = [];
  sessionEventName = '';
  sessionYear = null;
  sessionCircuitKey = null;
  sessionLocation = '';
  openf1SessionKey = null;
  nominatedCompounds = [];
  selectedCornerIndices = new Set();
  automaticStraightIndices = new Set();
  traceZoom = { start: 0, end: 1 };
  zoomDrag = null;
  hiddenTraceKeys.clear();
  dominanceMapHitPoints = [];
  dominanceMapGeometryCache = null;
  telemetryCache.clear();
  sessionSectorGuide = null;
  telemetryRequests.clear();
  lapColorOverrides.clear();
  $('#driverPills').innerHTML = '<span class="section-empty">Load a session to see its drivers.</span>';
  $('#stintPanels').innerHTML = '<span class="section-empty">Select a driver to inspect their runs and laps.</span>';
  $('#sectorRows').innerHTML = '';
  
  const tireCard = $('#tireCard');
  if (tireCard) tireCard.style.display = 'none';
  updateTelemetryVisibility();
}

// Laps on screen that stay when the next session is the same circuit in another session or year, so practice can be set
// against qualifying, or one year against another, lap by lap. Only laps whose telemetry has arrived are kept: a kept lap
// is never fetched again (its session is gone). The circuit is matched by its key when both sessions have one, otherwise
// by event name. A lap from the very session being loaded is dropped: that session's own laps are in it.
function carriedLaps(payload, nextYear, nextSession) {
  if (!loaded.length || !Number.isFinite(sessionYear) || !Number.isFinite(nextYear)) return [];
  const keys = [sessionCircuitKey, payload.circuit_key];
  const sameCircuit = keys.every(Number.isInteger) ? keys[0] === keys[1] : !!payload.event && payload.event === sessionEventName;
  if (!sameCircuit) return [];
  const sectors = ['s1', 's2', 's3'];
  const best = values => { const finite = values.filter(v => Number.isFinite(v) && v > 0); return finite.length ? Math.min(...finite) : null; };
  const personal = code => sectors.map(field => best((realDrivers.get(code)?.laps || []).map(lap => lap[field])));
  const field = sectors.map((_, i) => best([...realDrivers.keys()].map(code => personal(code)[i])));
  return loaded.filter(lap => (lap.origin ? lap.origin.year : sessionYear) !== nextYear
    || (lap.origin ? lap.origin.session : loadedSessionName) !== nextSession
    || (payload.testing && (lap.origin?.event || sessionEventName) !== payload.event)).flatMap(lap => {
    const key = telemetryKey(lap), samples = telemetryCache.get(key);
    if (!samples?.length) return [];
    const driver = realDrivers.get(lap.code);
    const origin = lap.origin || {year: sessionYear, session: loadedSessionName, event: sessionEventName,
      week: sessionEventName.match(/Week (\d+)$/)?.[1] ? 'W'+sessionEventName.split(' ').at(-1) : '',
      driver: driver && {code: driver.code, name: driver.name, number: driver.number, team: driver.team, team_color: driver.team_color},
      sectorBests: {personal: personal(lap.code), session: field}};
    const kept = {...lap, origin};
    return [{lap: kept, samples, colour: lapColorOverrides.get(key), hidden: hiddenTraceKeys.has(key)}];
  });
}

function restoreCarriedLaps(carried) {
  for (const {lap, samples, colour, hidden} of carried) {
    const key = telemetryKey(lap);
    loaded.push(lap);
    telemetryCache.set(key, samples);
    if (colour) lapColorOverrides.set(key, colour);
    if (hidden) hiddenTraceKeys.add(key);
  }
  if (carried.length) {
    const from = [...new Set(carried.map(({lap}) => `${lap.origin.year} ${shortSessionName(lap.origin.session)}`.trim()))].sort().join(', ');
    notify(`Kept ${carried.length} ${carried.length === 1 ? 'lap' : 'laps'} from ${from} to compare.`, 'info');
  }
}

// Main Session API Loader
function reviewedDrivers(drivers, review) {
  return drivers.map(driver => {
    const sets=review?.[driver.code]?.sets;
    if(!sets || !driver.laps) return driver;
    const laps=driver.laps.map(lap=>{
      const i=sets.findLastIndex(([start])=>start<=lap.lap);
      if(i<0)return lap;
      const [start,compound,age]=sets[i];
      return {...lap,stint:i+1,compound,tyre_life:age==null?null:age+lap.lap-start,
        tyre_source:review[driver.code].source};
    });
    return {...driver,laps};
  });
}

async function loadRealSession() {
  const button = $('#loadSession');
  if(button.classList.contains('is-loading')) {
    sessionRequest?.abort();button.disabled=true;button.textContent='Stopping…';return;
  }
  button.disabled = false;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  // Keep the progress label compact enough for split-screen and mobile cards.
  // The full action remains available to assistive technology.
  button.textContent = 'Stop loading';
  button.setAttribute('aria-label', 'Stop loading session');
  setSessionLoading(true);
  if (sessionRequest) sessionRequest.abort();
  sessionRequest = new AbortController();
  const request = sessionRequest;
  const requestedQuery = String(currentQuery());
  
  try {
    const [payload, overviewReady] = await Promise.all([
      loadApiData(apiUrl(`/api/session?${requestedQuery}`), {signal:request.signal}),
      globalThis.ApexLoadOverview ? globalThis.ApexLoadOverview().then(() => true, () => false) : true,
    ]);
    const phaseQuery = new URLSearchParams(requestedQuery);
    const phaseCode = /^(Qualifying|Q)$/i.test(phaseQuery.get('session') || '') ? 'Q'
      : /^(Sprint Qualifying|Sprint Shootout|SQ)$/i.test(phaseQuery.get('session') || '') ? 'SQ' : null;
    if (phaseCode && phaseQuery.get('session') !== phaseCode && payload.drivers?.some(d => d.laps?.some(l => !/^Q[1-3]$/.test(l.phase || '')))) {
      phaseQuery.set('session', phaseCode);
      try {
        const phases = await loadApiData(apiUrl(`/api/session?${phaseQuery}`), {signal:request.signal});
        mergeConfirmedQualifyingPhases(payload, phases);
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        // Missing phase metadata must not prevent loading the original laps.
      }
    }
    if (request !== sessionRequest || requestedQuery !== String(currentQuery())) return;
    if (!Array.isArray(payload.drivers)) throw new Error('No driver data is available for this session yet.');
    payload.drivers = payload.drivers.map(safeDriver).filter(Boolean);
    if (!payload.drivers.length) throw new Error('No driver data is available for this session yet.');
    if (/^(R|Race)$/i.test(phaseQuery.get('session')||'')) {
      const reviews=await fetch('tyre-review.json?v='+encodeURIComponent(globalThis.APEX_BACKEND_VERSION||''),{signal:request.signal})
        .then(r=>r.ok?r.json():null).catch(()=>null);
      if (request !== sessionRequest || request.signal.aborted || requestedQuery !== String(currentQuery())) return;
      const review=reviews?.[phaseQuery.get('year')+' '+phaseQuery.get('gp')];
      if(review) payload.drivers=reviewedDrivers(payload.drivers, review);
    }
    if(payload.lap_data_complete===false || payload.telemetry_complete===false){
      const affected=payload.drivers.filter(d=>d.lap_data_complete===false || d.telemetry_missing_laps?.length).map(d=>d.code);
      notify(`Source laps or telemetry are incomplete${affected.length?' for '+affected.join(', '):''}. Only supported data is shown; missing data is not estimated.`, 'info');
    }
    const query = new URLSearchParams(requestedQuery);
    const carried = carriedLaps(payload, Number(query.get('year')), query.get('session'));
    clearBeforeSessionLoad();
    restoreCarriedLaps(carried);
    if (!overviewReady) notify('The overview could not load. Load the session again to retry. Lap comparisons are still available.', 'info');
    loadedSessionQuery = requestedQuery;
    renderCharts();
    
    realDrivers = new Map(payload.drivers.map(driver => [driver.code, driver]));
    drivers.splice(0, drivers.length, ...payload.drivers.map(driver => [
      driver.code, driver.number, driver.name, driver.team_color, driver.team, driver.position
    ]));
    corners = payload.corners || [];
    sessionEventName = payload.event || '';
    loadedSessionName = payload.session || '';
    sessionYear = Number(new URLSearchParams(requestedQuery).get('year'));
    sessionCircuitKey = Number.isInteger(payload.circuit_key) ? payload.circuit_key : null;
    sessionLocation = payload.location || '';
    openf1SessionKey = Number.isInteger(payload.openf1_session_key) ? payload.openf1_session_key : null;
    nominatedCompounds = verifiedTireNominations(sessionYear, sessionEventName, payload.compounds || []);
    // Archive-free summaries can have complete laps but no CircuitInfo rows.
    // Fetch venue annotations independently and share them with every view.
    if (!corners.length && sessionCircuitKey && !isSepangCircuit()) {
      try {
        const guide = await loadCircuitAnnotations(sessionCircuitKey, sessionYear, request.signal);
        if (request !== sessionRequest || requestedQuery !== String(currentQuery())) return;
        corners = circuitAnnotationRows(guide);
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        console.warn('Circuit annotations unavailable', error.message);
      }
    }
    
    renderDrivers();
    renderTireNomination();
    renderStints();
    renderAll();
    void refreshRaceResults(request,requestedQuery);
  } catch (error) {
    if (error.name !== 'AbortError') {
      const unpublished = /(?:not (?:been )?published|no published)/i.test(error.message || '');
      notify(unpublished
        ? 'Session analysis is not published yet. Choose another session or use local compute.'
        : `Could not load this session. ${error.message} Select Load session to retry.`);
    }
  } finally {
    // A newer request owns the button now. (No return here: a return in finally would swallow an error in flight.)
    if (request === sessionRequest) {
      setSessionLoading(false);
      button.disabled = false;
      button.classList.remove('is-loading');
      button.removeAttribute('aria-busy');
      button.removeAttribute('aria-label');
      button.textContent = 'Load session';
      markPendingSelection();
    }
  }
}

// When the menus name a different session from the one on screen, the button says so ("Load Race") and the loaded
// session's title is marked as still showing, so the two can never be read as one.
function markPendingSelection() {
  const button = $('#loadSession');
  if (!button || button.classList.contains('is-loading')) return;
  const query = typeof loadedSessionQuery === 'string' ? loadedSessionQuery : '';
  const pending = !!query && String(currentQuery()) !== query;
  button.classList.toggle?.('is-pending', pending);
  const session = $('#session')?.selectedOptions?.[0]?.textContent?.split('·')[0].trim();
  button.textContent = pending && session ? `Load ${session}` : 'Load session';
  $('#loadedSessionContext')?.toggleAttribute?.('data-pending', pending);
}

function mergeConfirmedQualifyingPhases(payload, phases) {
  if (!payload.openf1_session_key || payload.openf1_session_key !== phases.openf1_session_key) return;
  for (const driver of payload.drivers || []) {
    const confirmed = phases.drivers?.find(d => d.code === driver.code);
    for (const lap of driver.laps || []) {
      if (/^Q[1-3]$/.test(lap.phase || '')) continue;
      const match = confirmed?.laps?.find(l => l.lap === lap.lap && l.date_start && lap.date_start
        && Date.parse(l.date_start) === Date.parse(lap.date_start));
      if (/^Q[1-3]$/.test(match?.phase || '')) lap.phase = match.phase;
    }
  }
}

function setSessionLoading(value) {
  const analysis=$('.analysis-column'),sidebar=$('#driverSidebar');
  const placeholder = $('#sessionLoadState');
  if (placeholder) {
    placeholder.hidden = !value || Boolean(typeof loadedSessionQuery === 'string' && loadedSessionQuery);
    placeholder.innerHTML = placeholder.hidden ? '' : `<div>${'<i></i>'.repeat(5)}</div>`;
  }
  if(analysis){analysis.inert=value;analysis.setAttribute('aria-busy',String(value));}
  const inspector=$('#sessionInspector');
  if(inspector)inspector.inert=value;
  if(sidebar)sidebar.inert=value||$('main')?.classList.contains('sidebar-collapsed');
}

function setLapSelectionExpanded(expanded, focus = false) {
  const body = $('#lapSelectionBody'), toggle = $('#lapWorkspaceToggle');
  if (!body || !toggle) return;
  body.hidden = !expanded;
  body.inert = !expanded;
  toggle.setAttribute('aria-expanded', String(expanded));
  if (focus) toggle.focus({preventScroll: true});
}

