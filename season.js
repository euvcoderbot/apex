/* Season hub: schedule, results, standings, driver stats, head-to-heads, car upgrades and power-unit usage.
   Data: /api/season (Jolpica classifications plus our calculations), /api/season/upgrades and /api/season/power-units
   (parsed FIA documents), fetched through the same cached data path as the other views. Loaded after the page
   (lazy module), so it never delays the session view. Text from data is always set as text or escaped. */
(() => {
  const kit = globalThis.ApexChartKit; // chart-kit.js: statistics, ticks, lap times, tyre colours, chart keys
  // The rail lists the sections (Home, Session analysis, Car performance, Season, Tracks); a section's pages are the small
  // pills at the top of its page. Season's pills: Calendar to Reliability. Form is part of Drivers (?tab=form opens it).
  const TABS = [['home', 'Home'], ['schedule', 'Calendar'], ['tracks', 'Tracks'], ['results', 'Results'], ['standings', 'Standings'], ['drivers', 'Drivers'],
    ['h2h', 'Head-to-head'], ['upgrades', 'Development'], ['units', 'Reliability']];
  const FIA_DOCUMENTS_FROM = {upgrades: 2022, units: 2019};   // server.py: car presentations from 2022, power-unit usage from 2019
  const SECTION_TABS = ['home', 'tracks'];   // their own items in the top bar, not Season pages
  const TAB_ALIASES = {form: 'drivers', testing: 'schedule'};
  // Teams' formula1.com colours (team-colours.js maps the feed's shades to these and handles light mode).
  const TEAM_HEX = {mercedes: '#27f4d2', ferrari: '#e8002d', red_bull: '#3671c6', mclaren: '#ff8000', rb: '#6692ff', alpine: '#00a1e8',
    aston_martin: '#229971', williams: '#1868db', haas: '#dee1e2', audi: '#ff2d00', sauber: '#52e252', cadillac: '#aaaaad'};
  const ELEMENT_NAMES = {ICE: 'Internal combustion engine', TC: 'Turbocharger', EXH: 'Exhaust set', 'MGU-K': 'Motor generator unit, kinetic',
    ES: 'Energy store', 'PU-CE': 'Control electronics', 'PU-ANC': 'Ancillary components',
    'MGU-H': 'Motor generator unit, heat', CE: 'Control electronics', EX: 'Exhaust system'};
  const esc = kit.escapeHtml;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  // Each earlier season's official team colours (FastF1's per-season table, fastf1/plotting/constants.json, 'official'),
  // so a season shows its own teams in their own colours: Toro Rosso, Racing Point, Force India and Renault included, and a
  // team whose colour changed (Haas in 2019, Williams before 2021) as it was. The current season keeps TEAM_HEX.
  const TEAM_HEX_BY_YEAR = {2018: {ferrari: '#dc0000', force_india: '#f596c8', haas: '#828282', mclaren: '#ff8000', mercedes: '#00d2be', racing_point: '#f596c8', red_bull: '#1e41ff', renault: '#fff500', sauber: '#9b0000', toro_rosso: '#469bff', williams: '#ffffff'},
    2019: {alfa: '#9b0000', haas: '#bd9e57', ferrari: '#dc0000', mclaren: '#ff8700', mercedes: '#00d2be', racing_point: '#f596c8', red_bull: '#1e41ff', renault: '#fff500', toro_rosso: '#469bff', williams: '#ffffff'},
    2020: {alfa: '#9b0000', alphatauri: '#ffffff', ferrari: '#dc0000', haas: '#787878', mclaren: '#ff8700', mercedes: '#00d2be', racing_point: '#f596c8', red_bull: '#1e41ff', renault: '#fff500', williams: '#0082fa'},
    2021: {alfa: '#900000', alphatauri: '#2b4562', alpine: '#0090ff', aston_martin: '#006f62', ferrari: '#dc0004', haas: '#ffffff', mclaren: '#ff9800', mercedes: '#00d2be', red_bull: '#0600ef', williams: '#005aff'},
    2022: {alfa: '#b12039', alphatauri: '#4e7c9b', alpine: '#2293d1', aston_martin: '#2d826d', ferrari: '#ed1c24', haas: '#b6babd', mclaren: '#f58020', mercedes: '#6cd3bf', red_bull: '#1e5bc6', williams: '#37bedd'},
    2023: {alfa: '#c92d4b', alphatauri: '#5e8faa', alpine: '#2293d1', aston_martin: '#358c75', ferrari: '#f91536', haas: '#b6babd', mclaren: '#f58020', mercedes: '#6cd3bf', red_bull: '#3671c6', williams: '#37bedd'},
    2024: {alpine: '#0093cc', aston_martin: '#229971', ferrari: '#e8002d', haas: '#b6babd', mclaren: '#ff8000', mercedes: '#27f4d2', rb: '#6692ff', red_bull: '#3671c6', sauber: '#52e252', williams: '#64c4ff'},
    2025: {alpine: '#0093cc', aston_martin: '#229971', ferrari: '#e80020', haas: '#b6babd', mclaren: '#ff8000', mercedes: '#27f4d2', rb: '#6692ff', red_bull: '#3671c6', sauber: '#52e252', williams: '#64c4ff'}};
  let seasonHex = {};   // the shown season's colours; set by setCodes
  const teamHex = id => seasonHex[id] || TEAM_HEX[id] || '#8e8e93';
  // An earlier season draws its own colour as it was (team-colours.js would turn a current team's old shade into today's);
  // a near-white one (Williams 2018-19, AlphaTauri 2020) takes formula1.com's accessible grey on a light page, as Haas does.
  const nearWhite = hex => { const v = parseInt(String(hex).slice(1), 16); return ((v >> 16 & 255) * .299 + (v >> 8 & 255) * .587 + (v & 255) * .114) / 255 > .85; };
  const teamColour = id => {
    if (seasonHex[id]) return document.documentElement.dataset.theme === 'light' && nearWhite(seasonHex[id]) ? '#667175' : seasonHex[id];
    return window.apexTeamColour?.(teamHex(id)) || teamHex(id);
  };
  const now = () => new Date();

  // ---------- imagery: driver photos and avatars, team marks and circuit outlines ----------
  // Driver photos are Wikimedia Commons files under free licences (CC BY, CC BY-SA, CC0, OGL), credited on every page that shows
  // them (assets/drivers/credits.json). Without a photo the avatar is the driver's code on the team colour. Team marks are drawn by
  // team-marks.js; circuit outlines are bacinger/f1-circuits (MIT, assets/circuits/LICENSE.md).
  const imagery = {circuits: null, photos: {}, shown: new Set(), pendingCircuits: new Map()};
  let circuitRequest = null, photoRequest = null;
  function loadPhotos() {
    photoRequest ||= fetch('assets/drivers/credits.json').then(r => (r.ok ? r.json() : {}))
      .then(list => { imagery.photos = list?.photos || {}; }).catch(() => { imagery.photos = {}; });
    return photoRequest;
  }
  const safeUrl = url => (/^https:\/\//.test(url || '') ? url : null);
  function link(text, url) {
    const href = safeUrl(url);
    if (!href) return el('span', null, text);
    const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener';
    return a;
  }
  // "Photo: <author>, <licence>", linked to the file's Commons page and the licence, as the licences ask.
  function photoCredit(id) {
    const c = imagery.photos[id];
    if (!c) return null;
    const p = el('p', 'season-photo-credit');
    // The licence requires saying the photo was changed: these are cropped cut-outs with the background removed.
    p.append('Photo: ', link(c.author || 'Wikimedia Commons', c.page), ', ', link(c.licence, c.licence_url), c.changes ? `; ${c.changes}` : '');
    return p;
  }
  function photoCredits() {
    const ids = [...imagery.shown].filter(id => imagery.photos[id]).sort();
    if (!ids.length) return null;
    const box = el('details', 'season-credits');
    box.append(el('summary', null, 'Photo credits'));
    const list = el('ul');
    for (const id of ids) { const li = el('li'); li.append(el('b', null, imagery.photos[id].name + ': ')); li.append(...photoCredit(id).childNodes); list.append(li); }
    box.append(list, el('p', 'season-muted', 'Driver photos from Wikimedia Commons, cropped to a headshot.'));
    return box;
  }
  function loadCircuits() {
    circuitRequest ||= fetch('assets/circuits/f1-circuits.geojson').then(r => (r.ok ? r.json() : null))
      .then(geo => { imagery.circuits = geo?.features || []; }).catch(() => { imagery.circuits = []; });
    return circuitRequest;
  }
  function avatar(data, id, size = 'sm') {
    const span = el('span', `season-avatar is-${size}`);
    span.dataset.seasonDriver = id;
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--team', teamColour(data.drivers[id]?.team));
    // Without a photo: the car number on the team colour (the code when a season's data has no number).
    const number = String(data.drivers[id]?.number || '').match(/^\d{1,3}$/)?.[0];
    span.append(el('b', number ? 'is-number' : null, number || (data.drivers[id]?.code || '').slice(0, 3)));
    addAvatarPhoto(span, id);
    return span;
  }
  function addAvatarPhoto(span, id) {
    if (imagery.photos[id] && !span.querySelector('img')) {
      // The number stays underneath: if the photo fails to load, removing it shows the number.
      // Small avatars use the 64 px thumbnails (about 2 KB each); the large portrait keeps the full photo. A missing
      // thumbnail falls back to the full photo, then to the number.
      const full = `assets/drivers/${encodeURIComponent(id)}.webp`, small = !span.classList.contains('is-lg');
      const img = el('img'); img.src = small ? `assets/driver-thumbs/${encodeURIComponent(id)}.webp` : full; img.alt = ''; img.decoding = 'async'; img.loading = 'lazy';
      img.addEventListener('error', function retry() { if (img.src.includes('driver-thumbs')) { img.src = full; img.addEventListener('error', () => img.remove(), {once: true}); } else img.remove(); }, {once: true});
      span.append(img); imagery.shown.add(id);
    }
  }
  function hydrateImagery() {
    if (!body || !active) return;
    for (const span of body.querySelectorAll('.season-avatar[data-season-driver]')) addAvatarPhoto(span, span.dataset.seasonDriver);
    if (imagery.circuits !== null) for (const [slot, round] of imagery.pendingCircuits) {
      if (slot.isConnected) {
        const outline = circuitOutline(round, slot.className);
        if (outline) slot.replaceWith(outline); else slot.remove();
      }
      imagery.pendingCircuits.delete(slot);
    }
    const credits = photoCredits(), previous = body.querySelector(':scope > .season-credits');
    if (credits) { if (previous) previous.replaceWith(credits); else body.append(credits); }
  }
  function teamMark(data, id) {
    // The same marks as the session view (colour, white and black, swapped by appearance).
    const markup = typeof window.teamLogoMarkup === 'function' ? window.teamLogoMarkup(teamName(data, id)) : '';
    const node = markup ? htmlNode(markup) : null;
    if (node && !node.querySelector('.team-logo-fallback')) { node.classList.add('season-team-mark'); return node; }
    const dot = el('i'); dot.style.setProperty('--team', teamColour(id));
    return dot;
  }

  // The circuit whose centre is nearest the round's coordinates (within 30 km).
  function circuitFeature(round) {
    if (!imagery.circuits?.length || !Number.isFinite(round.lat) || (!round.lat && !round.lon)) return null;
    let best = null, bestKm = 30;
    for (const feature of imagery.circuits) {
      const pts = feature.geometry?.coordinates || [];
      if (pts.length < 3) continue;
      const lon = pts.reduce((a, p) => a + p[0], 0) / pts.length, lat = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      const km = Math.hypot((lat - round.lat) * 111, (lon - round.lon) * 111 * Math.cos(lat * Math.PI / 180));
      if (km < bestKm) { best = feature; bestKm = km; }
    }
    return best;
  }
  // Its outline, drawn in a 100 x 100 box.
  // North marker for north-up maps (lap GPS and circuit outlines are north-up): an arrow with N above it, at (x, y), size s.
  const compassMark = (x, y, s = 1) => `<g class="map-compass" transform="translate(${x} ${y}) scale(${s})" aria-hidden="true"><text x="0" y="-10" text-anchor="middle">N</text><path d="M0 -6 L4 5 L0 2.5 L-4 5Z"/></g>`;
  function circuitOutline(round, cls = 'season-track') {
    const best = circuitFeature(round)?.geometry.coordinates;
    if (!best) {
      if (imagery.circuits !== null) return null;
      const slot = el('span', cls); slot.setAttribute('aria-hidden', 'true');
      imagery.pendingCircuits.set(slot, round);
      return slot;
    }
    const k = Math.cos(best[0][1] * Math.PI / 180);
    const xs = best.map(p => p[0] * k), ys = best.map(p => -p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys), span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
    const offX = (span - (Math.max(...xs) - minX)) / 2, offY = (span - (Math.max(...ys) - minY)) / 2;
    const d = xs.map((x, i) => `${i ? 'L' : 'M'}${(4 + (x - minX + offX) / span * 92).toFixed(1)} ${(4 + (ys[i] - minY + offY) / span * 92).toFixed(1)}`).join('') + 'Z';
    // The large outline (the next race) carries a north marker in a margin to the right; the small calendar icons do not.
    const hero = /is-hero/.test(cls);
    return htmlNode(`<svg class="${cls}" viewBox="0 0 ${hero ? 118 : 100} 100" aria-hidden="true" focusable="false"><path d="${d}"/>${hero ? compassMark(108, 20, 1) : ''}</svg>`);
  }

  let page, body, tabsNav, pageSelect, yearSelect, button, railSection, active = false;
  const state = {year: new Date().getFullYear(), tab: 'schedule', driver: null, a: null, b: null, team: null, standings: 'drivers', matrix: 'points', updatesView: 'grid', type: null, expanded: null, views: {}};
  const cache = {};   // `${kind}:${year}` -> Promise of data

  // ---------- data ----------
  // Saved snapshots (scripts/snapshot-season.mjs, assets/data/season) come first wherever the live API cannot do
  // better: always on the hosted site, which has no backend for new data, and for finished seasons everywhere. The
  // local app keeps the current season live and falls back to the snapshot only if the API fails.
  let snapshotIndex = null;
  async function savedSeason(path) {
    if (typeof DecompressionStream === 'undefined') return null;
    // On a season page index.html has already started the index and this year's file (ApexSeasonEarly): use them once.
    const early = window.ApexSeasonEarly;
    snapshotIndex ||= early?.index || fetch('assets/data/season/index.json', {cache: 'no-cache'}).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const entry = (await snapshotIndex)?.entries?.[path];
    if (!entry || !/^[a-f0-9]{24}\.json\.gz$/.test(entry.file || '')) return null;
    try {
      let buffer = null;
      if (early && early.path === path) { early.path = null; buffer = await early.bytes; }
      if (!buffer) {
        const response = await fetch(`assets/data/season/${entry.file}`);
        if (!response.ok) return null;
        buffer = await response.arrayBuffer();
      }
      const bytes = new Uint8Array(buffer);
      // Some hosts send .json.gz already decoded (Content-Encoding: gzip); others deliver the gzip bytes.
      const data = bytes[0] === 0x1f && bytes[1] === 0x8b
        ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
        : JSON.parse(new TextDecoder().decode(bytes));
      return data && typeof data === 'object' ? Object.assign(data, {saved_at: entry.saved_at}) : null;
    } catch { return null; }
  }
  function liveSeason(kind, path) {
    const url = (typeof apiUrl === 'function' ? apiUrl(path) : path);
    const request = typeof fetchSessionData === 'function' ? fetchSessionData(url) : fetch(url);
    return request.then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || `Could not load ${kind} (${response.status}).`);
      return data;
    });
  }
  function load(kind, year) {
    const key = `${kind}:${year}`;
    if (!cache[key]) {
      const path = `${{season: '/api/season', upgrades: '/api/season/upgrades', units: '/api/season/power-units'}[kind]}?year=${year}`;
      // The current season is read live wherever something can compute it: the local app, or the published site once
      // this PC's compute is connected ("Use this PC"). Otherwise, and for finished seasons, the saved snapshot comes first.
      cache[key] = Promise.resolve(window.apexComputeReady).then(() => {
        const live = window.APEX_LOCAL_MODE || Boolean(window.APEX_COMPUTE_ORIGIN);
        const savedFirst = !live || year < new Date().getFullYear();
        return (savedFirst ? savedSeason(path) : Promise.resolve(null))
          .then(saved => saved || liveSeason(kind, path).catch(async error => (savedFirst ? null : await savedSeason(path)) || Promise.reject(error)));
      });
      if (kind === 'season' && year >= 2027) {
        const fallback = async error => {
          const preview = await window.apexPreseason?.(year);
          if (!preview) throw error;
          delete cache[key]; // Recheck for the official snapshot on the next visit.
          return preview;
        };
        cache[key] = cache[key].then(async data => {
          if (!data?.rounds?.length) return fallback(new Error('Calendar not published'));
          if (data.rounds.some(r => r.race?.length || r.qualifying?.length || r.sprint?.length)) return data;
          const preview = await window.apexPreseason?.(year);
          if (!preview) return data;
          delete cache[key];
          return {...preview, ...data, preseason:true, testing:preview.testing,
            drivers:Object.keys(data.drivers || {}).length ? data.drivers : preview.drivers,
            teams:Object.keys(data.teams || {}).length ? data.teams : preview.teams};
        }, fallback);
      }
      cache[key].catch(() => { delete cache[key]; });
    }
    return cache[key];
  }
  // How old saved data is, for the note under the page header ('' when the data is live).
  const savedNote = data => {
    if (!data?.saved_at) return '';
    const at = new Date(data.saved_at);
    if (!Number.isFinite(at.getTime())) return '';
    // How long ago, in words, so stale data is plain at a glance (a finished season's snapshot is not stale).
    const days = Math.floor((Date.now() - at.getTime()) / 86400000);
    const ago = data.year < new Date().getFullYear() ? '' : days >= 2 ? ` · ${days} days ago` : days === 1 ? ' · yesterday' : '';
    return `Data saved ${at.toLocaleString([], {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'})}${ago}`;
  };

  // ---------- small shared pieces ----------
  const driverName = (data, id) => data.drivers[id]?.name || id;
  const driverCode = (data, id) => data.drivers[id]?.code || id;
  const teamName = (data, id) => data.teams[id]?.name || id;
  function flag(round) {
    const code = window.grandPrixCountryCode?.({name: round.name, country: round.country});
    if (!/^[A-Z]{2}$/.test(code || '')) return null;
    const img = el('img', 'season-flag'); img.src = `assets/flags/${code.toLowerCase()}.svg`; img.alt = ''; img.width = 20; img.height = 15; img.loading = 'lazy';
    return img;
  }
  // A round's label everywhere rounds are listed: its flag above its three-letter code (code alone when there is no flag).
  function roundMark(round) {
    const mark = el('span', 'season-round-mark'); mark.title = round.name || '';
    const f = flag(round); if (f) mark.append(f);
    mark.append(el('small', null, code(round.round)));
    return mark;
  }
  // Rounds still to run (no race result yet) stay in every round-by-round grid as empty boxes, so each shows the whole calendar.
  const notRun = r => !r.race.length;
  // Sprint pole: the driver who started the sprint from P1 (the sprint's own grid, set by sprint qualifying).
  const sprintPole = r => r.sprint?.find(x => x.grid === 1)?.driver;
  const notRunNote = r => `${r.name}: ${r.status === 'awaiting' ? 'awaiting results' : 'not run yet'}`;
  function upcomingCell(r, tag = 'td', cls = 'num') { const c = el(tag, `${cls} is-upcoming`); c.title = notRunNote(r); if(tag==='td')c.append(el('span',null,'TBC')); return c; }
  function who(data, id, {code = false, team = true, family = false} = {}) {
    const span = el('span', 'season-who'); span.dataset.driver = id;
    const t = data.drivers[id]?.team;
    span.append(avatar(data, id));
    const full = driverName(data, id), last = data.drivers[id]?.family;
    const name = el('strong', null, code ? driverCode(data, id) : family ? (last || full) : '');
    // A full name keeps its given name in its own span, so a narrow table can show the family name alone instead of breaking
    // a word across lines ("Verstapp / en"); the text and the accessible name stay the full name.
    if (!code && !family) {
      if (last && full.endsWith(last) && full.length > last.length) name.append(el('span', 'season-given', full.slice(0, -last.length)), last);
      else name.textContent = full;
    }
    name.title = full;   // the full name wherever a narrow column cuts it short
    span.append(name);
    if (team && t) span.append(el('small', null, teamName(data, t)));
    return span;
  }
  function teamTag(data, id) {
    const span = el('span', 'season-who');
    span.classList.add('is-team'); span.dataset.team = id; span.append(teamMark(data, id), el('strong', null, teamName(data, id)));
    return span;
  }
  const dateRange = round => {
    const first = new Date(round.sessions[0]?.start || round.start), last = new Date(round.start);
    const day = d => d.toLocaleDateString([], {day: 'numeric'}), month = d => d.toLocaleDateString([], {month: 'short'});
    return month(first) === month(last) ? `${day(first)}–${day(last)} ${month(last)}` : `${day(first)} ${month(first)} – ${day(last)} ${month(last)}`;
  };
  // A card's one-line help, behind an (i) beside its title (hover, focus or tap). The long footnotes show only with
  // Show explanations on (body.is-descriptions-hidden hides them, season.css). A card without its own line here uses the
  // first sentence of its footnote.
  const CARD_INFO = {
    'Track map': 'The fastest qualifying lap, coloured by speed or sector.',
    'Sectors': 'Each sector of that lap: time, share and speed.',
    'DRS and overtake zones': 'Where the FIA lets drivers use DRS or overtake mode.',
    'Full-throttle sections': 'Flat out for at least 250 m on that lap.',
    'Corners': 'The slowest speed through each numbered corner.',
    'Circuit comparison': 'Every circuit this season, side by side.',
    'Circuit profile': 'How races here have gone since 2018.',
    'Championship standings': 'Points after the latest round.',
    'Results by round': 'Each driver’s result at every round.',
    'Championship progression': 'Points after each round.',
    'Championship position': 'Place in the standings after each round.',
    'Driver statistics': 'Season totals and averages; tap a column to sort.',
    'Race pace': 'Representative dry race pace, gap to the quickest.',
    'Qualifying pace': 'Qualifying gap to the fastest, like for like.',
    'Form guide · last 5 races': 'Finishing places in the last five races.',
    'Race-by-race results': 'Where the driver finished each round.',
    'Finishing positions': 'How often they finished in each place.',
    'Positions gained': 'Grid place against finishing place.',
    'Points per race': 'Points scored each round, sprint included.',
    'Teammate head-to-heads': 'Who beat their teammate more often.',
    'Race-by-race': 'Qualifying gap and finishing places each round.',
    'Gap to teammate': 'The margin between them each round.',
    'Points gap': 'Points between the two drivers.',
    'Practice pace': 'Best practice laps, gap between them.',
    'Reliability': 'Starts, finishes and failures per driver.',
    'Power unit elements': 'Power-unit parts used against the season limit.',
    'Power unit elements used per race': 'New power-unit parts fitted each race; muted pills are a driver’s starting total.',
    'Upgrades by team and race': 'Upgrades each team brought to each race.',
    'Upgrades by team and reason': 'Why teams brought their upgrades.',
    'Most-upgraded components': 'The parts changed most often.',
  };
  const firstSentence = text => (String(text || '').match(/^.*?[.!?](\s|$)/)?.[0] || String(text || '')).trim().slice(0, 90);
  function infoMark(text) {
    const b = el('button', 'season-info'); b.type = 'button'; b.dataset.tip = text; b.setAttribute('aria-label', text);
    b.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 7.2v3.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="5" r=".9" fill="currentColor"/></svg>';
    return b;
  }
  const card = (title, ...children) => {
    const c = el('section', 'season-card');
    if (title) {
      const h = el('h3', null, title);
      const note = children.find(n => n?.matches?.('.season-footnote'));
      const info = CARD_INFO[title] || (note ? firstSentence(note.textContent) : null);
      if (info) h.append(infoMark(info));
      c.append(h);
    }
    c.append(...children.filter(Boolean));
    // Tables are page sections; chart widgets retain the elevated card surface.
    if (children.some(node => node?.matches?.('.season-table-wrap, .season-table-frame'))) c.classList.add('season-data-section');
    return c;
  };
  const empty = text => el('p', 'season-empty', text);

  // ---------- page ----------
  function build() {
    page = document.createElement('section');
    queueMicrotask(() => bindTips(page));
    // A driver's name anywhere on the Season pages opens their Drivers page (in the capture phase, so a row that opens on
    // a click does not also open). Names inside a control (a picker, a button) keep that control's own action.
    page.addEventListener('click', event => {
      // A team's name opens Development filtered to that team (seasons with FIA upgrade documents).
      const team = event.target.closest?.('.season-who[data-team] > strong');
      if (team && !team.closest('button, a, select, label, summary, [role="button"]') && state.year >= FIA_DOCUMENTS_FROM.upgrades) {
        const t = team.parentElement.dataset.team;
        if (state.tab === 'upgrades' && state.team === t) return;
        event.preventDefault(); event.stopPropagation();
        state.type = null; show('upgrades', {team: t}); page.scrollIntoView?.({block: 'start'});
        return;
      }
      const name = event.target.closest?.('.season-who[data-driver] > strong');
      if (!name || name.closest('button, a, select, label, summary, [role="button"]')) return;
      const id = name.parentElement.dataset.driver;
      if (state.tab === 'drivers' && state.driver === id && !state.views.drivers) return;
      event.preventDefault(); event.stopPropagation();
      delete state.views.drivers; show('drivers', {driver: id});
      page.scrollIntoView?.({block: 'start'});
    }, true);
    // Follow a round through the grid without recolouring its result cells.
    let column = [];
    function traceColumn(target) {
      const cell = target?.closest?.(':is(.season-grid,.season-units) :is(td,th)');
      const table = cell?.closest('.season-section-row') ? null : cell?.closest('table');
      const index = cell?.cellIndex;
      const head = table?.tHead?.rows[0]?.cells[index];
      if (head && head === column[0] && cell.colSpan === 1) return;
      for (const item of column) item.classList.remove('is-col-lit');
      column = [];
      if (!head || !index || cell.colSpan !== 1) return;
      for (const row of table.rows) {
        const item = row.cells[index];
        if (!item || item.colSpan !== 1 || row.classList.contains('season-section-row')) continue;
        column.push(item);
        item.classList.add('is-col-lit');
      }
    }
    page.addEventListener('pointerover', event => { if (event.pointerType !== 'touch') traceColumn(event.target); });
    page.addEventListener('pointercancel', () => traceColumn(null));
    page.addEventListener('scroll', event => {
      if (column.length && event.target.contains?.(column[0])) traceColumn(null);
    }, true);
    page.addEventListener('pointerleave', () => traceColumn(page.contains(document.activeElement) ? document.activeElement : null));
    page.addEventListener('focusin', event => traceColumn(event.target));
    page.addEventListener('focusout', event => traceColumn(event.relatedTarget));
    page.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.matches?.('.season-who > strong[role="link"]')) { event.preventDefault(); event.target.click(); return; }
      if (event.key !== 'Escape' || state.tab !== 'results' || state.expanded == null || !collapseOpenRow) return;
      if (event.target.closest('select, input, .select-menu, [aria-expanded="true"]:not(.season-row-toggle)')) return;
      const fn = collapseOpenRow; collapseOpenRow = null; fn();
    });
    page.id = 'seasonHub'; page.className = 'season-page'; page.hidden = true; page.tabIndex = -1; page.setAttribute('aria-label', 'Season');
    const head = el('header', 'season-head');
    const title = el('div', 'season-title');
    title.append(el('h1', null, 'Season'));
    yearSelect = el('select'); yearSelect.id = 'seasonYear'; yearSelect.setAttribute('aria-label', 'Season');
    for (let y = Math.max(new Date().getFullYear(), window.apexCalendarThrough||0); y >= 2018; y--) yearSelect.append(new Option(String(y), String(y)));
    const shell = el('div', 'select-shell season-year'); shell.append(yearSelect);
    // Step a season back or forward without opening the list (the list runs newest first).
    const yearStep = (d, label, path) => {
      const b = el('button', 'season-step season-year-step'); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label;
      b.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
      b.addEventListener('click', () => {
        const y = state.year + d; if (![...yearSelect.options].some(o => Number(o.value) === y)) return;
        yearSelect.value = String(y); yearSelect.dispatchEvent(new Event('change'));
      });
      return b;
    };
    // Copy a link to exactly this view (page, season, view, drivers, track).
    const copy = el('button', 'season-step season-copy'); copy.type = 'button'; copy.setAttribute('aria-label', 'Copy a link to this view'); copy.title = 'Copy link';
    copy.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.7.7M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.7-.7"/></svg>';
    copy.addEventListener('click', async () => {
      // The result shows in the icon's colour, the tooltip and the button's name.
      try { await navigator.clipboard.writeText(location.href); copy.title = 'Link copied'; copy.setAttribute('aria-label', 'Link copied'); } catch { copy.title = 'Copy the address bar instead'; }
      copy.classList.add('is-done'); setTimeout(() => { copy.classList.remove('is-done'); copy.title = 'Copy link'; copy.setAttribute('aria-label', 'Copy a link to this view'); }, 1600);
    });
    title.append(yearStep(-1, 'Previous season', 'm10 4-4 4 4 4'), shell, yearStep(1, 'Next season', 'm6 4 4 4-4 4'), copy, el('span', 'season-saved'));
    tabsNav = el('nav', 'season-tabs'); tabsNav.setAttribute('aria-label', 'Season pages');
    pageSelect = el('select'); pageSelect.setAttribute('aria-label', 'Season page');
    const mobilePages = el('div', 'season-page-picker select-shell');
    mobilePages.append(pageSelect); title.querySelector('h1').after(mobilePages);
    pageSelect.addEventListener('change', () => show(pageSelect.value));
    for (const [id, label] of TABS) {
      if (id === 'home') continue;   // Home is its own page
      pageSelect.append(new Option(label, id));   // Tracks: a Season pill and also its own item in the top bar
      const b = el('button', null, label); b.type = 'button'; b.dataset.seasonTab = id; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => show(id));
      tabsNav.append(b);
    }
    head.append(title, tabsNav);
    body = el('div', 'season-body');
    page.append(head, body);
    yearSelect.addEventListener('change', () => { state.year = Number(yearSelect.value); state.driver = state.a = state.b = state.expanded = state.calendarRound = null; show(state.tab); });
    (document.getElementById('liveTiming') || document.getElementById('carPerformance') || document.querySelector('main#top')).after(page);
  }

  function decorateSeasonPages() {
    const seasonIcons = {
      schedule: 'M2 4h12v10H2zM5 2v4m6-4v4M2 8h12',
      tracks: 'M2 9 6 3q1-2 3 0l5 7q1 3-2 3H9l-2-3-3 2q-3 1-2-3Z',
      results: 'M3 14V2m0 1q3-2 5 0t5 0v7q-3 2-5 0t-5 0',
      standings: 'M2 14V8h4v6m0 0V3h4v11m0 0v-4h4v4H2',
      drivers: 'M11 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM2 14c0-6 12-6 12 0',
      h2h: 'M2 5h12l-3-3m3 9H2l3 3',
      upgrades: 'M2 12 6 8l3 2 5-7m-5 0h5v5',
      units: 'M8 2 2 4v4q0 4 6 6 6-2 6-6V4ZM5 8l2 2 4-4',
    };
    for (const b of tabsNav.querySelectorAll('[data-season-tab]')) {
      const id = b.dataset.seasonTab;
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 16 16'); icon.setAttribute('aria-hidden', 'true');
      const glyph = document.createElementNS(icon.namespaceURI, 'path');
      glyph.setAttribute('d', seasonIcons[id] || 'M2 8h12'); icon.append(glyph); b.prepend(icon);
    }
  }

  // The Season pages are the Season toolbar's tabs, under the page title, at every width.
  function placeSeasonPages() {
    if (!tabsNav) return;
    const parent = page.querySelector('.season-head');
    if (tabsNav.parentElement !== parent) parent.append(tabsNav);
    tabsNav.hidden = !active || state.tab === 'home';
  }
  function buildButton() {
    button = el('button', 'season-view-button'); button.type = 'button'; button.id = 'seasonViewButton';
    button.setAttribute('aria-pressed', 'false'); button.title = 'Season: schedule, results, standings and more';
    // Static authored markup: a small calendar glyph.
    button.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/></svg><span class="season-view-label">Season</span>';
    button.addEventListener('click', () => show(SECTION_TABS.includes(state.tab) || !active ? (lastSeasonTab || 'schedule') : state.tab));
  }
  // In the header's tab list the button is one more tab (aria-selected); in the Linear rail it is a toggle (aria-pressed).
  function mark(on) {
    if (button.closest('.performance-tabs')) {
      button.setAttribute('role', 'tab'); button.removeAttribute('aria-pressed'); button.setAttribute('aria-selected', String(on));
    } else {
      button.removeAttribute('role'); button.removeAttribute('aria-selected'); button.setAttribute('aria-pressed', String(on));
    }
  }
  // Linear look: a row in the rail's Analysis section, with the season's pages listed underneath while it is open.
  // Home: the first row of the rail, above Session analysis; it opens the landing page.
  let homeButton = null;
  function placeHome(rail) {
    if (!homeButton) {
      homeButton = el('button', 'season-view-button home-view-button'); homeButton.type = 'button'; homeButton.id = 'homeViewButton';
      homeButton.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7 8 2.5 13.5 7v6.5h-3.5v-4h-4v4H2.5z"/></svg>';
      homeButton.append(el('span', null, 'Home'));
      homeButton.addEventListener('click', () => show('home'));
    }
    // Before the analysis tablist, not inside it: a tablist may only hold tabs.
    const tabs = rail.querySelector('.performance-tabs'), first = tabs || rail.querySelector('button, a');
    if (homeButton.parentElement !== first?.parentElement || homeButton.nextElementSibling !== first) first ? first.before(homeButton) : rail.prepend(homeButton);
    homeButton.setAttribute('aria-pressed', String(active && state.tab === 'home'));
  }
  let tracksRow = null;
  const ICONS = {
    tracks: '<path d="M4.5 12.5c-1.7 0-2.5-1.2-2-2.6l1.6-4.6C4.6 3.9 5.7 3 7.2 3h2.3c1.6 0 2.4 1.4 1.8 2.8l-.6 1.4c-.3.7.2 1.3.9 1.3h.6c1.4 0 2.3 1.3 1.8 2.6-.4 1-1.3 1.4-2.3 1.4z"/>',
    upgrades: '<path d="M8 13V3.5M4 7l4-4 4 4"/><path d="M3 13.5h10"/>',
    units: '<path d="M8 2.5 3 4.5v4c0 2.6 2.1 4.6 5 5.5 2.9-.9 5-2.9 5-5.5v-4z"/><path d="m5.8 8.2 1.6 1.6 3-3.2"/>',
    schedule: '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
    results: '<path d="M4 14V2.5"/><path d="M4 3h8l-1.5 2.5L12 8H4"/>',
    standings: '<path d="M5 2.5h6v3a3 3 0 0 1-6 0z"/><path d="M8 8.5v3M5.5 13.5h5M5 4H3a2 2 0 0 0 2 2.5M11 4h2a2 2 0 0 1-2 2.5"/>',
    drivers: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/>',
    h2h: '<circle cx="5.5" cy="6" r="2"/><circle cx="10.5" cy="6" r="2"/><path d="M2 13c.4-2 1.8-3 3.5-3S8.6 11 9 13M7 13c.4-2 1.8-3 3.5-3s3.1 1 3.5 3"/>',
  };
  let railWatch = null;
  function place() {
    const rail = document.querySelector('#linearWorkspace .linear-navigation');
    if (rail) {
      placeHome(rail); placeSeasonPages();
      rail.append(button);
      // Tracks: the circuits page, its own item after Season (as in the top bar of the reference).
      if (!tracksRow) {
        tracksRow = el('button', 'season-view-button tracks-view-button'); tracksRow.type = 'button'; tracksRow.id = 'tracksViewButton';
        tracksRow.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true">${ICONS.tracks}</svg>`;
        tracksRow.append(el('span', null, 'Tracks'));
        tracksRow.addEventListener('click', () => show('tracks'));
      }
      button.after(tracksRow);
      // The brand opens Home, as a site's name does.
      const brand = document.querySelector('.linear-workspace-brand');
      if (brand && !brand.dataset.home) {
        brand.dataset.home = '1'; brand.setAttribute('role', 'link'); brand.tabIndex = 0; brand.title = 'Home';
        brand.addEventListener('click', () => show('home'));
        brand.addEventListener('keydown', e => { if (e.key === 'Enter') show('home'); });
      }
    } else {
      (document.querySelector('.site-header .performance-tabs') || document.querySelector('.site-header .header-actions'))?.append(button);
      // On the published site this script can run before linear-workspace.js has built the Linear rail: the button then
      // lands in the header's tabs (which the rail later takes in) with no Home or Tracks row. Wait for the rail to exist
      // and place the rows there once it does.
      if (document.documentElement.dataset.skin === 'linear' && !railWatch && typeof MutationObserver === 'function') {
        railWatch = new MutationObserver(() => {
          if (!document.querySelector('#linearWorkspace .linear-navigation')) return;
          railWatch.disconnect(); railWatch = null; place();
        });
        railWatch.observe(document.body, {childList: true, subtree: true});
      }
    }
    mark(active && !SECTION_TABS.includes(state.tab));
    tracksRow?.setAttribute('aria-pressed', String(active && state.tab === 'tracks'));
  }

  // ---------- entering and leaving ----------
  let lastSeasonTab = null;
  function loadSeasonStyle() {
    if (document.getElementById('seasonStyle')) return;
    const version = [...document.scripts].find(s => /season\.js/.test(s.src))?.src.match(/\?v=[^&#]+/)?.[0] || '';
    const link = document.createElement('link');
    link.id = 'seasonStyle'; link.rel = 'stylesheet'; link.href = 'season.css' + version;
    link.addEventListener('error', () => link.remove(), {once:true});
    document.head.append(link);
  }
  function show(tab, params = {}, fromHistory = false) {
    loadSeasonStyle();
    window.ApexLive?.leave?.();
    if (tab === 'testing') params = {...params, part:'testing'};
    if (tab === 'schedule' && params.round) params = {...params, part:'all'};
    const aliased = Boolean(TAB_ALIASES[tab]);
    tab = TAB_ALIASES[tab] || tab;
    state.tab = TABS.some(([id]) => id === tab) ? tab : 'schedule';
    if (!SECTION_TABS.includes(state.tab)) lastSeasonTab = state.tab;
    if (params.year && Number(params.year) !== state.year) { state.year = Number(params.year); state.calendarRound = null; }
    if (fromHistory) {
      if (state.tab === 'drivers') state.driver = params.driver || null;
      if (state.tab === 'h2h') [state.a, state.b] = [params.a || null, params.b || null];
    }
    for (const key of ['driver', 'a', 'b', 'team', 'track']) if (params[key]) state[key] = params[key];
    if (state.tab === 'tracks' && fromHistory && !params.track) delete state.track;
    if (state.tab === 'results' && (params.round || params.session || fromHistory)) {
      state.expanded = /^[1-9]\d?$/.test(params.round) ? Number(params.round) : null;
      state.resultsSession = params.session;
    }
    if (state.tab === 'schedule' && (params.round || fromHistory)) {
      state.calendarRound = /^[1-9]\d?$/.test(params.round) ? Number(params.round) : null;
      if (state.calendarRound) calendarSearchByYear.delete(state.year);
    }
    if (state.tab === 'standings') {
      if (params.part || fromHistory) state.standings = params.part === 'constructors' ? 'teams' : 'drivers';
      if (params.round || fromHistory) standingsRoundByYear.set(state.year, Number(params.round) || null);
    }
    if (params.part) state.views[state.tab] = params.part; else if (fromHistory) delete state.views[state.tab];
    yearSelect.value = String(state.year); window.syncSelectUI?.(yearSelect);
    if (!active) {
      active = true;
      document.body.classList.add('season-view');
      page.hidden = false;
      document.body.dataset.view = 'season';
    }
    document.querySelectorAll('[data-analysis-view]').forEach(t => t.setAttribute('aria-selected', 'false'));
    pageSelect.value = state.tab; window.syncSelectUI?.(pageSelect); placeSeasonPages();
    for (const b of document.querySelectorAll('[data-season-tab]')) b.setAttribute('aria-pressed', String(b.dataset.seasonTab === state.tab));
    // Home lights its own rail row; any Season page lights the Season row.
    mark(!SECTION_TABS.includes(state.tab)); homeButton?.setAttribute('aria-pressed', String(state.tab === 'home')); tracksRow?.setAttribute('aria-pressed', String(state.tab === 'tracks'));
    page.classList.toggle('is-home', state.tab === 'home');
    const label = TABS.find(([id]) => id === state.tab)[1];
    page.querySelector('.season-title h1').textContent = label;
    const crumb = document.getElementById('windowTitle'), sub = document.getElementById('windowSubtitle');
    if (crumb) crumb.textContent = label;
    if (sub) sub.textContent = state.tab === 'home' ? 'F1 Apex Data' : `Season ${state.year}`;
    if (!fromHistory || aliased) window.ApexUrl?.write('season', urlParams());
    else document.title = window.ApexUrl?.titleFor('season', urlParams()) || document.title;
    const loading = render();
    if (state.tab === 'schedule' && params.round) void loading.then(() => {
      if (!active || state.tab !== 'schedule' || state.calendarRound !== Number(params.round)) return;
      const round = body.querySelector(`[data-calendar-round="${state.calendarRound}"]`);
      round?.scrollIntoView({block: 'nearest'});
      (round?.querySelector('.season-round-more') || round)?.focus({preventScroll: true});
    });
    if (state.tab === 'results' && params.round) void loading.then(() => {
      if (active && state.tab === 'results' && state.expanded === Number(params.round)) {
        const expanded = body.querySelector('.season-gp-table [aria-expanded="true"]');
        expanded?.focus({preventScroll: true});
        expanded?.closest('tr')?.scrollIntoView({block: 'center', inline: 'nearest'});
      }
    });
  }
  const urlParams = () => ({year: state.year, tab: state.tab, ...(state.tab === 'drivers' && state.driver ? {driver: state.driver} : {}),
    ...(state.tab === 'h2h' && state.a ? {a: state.a, b: state.b} : {}), ...(state.tab === 'upgrades' && state.team ? {team: state.team} : {}), ...(state.tab === 'tracks' && state.track ? {track: state.track} : {}),
    ...(state.tab === 'results' && (!state.views.results || state.views.results === 'races') ? {
      ...(state.expanded != null ? {round: state.expanded} : {}),
      ...(resultSessionKey(state.resultsSession) !== 'race' ? {session: resultSessionKey(state.resultsSession)} : {}),
    } : {}),
    ...(state.tab === 'schedule' && state.calendarRound ? {round: state.calendarRound} : {}),
    ...(state.tab === 'standings' && standingsRoundByYear.get(state.year) ? {round: standingsRoundByYear.get(state.year)} : {}),
    ...(state.tab === 'standings' ? (state.standings === 'teams' ? {part: 'constructors'} : {}) :
      (state.views[state.tab] ? {part: state.views[state.tab]} : {}))});
  function leave() {
    hideChartTip();
    if (!active) return;
    active = false; placeSeasonPages(); tableEdgeObserver.disconnect();
    document.body.classList.remove('season-view');
    page.hidden = true; mark(false); homeButton?.setAttribute('aria-pressed', 'false'); tracksRow?.setAttribute('aria-pressed', 'false');
  }
  document.addEventListener('click', event => { if (event.target.closest?.('[data-analysis-view], #liveViewButton')) leave(); }, true);

  // ---------- rendering ----------
  // A page's views, then the credits for the driver photos those views showed.
  function paint(views) {
    const focused = body.contains(document.activeElement) ? document.activeElement : null;
    const segment = focused?.closest('.season-segment button'), segmentGroup = segment?.closest('.season-segment');
    const segmentIndex = segmentGroup ? [...body.querySelectorAll('.season-segment')].indexOf(segmentGroup) : -1;
    const segmentName = segment && (segment.getAttribute('aria-label') || segment.textContent.trim());
    const field = focused?.closest('.select-shell')?.querySelector('select') || (focused?.matches('select') ? focused : null);
    const fieldName = field?.getAttribute('aria-label');
    hideChartTip();
    imagery.shown.clear();
    tableEdgeObserver.disconnect();
    collapseOpenRow = null;
    const nodes = views(), credits = photoCredits();
    body.replaceChildren(...nodes, ...(credits ? [credits] : []));
    body.setAttribute('aria-busy', 'false');
    markTips(body);
    // Names that open a page are links for the keyboard and screen readers too (Enter opens them; see the page's click).
    for (const name of body.querySelectorAll('.season-who[data-driver] > strong, .season-who[data-team] > strong')) {
      if (name.closest('button, a, select, label, summary, [role="button"]')) continue;
      if (name.parentElement.dataset.team && state.year < FIA_DOCUMENTS_FROM.upgrades) continue;
      name.setAttribute('role', 'link'); name.tabIndex = 0;
    }
    for (const slot of imagery.pendingCircuits.keys()) if (!slot.isConnected) imagery.pendingCircuits.delete(slot);
    window.ApexUI?.decorate?.(body);
    if (segmentIndex >= 0) [...(body.querySelectorAll('.season-segment')[segmentIndex]?.querySelectorAll('button') || [])]
      .find(node => (node.getAttribute('aria-label') || node.textContent.trim()) === segmentName)?.focus({preventScroll: true});
    if (fieldName) {
      const replacement = [...body.querySelectorAll('select')].find(node => node.getAttribute('aria-label') === fieldName);
      (replacement?.closest('.select-shell')?.querySelector('.select-trigger') || replacement)?.focus({preventScroll: true});
    }
  }
  // Warm the rest of the season once a page is on screen: Reliability's and Development's documents (where published) and
  // the circuit profiles, one after another while idle. Each is cached by load(), so a later tab opens without waiting.
  const prefetched = new Set();
  function prefetchSeason(year, data) {
    // Saved snapshots only: with live compute (the local app, or this PC connected) a prefetch would start real calculations.
    if (prefetched.has(year) || navigator.connection?.saveData || window.APEX_LOCAL_MODE || window.APEX_COMPUTE_ORIGIN) return;
    prefetched.add(year);
    const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1500));
    const jobs = [
      () => (year >= FIA_DOCUMENTS_FROM.units ? load('units', year) : null),
      () => (year >= FIA_DOCUMENTS_FROM.upgrades ? load('upgrades', year) : null),
      () => loadTrackProfiles(year),
      () => loadForm(year, data),
    ];
    const next = () => { const job = jobs.shift(); if (!job) return; idle(() => Promise.resolve(job()).catch(() => null).finally(next), {timeout: 4000}); };
    next();
  }
  let renderToken = 0;
  const SCHEDULE_VIEWS = [['all', 'All'], ['upcoming', 'To come'], ['done', 'Completed'], ['testing', 'Testing']];
  function calendarToolbar() {
    const bar = el('div','season-toolbar');
    bar.append(viewPills('schedule',SCHEDULE_VIEWS,render));
    return bar;
  }
  function pickZone(event){
    const target=event.target.closest?.('[data-zone-pick]');
    if(!target)return;
    if(event.type==='keydown'){
      if(event.key!=='Escape' && (target.tagName==='BUTTON'||!['Enter',' '].includes(event.key)))return;
      event.preventDefault();
    }
    const hub=target.closest('#seasonHub');
    if(!hub)return;
    const key=event.key==='Escape'||target.getAttribute('aria-pressed')==='true'?'':target.dataset.zonePick;
    if(key && !hub.querySelector('path[data-zone-pick]')){
      hub.querySelector('button[data-track-map="zones"]')?.click();
      Array.from(hub.querySelectorAll('button[data-zone-pick]')).find(b=>b.dataset.zonePick===key)?.focus({preventScroll:true});
    }
    hub.querySelectorAll('[data-zone-pick]').forEach(node=>{
      const selected=node.dataset.zonePick===key;
      node.setAttribute('aria-pressed',String(selected));
      node.closest('tr')?.classList.toggle('zone-active',selected);
    });
    const map=hub.querySelector('.season-track-map-wrap');
    if(map){
      map.querySelector('.zone-caption')?.remove();
      if(key)map.append(el('span','zone-caption',key));
    }
  }
  document.addEventListener('click',pickZone);
  document.addEventListener('keydown',pickZone);

  async function testingView(year, token) {
    const events = await window.apexTestingEvents(+year);
    if (token !== renderToken) return;
    const days = events.flatMap(event => event.sessions.map(day => ({
      event, day, date:event.session_dates[day].slice(0,10)
    })));
    if (!days.length) return paint(()=>[calendarToolbar(),empty('No testing dates announced for this season.')]);
    const selected = days.find(d=>d.date===state.testDate) ||
      days.filter(d=>d.event.packs?.[d.day] || (+year>=2027 && d.date<=new Date().toISOString().slice(0,10))).at(-1) || days[0];
    const {event, day, date} = selected;
    const params = new URLSearchParams({year,round:event.round,session:day});
    const choices = el('div','season-segment season-zone-toggle');
    choices.setAttribute('role','group');
    choices.setAttribute('aria-label','Testing days');
    const weeks = el('div','season-segment season-zone-toggle');
    weeks.setAttribute('role','group');
    weeks.setAttribute('aria-label','Testing weeks');
    if (events.length>1) for (const week of events) {
      const weekButton=el('button',null,week.private?'Barcelona shakedown':week.location+' · Week '+(week.round-89));
      weekButton.type='button';
      weekButton.setAttribute('aria-pressed',String(week===event));
      weekButton.onclick=()=>{
        state.testDate=week.session_dates[week.sessions[0]].slice(0,10);
        render();
      };
      weeks.append(weekButton);
    }
    for (const item of days.filter(d=>d.event===event)) {
      const stamp = new Date(item.date+'T12:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
      const button = el('button',null,item.day+' · '+stamp);
      button.type='button';
      button.setAttribute('aria-pressed',String(selected===item));
      button.onclick=()=>{state.testDate=item.date;render();};
      choices.append(button);
    }
    const track=event.country==='Bahrain'?'Bahrain International Circuit':event.location==='Barcelona'?'Circuit de Barcelona-Catalunya':event.location;
    const heading=el('section','test-heading');
    const line=el('div','season-toolbar');
    line.append(el('h3',null,track+' · '+year));
    const tools=el('div','season-toolbar test-pickers');
    if(events.length>1) tools.append(weeks);
    tools.append(choices);
    heading.append(line,tools);
    let data;
    if (event.packs?.[day] || (+year>=2027 && Date.parse(event.session_dates[day])<=Date.now())) {
      try {
        data=await window.apexDataRequest('/api/session?'+params+'&gp='+encodeURIComponent(event.name));
      } catch(error) {
        if (event.packs?.[day] || ![404,422].includes(error.status)) throw error;
      }
    }
    if (token!==renderToken) return;
    if (!data?.drivers?.length) return paint(()=>[calendarToolbar(),heading,empty(event.private?'Private shakedown window · No public timing feed.':+year<2027 ?
      'Calendar only · No recorded laps or telemetry available for this test day.' :
      'Laps and telemetry will appear when this test day is published.')]);
    const link=el('a','season-track-source-link','Open in Session analysis');
    link.href='/apex/session?'+params;
    line.append(link);
    const tableFor=(title,headers,rows,note)=>{
      const table=el('table','season-table season-testing-table');
      table.setAttribute('aria-label',title);
      const head=table.createTHead().insertRow();
      for (const h of headers) head.append(el('th',null,h));
      const rowsBody=table.createTBody();
      for (const values of rows) {
        const tr=rowsBody.insertRow();
        values.forEach(value=>{tr.insertCell().textContent=value??'—';});
      }
      const frame=wrap(table);
      const box=card(title,rows.length?frame:empty('No matching laps recorded.'),el('p','season-footnote',note));
      if (!rows.length) return box;
      if (title==='Long runs') {
        const toggle=el('button','season-button','Stint view');
        const chart=el('div','test-stints');
        const max=Math.max(...rows.map(r=>r[3]));
        chart.append(el('small','season-muted','Stint length · median · last three against first three (observed)'));
        for(const [code,id,tyre,laps,median,change] of rows){
          const line=el('div','test-stint'), track=el('span'), fill=el('i');
          fill.style.width=100*laps/max+'%';
          track.append(fill);
          line.append(el('b',null,code+' · '+id),el('span',null,tyre),track,el('span',null,laps+' laps'),el('b',null,median),el('span',null,change));
          chart.append(line);
        }
        chart.hidden=true;
        toggle.setAttribute('aria-pressed','false');
        toggle.onclick=()=>{
          chart.hidden=!chart.hidden;
          frame.hidden=!chart.hidden;
          toggle.setAttribute('aria-pressed',String(!chart.hidden));
          toggle.textContent=chart.hidden?'Stint view':'Table view';
        };
        frame.before(toggle,chart);
      }
      if(title==='Track evolution' && rows.length>1){
        const strip=el('div','test-trends');
        const hours=rows.map(r=>parseInt(r[0],10));
        const x=i=>12+376*(hours[i]-hours[0])/Math.max(1,hours.at(-1)-hours[0]);
        for(const [column,label] of [[2,'Median lap'],[4,'Track temperature']]){
          const values=rows.map(r=>{
            const parts=String(r[column]).split(':');
            return parts.length===2?60*Number(parts[0])+Number(parts[1]):parseFloat(parts[0]);
          });
          const valid=values.filter(Number.isFinite);
          if(!valid.length)continue;
          const lo=Math.min(...valid),hi=Math.max(...valid);
          const y=v=>hi===lo?22:39-34*(v-lo)/(hi-lo);
          let marks='';
          values.forEach((v,i)=>{
            if(!Number.isFinite(v))return;
            if(Number.isFinite(values[i-1]) && hours[i]-hours[i-1]===1)
              marks+='<line x1="'+x(i-1)+'" x2="'+x(i)+'" y1="'+y(values[i-1])+'" y2="'+y(v)+'" stroke="currentColor"/>';
            marks+='<circle cx="'+x(i)+'" cy="'+y(v)+'" r="2.4" fill="currentColor"><title>'+esc(rows[i][0]+' · '+rows[i][column])+'</title></circle>';
          });
          const caption=el('div',null,label);
          caption.append(el('small',null,rows[values.indexOf(lo)][column]+' – '+rows[values.indexOf(hi)][column]));
          strip.append(caption,htmlNode('<svg aria-hidden="true" viewBox="0 0 400 44">'+marks+'</svg>'));
        }
        const ticks=el('div','test-hours');
        rows.forEach((r,i)=>{const t=el('span',null,String(r[0]).slice(0,2));t.style.left=x(i)/4+'%';ticks.append(t);});
        strip.append(el('small',null,'Hour · UTC'),ticks);
        frame.before(strip);
      }
      return box;
    };
    const power=team=>{
      if (/mercedes|mclaren|williams/i.test(team)) return 'Mercedes';
      if (/alpine/i.test(team)) return +year>=2026?'Mercedes':'Renault';
      if (/ferrari|haas|cadillac|sauber|alfa romeo/i.test(team)) return 'Ferrari';
      if (/audi/i.test(team)) return 'Audi';
      if (/aston/i.test(team)) return +year>=2026?'Honda':'Mercedes';
      if (/red bull|racing bulls|alphatauri|\brb\b/i.test(team)) return +year>=2026?'Red Bull Ford':+year===2021?'Honda':+year===2022?'RBPT':'Honda RBPT';
      return 'Unknown';
    };
    const timeText=t=>Number.isFinite(t)?Math.floor(t/60)+':'+(t%60).toFixed(3).padStart(6,'0'):'—';
    const medianTime=values=>{
      const sorted=[...values].sort((a,b)=>a-b), half=Math.floor(sorted.length/2);
      return sorted.length%2?sorted[half]:(sorted[half-1]+sorted[half])/2;
    };
    const groups=new Map(), runs=[], hours=new Map();
    const by=state.testGroup || 'Driver';
    for (const driver of data.drivers) {
      const key=by==='Driver'?driver.code:by==='Team'?driver.team:power(driver.team);
      if (!groups.has(key)) groups.set(key,{laps:0,best:Infinity,drivers:[],traces:[],stops:0,longest:0});
      const g=groups.get(key), stints=new Map();
      g.drivers.push(driver.code);
      if (data.traces?.[driver.code]) g.traces.push(driver.code);
      if (/retired|mechanical|accident/i.test(driver.result?.status||'')) g.stops++;
      for (const lap of driver.laps || []) {
        if (!(lap.time>0) || lap.deleted) continue;
        g.laps++;
        if (lap.in_lap || lap.out_lap) continue;
        g.best=Math.min(g.best,lap.time);
        if (lap.stint!=null) {
          if (!stints.has(lap.stint)) stints.set(lap.stint,[]);
          stints.get(lap.stint).push(lap);
        }
        if (!lap.date_start) continue;
        const hour=new Date(lap.date_start).toISOString().slice(11,13)+':00';
        if (!hours.has(hour)) hours.set(hour,[]);
        hours.get(hour).push(lap);
      }
      for (const [id,laps] of stints) {
        g.longest=Math.max(g.longest,laps.length);
        if (laps.length<6) continue;
        const times=laps.sort((a,b)=>a.lap-b.lap).map(l=>l.time);
        const delta=medianTime(times.slice(-3))-medianTime(times.slice(0,3));
        runs.push([driver.code,id,(laps[0].compound || 'Unknown').replaceAll('_',' ').toLowerCase(),times.length,timeText(medianTime(times)),(delta>0?'+':'')+delta.toFixed(3)+' s']);
      }
    }
    const group=el('div','season-segment season-zone-toggle');
    group.setAttribute('role','group'); group.setAttribute('aria-label','Group testing laps');
    for (const name of ['Driver','Team','Power unit']) {
      const btn=el('button',null,name);
      btn.type='button';
      btn.setAttribute('aria-pressed',String(by===name));
      btn.onclick=()=>{state.testGroup=name;render();};
      group.append(btn);
    }
    const rows=[...groups].sort((a,b)=>b[1].laps-a[1].laps).map(([key,g])=>[
      key,timeText(g.best),g.laps,
      event.country==='Bahrain'?(g.laps*5.412).toFixed(1):'—',g.longest||'—',
      data.traces?g.traces.length+'/'+g.drivers.length:'—',g.stops||'—',by==='Driver'?data.drivers.find(d=>d.code===key).team:g.drivers.join(' · ')]);
    const mileage=tableFor('Running by '+by.toLowerCase(),[by,'Best','Timed laps','Est. km','Longest stint','Drivers with traces','Reported retirements',by==='Driver'?'Team':'Drivers'],rows,
      'Timed laps exclude deletions. Distance uses the nominal circuit length. Longest stint counts timed flying laps on one stint. Unreported retirements are unknown. Gaps in running do not establish a failure.');
    mileage.querySelector('h3').after(group);
    const reveal=el('button',null,'Details');
    reveal.type='button'; reveal.setAttribute('aria-pressed','false');
    reveal.onclick=()=>reveal.setAttribute('aria-pressed',String(mileage.classList.toggle('show-testing-details')));
    mileage.classList.add('test-mileage');
    group.append(reveal);
    const hourly=[...hours].sort(([a],[b])=>a.localeCompare(b)).map(([hour,laps])=>{
      const temp=key=>{
        const readings=laps.map(l=>l.conditions?.[key]).filter(Number.isFinite);
        return readings.length?medianTime(readings).toFixed(1)+' °C':'—';
      };
      const wet=laps.map(l=>l.conditions?.rainfall).filter(v=>typeof v==='boolean');
      return [hour,laps.length,timeText(medianTime(laps.map(l=>l.time))),temp('air_temperature'),temp('track_temperature'),wet.length?wet.some(Boolean)?'Yes':'No':'—'];
    });
    paint(()=>[calendarToolbar(),heading,mileage,
      tableFor('Long runs',['Driver','Stint','Tyre','Laps','Median','Last 3 vs first 3'],runs.sort((a,b)=>b[3]-a[3]),
        'At least six timed flying laps. Median change includes fuel use, traffic and track evolution. It cannot isolate tyre wear.'),
      tableFor('Track evolution',['UTC','Flying laps','Median','Air','Track','Rain'],hourly,
        'Hourly medians across the field. Run plans and compounds vary. Source: '+(data.source||'Published timing')+'.')]);
  }


  // A repaint of the same page (a filter, a view or a selection) first shows the loading skeleton, which is shorter than the
  // page it replaces: the browser clamped the scroll and the reader landed at the top. The page keeps its height until the
  // new content is painted, so the scroll position survives; a different tab starts at its own height.
  let renderedTab = null;
  async function render() {
    const sameTab = renderedTab === state.tab && body.offsetHeight > 0;
    if (sameTab) body.style.minHeight = body.offsetHeight + 'px';
    try { return await renderPage(); }
    finally { renderedTab = state.tab; requestAnimationFrame(() => { body.style.minHeight = ''; }); }
  }
  async function renderPage() {
    hideChartTip();
    const token = ++renderToken, tab = state.tab, year = state.year;
    const saved = page.querySelector('.season-saved');
    if (saved) { saved.hidden = true; saved.textContent = ''; }
    body.setAttribute('aria-busy', 'true');
    const loading = el('p', 'season-loading', tab === 'upgrades' ? 'Loading FIA car presentation documents…' : `Loading ${TABS.find(([id]) => id === tab)[1].toLowerCase()}…`);
    loading.setAttribute('role', 'status');
    const skeleton = el('div', 'season-skeleton'); skeleton.setAttribute('aria-hidden', 'true');
    const pattern = {
      home: ['hero', 'toolbar', 'summary'], schedule: ['toolbar', 'hero', 'summary'],
      standings: ['toolbar', 'table', 'chart'], results: ['toolbar', 'summary', 'table'],
      tracks: ['toolbar', 'summary', 'chart'], drivers: ['toolbar', 'hero', 'table'],
      h2h: ['toolbar', 'hero', 'chart'], upgrades: ['toolbar', 'table'], units: ['toolbar', 'table']
    }[tab] || ['toolbar', 'table'];
    if (tab === 'standings') skeleton.classList.add('season-standings-layout');
    for (const shape of pattern) {
      const block = el('div', `skeleton-${shape}`);
      for (let i = 0; i < (shape === 'table' ? 8 : shape === 'summary' ? 4 : 1); i++) block.append(el('i'));
      skeleton.append(block);
    }
    tableEdgeObserver.disconnect();
    body.replaceChildren(loading, skeleton);
    // Development and Reliability read FIA documents the FIA has published only since 2022: earlier seasons say so plainly.
    if ((tab === 'upgrades' || tab === 'units') && year < FIA_DOCUMENTS_FROM[tab]) {
      body.setAttribute('aria-busy', 'false');
      body.replaceChildren(empty(tab === 'upgrades'
        ? `No car upgrades for ${year}: the FIA began publishing each team's car presentation submissions in ${FIA_DOCUMENTS_FROM.upgrades}.`
        : `No power-unit usage for ${year}: the FIA's documents site, where its per-driver power-unit element lists are read, starts in ${FIA_DOCUMENTS_FROM.units}.`));
      return;
    }
    try {
      if (tab === 'schedule' && state.views.schedule === 'testing') return await testingView(year,token);
      // Decorative assets hydrate existing nodes; they must not delay the season's numbers or reset interactions.
      void loadPhotos().then(hydrateImagery);
      if (tab === 'schedule' || tab === 'home') void loadCircuits().then(hydrateImagery);
      const data = await load('season', year);
      if (token !== renderToken) return;
      if (data.preseason && !['home','schedule','tracks'].includes(tab)) {
        setCodes(data); currentData = data;
        if (saved) saved.hidden = true;
        paint(() => tab === 'drivers' ? [entryGrid(data)] : [empty('No published ' + year + ' data for this view yet. The calendar and track previews are available.')]);
        return;
      }
      const baseExtra = await (
        tab === 'upgrades' ? load('upgrades', year) : tab === 'units' ? load('units', year) : tab === 'tracks' ? loadTrackProfiles(year) : null);
      const extra = tab === 'tracks' ? await previewTrackProfiles(data, baseExtra) : baseExtra;
      // Form also reads each finished race's pace analysis (the published Car performance results), once per season.
      const formReady = tab === 'drivers' ? loadForm(year, data).catch(() => null) : null;
      const form = tab === 'drivers' && driversForm?.year === year ? driversForm.form : null;
      if (token !== renderToken) return;
      // Only All drivers shows race pace: the Driver view never repaints for it (a repaint would drop focus and the tip shown).
      if (formReady && !form) formReady.then(f => { if (f && token === renderToken && state.tab === 'drivers' && pageView('drivers', DRIVER_VIEWS) === 'field' && !body.contains(document.activeElement?.closest('select, .select-menu') || null)) paint(() => renderDrivers(data, f)); });
      const view = {home: renderHome, schedule: renderSchedule, results: renderResults, standings: renderStandings, form: renderForm, drivers: renderDrivers,
        h2h: renderH2H, upgrades: renderUpgrades, units: renderUnits, tracks: renderTracks}[tab];
      setCodes(data); currentData = data;
      const note = savedNote(extra?.saved_at ? extra : data);
      if (saved) { saved.textContent = note; saved.hidden = !note; }
      paint(() => view(data, tab === 'drivers' ? form : extra));
      prefetchSeason(year, data);
    } catch (error) {
      if (token !== renderToken) return;
      // Power-unit usage before 2022 is saved separately (scripts/snapshot-power-units-history.py) and reaches the Site with a
      // data publish: until then a season says so plainly rather than showing the API's error.
      if (tab === 'units' && year < 2022) { body.setAttribute('aria-busy', 'false'); body.replaceChildren(empty(`Power-unit usage for ${year} has not been published yet.`)); return; }
      const detail = error.message || String(error);
      const unpublished = /(?:not (?:been )?published|no published)/i.test(detail);
      const state = el('div', 'season-empty');
      // The reason stays visible (text, not markup): "Could not load this view." alone gives nothing to act on.
      const reason = detail && !/^(?:Failed to fetch|Load failed|NetworkError)/i.test(detail) ? ` ${detail.replace(/\.?$/, '.')}` : ' Check the connection and try again.';
      const message = el('p', null, unpublished ? 'Not published yet. Choose another season or view.' : 'Could not load this view.' + reason);
      message.setAttribute('role', unpublished ? 'status' : 'alert'); state.append(message);
      if (!unpublished) {
        const retry = el('button', null, 'Retry'); retry.type = 'button';
        retry.setAttribute('aria-label', 'Retry loading ' + TABS.find(([id]) => id === tab)[1]);
        retry.addEventListener('click', render);
        state.append(retry);
      }
      body.setAttribute('aria-busy', 'false'); body.replaceChildren(state);
    }
  }

  // ----- circuit profile and records (Schedule, the next race) -----
  // From every saved season since 2018 (the same snapshots the Season pages read): how the circuit's races have gone,
  // each measure ranked against every circuit raced at least twice in that time, and the circuit's records.
  const FIRST_HISTORY_YEAR = 2018;
  function circuitProfile(data, next) {
    const box = card('Circuit profile', el('p', 'season-muted', 'Reading past seasons…'));
    box.classList.add('season-circuit-profile');
    const years = []; for (let y = FIRST_HISTORY_YEAR; y <= data.year; y++) years.push(y);
    Promise.all(years.map(y => (y === data.year ? Promise.resolve(data) : load('season', y).catch(() => null)))).then(seasons => {
      const races = [];
      for (const season of seasons.filter(Boolean)) for (const r of season.rounds) {
        if (!r.race?.length) continue;
        races.push({year: season.year, circuit: r.circuit_id, round: r, drivers: season.drivers});
      }
      const byCircuit = new Map();
      for (const x of races) { if (!byCircuit.has(x.circuit)) byCircuit.set(x.circuit, []); byCircuit.get(x.circuit).push(x); }
      // Per circuit: share of races won from pole and from the front row, places gained per classified finisher (how much
      // the order changes), and the share of starters not classified.
      const measure = list => {
        let pole = 0, front = 0, gained = 0, finishers = 0, starters = 0, out = 0;
        for (const {round: r} of list) {
          const win = r.race.find(x => x.position === 1);
          if (win?.grid === 1) pole++;
          if (win && win.grid >= 1 && win.grid <= 2) front++;
          for (const x of r.race) {
            if (x.status === 'Did not start') continue;
            starters++;
            if (x.position) { finishers++; if (x.grid > 0) gained += Math.abs(x.grid - x.position); } else out++;
          }
        }
        return {held: list.length, pole: pole / list.length, front: front / list.length, gained: finishers ? gained / finishers : null, out: starters ? out / starters : null};
      };
      const all = [...byCircuit].filter(([, list]) => list.length >= 2).map(([id, list]) => [id, measure(list)]);
      const here = byCircuit.get(next.circuit_id);
      if (!here?.length) { box.replaceChildren(el('h3', null, 'Circuit profile'), el('p', 'season-muted', `No race here since ${FIRST_HISTORY_YEAR}.`)); return; }
      const mine = measure(here);
      const rank = (key, high = true) => {
        const values = all.map(([, m]) => m[key]).filter(Number.isFinite).sort((a, b) => (high ? b - a : a - b));
        return Number.isFinite(mine[key]) && here.length >= 2 ? `${values.findIndex(v => (high ? v <= mine[key] + 1e-9 : v >= mine[key] - 1e-9)) + 1} of ${values.length}` : null;
      };
      const rows = el('div', 'season-profile-rows');
      const row = (label, value, ranked, note) => {
        const line = el('div');
        line.append(el('span', 'season-muted', label), el('b', null, value), el('small', 'season-muted', ranked ? `${ranked}${note ? ' · ' + note : ''}` : note || ''));
        rows.append(line);
      };
      const pct = v => `${Math.round(v * 100)}%`;
      row('Won from pole', pct(mine.pole), rank('pole'), 'highest first');
      row('Won from the front row', pct(mine.front), rank('front'));
      if (mine.gained != null) row('Places changed per finisher', mine.gained.toFixed(1), rank('gained'), 'grid to flag, most first');
      if (mine.out != null) row('Starters not classified', pct(mine.out), rank('out'), 'most first');
      // Records: the most wins, poles, podiums and fastest laps here.
      const tally = pick => {
        const count = new Map();
        for (const x of here) for (const id of pick(x.round)) count.set(id, (count.get(id) || 0) + 1);
        return [...count].sort((a, b) => b[1] - a[1]).slice(0, 3);
      };
      const names = Object.assign({}, ...here.map(x => x.drivers), data.drivers);
      const records = el('div', 'season-records');
      for (const [label, pick] of [['Most wins', r => r.race.filter(x => x.position === 1).map(x => x.driver)],
        ['Most poles', r => r.qualifying.filter(q => q.position === 1).map(q => q.driver)],
        ['Most podiums', r => r.race.filter(x => x.position && x.position <= 3).map(x => x.driver)],
        ['Most fastest laps', r => r.race.filter(x => x.fastest_lap_rank === 1).map(x => x.driver)]]) {
        const top = tally(pick); if (!top.length) continue;
        const list = el('ol', 'season-record'); list.append(el('li', 'season-record-title', label));
        for (const [id, n] of top) {
          const li = el('li');
          li.append(data.drivers[id] ? who(data, id, {code: true, team: false}) : el('strong', null, names[id]?.code || names[id]?.name || id), el('b', null, String(n)));
          list.append(li);
        }
        records.append(list);
      }
      const span = `${Math.min(...here.map(x => x.year))}–${Math.max(...here.map(x => x.year))}`;
      box.replaceChildren(el('h3', null, `Circuit profile · ${here.length} race${here.length === 1 ? '' : 's'} here, ${span}`), rows,
        el('h4', 'season-report-title', `Records here since ${FIRST_HISTORY_YEAR}`), records,
        el('p', 'season-footnote', `From every race classification since ${FIRST_HISTORY_YEAR}. Ranks compare the ${all.length} circuits raced at least twice in that time. Places changed per finisher sums each classified car’s grid-to-flag movement: a rough measure of how much the order changes.`));
    });
    return box;
  }

  // Home keeps a completed weekend in context while the visitor explores its evidence.
  const homeRoundByYear = new Map();
  // An overflowing strip sizes its tiles so a whole number fills the view: scrolled anywhere, even to the end, no tile is
  // cut at either edge.
  function fitStripTiles(strip) {
    strip.style.gridAutoColumns = '';
    const tiles = strip.children.length, gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
    const pad = parseFloat(getComputedStyle(strip).paddingLeft || 0) * 2, view = strip.clientWidth - pad;
    const min = strip.firstElementChild?.getBoundingClientRect().width || 0;
    if (!tiles || !min || strip.scrollWidth <= strip.clientWidth + 1) return;
    const fit = Math.max(1, Math.floor((view + gap) / (min + gap)));
    strip.style.gridAutoColumns = `${((view - (fit - 1) * gap) / fit).toFixed(2)}px`;
  }
  function revealSelectedRound(strip) {
    if (!strip.dataset.fitted) {
      strip.dataset.fitted = '1';
      let last = 0;
      new ResizeObserver(() => { if (Math.abs(strip.clientWidth - last) > 1) { last = strip.clientWidth; fitStripTiles(strip); } }).observe(strip);
    }
    requestAnimationFrame(() => {
      fitStripTiles(strip);
      const selected = strip.querySelector('[aria-pressed="true"]');
      if (!selected || !strip.isConnected || strip.scrollWidth <= strip.clientWidth) return;
      strip.scrollLeft += selected.getBoundingClientRect().left - strip.getBoundingClientRect().left -
        (strip.clientWidth - selected.offsetWidth) / 2;
      // Then settle on a whole tile: the first tile in view starts at the strip's edge, never cut in half.
      const edge = strip.getBoundingClientRect().left + parseFloat(getComputedStyle(strip).paddingLeft || 0);
      const first = [...strip.children].find(tile => tile.getBoundingClientRect().right > edge + 1);
      const cut = first ? first.getBoundingClientRect().left - edge : 0;
      // At the end of the strip the last tile is whole already: stay there rather than cut it on the right.
      if (cut < -0.5 && strip.scrollLeft < strip.scrollWidth - strip.clientWidth - 1) strip.scrollLeft += cut;
    });
  }
  function availability(data,round){
    const panel=el('details','weekend-availability');
    panel.append(el('summary',null,'Published data'));
    panel.ontoggle=async()=>{
      if(!panel.open||panel.children.length>1)return;
      const note=el('p','season-footnote','Checking published indexes…'); panel.append(note);
      try{
        const rows=await window.apexWeekendAvailability(data.year,round.name,round.sessions);
        const table=el('table','season-table');
        for(const [i,values] of [['Session','Laps','Traces','Analysis'],...rows].entries()){
          const tr=el('tr');
          for(const value of values)tr.append(el(i?'td':'th',null,value));
          table.append(tr);
        }
        note.before(table);
        note.textContent='Listed means at least one matching published entry. Unknown means an index could not be checked.';
      }catch{note.textContent='Could not check publication status.';}
    };
    return panel;
  }
  function weekendReview(data, rounds) {
    const section = el('section', 'season-card weekend-review');
    const picker = el('select');
    picker.setAttribute('aria-label', 'Grand Prix to review');
    for (const r of [...rounds].reverse()) picker.append(new Option(`R${r.round} · ${r.name}`, String(r.round)));
    const shell = el('div', 'select-shell season-select'); shell.append(picker);
    const title = el('h2');
    const header = el('header', 'weekend-review-head');
    const controls = el('div', 'weekend-review-controls');
    const step = (label, offset) => {
      const button = el('button', 'season-step season-year-step', offset < 0 ? '‹' : '›'); button.type = 'button'; button.setAttribute('aria-label', label);
      button.addEventListener('click', () => {
        const index = rounds.findIndex(r => String(r.round) === picker.value);
        const adjacent = rounds[index + offset];
        if (adjacent) { picker.value = String(adjacent.round); picker.dispatchEvent(new Event('change')); window.syncSelectUI?.(picker); }
      });
      return button;
    };
    const previous = step('Previous completed Grand Prix', -1), next = step('Next completed Grand Prix', 1);
    controls.append(previous, shell, next); header.append(title, controls);
    const body = el('div', 'weekend-review-body');
    section.append(header, body);
    // A top-three list: position, driver, and the reading on the right.
    const top3 = (heading, rows) => {
      const box = el('section', 'weekend-order'); box.append(el('h3', null, heading));
      const ol = el('ol', 'weekend-classification');
      for (const [pos, id, value] of rows) {
        const li = el('li'); li.dataset.pos = String(pos);
        li.append(el('b', null, `P${pos}`), who(data, id, {team: false}), el('span', null, value)); ol.append(li);
      }
      box.append(rows.length ? ol : el('p', 'season-muted', 'Not available.'));
      return box;
    };
    const draw = r => {
      section.querySelector('.weekend-availability')?.remove();
      section.append(availability(data,r));
      picker.value = String(r.round);
      previous.disabled = r === rounds[0]; next.disabled = r === rounds.at(-1);
      const location = el('span', 'weekend-place');
      location.append(el('small', null, r === rounds.at(-1) ? 'Latest Grand Prix' : 'Weekend review'),
        el('strong', null, r.name));
      title.replaceChildren(...[flag(r), location, circuitOutline(r, 'season-track weekend-outline')].filter(Boolean));
      const race = r.race.filter(x => x.position > 0).sort((a, b) => a.position - b.position).slice(0, 3);
      const quali = (r.qualifying || []).filter(q => q.position > 0).sort((a, b) => a.position - b.position).slice(0, 3);
      const best = q => { const k = ['q3', 'q2', 'q1'].find(k => Number.isFinite(q[k]) && q[k] > 0); return k ? lapTime(q[k]) : '—'; };
      const facts = el('dl', 'weekend-facts');
      const fact = (label, value) => { if (!value) return; const row = el('div'); row.append(el('dt', null, label), el('dd')); row.lastChild.append(value); facts.append(row); };
      const fastest = r.race.find(x => x.fastest_lap_rank === 1);
      const winner = race[0], pole = quali[0];
      fact('Fastest lap', fastest && who(data, fastest.driver, {team: false}));
      fact('Won from', winner && (winner.grid ? `P${winner.grid} on the grid` : 'the pit lane'));
      fact('Finishers', `${r.race.filter(x => x.position > 0).length} of ${r.race.length}`);
      if (pole && winner) fact('Pole converted', pole.driver === winner.driver ? 'Yes' : 'No');
      const links = el('div', 'weekend-links');
      const action = (name, fn) => { const b = el('button', 'season-link', name); b.type = 'button'; b.addEventListener('click', fn); links.append(b); };
      action('Race report', () => openResult(data, r.round));
      if (race.length >= 2) action(`${driverCode(data, race[0].driver)} vs ${driverCode(data, race[1].driver)} · season`, () => show('h2h', {a: race[0].driver, b: race[1].driver, part: 'overview'}));
      action('Circuit guide', () => openTrack(r.name));
      action('Standings after this race', () => show('standings', {round: r.round, part: 'drivers'}));
      // The links follow all three columns on their own row, so the Weekend facts stay as short as the top-three lists.
      const side = el('section', 'weekend-order'); side.append(el('h3', null, 'Weekend'), facts);
      body.replaceChildren(top3('Race', race.map(x => [x.position, x.driver, x.gap || x.status || '—'])),
        top3('Qualifying', quali.map(q => [q.position, q.driver, best(q)])), side, links);
    };
    draw(rounds.find(r => r.round === homeRoundByYear.get(data.year)) || rounds.at(-1));
    picker.addEventListener('change', () => {
      const r = rounds.find(round => String(round.round) === picker.value);
      homeRoundByYear.set(data.year, r.round); draw(r);
    });
    return section;
  }

  // Redundant encoding of the adjacent points total. Scale each championship
  // independently and leave the exact number visible at narrow widths.
  function pointsGauge(points, maximum, colour) {
    const track = el('span', 'season-points-gauge');
    track.setAttribute('aria-hidden', 'true');
    const fill = el('i');
    fill.style.width = (maximum > 0 ? Math.max(0, points / maximum * 100) : 0) + '%';
    fill.style.backgroundColor = colour;
    track.append(fill);
    return track;
  }

  function entryGrid(data) {
    const rows = el('div', 'entry-grid');
    for (const [id,team] of Object.entries(data.teams)) {
      const group = el('div');
      group.append(teamTag(data,id));
      for (const [key,driver] of Object.entries(data.drivers)) {
        if (driver.team === id) group.append(who(data,key,{team:false}));
      }
      rows.append(group);
    }
    return card(data.year + ' driver line-up', rows.childElementCount ? rows : empty('Awaiting confirmed entries.'));
  }

  function testingCard(test) {
    const rows = el('div','entry-grid testing-days');
    for (const session of test.sessions) {
      const row = el('div');
      row.append(el('strong',null,session.name), el('time',null,new Date(session.start).toLocaleString(undefined,
        {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})));
      rows.append(row);
    }
    return card(test.name + ' · ' + test.circuit + ' · your time',rows);
  }

  // Home once a season is under way: the chosen weekend (the latest, unless the strip or the round controls pick another)
  // as the title line; five headline figures; its race classification beside both championships after that round; the
  // championship so far; then (renderHome) the next weekend, the season strip and the weekend's qualifying, facts and links.
  // Every value is read from the season data as the Results and Standings pages show it; nothing is computed afresh.
  function homeOverview(data, done, review) {
    const root = el('div', 'home-overview');
    const head = el('header', 'home-head'), title = el('div', 'home-head-title');
    const controls = review.querySelector('.weekend-review-controls'), picker = controls.querySelector('select');
    const calendar = el('button', 'season-link home-calendar', 'Calendar'); calendar.type = 'button';
    calendar.addEventListener('click', () => show('schedule'));
    controls.append(calendar);
    head.append(title, controls);
    const stats = el('div', 'home-stats'), tables = el('div', 'home-tables'), progression = el('div', 'home-progression'), chartSlot = el('div', 'home-progression-chart');
    progression.append(chartSlot);   // renderHome adds Rolling race pace beside the chart
    root.append(head, stats, tables, progression);
    const tile = (label, value, detail, person) => {
      const t = el('div', 'home-stat'); t.setAttribute('role', 'listitem');
      if (person) t.append(person);
      const copy = el('div', 'home-stat-copy'); copy.append(el('small', null, label));
      const line = el('div', 'home-stat-value'); line.append(value); if (detail) line.append(el('span', null, detail));
      copy.append(line); t.append(copy); return t;
    };
    const tableCard = (heading, note, action, body) => {
      const box = el('section', 'season-card home-table-card'), top = el('header');
      top.append(el('h3', null, heading));
      if (note) top.append(el('span', 'season-muted', note));
      if (action) { const b = el('button', 'season-link', action[0]); b.type = 'button'; b.addEventListener('click', action[1]); top.append(b); }
      box.append(top, body); return box;
    };
    const standingsTable = (rows, drivers) => {
      const t = el('table', 'season-table season-mini home-standings');
      t.setAttribute('aria-label', drivers ? 'Drivers’ championship' : 'Constructors’ championship');
      t.innerHTML = `<thead><tr><th scope="col" class="num">Pos</th><th scope="col">${drivers ? 'Driver' : 'Team'}</th><th scope="col" class="num">Wins</th><th scope="col" class="num">Gap</th><th scope="col" class="num">Pts</th></tr></thead>`;
      const tb = el('tbody'), leader = rows[0]?.points ?? 0;
      for (const e of rows) {
        const tr = el('tr'), name = el('td'); tr.dataset.id = e.id;
        name.append(drivers ? who(data, e.id, {team: false, family: true}) : teamTag(data, e.id));
        tr.append(el('td', 'num', String(e.position)), name, el('td', 'num', String(e.wins ?? 0)),
          el('td', 'num season-muted', e.position === 1 ? '—' : `−${(leader - e.points).toFixed(0)}`), el('td', 'num season-strong', String(e.points)));
        tb.append(tr);
      }
      t.append(tb); return wrap(t);
    };
    const draw = r => {
      const total = data.rounds.length, date = new Date(r.start || r.date + 'T12:00:00');
      const name = el('div', 'home-head-name'); name.append(...[flag(r), el('h2', null, r.name)].filter(Boolean));
      const meta = el('p', 'home-head-meta');
      for (const part of [r.circuit || r.locality, `Round ${r.round} of ${total}`, date.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'})]) if (part) meta.append(el('span', null, part));
      meta.append(el('span', 'season-chip is-done', 'Finished'));
      title.replaceChildren(name, meta);
      const race = r.race.filter(x => x.position > 0).sort((a, b) => a.position - b.position);
      const quali = (r.qualifying || []).filter(q => q.position > 0).sort((a, b) => a.position - b.position);
      const best = q => { const k = ['q3', 'q2', 'q1'].find(k => Number.isFinite(q?.[k]) && q[k] > 0); return k ? lapTime(q[k]) : null; };
      const won = data.winners.find(w => w.round === r.round), winner = race[0], second = race[1];
      const pole = quali[0]?.driver || won?.pole;
      const afterDrivers = data.standings.drivers.find(s => s.round === r.round)?.table || [];
      const afterTeams = data.standings.teams.find(s => s.round === r.round)?.table || [];
      const named = id => el('strong', null, data.drivers[id]?.family || driverName(data, id));
      const tiles = [];
      if (winner) tiles.push(tile('Race winner', named(winner.driver), teamName(data, winner.team || data.drivers[winner.driver]?.team), avatar(data, winner.driver)));
      if (pole) tiles.push(tile('Pole position', el('strong', null, best(quali[0]) || driverName(data, pole)), driverCode(data, pole), avatar(data, pole)));
      const margin = Number.isFinite(won?.margin) ? `${won.margin.toFixed(3)} s` : won?.margin || (second?.gap && /^\+\d/.test(second.gap) ? `${second.gap.slice(1)} s` : second?.gap);
      if (margin && second) tiles.push(tile('Winning margin', el('strong', null, margin), `to ${driverCode(data, second.driver)}`, avatar(data, second.driver)));
      if (afterDrivers[0]) tiles.push(tile('Drivers’ leader', el('strong', null, `${afterDrivers[0].points} pts`), driverCode(data, afterDrivers[0].id), avatar(data, afterDrivers[0].id)));
      if (afterTeams[0]) { const mark = el('span', 'home-stat-team'); mark.style.setProperty('--team', teamColour(afterTeams[0].id)); tiles.push(tile('Constructors’ leader', el('strong', null, `${afterTeams[0].points} pts`), teamName(data, afterTeams[0].id), mark)); }
      stats.replaceChildren(...tiles);
      stats.setAttribute('role', 'list'); stats.setAttribute('aria-label', `${r.name}: headline results`);
      const laps = race[0]?.laps;
      tables.replaceChildren(
        tableCard('Race results', laps ? `${laps} laps` : '', ['Full results', () => openResult(data, r.round)], classification(data, r)),
        tableCard('Drivers', `after R${r.round}`, ['Championship', () => show('standings', {round: r.round, part: 'drivers'})], standingsTable(afterDrivers, true)),
        tableCard('Constructors', `after R${r.round}`, ['Championship', () => { state.standings = 'teams'; show('standings', {round: r.round, part: 'teams'}); }], standingsTable(afterTeams, false)));
      // The championship to this round: the Standings page's points chart, its leading drivers labelled at the line ends.
      const history = data.standings.drivers.filter(s => s.round <= r.round);
      const ids = afterDrivers.map(e => e.id);
      if (history.length > 1 && ids.length) {
        const chart = lineChart(history.map(s => s.round), ids.map(id => ({id, colour: teamColour(data.drivers[id]?.team), label: driverName(data, id), short: driverCode(data, id),
          values: history.map(s => s.table.find(x => x.id === id)?.points ?? null)})), {title: 'Points after each round', format: value => `${value} pts`, endLabels: 4, height: 250, width: 900});
        chartSlot.replaceChildren(card('Championship progression', chart));
      } else chartSlot.replaceChildren();
    };
    const roundOf = value => done.find(r => String(r.round) === String(value));
    picker.addEventListener('change', () => draw(roundOf(picker.value)));
    draw(roundOf(picker.value) || done.at(-1));
    return root;
  }

  function renderHome(data) {
    const out = [];
    const done = data.rounds.filter(r => r.race?.length);
    const next = data.rounds.find(r => r.status === 'next');
    // One page: the coming weekend (countdown, sessions, forecast), the season strip, the chosen weekend's classification
    // (the strip picks it) and the championship at a glance.
    if (data.preseason) {
      out.push(el('p','season-muted','OpenF1 schedule · provisional session times'));
      for (const test of data.testing) if (Date.parse(test.sessions.at(-1).end) > Date.now()) out.push(testingCard(test));
    }
    const review = done.length ? weekendReview(data, done) : null;
    const reviewPicker = review?.querySelector('select');   // the round chooser (homeOverview moves it into the page's title line)
    // A season under way leads with the chosen weekend (homeOverview); before the first race, with the coming one.
    const overview = review && !data.preseason ? homeOverview(data, done, review) : null;
    if (overview) out.push(overview);
    if (next) out.push(nextRaceHero(data, next));
    // The season strip: every round as its flag and code, done / next / to come.
    const strip = el('div', 'home-season-strip'); strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', 'Grand Prix rounds');
    for (const r of data.rounds) {
      const cell = el('button', `home-round is-${r.status}`); cell.type = 'button'; cell.append(roundMark(r));
      // A finished round: the winner's photo and code; the next one says so; later ones their date.
      const winner = r.status === 'done' ? r.race.find(x => x.position === 1)?.driver : null;
      if (winner && data.drivers[winner]) cell.append(avatar(data, winner));
      cell.append(el('small', null, r.status === 'done' ? (driverCode(data, winner) || 'Done') : r.status === 'next' ? 'Next' : new Date(r.date + 'T12:00:00').toLocaleDateString(undefined, {day: 'numeric', month: 'short'})));
      cell.title = `R${r.round} · ${r.name}${winner ? ` · won by ${driverName(data, winner)}` : ''}`;
      if (review && r.race?.length) {
        const picker = reviewPicker;
        cell.dataset.round = String(r.round); cell.setAttribute('aria-pressed', String(cell.dataset.round === picker.value));
        cell.addEventListener('click', () => {
          if (picker.value === cell.dataset.round) return;
          const top = strip.getBoundingClientRect().top;
          const left = strip.scrollLeft;
          picker.value = cell.dataset.round; picker.dispatchEvent(new Event('change')); window.syncSelectUI?.(picker);
          strip.scrollLeft = left;
          // The progression chart above disappears for round one. Keep the clicked round anchored.
          const shift = strip.getBoundingClientRect().top - top;
          if (Math.abs(shift) > 0.5) window.scrollBy({top: shift, behavior: 'instant'});
        });
      } else cell.addEventListener('click', () => r.race?.length ? openResult(data, r.round) : show('schedule', {round: r.round, part: 'all'}));
      strip.append(cell);
    }
    const timeline = el('section', 'home-timeline');
    const timelineHead = el('header');
    const calendar = el('button', 'season-link', 'Full calendar'); calendar.type = 'button';
    calendar.addEventListener('click', () => show('schedule'));
    timelineHead.append(el('h3', null, `Season ${data.year} · ${done.length} of ${data.rounds.length} Grands Prix`), calendar);
    timeline.append(timelineHead, strip);
    if (!review) out.push(card(null, timeline));
    if (review) {
      const picker = reviewPicker;
      picker.addEventListener('change', () => {
        for (const cell of strip.querySelectorAll('[data-round]')) cell.setAttribute('aria-pressed', String(cell.dataset.round === picker.value));
      });
      review.prepend(timeline); out.push(review);
      // Under the overview the card keeps the weekend's qualifying, facts and links; the round is named (and chosen) above.
      if (overview) review.classList.add('is-home-weekend');
      revealSelectedRound(strip);
    }

    if (data.preseason) return [...out, entryGrid(data)];
    // Championship standings and recent pace.
    const glance = el('div', 'home-glance');
    const list = (title, rows, tab, note) => {
      const box = el('section', 'home-glance-card'), head = el('header');
      const open = el('button', 'home-glance-open', title); open.type = 'button';
      open.addEventListener('click', () => (typeof tab === 'function' ? tab() : Array.isArray(tab) ? show(tab[0], {part: tab[1]}) : show(tab)));
      head.append(open, el('span', 'season-muted', note || '')); box.append(head);
      const ol = el('ol', 'home-glance-list');
      const scale = Math.max(0, ...rows.map(row => Number(row[1])));
      for (const [left, right, colour] of rows) {
        const li = el('li');
        li.append(left);
        if (scale > 0) li.append(pointsGauge(Number(right), scale, colour));
        li.append(el('b', null, right)); ol.append(li);
      }
      box.append(ol); glance.append(box); return box;
    };
    // The top five of each championship, unless the overview already lists both in full.
    if (!overview) {
      const table = data.standings.drivers.at(-1)?.table || [];
      list('Standings', table.slice(0, 5).map(e => [who(data, e.id, {team: false, family: true}), String(e.points), teamColour(data.drivers[e.id]?.team)]), 'standings', 'points');
      const teamsNow = data.standings.teams.at(-1)?.table || [];
      if (teamsNow.length) list('Constructors', teamsNow.slice(0, 5).map(e => [teamTag(data, e.id), String(e.points), teamColour(e.id)]), () => { state.standings = 'teams'; show('standings'); }, 'points');
    }
    const formBox = list('Rolling race pace', [], ['drivers', 'field'], 'gap to the quickest');
    formBox.querySelector('ol').append(el('li', 'season-muted', 'Loading race pace…'));
    loadForm(data.year, data).then(form => {
      const ids = Object.keys(data.drivers), rounds = done.map(r => r.round).filter(n => form.race?.[n]);
      const rows = ids.map(id => [id, rolling(trimOutliers(rounds.filter(n => Number.isFinite(form.race[n][id])).map(n => [n, form.race[n][id] / 100 * 90])).kept, form.weights)])
        .filter(([, v]) => v != null).sort((x, y) => x[1] - y[1]).slice(0, 5);
      const best = rows[0]?.[1] ?? 0, ol = formBox.querySelector('ol');
      ol.replaceChildren();
      const widest = (rows.at(-1)?.[1] ?? best) - best;
      for (const [id, v] of rows) {
        const li = el('li');
        const gap = v - best;
        li.append(who(data, id, {team: false, family: true}),
          pointsGauge(gap < 0.0005 ? 0 : gap, widest, teamColour(data.drivers[id]?.team)),
          el('b', null, gap < 0.0005 ? 'quickest' : `+${gap.toFixed(3)} s`));
        ol.append(li);
      }
      if (!rows.length) ol.append(el('li', 'season-muted', 'Race analysis not available yet.'));
    }).catch(() => { formBox.querySelector('ol').replaceChildren(el('li', 'season-muted', 'Race pace could not be loaded.')); });
    // Beside the championship chart when the overview has one; otherwise its own row.
    const beside = overview?.querySelector('.home-progression');
    if (beside) beside.append(glance); else out.push(glance);
    return out;
  }

  // ----- schedule -----
  const calendarSearchByYear = new Map();
  const calendarSearchText = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  function renderSchedule(data) {
    const out = [];
    const next = data.rounds.find(r => r.status === 'next');
    const done = data.rounds.filter(r => r.status === 'done').length;
    const progress = el('div', 'season-progress');
    const track = el('div', 'season-progress-track');
    for (const r of data.rounds) { const i = el('i'); i.dataset.status = r.status; i.title = `R${r.round} · ${r.name}`; track.append(i); }
    progress.append(el('span', null, `${done} of ${data.rounds.length} Grands Prix`), track,
      el('span', 'season-muted', `${data.rounds.filter(r => r.sprint_weekend).length} sprint weekends`));
    // Every remaining session of the season in one calendar file.
    const allIcs = calendarLink(data.rounds.filter(r => r.status !== 'done'), 'Add the rest of the season to your calendar', `f1-${data.year}-remaining.ics`);
    if (allIcs) progress.append(allIcs);
    out.push(progress);
    // Views: every round, the rounds still to come, or the completed ones (twenty finished rounds no longer bury the next).

    const scheduleView = pageView('schedule', SCHEDULE_VIEWS);
    const bar = calendarToolbar();
    const search = el('input', 'season-calendar-search');
    search.type = 'search'; search.placeholder = 'Find a Grand Prix'; search.setAttribute('aria-label', 'Find a Grand Prix');
    search.setAttribute('aria-controls', 'seasonCalendarRounds');
    search.value = calendarSearchByYear.get(data.year) || '';
    bar.append(search);
    out.push(bar);
    if (next && scheduleView !== 'done') out.push(nextRaceHero(data, next));
    const grid = el('div', 'season-rounds');
    grid.id = 'seasonCalendarRounds';
    const firstColumn = el('div', 'season-round-column');
    const secondColumn = el('div', 'season-round-column');
    grid.append(firstColumn, secondColumn);
    const searchable = [];
    for (const r of data.rounds) {
      if ((scheduleView === 'upcoming' && r.status === 'done') || (scheduleView === 'done' && r.status !== 'done')) continue;
      const item = el('article', 'season-round'); item.dataset.status = r.status; item.dataset.calendarRound = String(r.round); item.tabIndex = -1;
      // Keep round number, sprint and status together beside the title.
      const head = el('div', 'season-round-head');
      head.append(el('span', 'season-round-no', `R${r.round}`));
      if (r.sprint_weekend) head.append(el('span', 'season-chip is-quiet', 'Sprint'));
      const status = el('span', 'season-status', {done: 'Done', next: 'Next', upcoming: 'Upcoming', awaiting: 'Awaiting results'}[r.status] || r.status); status.dataset.status = r.status;
      status.prepend(htmlNode(r.status === 'done'
        ? '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="currentColor"/><path d="M4.4 7.2l1.8 1.8 3.4-3.6" fill="none" stroke="var(--ui-panel)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : r.status === 'next' ? '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.2 2"/></svg>'));
      head.append(status);
      const titleRow = el('div', 'season-round-title');
      const circuit = el('div', 'season-round-circuit');
      const name = el('div', 'season-round-name');
      const f = flag(r); if (f) name.append(f);
      name.append(el('h3', null, r.name));
      const text = el('div', 'season-round-copy');
      text.append(name, el('p', 'season-round-location', `${r.locality} · ${dateRange(r)}`));
      circuit.append(text);
      const outline = circuitOutline(r);
      if (outline) {
        const go = trackLink(data.year, r.name, 'season-track-link'); go.title = `${r.circuit || r.name}: circuit page`; go.append(outline);
        go.setAttribute('aria-label', r.name + ' circuit guide');
        circuit.append(go);
      }
      titleRow.append(circuit);
      item.append(head, titleRow);
      if (r.status === 'done') {
        // On a phone a finished round is one compact row (its winner beside the name) that opens to its results.
        const won = r.race.find(x => x.position === 1);
        if (won) { const w = el('span', 'season-round-winner'); w.append(avatar(data, won.driver), el('b', null, driverCode(data, won.driver))); w.title = `Winner: ${driverName(data, won.driver)}`; titleRow.append(w); }
        const more = el('button', 'season-round-more', 'Results'); more.type = 'button';
        more.setAttribute('aria-label', `Results · ${r.name}`);
        const detail = el('div', 'season-round-detail'); detail.id = `calendar-results-${data.year}-${r.round}`;
        more.setAttribute('aria-controls', detail.id);
        const expand = open => {
          detail.hidden = !open; item.classList.toggle('is-open', open);
          more.setAttribute('aria-expanded', String(open));
        };
        expand(state.calendarRound === r.round);
        more.addEventListener('click', () => {
          const open = detail.hidden;
          for (const other of grid.querySelectorAll('.season-round.is-open')) {
            if (other === item) continue;
            other.classList.remove('is-open'); other.querySelector('.season-round-detail').hidden = true;
            other.querySelector('.season-round-more').setAttribute('aria-expanded', 'false');
          }
          expand(open); state.calendarRound = open ? r.round : null;
          window.ApexUrl?.write('season', urlParams(), {replace: true});
        });
        item.append(more);
        const podium = el('dl', 'season-round-rows'), highlights = el('dl', 'season-round-rows');
        const row = (rows, label, id, cls) => {
          if (!id) { const line = el('div', 'is-empty'); line.append(el('dt', null, label), el('dd', null, '—')); rows.append(line); return; }
          const line = el('div', cls); line.title = `${label}: ${driverName(data, id)}`;
          const dd = el('dd'); dd.append(avatar(data, id), el('b', null, driverCode(data, id)));
          line.append(el('dt', null, label), dd); rows.append(line);
        };
        for (const x of r.race.filter(x => x.position && x.position <= 3).sort((a, b) => a.position - b.position)) row(podium, `P${x.position}`, x.driver, x.position === 1 ? 'is-winner' : '');
        const w = data.winners.find(x => x.round === r.round);
        const fastest = r.race.find(x => x.fastest_lap_rank === 1);
        row(highlights, 'Pole', w?.pole);
        row(highlights, 'Fastest lap', fastest?.driver);
        if (r.sprint_weekend) {
          row(highlights, 'Sprint pole', sprintPole(r));
          row(highlights, 'Sprint winner', w?.sprint_winner);
        }
        const facts = el('div', 'season-round-facts');
        for (const [title, rows] of [['Race podium', podium], ['Weekend bests', highlights]]) {
          const group = el('section'); group.append(el('h4', null, title), rows); facts.append(group);
        }
        const link = el('a', 'season-round-link');
        link.append(el('span', null, 'Analyse race'), htmlNode('<svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.5 6h7M6.5 3l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'));
        link.href = window.ApexUrl?.href('session', {year: data.year, round: r.round, session: 'Race'}) || `./?year=${data.year}&round=${r.round}&session=Race`;
        const actions = el('div', 'season-round-actions');
        const result = el('button', 'season-link', 'Full race results'); result.type = 'button';
        result.addEventListener('click', () => openResult(data, r.round));
        const standings = el('button', 'season-link', 'Standings after this race'); standings.type = 'button';
        standings.addEventListener('click', () => show('standings', {round: r.round, part: 'drivers'}));
        actions.append(result, standings, link);
        detail.append(facts, actions, availability(data,r)); item.append(detail);
      } else {
        const race = new Date(r.start);
        item.append(el('p', 'season-round-when', `Race ${race.toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})}`));
      }
      searchable.push([item, calendarSearchText([r.name, r.circuit, r.locality, r.country, 'R' + r.round].join(' '))]);
    }
    const status = el('p', 'season-muted season-calendar-status'); status.setAttribute('role', 'status');
    const filter = () => {
      const terms = calendarSearchText(search.value).trim().split(/\s+/).filter(Boolean);
      let matches = 0;
      for (const [item, text] of searchable) {
        item.hidden = !terms.every(term => /^r\d+$/.test(term) ? term === 'r' + item.dataset.calendarRound : text.includes(term));
        if (!item.hidden) matches++;
      }
      const split = matches >= 8 ? Math.ceil(matches / 2) : matches;
      let visible = 0;
      firstColumn.replaceChildren();
      secondColumn.replaceChildren();
      for (const [item] of searchable) {
        const column = visible < split ? firstColumn : secondColumn;
        column.append(item);
        if (!item.hidden) visible++;
      }
      grid.toggleAttribute('data-two-columns', matches >= 8);
      status.hidden = !terms.length && matches > 0;
      status.textContent = matches ? `${matches} matching ${matches === 1 ? 'round' : 'rounds'}` :
        terms.length ? 'No Grand Prix matches that search.' : scheduleView === 'done' ? 'No rounds completed yet.' : 'Every round has been run.';
    };
    search.addEventListener('input', () => { calendarSearchByYear.set(data.year, search.value); filter(); });
    filter(); out.push(status, grid);
    return out;
  }
  // ----- Tracks: one circuit in full, and every circuit compared -----
  // A season keeps its own measured laps. The next race may preview the same
  // circuit from last season while this season's qualifying telemetry is pending.
  const trackProfiles = new Map();
  const loadTrackProfiles = year => {
    if (!trackProfiles.has(year)) {
      const request = fetch(`assets/data/track-profiles/${year}.json`, {cache: 'no-cache'})
        .then(r => (r.ok ? r.json() : null)).catch(() => null);
      trackProfiles.set(year, request);
      request.then(profile => {
        if (!profile && trackProfiles.get(year) === request) trackProfiles.delete(year);
      });
    }
    return trackProfiles.get(year);
  };
  async function previewTrackProfiles(data, profiles) {
    const current = profiles?.year === data.year ? profiles : {year: data.year, tracks: {}};
    const measured = new Set(Object.keys(current.tracks).map(gp => trackRound(data, gp)));
    const missing = data.rounds.filter(round => !measured.has(round));
    if (!missing.length) return current;
    // Recheck a missing profile on the next visit after the publisher catches up.
    if (missing.some(round => round.status === 'next' || round.status === 'done')) trackProfiles.delete(data.year);
    if (data.year >= 2027) {
      const previews = Object.fromEntries(missing.map(r => [r.name, null]));
      const years = {};
      // Check circuit identity as well as name. Bahrain 2026 used Sepang.
      const aliases = {losail:['Losail','Lusail'],madring:['Madrid','Madring'],bahrain:['Sakhir'],portimao:['Algarve International Circuit','Portimão'],istanbul:['Istanbul']};
      for (const year of new Set([data.year-1, 2026, 2025, 2021])) {
        if (year >= data.year || !Object.values(previews).includes(null)) continue;
        const prior = await loadTrackProfiles(year);
        for (const r of missing) {
          if (previews[r.name]) continue;
          const profile = Object.values(prior?.tracks || {}).find(p => p.circuit &&
            (aliases[r.circuit_id] || [r.circuit, r.locality]).includes(p.circuit));
          if (!profile) continue;
          previews[r.name] = profile;
          years[r.name] = year;
        }
      }
      return {...current, previews, years};
    }
    const [previous, previousSeason] = await Promise.all([
      loadTrackProfiles(data.year - 1),
      load('season', data.year - 1).catch(() => null),
    ]);
    const previousByCircuit = new Map();
    if (previousSeason) for (const [gp, profile] of Object.entries(previous?.tracks || {})) {
      const circuit = trackRound(previousSeason, gp)?.circuit_id;
      if (circuit) previousByCircuit.set(circuit, profile);
    }
    const previews = Object.fromEntries(missing.map(round => [round.name, previousByCircuit.get(round.circuit_id) || null]));
    return {...current, previews, previewYear: data.year - 1};
  }
  const TRACK_COLUMNS = [
    ['length', 'Length', v => `${(v / 1000).toFixed(3)} km`],
    ['lap_time', 'Pole lap', v => lapTime(v)],
    ['average_speed', 'Average speed', v => `${Math.round(v)} km/h`],
    ['full_throttle', 'Full throttle', v => `${Math.round(v * 100)}%`],
    ['braking', 'Braking', v => `${Math.round(v * 100)}%`],
    ['braking_zones', 'Braking zones', v => String(Math.round(v))],
    ['gear_changes', 'Gear changes', v => String(Math.round(v))],
    ['total', 'Corners', v => String(Math.round(v))],
    ['slow', 'Slow', v => String(Math.round(v))],
    ['medium', 'Medium', v => String(Math.round(v))],
    ['fast', 'Fast', v => String(Math.round(v))],
  ];
  const trackValue = (t, key) => (['slow', 'medium', 'fast', 'total'].includes(key) ? t.corners[key] : t[key]);
  const SPEED_RAMP = ['#5b3fd1', '#a245b8', '#e0577a', '#f5933d', '#f7d94c'];
  const SECTOR_COLOURS = ['#ff4081', '#e6bc24', '#40a9ed'];
  const CORNER_TYPE = {slow: 'Slow', medium: 'Medium', fast: 'Fast'};
  const PEDAL_KEY = {f: 'Full throttle', p: 'Partial throttle', b: 'Braking', c: 'Coasting', '?': 'Missing telemetry'};
  function rampColour(share) {
    const at = Math.max(0, Math.min(1, share)) * (SPEED_RAMP.length - 1), i = Math.min(SPEED_RAMP.length - 2, Math.floor(at)), f = at - i;
    const mix = (a, b) => Math.round(parseInt(a, 16) + (parseInt(b, 16) - parseInt(a, 16)) * f).toString(16).padStart(2, '0');
    const [a, b] = [SPEED_RAMP[i].slice(1), SPEED_RAMP[i + 1].slice(1)];
    return `#${mix(a.slice(0, 2), b.slice(0, 2))}${mix(a.slice(2, 4), b.slice(2, 4))}${mix(a.slice(4, 6), b.slice(4, 6))}`;
  }
  // The circuit as the FIA draws it (its circuit map's track, fitted to the lap: scripts/fit-fia-track-outlines.py), or
  // north-up from the lap's GPS where there is no FIA map; coloured by speed or by sector, with the numbered corners.
  function trackMap(t, mode) {
    // The FIA's drawing keeps every lap point in order (same index, same speed), so zones, sectors and corners stay put.
    const fia = t.map?.fia, pts = fia ? fia.outline.map((q, i) => [q[0], q[1], t.map.outline[i]?.[2] ?? 0]) : t.map?.outline || [];
    if (pts.length < 10) return el('p', 'season-muted', 'No map for this track.');
    const W = 620, pad = 36;
    const extent=axis=>Math.max(...pts.map(p=>p[axis]))-Math.min(...pts.map(p=>p[axis]));
    const H=Math.max(320,Math.min(510,Math.round(2*pad+(W-2*pad)*extent(1)/(extent(0)||1))));
    const xs = pts.map(p => p[0]), ys = pts.map(p => -p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min((W - pad * 2) / (x1 - x0 || 1), (H - pad * 2) / (y1 - y0 || 1));
    const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
    const X = x => ox + (x - x0) * k, Y = y => oy + (-y - y0) * k;
    const vLo = Math.min(...pts.map(p => p[2])), vHi = Math.max(...pts.map(p => p[2]));
    const total = t.length, step = total / pts.length;
    const sectorOf = i => { const d = i * step; return !t.sectors ? 0 : d < t.sectors[0].to ? 0 : d < t.sectors[1].to ? 1 : 2; };
    let svg = `<svg class="season-chart season-track-map" viewBox="0 0 ${W} ${H}" role="img" aria-label="${mode === 'pedals' ? 'Pedal usage around' : 'Map of'} ${esc(t.circuit || 'the circuit')}">`;
    // A smooth outline: each piece runs from the midpoint before a sample to the midpoint after it, curving through the
    // sample (a quadratic curve), so the telemetry's ~10 m steps never show as corners; each piece takes its sample's colour.
    const P = pts.map(p => [X(p[0]), Y(p[1])]), n = P.length, f = v => v.toFixed(1);
    const midOf = (i, j) => [(P[i][0] + P[j][0]) / 2, (P[i][1] + P[j][1]) / 2];
    const piece = i => { const m1 = midOf(i, (i + 1) % n); return `Q${f(P[i][0])} ${f(P[i][1])} ${f(m1[0])} ${f(m1[1])}`; };
    const start = i => { const m0 = midOf((i - 1 + n) % n, i); return `M${f(m0[0])} ${f(m0[1])}`; };
    // Where the drawn curve passes sample i (the middle of its piece: a quarter of each midpoint and half the sample). Zones
    // start and end here and their markers sit here, so a zone begins exactly at its line, not half a step before it.
    const onCurve = i => { const m0 = midOf((i - 1 + n) % n, i), m1 = midOf(i, (i + 1) % n); return [(m0[0] + 2 * P[i][0] + m1[0]) / 4, (m0[1] + 2 * P[i][1] + m1[1]) / 4]; };
    const secondHalf = i => { const m1 = midOf(i, (i + 1) % n); return `Q${f((P[i][0] + m1[0]) / 2)} ${f((P[i][1] + m1[1]) / 2)} ${f(m1[0])} ${f(m1[1])}`; };
    const firstHalf = i => { const m0 = midOf((i - 1 + n) % n, i), c = onCurve(i); return `Q${f((m0[0] + P[i][0]) / 2)} ${f((m0[1] + P[i][1]) / 2)} ${f(c[0])} ${f(c[1])}`; };
    let base = '';
    for (let i = 0; i < n; i++) base += `${i ? '' : start(i)}${piece(i)}`;
    svg += `<path class="track-base" d="${base}Z"/>`;
    // FIA zones: the lap in one quiet stroke under the zones.
    if (mode === 'zones') svg += `<path class="track-seg is-quiet" d="${base}Z"/>`;
    else if (mode === 'pedals') {
      const pedals = t.map.pedals;
      for (let from = 0; from < n;) {
        const code = pedals[from];
        let end = from + 1, d = start(from) + piece(from);
        while (end < n && pedals[end] === code) d += piece(end++);
        svg += `<path class="track-seg" data-pedal="${esc(code)}" d="${d}"/>`;
        from = end;
      }
    }
    else for (let i = 0; i < n; i++) {
      const colour = mode === 'sectors' ? SECTOR_COLOURS[sectorOf(i)] : rampColour((pts[i][2] - vLo) / (vHi - vLo || 1));
      svg += `<path class="track-seg" d="${start(i)}${piece(i)}" style="stroke:${colour}"/>`;
    }
    // The FIA's zones: each from its activation point to the first lift once flat out on the lap (or the next zone), with the
    // activation point and the Overtake (or DRS) detection and activation points as round markers.
    const zoneMarks = [];
    if (mode === 'zones' || (state.zoneOverlay && ['speed','pedals'].includes(mode))) {
      const o = t.official;
      for (const z of o?.zones || []) {
        const from = (z.normal || z).i;
        if (from == null || z.i_to == null) continue;
        if (from === z.i_to) continue;
        // From the curve at the activation sample to the curve at the zone's last sample.
        const c0 = onCurve(from);
        let d = `M${f(c0[0])} ${f(c0[1])}${secondHalf(from)}`;
        for (let i = (from + 1) % n, k = 0; k <= n; i = (i + 1) % n, k++) { if (i === z.i_to) { d += firstHalf(i); break; } d += piece(i); }
        const name = z.zone || `DRS ${z.number ?? ''}`.trim();
        svg += `<path data-zone-pick="${esc(name)}" tabindex="0" role="button" aria-label="${esc(name)}" aria-pressed="false" class="track-zone${mode==='zones'?'':' is-overlay'}" d="${d}"/>`;
        zoneMarks.push({i: from, cls: 'track-zone-start', tip: `${o.kind === 'drs' ? 'DRS activation' : `Straight mode ${name}`}\n${(z.normal || z).text}${z.length ? `\n${z.ends === 'data gap' ? 'at least ' : ''}${z.length} m flat out · top ${z.top_speed} km/h` : ''}`});
      }
      const points = o?.kind === 'drs' ? (o.detection || []).map(p => ['DRS detection', p]) : o?.overtake ? [['Overtake detection', o.overtake.detection], ['Overtake activation', o.overtake.activation]] : [];
      for (const [label, p] of points) if (p?.i != null) zoneMarks.push({i: p.i, cls: label.endsWith('detection') ? 'track-zone-detect' : 'track-zone-ot', tip: `${label}\n${p.text}`});
    }
    // Start/finish: a short bar across the first point.
    const [s0, s1] = [pts[0], pts[2]], dx = X(s1[0]) - X(s0[0]), dy = Y(s1[1]) - Y(s0[1]), len = Math.hypot(dx, dy) || 1;
    svg += `<line class="track-start" x1="${(X(s0[0]) - dy / len * 9).toFixed(1)}" y1="${(Y(s0[1]) + dx / len * 9).toFixed(1)}" x2="${(X(s0[0]) + dy / len * 9).toFixed(1)}" y2="${(Y(s0[1]) - dx / len * 9).toFixed(1)}"/>`;
    // Corner numbers, placed as Session analysis places its own (placeRoadBeads, session-map.js): beside the road, never on
    // it or on another number; a crowded corner slides along the road first, and only then steps away with a line back.
    const corners = (fia ? fia.corners : t.map.corners) || [];
    const road = pts.map(p => ({x: X(p[0]), y: Y(p[1])}));
    const mid = {x: X((x0 + x1) / 2), y: Y(-(y0 + y1) / 2)};
    const nearest = c => { let near = 0, bestD = Infinity; pts.forEach((p, i) => { const d = (p[0] - c.x) ** 2 + (p[1] - c.y) ** 2; if (d < bestD) { bestD = d; near = i; } }); return near; };
    const pointAt = f => road[Math.max(0, Math.min(road.length - 1, Math.round(f * (road.length - 1))))];
    const items = corners.map(c => {
      const i = nearest(c), here = road[i], dx = here.x - mid.x, dy = here.y - mid.y, d = Math.hypot(dx, dy) || 1;
      return {fraction: i / (road.length - 1), label: String(c.number), outward: {x: dx / d, y: dy / d}, corner: c};
    });
    // Bead size in the drawing's units: 8.5 for one digit, a little wider for two (as the circles drawn below).
    const measure = {measureText: text => ({width: Math.max(13, String(text).length * 7.6)})};
    const beads = typeof placeRoadBeads === 'function'
      ? placeRoadBeads(measure, items, {road, pointAt, width: W, height: H, roadHalf: 6})   // 6: half the 11-unit road casing
      : items.map(item => { const q = pointAt(item.fraction); return {x: q.x + item.outward.x * 15, y: q.y + item.outward.y * 15, radius: 8.5, label: item.label, point: q}; });
    beads.forEach(b => {
      const c = corners.find(x => String(x.number) === b.label), info = t.corners.list.find(x => x.number === c?.number);
      const tip = info ? `Turn ${b.label}\nApex  ${info.speed} km/h${info.gear ? ` · gear ${info.gear}` : ''}\n${CORNER_TYPE[info.type]} corner` : `Turn ${b.label}`;
      // A number that had to step away keeps a hairline back to its corner.
      const away = Math.hypot(b.x - b.point.x, b.y - b.point.y) > b.radius + 16;
      const leader = away ? `<line class="track-corner-leader" x1="${b.point.x.toFixed(1)}" y1="${b.point.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>` : '';
      svg += `<g class="track-corner" data-corner="${esc(b.label)}" data-tip="${esc(tip)}">${leader}<circle cx="${b.x.toFixed(1)}" cy="${b.y.toFixed(1)}" r="${b.radius.toFixed(1)}"/><text x="${b.x.toFixed(1)}" y="${(b.y + 3.4).toFixed(1)}" text-anchor="middle">${esc(b.label)}</text></g>`;
    });
    // Each point as the FIA marks it: a short line across the track at its exact place (along the track's normal there),
    // with a wider invisible line over it for the hover note.
    for (const m of zoneMarks) {
      const n = pts.length, p = pts[m.i], q = pts[(m.i + 2) % n], r = pts[(m.i - 2 + n) % n];
      let nx = -(Y(q[1]) - Y(r[1])), ny = X(q[0]) - X(r[0]); const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
      const half = m.cls === 'track-zone-start' ? 9 : 7, [cx, cy] = onCurve(m.i);
      const ends = `x1="${(cx - nx * half).toFixed(1)}" y1="${(cy - ny * half).toFixed(1)}" x2="${(cx + nx * half).toFixed(1)}" y2="${(cy + ny * half).toFixed(1)}"`;
      svg += `<g class="track-zone-mark ${m.cls}" data-tip="${esc(m.tip)}"><line class="mark" ${ends}/><line class="hit-line" ${ends}/></g>`;
    }
    svg += compassMark(W - 18, 30, 1.2);
    svg += '</svg>';
    const wrapEl = el('div', 'season-track-map-wrap'); wrapEl.append(htmlNode(svg));
    if(wrapEl.querySelector('[data-zone-pick]'))wrapEl.firstChild.setAttribute('role','group');
    const key = el('div', 'season-track-key');
    const swatch = (cls, label) => { const s = el('span'); s.append(el('i', cls), label); key.append(s); };
    if (mode === 'zones') {
      const drs = t.official?.kind === 'drs';
      swatch('season-key-zone', drs ? 'DRS zone' : 'Straight mode zone');
      swatch('season-key-detect', drs ? 'DRS detection' : 'Overtake detection');
      if (!drs) swatch('season-key-ot', 'Overtake activation');
    } else if (mode === 'pedals') {
      for (const [code, label] of Object.entries(PEDAL_KEY)) {
        if (code === '?' && !t.map.pedals.includes(code)) continue;
        const s = el('span'), dot = el('i');
        dot.dataset.pedal = code;
        s.append(dot, label); key.append(s);
      }
    } else if (mode === 'sectors') SECTOR_COLOURS.forEach((c, i) => { const s = el('span'); const d = el('i'); d.style.background = c; s.append(d, `Sector ${i + 1}`); key.append(s); });
    else { const bar = el('i', 'season-track-ramp'); bar.style.background = `linear-gradient(90deg, ${SPEED_RAMP.join(', ')})`; key.append(el('span', null, `${vLo} km/h`), bar, el('span', null, `${vHi} km/h`)); }
    wrapEl.append(key);
    return wrapEl;
  }
  // The FIA's zones for the track, from the Race Director's circuit map (t.official, scripts/build-track-profiles.mjs):
  // this season's Straight Mode zones and Overtake points, and last season's DRS zones on the same circuit, each as printed
  // with its place on the fastest qualifying lap. Nothing is shown for a map the FIA published only as an image.
  function trackBarCell(share, text, colour) {
    const td = el('td', 'season-track-barcell'), bar = el('span', 'season-track-bar'), fill = el('i');
    fill.style.width = `${Math.max(3, Math.min(100, share * 100)).toFixed(1)}%`; if (colour) fill.style.background = colour;
    bar.append(fill); td.append(el('b', null, text), bar);
    return td;
  }
  function officialZonesCard(t, repaint) {
    const o = t.official;
    const seasons = [o, o?.previous].filter(x => x?.source);
    if (!seasons.length) return null;
    const label = x => (x.kind === 'drs' ? `${x.year} DRS` : x.kind === 'straight-mode' ? `${x.year} straight mode` : `${x.year}`);
    const pick = seasons.find(x => x.year === state.trackZones) || seasons[0];
    const km = p => (p?.at != null ? `${(p.at / 1000).toFixed(2)} km` : '—');
    const box = card('DRS and overtake zones');
    box.classList.add('season-data-section', 'season-zones-section');
    if (seasons.length > 1) {
      const pills = el('div', 'season-segment season-zone-toggle'); pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', 'Season');
      for (const x of seasons) {
        const b = el('button', null, label(x)); b.type = 'button'; b.setAttribute('aria-pressed', String(x === pick));
        b.addEventListener('click', () => { if (x === pick) return; state.trackZones = x.year; repaint(); });
        pills.append(b);
      }
      box.append(pills);
    }
    // The FIA's own map, always visible (not behind Show explanations): the zones' starts are read from it.
    const link = el('a', 'season-track-source-link', `FIA circuit map · ${pick.year} ${pick.event.replace(' Grand Prix', ' GP')}`);
    link.href = pick.source; link.target = '_blank'; link.rel = 'noopener';
    link.append(el('span', 'visually-hidden', ' (PDF, opens in a new tab)'));
    const sourceLine = el('p', 'season-track-source');
    sourceLine.append(link);
    const drs = pick.kind === 'drs';
    const points = drs ? (pick.detection || []).map(p => [`Detection${p.number ? ` ${p.number}` : ''}`, p])
      : pick.overtake ? [['Overtake detection', pick.overtake.detection], ['Overtake activation', pick.overtake.activation]].filter(([, p]) => p) : [];
    if (!pick.readable || (!pick.zones?.length && !points.length)) {
      box.append(sourceLine, empty(!pick.readable ? 'The FIA published this map as an image only, so its zones are not read.' : 'The FIA map lists no zones for this event.'));
      return box;
    }
    if (pick.zones.length) sourceLine.append(el('span', 'season-muted season-explain', ' · starts as printed, ends estimated from the fastest qualifying lap'));
    box.append(sourceLine);
    const source = el('p', 'season-footnote');
    if (!pick.zones.length) box.append(el('p', 'season-muted', `No ${drs ? 'DRS' : 'straight mode'} zones at this event.`));
    const zt = el('table', 'season-table season-track-table season-track-zones');
    zt.setAttribute('aria-label', pick.kind === 'drs' ? 'DRS zones' : 'Straight mode zones');
    zt.innerHTML = `<thead><tr><th scope="col">Zone</th><th scope="col">Opens</th><th scope="col" class="num" title="Distance from the start line">From start</th><th scope="col" title="Flat out from the zone's start on the fastest qualifying lap">Flat-out distance</th><th scope="col" class="num">Top speed</th></tr></thead>`;
    const tb = el('tbody'), longest = Math.max(1, ...pick.zones.map(z => z.length || 0));
    for (const z of pick.zones) {
      const a = drs ? z : z.normal, tr = el('tr');
      const chip = el('td'); chip.append(el('button', 'season-zone-chip', drs ? `DRS ${z.number ?? ''}`.trim() : z.zone));
      chip.firstChild.dataset.zonePick=chip.textContent;
      chip.firstChild.setAttribute('aria-pressed','false');
      const act = el('td', 'season-track-act', a?.text || 'n/a');
      if (!drs) act.append(el('small', 'season-muted', z.low?.text ? `Low grip: ${z.low.text}` : 'Unavailable in low grip'));
      // Align measured distances before their bars; the longest zone fills its track.
      const len = el('td', 'season-zone-length');
      if (z.length) {
        const measure = el('span', 'season-zone-measure');
        const bar = el('span', 'season-zone-bar'); bar.setAttribute('aria-hidden', 'true');
        const fill = el('i'); fill.style.width = `${(z.length / longest * 100).toFixed(1)}%`; bar.append(fill);
        measure.append(el('b', null, `${z.ends === 'data gap' ? '\u2265 ' : ''}${z.length} m`), bar);
        len.append(measure);
        if (z.ends === 'data gap') len.title = 'At least: the lap\'s telemetry has a gap before the driver lifts';
      } else len.append(el('span', 'season-muted', '\u2014'));
      tr.append(chip, act, el('td', 'num', km(a)), len, el('td', 'num', z.top_speed ? `${z.top_speed} km/h` : '\u2014'));
      tb.append(tr);
    }
    zt.append(tb);
    if (pick.zones.length) box.append(wrap(zt));
    if (points.length) {
      const details = el('div', 'season-zone-points');
      details.append(el('h4', null, drs ? 'DRS detection' : 'Overtake points'));
      const list = el('dl');
      for (const [name, p] of points) {
        const item = el('div'), value = el('dd');
        const label = name.replace(/^Overtake (\w)/, (_, first) => first.toUpperCase());
        item.append(el('dt', `season-zone-chip ${/detection/i.test(name) ? 'is-detect' : 'is-ot'}`, label), value);
        value.append(el('b', null, p.text || '\u2014'), el('span', 'season-muted', km(p)));
        list.append(item);
      }
      details.append(list);
      box.append(details);
    }
    const unplaced = [...pick.zones.map(z => (drs ? z : z.normal)), ...points.map(([, p]) => p)].some(p => p && p.at == null);
    source.append(drs
      ? `DRS opens at each activation point for a car within a second of the one ahead at its detection point. `
      : `Straight mode opens the wings at each zone's activation point in normal grip; in low grip it opens later (or not at all). Overtake gives extra electrical energy to a car within a second at the detection point. `,
    `The FIA gives each zone's start only: its length here runs to the first lift or braking once flat out on the fastest qualifying lap, or to the next zone's start (≥: the lap's telemetry has a gap there, so the length is a minimum). Points are placed from the numbered corner they name${unplaced ? '; "—" where the wording names no corner on this lap' : ''}${pick.year !== t.official?.year ? `; ${pick.year} points shown on the ${t.official?.year ?? ''} lap` : ''}.`);
    box.append(source);
    return box;
  }
  // Telemetry names some events differently from the classification ('São Paulo' for 'Brazilian'); a profile's round is
  // found by its own name, its alias, or as a prefix ('Bahrain Grand Prix in Malaysia').
  const TRACK_ALIAS = {'São Paulo Grand Prix': 'Brazilian Grand Prix'};
  const trackRound = (data, gp) => data.rounds.find(r => r.name === gp || r.name === TRACK_ALIAS[gp] || r.name.startsWith(gp + ' '));
  function renderTracks(data, profiles) {
    const all = Object.entries(profiles?.tracks || {});
    const roundOf = gp => trackRound(data, gp);
    const next = data.rounds.find(r => r.status === 'next');
    const explicitRound = state.track && roundOf(state.track);
    const ordered = [...all, ...Object.entries(profiles?.previews || {})];
    if (explicitRound && !ordered.some(([gp]) => roundOf(gp) === explicitRound)) ordered.push([explicitRound.name, null]);
    ordered.sort(([a], [b]) => (roundOf(a)?.round ?? 99) - (roundOf(b)?.round ?? 99));
    if (!ordered.length) {
      return [card(null, empty(`No track profiles for ${data.year} yet: circuit maps and lap measurements come from that season's qualifying telemetry.`))];
    }
    const names = ordered.map(([gp]) => gp);
    const requested = names.includes(state.track) ? state.track : explicitRound && names.find(gp => roundOf(gp) === explicitRound);
    const pick = requested || names.find(gp => next && roundOf(gp) === next) ||
      names.filter(gp => roundOf(gp)?.status === 'done').at(-1) || names[0];
    const previewing = Object.hasOwn(profiles?.previews || {}, pick);
    const round = roundOf(pick);
    const t = previewing ? profiles.previews[pick] : profiles.tracks[pick];
    const TRACK_VIEWS = [['track', 'Circuit'], ['corners', 'Corners'], ['history', 'Race history'], ['compare', 'All circuits']];
    const bar = el('div', 'season-toolbar');
    bar.append(viewPills('tracks', TRACK_VIEWS, () => paint(() => renderTracks(data, profiles))));
    const repaint = () => { window.ApexUrl?.write('season', urlParams()); paint(() => renderTracks(data, profiles)); };
    // Picker: every measured track as flag and code, in round order.
    const picker = el('div', 'home-season-strip season-track-picker');
    picker.setAttribute('role', 'group'); picker.setAttribute('aria-label', 'Track');
    for (const [gp] of ordered) {
      const r = roundOf(gp), b = el('button', 'home-round season-track-choice'); b.type = 'button';
      b.setAttribute('aria-pressed', String(gp === pick));
      if (r) b.append(roundMark(r)); else b.append(el('small', null, gp.replace(' Grand Prix', '')));
      b.title = gp;
      b.setAttribute('aria-label', gp);
      b.addEventListener('click', () => {
        if (pick === gp) return;
        state.track = gp;
        repaint();
        body.querySelector('.season-track-choice[aria-pressed="true"]')?.focus({preventScroll: true});
      });
      picker.append(b);
    }
    const view = pageView('tracks', TRACK_VIEWS);
    if (view !== 'compare') revealSelectedRound(picker);
    if (view === 'compare')
      return [bar, all.length ? trackComparison(data, profiles, pick, gp => { state.track = gp; delete state.views.tracks; repaint(); window.scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}); })
        : empty('No qualifying profiles for this season yet.')];
    if (view === 'history')
      return [bar, picker, round ? circuitProfile(data, round) : empty('No race history for this circuit.')];
    if (!t)
      return [bar, picker, card(round?.circuit || pick, empty(`Waiting for qualifying telemetry for the ${data.year} ${pick}.`))];
    const lapNote = previewing ? (profiles.years?.[pick] || profiles.previewYear) + ' qualifying lap' : 'Fastest qualifying lap';
    const previewNote = previewing ? el('p', 'season-muted', 'Showing ' + (profiles.years?.[pick] || profiles.previewYear) + ' qualifying telemetry until the ' + data.year + ' profile is published.') : null;
    // Keep race identity and lap provenance legible when names wrap on phones.
    const head = el('section', 'season-card season-track-head');
    const title = el('div', 'season-track-title'), f = round && flag(round); if (f) title.append(f);
    const circuit = t.circuit || pick.replace(' Grand Prix', '');
    const identity = el('div', 'season-track-identity');
    identity.append(el('h2', null, circuit));
    const raceStart = Date.parse(round?.sessions?.find(session => session.name === 'Race')?.start);
    const upcomingRace = round?.status === 'next' && (!Number.isFinite(raceStart) || raceStart > now());
    const context = [round && 'Round ' + round.round, upcomingRace && 'Next race',
      circuit.toLowerCase() !== pick.replace(' Grand Prix', '').toLowerCase() && pick].filter(Boolean);
    if (context.length) identity.append(el('small', 'season-muted', context.join(' · ')));
    title.append(identity);
    const poleId = Object.keys(data.drivers).find(id => driverCode(data, id) === t.driver);
    const lap = el('div', 'season-track-lap'); if (poleId) lap.append(avatar(data, poleId));
    const lapCopy = el('div', 'season-track-lap-copy');
    lapCopy.append(el('strong', null, poleId ? driverName(data, poleId) : t.driver),
      el('span', 'season-track-lap-time', lapTime(t.lap_time)), el('small', 'season-muted', lapNote));
    lap.append(lapCopy);
    head.append(title, lap);
    if (round) {
      const actions = el('div', 'season-track-actions');
      const calendar = el('button', 'season-link', 'Calendar round'); calendar.type = 'button';
      calendar.addEventListener('click', () => show('schedule', {round: round.round, part: 'all'}));
      actions.append(calendar);
      if (round.race?.length) {
        const results = el('button', 'season-link', 'Race results'); results.type = 'button';
        results.addEventListener('click', () => openResult(data, round.round));
        actions.append(results);
      }
      head.append(actions);
    }
    const tiles = el('div', 'season-tiles season-track-tiles');
    const tile = (label, value, note) => { const x = el('div', 'season-tile'); x.append(el('span', 'season-muted', label), el('b', null, value)); if (note) x.append(el('small', 'season-muted', note)); tiles.append(x); };
    // Measured along the fastest qualifying lap's line, so it differs a little from the official circuit length on Home.
    tile('Lap distance', `${(t.length / 1000).toFixed(3)} km`, 'on the fastest qualifying lap');
    tile('Corners', String(t.corners.total), `${t.corners.slow} slow · ${t.corners.medium} medium · ${t.corners.fast} fast${t.corners.approximate ? ' (approx.)' : ''}`);
    tile('Average speed', `${Math.round(t.average_speed)} km/h`, `top ${t.top_speed} · lowest ${t.minimum_speed}`);
    tile('Full throttle', `${Math.round(t.full_throttle * 100)}%`, 'of the lap time');
    tile('Braking', `${Math.round(t.braking * 100)}%`, `${t.braking_zones} braking zones`);
    tile('Gear changes', String(t.gear_changes), 'on the lap');
    if (t.pit_loss?.normal) tile('Pit stop loss', `${t.pit_loss.normal.toFixed(1)} s`, `${t.pit_loss.vsc ? `VSC ${t.pit_loss.vsc.toFixed(1)} s · ` : ''}${t.pit_loss.sc ? `SC ${t.pit_loss.sc.toFixed(1)} s` : ''}`);
    if (t.compounds?.length) tile('Pirelli compounds', t.compounds.join(' · '), 'hard · medium · soft');
    if (t.conditions) tile('Conditions', `${Math.round(t.conditions.track)}° track`, `${Math.round(t.conditions.air)}° air${t.conditions.rain ? ' · rain' : ''}, at the lap`);
    tiles.style.setProperty('--tile-cols', tiles.childElementCount % 3 === 0 ? '3' : '4');
    // Keep the selected circuit and its reference lap above the map. Stack the
    // numeric profile with the sector readings in the adjacent column.
    tiles.setAttribute('role', 'group');
    tiles.setAttribute('aria-label', 'Circuit figures');
    // Map with Speed / Sectors pills.
    const o = t.official, hasZones = (o?.zones || []).some(z => (z.normal || z).i != null && z.i_to != null)
      || [o?.overtake?.detection, o?.overtake?.activation, ...(o?.detection || [])].some(p => p?.i != null);
    const hasPedals = typeof t.map?.pedals === 'string' && t.map.pedals.length === t.map.outline.length;
    const mode = state.trackMap === 'pedals' && hasPedals ? 'pedals' : state.trackMap === 'sectors' && t.sectors ? 'sectors' : state.trackMap === 'zones' && hasZones ? 'zones' : 'speed';
    const mapPills = el('div', 'season-segment season-zone-toggle'); mapPills.setAttribute('role', 'group'); mapPills.setAttribute('aria-label', 'Colour the map by');
    for (const [id, label] of [['speed', 'Speed'], ['pedals', 'Pedal use'], ['sectors', 'Sectors'], ['zones', 'FIA zones']]) {
      if ((id === 'pedals' && !hasPedals) || (id === 'sectors' && !t.sectors) || (id === 'zones' && !hasZones)) continue;
      const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(mode === id));
      b.dataset.trackMap = id;
      b.addEventListener('click', () => {
        if (mode === id) return;
        state.trackMap = id;
        paint(() => renderTracks(data, profiles));
        body.querySelector(`button[data-track-map="${id}"]`)?.focus({preventScroll: true});
      });
      mapPills.append(b);
    }
    if(hasZones && ['speed','pedals'].includes(mode)){
      const toggle=el('button',null,'Overlay zones');
      toggle.type='button'; toggle.setAttribute('aria-pressed',String(!!state.zoneOverlay));
      toggle.onclick=()=>{state.zoneOverlay=!state.zoneOverlay;paint(()=>renderTracks(data,profiles));};
      mapPills.append(toggle);
    }
    const mapCard = card('Track map', mapPills, trackMap(t, mode), el('p', 'season-footnote', `${t.map?.fia ? 'The track as the FIA\u2019s circuit map draws it, fitted to the fastest qualifying lap' : 'The fastest qualifying lap\u2019s own path, north up'}; corner numbers ${t.corners.approximate ? 'are approximate (FIA map estimates)' : 'from the official circuit data'}, hover one for its apex speed.`));
    mapCard.classList.add('season-track-map-card');
    if (mode === 'pedals') mapCard.append(el('p', 'season-footnote', 'Pedal use on the displayed qualifying lap. Full throttle is 98% or more. Braking takes priority below 30% throttle. Coasting means zero throttle and no brake. Grey indicates missing or invalid telemetry.'));
    // Sectors and straights.
    const sideStack = el('div', 'season-stack');
    if (t.sectors) {
      const st = el('table', 'season-table season-track-table season-track-sectors');
      st.innerHTML = '<thead><tr><th scope="col">Sector</th><th scope="col" class="num">Time</th><th scope="col">Share of the lap</th><th scope="col" class="num">Average speed</th><th scope="col" class="num">Corners</th></tr></thead>';
      const lapTotal = t.sectors.reduce((x, y) => x + y.time, 0);
      const tb = el('tbody');
      t.sectors.forEach((s, i) => {
        const tr = el('tr'), name = el('td'), dot = el('i', 'season-sector-dot'); dot.style.background = SECTOR_COLOURS[i]; name.append(dot, `Sector ${i + 1}`);
        const n = t.corners.list.filter(c => c.distance >= s.from && c.distance < s.to).length;
        tr.title = `Sector ${i + 1}: ${((s.to - s.from) / 1000).toFixed(2)} km`;
        tr.append(name, el('td', 'num', `${s.time.toFixed(3)} s`), trackBarCell(s.time / lapTotal / .5, `${Math.round(s.time / lapTotal * 100)}%`, SECTOR_COLOURS[i]), el('td', 'num', `${Math.round(s.average_speed)} km/h`), el('td', 'num', String(n)));
        tb.append(tr);
      });
      st.append(tb);
      sideStack.append(card('Sectors', wrap(st)));
    }
    const fia = officialZonesCard(t, () => paint(() => renderTracks(data, profiles)));
    if (fia) sideStack.append(fia);
    if (t.straights?.length) {
      const sr = el('table', 'season-table season-track-table season-track-straights');
      sr.innerHTML = '<thead><tr><th scope="col">Stretch</th><th scope="col">Length</th><th scope="col" class="num">Entry</th><th scope="col" class="num" title="Top speed in the zone">Top</th></tr></thead>';
      const tb = el('tbody'), longest = Math.max(...t.straights.map(s => s.length));
      for (const s of [...t.straights].sort((a, b) => b.length - a.length)) {
        const tr = el('tr'), len = trackBarCell(s.length / longest, `${s.length} m`);
        // Named by the corners either side; 'Start' and 'line' only when the stretch really begins or ends at the line (a
        // stretch that ends with a lift after the last corner is named by that corner, not the line 400 m on).
        const atLine = 30, list = t.corners.list;
        const before = s.from <= atLine ? null : list.filter(c => c.distance <= s.from).at(-1) || list[0];
        const after = s.to >= t.length - atLine ? null : list.find(c => c.distance >= s.to) || list.at(-1);
        tr.append(el('td', null, `${before ? `T${before.number}` : 'Start'} → ${after ? `T${after.number}` : 'line'}`), len, el('td', 'num', `${s.entry_speed} km/h`), el('td', 'num', `${s.top_speed} km/h`));
        tb.append(tr);
      }
      sr.append(tb);
      sideStack.append(card('Full-throttle sections', wrap(sr), el('p', 'season-footnote', 'Our own measure, not the FIA\'s: stretches of the fastest qualifying lap flat out (throttle 98% or more) for at least 250 m, longest first; named by the corners either side.')));
    }
    sideStack.prepend(tiles);
    const two = el('div', 'season-two season-track-two'); two.append(mapCard, sideStack);
    // Corners: the table in two halves side by side (first half of the lap, second half), so a long list stays short.
    const vs = t.corners.list.map(c => c.speed), cLo = Math.min(...vs), cHi = Math.max(...vs);
    const cornerTable = list => {
      const ct = el('table', 'season-table season-units season-track-corners');
      ct.innerHTML = '<thead><tr><th scope="col">Turn</th><th scope="col" class="num">Apex speed</th><th scope="col" class="num">Gear</th><th scope="col">Type</th><th scope="col" class="num">From the line</th></tr></thead>';
      const ctb = el('tbody');
      for (const c of list) {
        const tr = el('tr'), sp = heatChip(el('td', 'num season-heat-cell', `${c.speed} km/h`)); tr.dataset.corner = String(c.number);
        if (cHi > cLo) sp.style.setProperty('--heat', String(1 - (c.speed - cLo) / (cHi - cLo)));
        const type = el('td'); type.append(el('span', `season-chip season-corner-${c.type}`, CORNER_TYPE[c.type]));
        tr.append(el('td', 'season-strong', `T${c.number}`), sp, el('td', 'num', c.gear ? String(c.gear) : '—'), type, el('td', 'num', `${(c.distance / 1000).toFixed(2)} km`));
        ctb.append(tr);
      }
      ct.append(ctb);
      return wrap(ct);
    };
    const half = Math.ceil(t.corners.list.length / 2), ct = el('div', 'season-two season-track-corner-halves');
    ct.append(cornerTable(t.corners.list.slice(0, half)), cornerTable(t.corners.list.slice(half)));
    const cornersCard = card('Corners', ct, el('p', 'season-footnote', `Every numbered corner at the lowest speed of the lap through it${t.corners.approximate ? ' (corner positions approximate)' : ''}; deeper shading is slower. Slow under 120 km/h, medium 120–200, fast over 200 (flat-out bends included).`));

    // Views: Circuit (the chosen track: facts, map, sectors, zones), Corners (its corners table) and All circuits (every track
    // in one table; a row opens that track).
    if (view === 'corners') {
      // The circuit beside its corners (coloured by speed, numbered), for reference: one table of every corner on the right.
      // Hovering a corner in either lights it in the other.
      const map = card('Track map', trackMap(t, 'speed'), el('p', 'season-footnote', 'Coloured by speed on the fastest qualifying lap; hover a corner, here or in the table, to find it in the other.'));
      map.classList.add('season-track-map-card', 'season-corners-map');
      const list = card('Corners', cornerTable(t.corners.list), cornersCard.querySelector('.season-footnote')?.cloneNode(true) || '');
      const layout = el('div', 'season-corners-layout'); layout.append(map, list);
      const light = n => layout.querySelectorAll('[data-corner]').forEach(x => x.classList.toggle('is-corner-lit', n != null && x.dataset.corner === n));
      let locked=null;
      const readout=el('output','season-turn-reading');
      map.append(readout);
      const inspect=n=>{
        locked=locked===n?null:n;
        const c=t.corners.list.find(item=>String(item.number)===locked);
        readout.textContent=c?['T'+c.number,CORNER_TYPE[c.type],Number.isFinite(c.speed)?c.speed+' km/h':'Speed unavailable',c.gear?'Gear '+c.gear:''].filter(Boolean).join(' · '):'';
        light(locked);
        layout.querySelectorAll('[data-corner]').forEach(x=>x.setAttribute('aria-current',String(x.dataset.corner===locked)));
      };
      for(const item of layout.querySelectorAll('[data-corner]')){
        item.tabIndex=0;
        item.addEventListener('focus',()=>light(item.dataset.corner));
        item.addEventListener('blur',()=>light(locked));
        item.onclick=()=>inspect(item.dataset.corner);
        item.onkeydown=e=>{
          if(e.key==='Escape')inspect(null);
          if(e.key==='Enter'||e.key===' '){e.preventDefault();inspect(item.dataset.corner);}
        };
      }
      layout.addEventListener('pointerover', event => light(event.target.closest?.('[data-corner]')?.dataset.corner ?? locked));
      layout.addEventListener('pointerleave', () => light(locked));
      return [bar, picker, ...(previewNote ? [previewNote] : []), layout];
    }
    if (!previewing && round?.qualifying?.length) {
      const evidence = el('a', 'season-link', 'Inspect qualifying laps');
      evidence.href = window.ApexUrl.href('session', {year: data.year, round: round.round, session: 'Qualifying'});
      bar.append(evidence);
    }
    return [bar, picker, head, two];
  }
  // Every track in one table: sortable columns, values shaded by where they sit in the column. A row opens that track.
  function trackComparison(data, profiles, pick, choose) {
    const roundOf = gp => trackRound(data, gp);
    const all = Object.entries(profiles.tracks);
    const ranges = new Map(TRACK_COLUMNS.map(([key]) => {
      const values = all.map(([, profile]) => trackValue(profile, key)).filter(Number.isFinite);
      return [key, [Math.min(...values), Math.max(...values)]];
    }));
    const sort = state.trackSort || {key: null, dir: -1};
    const rows = sort.key
      ? window.ApexAnalysis.sortRows(all, {[sort.key]: ([, profile]) => trackValue(profile, sort.key)}, sort.key, sort.dir)
      : all.sort(([a], [b]) => (roundOf(a)?.round ?? 99) - (roundOf(b)?.round ?? 99));
    const box = card('Circuit comparison');
    const redraw = label => {
      const viewport = box.querySelector('.season-table-wrap');
      const offset = viewport.scrollLeft;
      const next = trackComparison(data, profiles, pick, choose);
      tableEdgeObserver.unobserve(viewport);
      tableEdgeObserver.unobserve(table);
      box.replaceWith(next);
      markTips(next);
      next.querySelector('.season-table-wrap').scrollLeft = offset;
      [...next.querySelectorAll('.season-sort-button')].find(button => button.getAttribute('aria-label') === label)?.focus({preventScroll: true});
    };
    const table = el('table', 'season-table season-units season-tracks');
    table.setAttribute('aria-label', 'Circuit comparison');
    const head = el('tr'), th0 = el('th', null, 'Track'); th0.scope = 'col'; head.append(th0);
    for (const [key, label] of TRACK_COLUMNS) {
      const th = el('th', 'num season-sortable'); th.scope = 'col';
      const b = el('button', 'season-sort-button', label); b.type = 'button';
      b.setAttribute('aria-label', label + ', sort column');
      if (sort.key === key) th.setAttribute('aria-sort', sort.dir === -1 ? 'descending' : 'ascending');
      b.addEventListener('click', () => { state.trackSort = sort.key !== key ? {key, dir: -1} : sort.dir === -1 ? {key, dir: 1} : {key: null, dir: -1}; redraw(b.getAttribute('aria-label')); });
      th.append(b); head.append(th);
    }
    const thead = el('thead'); thead.append(head); table.append(thead);
    const tb = el('tbody');
    for (const [gp, x] of rows) {
      const tr = el('tr'); if (gp === pick) tr.classList.add('is-picked');
      const name = el('td'), b = el('button', 'season-row-toggle season-track-pick'); b.type = 'button'; b.setAttribute('aria-pressed', String(gp === pick));
      const r = roundOf(gp), fl = r && flag(r); if (fl) b.append(fl); b.append(el('span', null, x.circuit || gp.replace(' Grand Prix', '')));
      b.addEventListener('click', () => choose(gp));
      name.append(b); tr.append(name);
      for (const [key, , fmt] of TRACK_COLUMNS) {
        const v = trackValue(x, key), [lo, hi] = ranges.get(key), td = heatChip(el('td', 'num season-heat-cell', Number.isFinite(v) ? fmt(v) : '—'));
        if (hi > lo && v > lo) td.style.setProperty('--heat', String((v - lo) / (hi - lo)));
        tr.append(td);
      }
      tb.append(tr);
    }
    table.append(tb);
    box.append(wrap(table), el('p', 'season-footnote', `Measured on the fastest qualifying lap of ${profiles.year} at each track. Full throttle and braking are shares of the lap time. Corners are the numbered corners by apex speed: slow under 120 km/h, medium 120–200, fast over 200. Deeper shading: higher in that column. Choose a track to open it.`));
    return box;
  }
  // Weather glyphs by WMO code family: sun, sun and cloud, cloud, fog, drizzle or rain, snow, thunder.
  // night: the session runs after dark at the circuit (a moon instead of the sun on clear and partly cloudy skies).
  function weatherIcon(code, night = false) {
    const cloud = '<path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.2 4.4 4.4 0 0 0 7 18z"/>';
    const sun = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
    const moon = '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>';
    const small = night ? '<path d="M12 9.4A4 4 0 0 1 6.6 4 4 4 0 1 0 12 9.4z"/>' : '<circle cx="8.5" cy="8" r="3"/><path d="M8.5 2.5v1.2M3 8h1.2M4.6 4.1l.9.9M12.4 4.1l-.9.9"/>';
    const body = code == null ? cloud : code === 0 ? (night ? moon : sun) : code <= 2 ? small + '<path d="M9 19h8.5a3.5 3.5 0 0 0 .5-6.96A4.8 4.8 0 0 0 9.1 12 3.6 3.6 0 0 0 9 19z"/>'
      : code === 3 ? cloud : code <= 48 ? '<path d="M4 9h16M6 13h12M4 17h16"/>'
      : code <= 67 || (code >= 80 && code <= 82) ? '<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 5.2 4.4 4.4 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>'
      : code <= 77 ? '<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 5.2 4.4 4.4 0 0 0 7 14z"/><path d="M8 18h.01M12 19h.01M16 18h.01"/>'
      : '<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 5.2 4.4 4.4 0 0 0 7 14z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/>';
    return htmlNode(`<svg class="season-weather-icon" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`);
  }
  const fmtLeft = ms => { const d = Math.floor(ms / 86400000), h = Math.floor(ms % 86400000 / 3600000), m = Math.floor(ms % 3600000 / 60000); return `${d ? d + 'd ' : ''}${h}h ${String(m).padStart(2, '0')}m`; };
  // Add to calendar: an .ics file of every session still to come in the given rounds (times are UTC; the calendar app shows
  // them in local time). Lengths are the usual: races two hours, qualifying and practice an hour, sprint qualifying 45 min.
  function calendarLink(rounds, label, fileName) {
    const minutes = name => (/^Race$/i.test(name) ? 120 : /Sprint Qualifying|Sprint Shootout/i.test(name) ? 45 : 60);
    const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const text = v => String(v).replace(/[\\,;]/g, m => '\\' + m);
    const events = rounds.flatMap(r => (r.sessions || []).filter(x => new Date(x.start) > new Date()).map(x => {
      const start = new Date(x.start), end = new Date(start.getTime() + minutes(x.name) * 60000);
      return ['BEGIN:VEVENT', `UID:apex-${state.year}-${r.round}-${x.name.replace(/\W+/g, '-').toLowerCase()}@f1apexdata`, `DTSTAMP:${stamp(new Date())}`,
        `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${text(`${r.name} · ${x.name}`)}`, `LOCATION:${text([r.circuit, r.locality, r.country].filter(Boolean).join(', '))}`, 'END:VEVENT'].join('\r\n');
    }));
    if (!events.length) return null;
    const link = el('a', 'season-link season-ics', label);
    link.download = fileName; link.title = `${events.length} session${events.length === 1 ? '' : 's'}, in your calendar app's time zone`;
    link.addEventListener('click', () => {
      const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//F1 Apex Data//Season//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n');
      link.href = URL.createObjectURL(new Blob([body], {type: 'text/calendar'}));
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    });
    link.href = '#';
    return link;
  }
  // The saved snapshot's forecast is made when the PC last prepared a session, so it is often days old in the week before a
  // race. When it is older than a day (or missing) and the race is within Open-Meteo's 15 days, ask Open-Meteo from the page,
  // the same request and the same summary as season_data.weather(): each session's two hours, and each weekend day.
  const forecastRequests = new Map();
  // Race Control confirmed a wet track before Las Vegas FP1, which had no timed laps.
  const vegasWetTrack = 'https://www.fia.com/sites/default/files/2026_21_usa_f1_p1_timing_firstpracticesessionracecontrolmessages_v01.pdf';
  function freshForecast(data, next) {
    const age = data.forecast_at ? 0 : data.saved_at ? Date.now() - Date.parse(data.saved_at) : Infinity;
    const days = (Date.parse(next.start) - Date.now()) / 86400000;
    if (age < 86400000 || !(days > -1 && days < 15) || !Number.isFinite(next.lat) || !Number.isFinite(next.lon) || !next.sessions?.length) return null;
    const key = `${data.year}:${next.round}`;
    if (forecastRequests.has(key)) return forecastRequests.get(key);
    const iso = t => new Date(t).toISOString().slice(0, 10);
    const first = iso(Date.parse(next.sessions[0].start) - 86400000);
    const last = iso(Math.min(Date.parse(next.start) + 86400000, Date.now() + 15 * 86400000));
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${next.lat}&longitude=${next.lon}`
      + '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,weather_code,sunrise,sunset'
      + '&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,relative_humidity_2m,weather_code,cloud_cover'
      + `&timezone=auto&start_date=${first}&end_date=${last}`;
    const request = fetch(url, {signal: AbortSignal.timeout?.(8000)}).then(r => (r.ok ? r.json() : null)).then(response => {
      const offset = response?.utc_offset_seconds;
      if (!response || !Number.isFinite(offset)) return false;
      next.utc_offset = offset;
      const hourly = response.hourly || {}, local = new Map((hourly.time || []).map((t, i) => [t, i]));
      const stamp = ms => new Date(ms).toISOString().slice(0, 13) + ':00';
      for (const session of next.sessions) {
        const start = Math.floor((Date.parse(session.start) + offset * 1000) / 3600000) * 3600000;
        const hours = [0, 1].map(h => local.get(stamp(start + h * 3600000))).filter(i => i != null);
        if (!hours.length) continue;
        const pick = name => hours.map(i => hourly[name]?.[i]).filter(v => v != null);
        const max = values => (values.length ? Math.max(...values) : null);
        const mm = pick('precipitation'), humid = pick('relative_humidity_2m'), heading = pick('wind_direction_10m'), cloud = pick('cloud_cover');
        session.weather = {temp: max(pick('temperature_2m')), rain: max(pick('precipitation_probability')), wind: max(pick('wind_speed_10m')),
          code: max(pick('weather_code')), gust: max(pick('wind_gusts_10m')), mm: mm.length ? Math.round(mm.reduce((a, b) => a + b, 0) * 10) / 10 : null,
          humidity: humid.length ? Math.round(humid.reduce((a, b) => a + b, 0) / humid.length) : null, direction: heading.length ? heading[0] : null,
          cloud: cloud.length ? Math.round(cloud.reduce((a, b) => a + b, 0) / cloud.length) : null,
          // Hour by hour through the session and the hour after (a race or a long session runs into it): the chance of rain.
          hours: [0, 1, 2].map(h => { const i = local.get(stamp(start + h * 3600000)); return i == null ? null : {at: hourly.time[i].slice(11, 16), rain: hourly.precipitation_probability?.[i] ?? null, mm: hourly.precipitation?.[i] ?? null}; }).filter(Boolean)};
      }
      const d = response.daily || {};
      const dates = next.sessions.map(s => new Date(Date.parse(s.start) + offset * 1000).toISOString().slice(0, 10));
      const lo = dates.reduce((a, b) => (a < b ? a : b)), hi = dates.reduce((a, b) => (a > b ? a : b));
      data.next_weather = (d.time || []).map((day, i) => ({date: day, max: d.temperature_2m_max?.[i], min: d.temperature_2m_min?.[i],
        rain: d.precipitation_probability_max?.[i], wind: d.wind_speed_10m_max?.[i], code: d.weather_code?.[i]})).filter(x => x.date >= lo && x.date <= hi);
      // Sunrise and sunset at the circuit (its own clock), for each session's light.
      next.sun = Object.fromEntries((d.time || []).map((day, i) => [day, {sunrise: d.sunrise?.[i], sunset: d.sunset?.[i]}]).filter(([, v]) => v.sunrise && v.sunset));
      data.forecast_at = new Date().toISOString();
      return true;
    }).catch(() => false);
    forecastRequests.set(key, request);
    return request;
  }
  function nextRaceHero(data, next) {
    const currentTime = Date.now();
    const SESSION_MINUTES = {Race: 120, Qualifying: 60, 'Sprint Qualifying': 45, Sprint: 45};
    const sessionEnd = x => Date.parse(x.start) + (SESSION_MINUTES[x.name] ?? 60) * 60000;
    const nextBoundary = Math.min(...next.sessions.flatMap(x => [Date.parse(x.start), sessionEnd(x)]).filter(stamp => stamp > currentTime));
    // A fresher forecast from Open-Meteo replaces the saved one: draw the card again when it arrives, if it is still showing.
    freshForecast(data, next)?.then(ok => { if (ok && hero.isConnected) hero.replaceWith(nextRaceHero(data, next)); });
    const hero = el('section', 'season-card season-next');
    const top = el('div', 'season-next-top');
    const titleRow = el('div', 'season-next-title'); const f = flag(next); if (f) titleRow.append(f);
    titleRow.append(el('h2', null, next.name));
    const trackGo = trackLink(data.year, next.name, 'season-link season-next-track', 'Circuit guide');

    // The circuit guide and the calendar file, together after the name (their own line on a phone).
    const links = el('span', 'season-next-links'); links.append(trackGo);
    const ics = calendarLink([next], 'Add to calendar', `${next.name.replace(/\W+/g, '-')}-${data.year}.ics`); if (ics) links.append(ics);
    titleRow.append(links);
    const meta = el('p', 'season-muted', `Round ${next.round} · ${next.circuit} · ${[...new Set([next.locality,next.country])].join(', ')}${next.sprint_weekend ? ' · Sprint weekend' : ''}`);
    const count = el('div', 'season-countdown'); count.setAttribute('aria-live', 'off');
    const countLabel = el('span', 'season-muted'), countValue = el('b');
    count.append(countLabel, countValue);
    let shown = false;
    const tick = () => {
      if (shown && !count.isConnected) return clearInterval(timer);   // the page moved on
      if (shown && Date.now() >= nextBoundary) {
        clearInterval(timer);
        hero.replaceWith(nextRaceHero(data, next));
        return;
      }
      shown = true;
      const upcoming = next.sessions.find(x => new Date(x.start) > now());
      if (!upcoming) {
        // Three hours after the start the race is over; until the saved data has its result it is awaiting results.
        const race = next.sessions.find(x => x.name === 'Race');
        const over = race && now() - new Date(race.start) > 3 * 3600e3;
        countLabel.textContent = over ? 'Race finished' : 'Race'; countValue.textContent = over ? 'results pending' : 'under way';
        return;
      }
      countLabel.textContent = upcoming.name === 'Race' ? 'Race in' : `${upcoming.name} in`;
      countValue.textContent = fmtLeft(new Date(upcoming.start) - now());
    };
    const timer = setInterval(()=>{tick();refreshClock();}, 30000); tick();
    const title = el('div'); title.append(titleRow, meta);
    top.append(title, count);
    const list = el('ol', 'season-sessions');
    const futureSessions = next.sessions.filter(x => Date.parse(x.start) > currentTime);
    const upcoming = futureSessions[0];
    // Your time or the circuit's (its UTC offset comes with the forecast). The choice is remembered on this device.
    const offset = Number.isFinite(next.utc_offset) ? next.utc_offset : null;
    let trackTime = false;
    try { trackTime = offset != null && localStorage.getItem('apex-season-track-time') === '1'; } catch { /* storage blocked */ }
    const clock = x => {
      const at = new Date(x.start);
      if (!trackTime) return at.toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
      return new Date(at.getTime() + offset * 1000).toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC'});
    };
    // After dark at the circuit (its local hour before 6 or from 19), from the offset that comes with the forecast.
    // Light during a session at the circuit: from that day's sunrise and sunset when the forecast has them (otherwise dark
    // from 19:00 to 06:00 track time). Day, Dusk (the sun sets during it), Night, or Dawn.
    const trackClock = ms => new Date(ms + offset * 1000).toISOString().slice(0, 16);
    const light = x => {
      if (offset == null) return null;
      const start = Date.parse(x.start), end = sessionEnd(x);
      const from = trackClock(start), to = trackClock(end), sun = next.sun?.[from.slice(0, 10)];
      if (!sun) { const h = Number(from.slice(11, 13)); return {kind: h < 6 || h >= 19 ? 'Night' : 'Day'}; }
      const kind = from >= sun.sunset || to <= sun.sunrise ? 'Night' : from < sun.sunset && to > sun.sunset ? 'Dusk' : from < sun.sunrise && to > sun.sunrise ? 'Dawn' : 'Day';
      return {kind, sunrise: sun.sunrise.slice(11, 16), sunset: sun.sunset.slice(11, 16)};
    };
    // A moon from the session's middle onwards after sunset.
    const afterDark = x => { const l = light(x); return l?.kind === 'Night' || (l?.kind === 'Dusk' && trackClock(Date.parse(x.start) + (SESSION_MINUTES[x.name] ?? 60) * 30000) >= next.sun?.[trackClock(Date.parse(x.start)).slice(0, 10)]?.sunset); };
    const forecastAt = data.forecast_at || data.saved_at, forecastOk = !forecastAt || Date.now() - Date.parse(forecastAt) < 3 * 86400000;
    for (const x of next.sessions) {
      const at = Date.parse(x.start), li = el('li');
      const done = currentTime >= sessionEnd(x);
      li.dataset.state = done ? 'done' : at <= currentTime ? 'running' : x === upcoming ? 'next' : 'ahead';
      const name = el('span', null, x.name);
      if (li.dataset.state === 'done') name.prepend(htmlNode('<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>'));
      if (li.dataset.state === 'next') name.append(el('em', null, 'Next'));
      const stamp = el('time', null, clock(x)); stamp.dateTime = x.start;
      li.append(name, stamp);
      li.dataset.weather=done?'observed':'forecast';
      if (done) {
        const observedWet = Number(data.year) === 2026 && next.circuit_id === 'vegas' && x.name === 'Practice 1';
        const w = el('span', 'season-session-weather');
        if (observedWet) {
          const icon = weatherIcon(61); icon.dataset.kind = 'wet';
          const reading = el('a', 'season-link is-wet', 'Observed wet track');
          reading.href = vegasWetTrack; reading.target = '_blank'; reading.rel = 'noopener';
          w.append(icon, reading);
        }
        // No reading is the usual case for a finished session: say nothing rather than repeat it under every session.
        if (w.childNodes.length) li.append(w);
      } else if (at > currentTime && forecastOk) {
        const own = x.weather?.temp != null ? x.weather : null;
        const day = !own && data.next_weather?.find(d => d.date === (offset == null ? x.start : trackClock(at)).slice(0, 10));
        if (!own && !day) { list.append(li); continue; }
        const f = own || day, w = el('span', 'season-session-weather'); const dark = afterDark(x); const icon = weatherIcon(f.code, dark);
        icon.dataset.kind = f.code >= 95 ? 'storm' : f.rain >= 50 ? 'wet' : f.code <= 2 ? (dark ? 'moon' : 'sun') : 'cloud';
        const chance = Number.isFinite(f.rain) ? `${f.rain}% rain chance` : 'Rain chance —';
        const amount = Number.isFinite(own?.mm) ? `${own.mm.toFixed(1)} mm expected` : '';
        w.append(icon, el('span', null, own ? `${Math.round(own.temp)}°` : `${Math.round(day.min)}–${Math.round(day.max)}°`), el('span', f.rain >= 50 ? 'is-wet' : null, chance));
        if (amount) w.append(el('span', null, amount));
        w.title = [own ? 'Session forecast' : 'Daily forecast', chance, amount,
          Number.isFinite(f.wind) ? `wind ${Math.round(f.wind)} km/h` : ''].filter(Boolean).join(' · ');
        li.append(w);
      }
      list.append(li);
    }
    const nextClock=el('span','next-clock');
    const refreshClock=()=>{
      const session=next.sessions.find(x=>sessionEnd(x)>now());
      nextClock.textContent=session?(Date.parse(session.start)<=now()?'Live · ':'Next · ')+session.name+' · '+clock(session):'';
    };
    refreshClock();
    let zoneToggle = null;
    if (offset != null) {
      zoneToggle = el('div', 'season-segment season-zone-toggle'); zoneToggle.setAttribute('role', 'group'); zoneToggle.setAttribute('aria-label', 'Session times');
      const paint = () => {
        refreshClock();
        list.querySelectorAll('time').forEach((t, i) => { t.textContent = clock(next.sessions[i]); });
        zoneToggle.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.zone === 'track') === trackTime)));
        note.textContent = trackTime ? `Times at the circuit (UTC${offset >= 0 ? '+' : '−'}${Math.abs(offset / 3600)}).` : 'Times in your time zone.';
      };
      for (const [zone, label] of [['mine', 'Your time'], ['track', 'Track time']]) {
        const b = el('button', null, label); b.type = 'button'; b.dataset.zone = zone;
        b.addEventListener('click', () => { trackTime = zone === 'track'; try { localStorage.setItem('apex-season-track-time', trackTime ? '1' : '0'); } catch { /* storage blocked */ } paint(); });
        zoneToggle.append(b);
      }
      queueMicrotask(paint);
    }
    // The circuit (outline and facts) and its history.
    const body = el('div', 'season-next-body');
    const circuit = el('div', 'season-next-circuit');
    const outline = circuitOutline(next, 'season-track is-hero'); if (outline) circuit.append(outline);
    const props = circuitFeature(next)?.properties;
    const hist = data.next_history;
    const facts = el('dl', 'season-facts-list');
    const fact = (k, v, note) => { if (v == null || v === '') return; const d = el('div'), dd = el('dd', null, String(v)); if (note) dd.append(el('small', null, note)); d.append(el('dt', null, k), dd); facts.append(d); };
    circuit.prepend(el('h3', null, next.circuit));
    const circuitFacts = p => {
      fact('Lap length', p.length ? `${(p.length / 1000).toFixed(3)} km` : null);
      fact('Altitude', p.altitude != null ? `${p.altitude} m` : null);
      fact('Opened', p.opened);
      fact('First Grand Prix', p.firstgp);
    };
    if (props) circuitFacts(props);
    else if (imagery.circuits === null) {
      // Opened straight on this page the circuit file may still be loading: its facts join the list, first, when it lands,
      // so the hero shows the same six facts here as on Home.
      loadCircuits().then(() => {
        const late = circuitFeature(next)?.properties;
        if (!late || !facts.isConnected) return;
        const history = [...facts.children];
        circuitFacts(late);
        facts.append(...history);   // moved back to the end, after the circuit's own facts
      });
    }
    if (hist?.held) {
      fact('Grands Prix here', hist.held);
      fact('Won from pole', `${Math.round(hist.won_from_pole / hist.held * 100)}%`, `${hist.won_from_pole} of ${hist.held}`);
    }
    circuit.append(facts);
    body.append(circuit);
    if (hist?.races?.length) {
      const past = el('div', 'season-history');
      past.append(el('h3', null, 'Previous winners'));
      const summary = hist.most_wins ? `Most wins here: ${hist.most_wins.driver} (${hist.most_wins.wins}). First held ${hist.first}.` : `First held ${hist.first}.`;
      past.append(el('p', 'season-footnote season-history-sum', summary));
      const ol = el('ol');
      for (const r of hist.races) {
        const li = el('li');
        // A Linear list row: the driver's face where this season has their photo, otherwise the team's colour swatch.
        const face = data.drivers[r.winner_id] ? avatar(data, r.winner_id) : (typeof window.teamLogoMarkup === 'function' ? htmlNode(window.teamLogoMarkup(r.team)) : null);
        if (face) face.classList.add('season-history-face');
        const name = el('span', 'season-who'); if (face) name.append(face); name.append(el('strong', null, r.winner), el('small', null, r.team));
        li.append(el('span', 'season-history-year', String(r.year)), name, el('span', 'season-muted', r.grid === 1 ? 'from pole' : r.grid ? `from P${r.grid}` : 'from the pit lane'));
        ol.append(li);
      }
      past.append(ol);
      body.append(past);
    }
    // A forecast saved more than three days ago is out of date: leave it out rather than show old weather; between one and
    // three days it is shown with the date it was made.
    const forecastAge = forecastAt ? Date.now() - Date.parse(forecastAt) : 0;
    const forecastFresh = forecastAge < 3 * 86400000;
    const futureDates = new Set(futureSessions.map(x => (offset == null ? x.start : trackClock(Date.parse(x.start))).slice(0, 10)));
    const forecastDays = (data.next_weather || []).filter(day => futureDates.has(day.date));
    const bySession = futureSessions.filter(x => x.weather?.temp != null);
    if ((forecastDays.length || bySession.length) && forecastFresh) {
      const sky = code => code == null ? '' : code === 0 ? 'Clear' : code <= 2 ? 'Partly cloudy' : code === 3 ? 'Cloudy' : code <= 48 ? 'Fog' : code <= 57 ? 'Drizzle' : code <= 67 ? 'Rain' : code <= 77 ? 'Snow' : code <= 82 ? 'Showers' : 'Thunderstorms';
      const forecast = el('div', 'season-weather');
      forecast.append(el('h3', null, 'Weekend forecast'));
      if (forecastAge > 86400000) forecast.append(el('p', 'season-muted season-weather-range', `Forecast from ${new Date(forecastAt).toLocaleDateString([], {day: 'numeric', month: 'short'})}.`));
      // Beyond about a week a forecast is a rough guide: say so rather than show it with the same confidence as tomorrow's.
      const daysAhead = (Date.parse(futureSessions[0].start) - currentTime) / 86400000;
      if (daysAhead > 7) forecast.append(el('p', 'season-muted season-weather-range', 'Long-range forecast: likely to change.'));
      // One Linear list row per session when each has its own forecast (its two hours), otherwise one per day, under quiet
      // column labels: session or day, sky, temperature, chance of rain, wind.
      const list = el('div', 'season-forecast');
      const header = el('div', 'season-forecast-head');
      const reading = (value, unit) => Number.isFinite(value) ? `${Math.round(value)}${unit}` : '—';
      header.append(el('span', null, bySession.length ? 'Session' : 'Day'), el('span'), el('span', null, bySession.length ? 'Temp' : 'High / low'), el('span', null, 'Rain chance'));
      if (bySession.length) header.append(el('span', null, 'Rainfall'));
      header.append(el('span', null, 'Wind'));
      // Optional columns, each shown when the forecast has it: gusts, cloud cover, humidity, and the light (day or dark).
      const has = key => bySession.some(x => x.weather[key] != null);
      const extras = [['gust', 'Gusts'], ['cloud', 'Cloud'], ['humidity', 'Humidity']].filter(([key]) => has(key));
      const lit = bySession.some(x => light(x));
      for (const [, label] of extras) header.append(el('span', null, label));
      if (lit) header.append(el('span', null, 'Light'));
      list.append(header);
      if (bySession.length) list.classList.add('is-sessions');
      list.style.setProperty('--forecast-extra', String(extras.length + (lit ? 1 : 0)));
      for (const x of bySession) {
        const w = x.weather, row = el('div', 'season-forecast-row'); row.dataset.wet = String(w.rain >= 50);
        const rainfall = Number.isFinite(w.mm) ? `${w.mm.toFixed(1)} mm` : '—';
        row.title = `${x.name} · ${sky(w.code)} · ${reading(w.temp, '°')} · Rain chance ${reading(w.rain, '%')} · Rainfall ${rainfall} · Wind ${reading(w.wind, ' km/h')}`;
        const dark = afterDark(x), icon = weatherIcon(w.code, dark); icon.dataset.kind = w.code >= 95 ? 'storm' : w.rain >= 50 ? 'wet' : w.code <= 2 ? (dark ? 'moon' : 'sun') : 'cloud';
        const temp = el('span', 'season-forecast-temp'); temp.append(el('b', null, `${Math.round(w.temp)}\u00b0`));
        const short = x.name.replace('Practice ', 'FP').replace('Sprint Qualifying', 'Sprint quali');
        // Wind: speed with an arrow pointing where it blows to (the forecast gives where it comes from), gusts on hover.
        const wind = el('span', 'season-forecast-wind');
        if (w.direction != null) { const arrow = htmlNode(`<svg class="season-wind-arrow" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true" style="transform:rotate(${(w.direction + 180) % 360}deg)"><path d="M6 1.5v9M2.8 4.7 6 1.5l3.2 3.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`); wind.append(arrow); }
        wind.append(`${reading(w.wind, ' km/h')}`);
        const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
        wind.title = `Wind ${reading(w.wind, ' km/h')}${w.direction != null ? ` from the ${compass(w.direction)}` : ''}${w.gust != null ? `, gusts to ${Math.round(w.gust)} km/h` : ''}`;
        const rainCell = el('span', 'season-forecast-rain');
        rainCell.append(el('span', 'season-forecast-label', 'Rain chance'));
        // The chance of rain hour by hour through the session: one small bar per hour, blue from 50%.
        if (w.hours?.length > 1) {
          const strip = el('span', 'season-rain-strip'); strip.setAttribute('aria-hidden', 'true');
          for (const h of w.hours) { const bar = el('i'); bar.style.height = `${Math.max(2, Math.round((h.rain ?? 0) / 100 * 14))}px`; if (h.rain >= 50) bar.className = 'is-wet'; strip.append(bar); }
          rainCell.title = `Rain chance by hour (track time): ${w.hours.map(h => `${h.at} ${reading(h.rain, '%')}`).join(' · ')}`;
          rainCell.append(strip);
        }
        rainCell.append(reading(w.rain, '%'));
        const rainAmount = el('span', 'season-forecast-amount');
        rainAmount.append(el('span', 'season-forecast-label', 'Rainfall'), rainfall);
        if (w.hours?.some(h => Number.isFinite(h.mm))) {
          rainAmount.title = `Rainfall by hour (track time): ${w.hours.map(h => `${h.at} ${Number.isFinite(h.mm) ? h.mm.toFixed(1) + ' mm' : '—'}`).join(' · ')}`;
        }
        row.append(el('span', 'season-forecast-day', short), icon, temp, rainCell, rainAmount, wind);
        for (const [key] of extras) {
          const v = w[key], cellClass = key === 'humidity' ? 'season-forecast-humid' : `season-forecast-${key}`;
          row.append(el('span', cellClass, v == null ? '—' : key === 'gust' ? `${Math.round(v)} km/h` : `${v}%`));
        }
        if (lit) {
          const l = light(x), cell = el('span', 'season-forecast-light', l?.kind || '—');
          if (l) { cell.dataset.light = l.kind.toLowerCase(); if (l.sunset) cell.title = `Sunrise ${l.sunrise} · sunset ${l.sunset}, track time`; }
          row.append(cell);
        }
        list.append(row);
      }
      for (const d of bySession.length ? [] : forecastDays) {
        const row = el('div', 'season-forecast-row'); row.dataset.wet = String(d.rain >= 50);
        row.title = `${sky(d.code)} \u00b7 ${reading(d.max, '°')} / ${reading(d.min, '°')} \u00b7 ${reading(d.rain, '%')} chance of rain \u00b7 wind ${reading(d.wind, ' km/h')}`;
        const icon = weatherIcon(d.code); icon.dataset.kind = d.code >= 95 ? 'storm' : d.rain >= 50 ? 'wet' : d.code <= 2 ? 'sun' : 'cloud';
        const temp = el('span', 'season-forecast-temp'); temp.append(el('b', null, `${reading(d.max, '°')}`), el('span', null, `${reading(d.min, '°')}`));
        row.append(el('span', 'season-forecast-day', new Date(`${d.date}T12:00:00`).toLocaleDateString([], {weekday: 'short'})), icon, temp,
          el('span', 'season-forecast-rain', `${reading(d.rain, '%')}`), el('span', 'season-forecast-wind', `${reading(d.wind, ' km/h')}`));
        list.append(row);
      }
      forecast.append(list);
      // Under the table: sunset each day of the weekend (track time), and the conditions at this race last year.
      const notes = el('p', 'season-weather-notes');   // a p: the weather block hides its other divs
      const days = Object.entries(next.sun || {}).filter(([day]) => next.sessions.some(x => offset != null && trackClock(Date.parse(x.start)).startsWith(day)));
      if (days.length) notes.append(el('span', null, `Sunset, track time: ${days.map(([day, sun]) => `${new Date(`${day}T12:00:00`).toLocaleDateString([], {weekday: 'short'})} ${sun.sunset.slice(11, 16)}`).join(' · ')}`));
      forecast.append(notes);
      loadTrackProfiles(data.year - 1).then(previous => {
        const t = previous?.tracks?.[next.name], c = t?.conditions;
        if (!c || !notes.isConnected) return;
        notes.append(el('span', null, `${data.year - 1} qualifying, at the fastest lap: ${Math.round(c.track)}° track, ${Math.round(c.air)}° air${c.rain ? ', rain' : ''}`));
      });
      body.append(forecast);
    }
    const note = el('span', null, 'Times in your time zone.');
    const foot = el('p', 'season-footnote'); foot.append(note, ' Circuit outline and facts: f1-circuits (MIT); history: Jolpica; forecast: Open-Meteo.');
    const timing=el('div','weekend-clock');
    timing.append(nextClock);
    if(zoneToggle) timing.append(zoneToggle);
    top.insertBefore(timing,count);
    hero.append(top, list, body, foot);
    return hero;
  }

  // ----- results -----
  function stat(data, title, entry, render) {
    const c = el('section', 'season-card season-stat');
    c.append(el('h3', null, title));
    if (!entry) { c.append(empty('Not enough races yet.')); return c; }
    c.append(...render(entry));
    // A record from one Grand Prix (a margin, a climb) opens that race's result.
    if (Number.isFinite(entry.round)) {
      c.classList.add('is-link'); c.title = 'Open this Grand Prix’s result';
      c.addEventListener('click', event => { if (!event.target.closest('.season-who > strong')) openResult(data, entry.round); });
    }
    return c;
  }
  // Every result by round, in the Results page's By driver and By team views: drivers' points, finishing places or
  // qualifying places at each round (pills), or each constructor's points per round.
  function roundsMatrix(data, drivers) {
    const evo = data.standings[drivers ? 'drivers' : 'teams'];
    if (!evo.length) return empty('No races yet this season.');
    const last = evo.at(-1).table;
    // Drivers: finishing positions or points per round, switched in place (the choice is kept while the page is open).
    if (!state.matrix) state.matrix = 'points';
    const showPoints = () => !drivers || state.matrix === 'points', showQuali = () => drivers && state.matrix === 'qualifying';
    const hasSprints = data.rounds.some(r => r.sprint_weekend);
    if (!hasSprints && ['sprint', 'sprintq'].includes(state.matrix)) state.matrix = 'points';
    const sprintKind = () => (drivers && ['sprint', 'sprintq'].includes(state.matrix) ? state.matrix : null);
    const draw = () => (sprintKind() ? sprintMatrix(data, last, sprintKind()) : resultsMatrix(data, drivers, last, showPoints(), showQuali()));
    const note = () => sprintKind() === 'sprint' ? 'Sprint finishing position at each sprint weekend. Purple win, green podium, light points, red not classified; the last columns are the mean and median over classified finishes.'
      : sprintKind() === 'sprintq' ? 'Sprint qualifying (sprint shootout) position at each sprint weekend. Purple pole, light top ten; the last columns are the mean and the median.'
      : showQuali() ? 'Grand Prix qualifying position (before grid penalties). Purple pole, light into Q3, grey out before Q3; the last columns are the mean and the median.'
      : showPoints() ? 'Points scored at each Grand Prix weekend, sprint included; deeper colour means more points.'
      : 'Grand Prix finishing position; a small number is the sprint result when it scored. Purple win, green podium, light points, red not classified. Mean and median over classified finishes.';
    let grid = draw();
    if (sprintKind() === 'sprintq' && !sprintQualifying.get(data.year)) loadSprintQualifying(data).then(() => { if (grid.isConnected && state.matrix === 'sprintq') { const next = draw(); grid.replaceWith(next); grid = next; markTips(next); } });
    const foot = el('p', 'season-footnote', note());
    let matrixToggle = null;
    if (drivers) {
      matrixToggle = el('div', 'season-segment season-zone-toggle'); matrixToggle.setAttribute('role', 'group'); matrixToggle.setAttribute('aria-label', 'Show by round');
      for (const [id, label] of [['points', 'Points'], ['position', 'Positions'], ['qualifying', 'Qualifying'], ...(hasSprints ? [['sprint', 'Sprint'], ['sprintq', 'Sprint qualifying']] : [])]) {
        const b = el('button', null, label); b.type = 'button'; b.dataset.mode = id; b.setAttribute('aria-pressed', String(state.matrix === id));
        b.addEventListener('click', () => {
          if (state.matrix === id) return;
          state.matrix = id;
          matrixToggle.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === id)));
          const swap = () => { const next = draw(); grid.replaceWith(next); grid = next; foot.textContent = note(); markTips(next); };
          swap();
          // Sprint qualifying is read with its sessions the first time it is asked for; the grid fills in when they arrive.
          if (id === 'sprintq' && !sprintQualifying.get(data.year)) loadSprintQualifying(data).then(() => { if (state.matrix === 'sprintq' && grid.isConnected) swap(); });
        });
        matrixToggle.append(b);
      }
    }
    return card(drivers ? 'Results by round' : 'Points by round', ...[matrixToggle, grid, foot].filter(Boolean));
  }
  const RESULT_VIEWS = [['races', 'By Grand Prix'], ['drivers', 'By driver'], ['teams', 'By team']];
  function renderResults(data) {
    const bar = el('div', 'season-toolbar'); bar.append(viewPills('results', RESULT_VIEWS, () => paint(() => renderResults(data))));
    const view = pageView('results', RESULT_VIEWS);
    if (view !== 'races') return [bar, roundsMatrix(data, view === 'drivers')];
    const cards = data.cards;
    const grid = el('div', 'season-stats');
    const pair = (title, key, unit) => stat(data, title, cards[key], e => {
      const row = el('div', 'season-stat-pair');
      for (const [side, label] of [['driver', 'Driver'], ['team', 'Constructor']]) {
        const box = el('div');
        box.append(el('span', 'season-muted', label));
        const v = e[side];
        if (!v) { box.append(el('b', null, '—')); row.append(box); continue; }
        const value = el('div', 'season-value'); value.append(el('b', 'season-big', `${v.value}`), el('small', 'season-muted', unit)); box.append(value);
        for (const id of v.ids) box.append(side === 'driver' ? who(data, id, {team: false, family: true}) : teamTag(data, id));
        row.append(box);
      }
      return [row];
    });
    grid.append(pair('Most wins', 'wins', 'wins'), pair('Most podiums', 'podiums', 'podiums'), pair('Most poles', 'poles', 'poles'));
    // Best average finish, then the next two (the card sits beside two-part cards; two keeps their heights alike).
    const doneRaces = data.rounds.filter(r => r.race.length);
    const averages = Object.keys(data.drivers).map(id => {
      const places = doneRaces.map(r => r.race.find(x => x.driver === id)?.position).filter(Number.isFinite);
      return [id, places.length, places.length ? places.reduce((t, v) => t + v, 0) / places.length : Infinity];
    }).filter(([, n]) => n >= doneRaces.length / 2).sort((x, y) => x[2] - y[2]);
    grid.append(stat(data, 'Best average finish', cards.average_finish, e => {
      const chase = el('ol', 'season-ranked season-stat-chase'); chase.start = 2;   // the chase: second and third
      for (const [id, , v] of averages.filter(([id]) => !e.ids.includes(id)).slice(0, 2)) { const li = el('li'); li.append(who(data, id, {team: false, family: true}), el('b', null, v.toFixed(2))); chase.append(li); }
      return [el('b', 'season-big', e.value.toFixed(2)), who(data, e.ids[0], {family: true}), chase, el('p', 'season-footnote', `Over ${e.races} classified finishes; drivers classified in at least half the races. Retirements are not in this average: Driver stats shows each driver\u2019s finish rate and an average that counts them.`)];
    }));
    grid.append(stat(data, 'Most places gained', cards.positions_gained, e => [el('b', 'season-big', `+${e.value}`), who(data, e.ids[0]), el('p', 'season-footnote', 'Grid to finish, classified finishes only; places lost are not subtracted.')]));
    const roundName = n => data.rounds.find(r => r.round === n)?.name || `Round ${n}`;
    grid.append(stat(data, 'Largest winning margin', cards.largest_margin, e => [el('b', 'season-big', `${e.value.toFixed(3)} s`), who(data, e.ids[0]), el('p', 'season-footnote', roundName(e.round))]));
    grid.append(stat(data, 'Closest winning margin', cards.closest_margin, e => [el('b', 'season-big', `${e.value.toFixed(3)} s`), who(data, e.ids[0]), el('p', 'season-footnote', roundName(e.round))]));
    grid.append(stat(data, 'Biggest climb', cards.comeback, e => [el('b', 'season-big', `+${e.gain}`), who(data, e.driver), el('p', 'season-footnote', `${e.pit_lane ? 'Pit lane' : `P${e.grid}`} → P${e.finish} · ${roundName(e.round)}`)]));
    return [bar, seasonNumbers(data), grid, gpResults(data)];
  }
  // The season in a row of numbers.
  function seasonNumbers(data) {
    const done = data.rounds.filter(r => r.race.length);
    const at = (r, p) => r.race.find(x => x.position === p);
    const distinct = list => new Set(list.filter(Boolean)).size;
    const poleWins = done.filter(r => { const pole = r.qualifying.find(x => x.position === 1)?.driver; return pole && at(r, 1)?.driver === pole; }).length;
    const fastest = {}; for (const r of done) { const f = r.race.find(x => x.fastest_lap_rank === 1); if (f) fastest[f.driver] = (fastest[f.driver] || 0) + 1; }
    const [flId, flCount] = Object.entries(fastest).sort((x, y) => y[1] - x[1])[0] || [];
    const items = [
      ['Grands Prix', `${done.length}/${data.rounds.length}`, `${data.rounds.length - done.length} to go`],
      ['Different winners', distinct(done.map(r => at(r, 1)?.driver)), `${distinct(done.map(r => at(r, 1)?.team))} teams`],
      ['Different pole sitters', distinct(done.map(r => r.qualifying.find(x => x.position === 1)?.driver)), null],
      ['Podium finishers', distinct(done.flatMap(r => r.race.filter(x => x.position && x.position <= 3).map(x => x.driver))), null],
      ['Won from pole', done.length ? `${Math.round(poleWins / done.length * 100)}%` : '—', `${poleWins} of ${done.length}`],
      ['Retirements', done.reduce((n, r) => n + r.race.filter(x => !x.position && !notStarted(x)).length, 0), 'started, not classified'],
      ['Most fastest laps', flId ? family(data, flId) : '—', flId ? `${flCount} of ${done.length}` : null],
    ];
    const names = list => [...new Set(list.filter(Boolean))].map(id => `${driverName(data, id)} ${list.filter(x => x === id).length}`).join('\n');
    const tips = {
      'Different winners': names(done.map(r => at(r, 1)?.driver)),
      'Different pole sitters': names(done.map(r => r.qualifying.find(x => x.position === 1)?.driver)),
      'Podium finishers': names(done.flatMap(r => r.race.filter(x => x.position && x.position <= 3).map(x => x.driver))),
    };
    const row = el('div', 'season-numbers');
    for (const [label, value, note] of items) {
      const d = el('div'); d.append(el('span', 'season-muted', label), el('b', null, String(value))); if (note) d.append(el('small', 'season-muted', note));
      if (tips[label]) d.dataset.tip = `${label}\n${tips[label]}`;
      row.append(d);
    }
    const c = card(null, row); c.classList.add('season-numbers-card');
    return c;
  }
  function updateTableEdges(viewport) {
    const remaining = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft;
    const frame = viewport.parentElement;
    frame.classList.toggle('has-hidden-start', viewport.scrollLeft > 1);
    frame.classList.toggle('has-hidden-end', remaining > 1);
  }
  const tableEdgeObserver = new ResizeObserver(entries => {
    for (const {target} of entries) {
      const viewport = target.matches('.season-table-wrap') ? target : target.parentElement;
      if (viewport?.isConnected) updateTableEdges(viewport);
    }
  });
  function wrap(table) {
    const viewport = el('div', 'season-table-wrap');
    viewport.append(table);
    if (!table.matches('.season-grid, .season-units, .season-track-zones, .season-gp-table, .season-testing-table')) return viewport;
    const frame = el('div', 'season-table-frame'); frame.append(viewport);
    const region = table.getAttribute('aria-label') || 'Results table';
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', region);
    viewport.tabIndex = 0;
    viewport.addEventListener('scroll', () => updateTableEdges(viewport), {passive: true});
    tableEdgeObserver.observe(viewport);
    tableEdgeObserver.observe(table);
    return frame;
  }
  // Grand Prix results in two views: Race (podium, fastest lap, sprint winner, margin) and Qualifying (the front row,
  // pole lap, gaps, the Q3 cut and sprint pole). A row opens that session's full classification.
  const resultSessionKey = session => ['qualifying', 'sprint', 'sprintq'].includes(session) ? session : 'race';
  function gpResults(data) {
    const session = resultSessionKey(state.resultsSession);
    const sessionName = {race: 'Race', qualifying: 'Qualifying', sprint: 'Sprint', sprintq: 'Sprint qualifying'}[session];
    const sprintOnly = session === 'sprint' || session === 'sprintq';
    // Sprint qualifying times come from each sprint weekend's captured session, loaded when the pill is chosen.
    const sq = session === 'sprintq' ? sprintQualifying.get(data.year) : null;
    if (session === 'sprintq' && !sq) {
      loadSprintQualifying(data).then(() => {
        if (active && state.tab === 'results' && state.year === data.year && state.resultsSession === 'sprintq' &&
          pageView('results', RESULT_VIEWS) === 'races' && sprintQualifying.has(data.year)) paint(() => renderResults(data));
      });
    }
    const rows = data.winners.map(w => [w, data.rounds.find(x => x.round === w.round)])
      .filter(([, r]) => r && (sprintOnly ? r.sprint?.length : session === 'race' ? r.race?.length : r.qualifying?.length));
    const heads = session === 'race'
      ? ['Winner', 'Second', 'Third', 'Fastest lap', ['Margin', 'num']]   // sprint results are on the Sprint pill, not repeated here
      : session === 'sprint' ? ['Winner', 'Second', 'Third', 'Fastest lap', ['Margin', 'num']]
      : session === 'sprintq' ? ['Sprint pole', 'Second', 'Third', ['Pole lap', 'num'], ['Gap to P2', 'num']]
      : ['Pole', 'Second', 'Third', ['Pole lap', 'num'], ['Gap to P2', 'num'], ['Q3 cut', 'num']];
    const table = el('table', 'season-table season-gp-table');
    table.setAttribute('aria-label', sessionName + ' results');
    const head = el('tr'); head.append(el('th', 'num', 'Round'), el('th', null, 'Grand Prix'));
    for (const h of heads) { const [label, cls] = Array.isArray(h) ? h : [h, null]; head.append(el('th', cls, label)); }
    head.querySelectorAll('th').forEach(th => { th.scope = 'col'; });
    const thead = el('thead'); thead.append(head); table.append(thead);
    const tbody = el('tbody');
    const cell = id => { const td = el('td'); if (id) td.append(who(data, id, {code: true, team: false})); else td.textContent = '—'; return td; };
    for (const [w, r] of rows) {
      // The row opens on a click anywhere; keyboard and screen readers use the Grand Prix name, a real disclosure button.
      const tr = el('tr', 'season-row-expand');
      const gp = el('td'), gpName = el('button', 'season-gp season-row-toggle');
      const detailId = 'season-result-' + r.round;
      gpName.type = 'button';
      gpName.dataset.round = r.round;
      gpName.setAttribute('aria-expanded', String(state.expanded === r.round));
      if (state.expanded === r.round) gpName.setAttribute('aria-controls', detailId);
      const f = flag(r); if (f) gpName.append(f); gpName.append(el('span', null, r.name)); gp.append(gpName);
      tr.append(el('td', 'num', String(r.round)), gp);
      if (session === 'sprint') {
        const at = p => r.sprint.find(x => x.position === p)?.driver, second = r.sprint.find(x => x.position === 2);
        tr.append(cell(at(1)), cell(at(2)), cell(at(3)), cell(r.sprint.find(x => x.fastest_lap_rank === 1)?.driver),
          el('td', 'num', /^\+/.test(second?.gap || '') ? `${second.gap.replace(/^\+/, '')} s` : '—'));
      } else if (session === 'sprintq') {
        const order = sq?.get(r.round) || [], at = p => order.find(x => x.position === p);
        const byCode = code => Object.keys(data.drivers).find(id => data.drivers[id].code === code);
        const pole = at(1), second = at(2);
        tr.append(cell(pole && byCode(pole.code)), cell(second && byCode(second.code)), cell(at(3) && byCode(at(3).code)),
          el('td', 'num', pole?.best ? lapTime(pole.best) : sq ? '—' : '…'),
          el('td', 'num', pole?.best && second?.best ? `+${(second.best - pole.best).toFixed(3)} s` : sq ? '—' : '…'));
      } else if (session === 'race') {
        const at = p => r.race.find(x => x.position === p)?.driver;
        tr.append(cell(w.race_winner), cell(at(2)), cell(at(3)), cell(r.race.find(x => x.fastest_lap_rank === 1)?.driver),
          el('td', 'num', w.margin != null ? `${w.margin.toFixed(3)} s` : '—'));
      } else {
        const at = p => r.qualifying.find(x => x.position === p);
        const pole = at(1), second = at(2);
        const poleLap = Number.isFinite(pole?.q3) ? pole.q3 : null;
        const gap2 = Number.isFinite(second?.q3) && poleLap != null ? second.q3 - poleLap : null;
        // The cut into Q3: the slowest Q2 time that still reached Q3.
        const cut = r.qualifying.filter(x => x.reached === 3 && Number.isFinite(x.q2)).reduce((m, x) => Math.max(m, x.q2), -Infinity);
        tr.append(cell(pole?.driver), cell(second?.driver), cell(at(3)?.driver), el('td', 'num', poleLap != null ? lapTime(poleLap) : '—'),
          el('td', 'num', gap2 != null ? `+${gap2.toFixed(3)} s` : '—'), el('td', 'num', Number.isFinite(cut) ? lapTime(cut) : '—'));
      }
      const toggle = () => {
        const offset = table.parentElement.scrollLeft;
        state.expanded = state.expanded === r.round ? null : r.round;
        window.ApexUrl?.write('season', urlParams(), {replace: true});
        paint(() => renderResults(data));
        const replacement = body.querySelector('.season-gp-table .season-row-toggle[data-round="' + r.round + '"]');
        const viewport = replacement?.closest('.season-table-wrap');
        if (viewport) viewport.scrollLeft = offset;
        replacement?.focus({preventScroll: true});
      };
      tr.addEventListener('click', event => {
        const action = event.target.closest('button, a, input, select, summary');
        if ((action && action !== gpName) || (!action && window.getSelection()?.isCollapsed === false)) return;
        toggle();
      });
      tbody.append(tr);
      if (state.expanded === r.round) {
        const detail = el('tr', 'season-detail'); detail.id = detailId;
        const td = el('td'); td.colSpan = heads.length + 2;
        const content = el('div', 'season-detail-body');
        const actions = el('div', 'season-detail-actions');
        const circuit = trackLink(data.year, r.name, 'season-link', 'Circuit guide');
        circuit.setAttribute('aria-label', 'Circuit guide for ' + r.name);
        const close = el('button', 'season-link season-row-toggle', 'Close results');
        close.type = 'button';
        close.addEventListener('click', toggle);
        actions.append(circuit, close); content.append(actions);
        collapseOpenRow = toggle;
        if (session === 'sprint') content.append(classification(data, {...r, race: r.sprint}));
        else if (session === 'sprintq') {
          const order = sq?.get(r.round);
          const message = sq ? 'Sprint qualifying results are unavailable for this round.' : 'Loading sprint qualifying results…';
          const summary = order?.length ? sprintQualifyingClassification(data, order) : empty(message);
          if (!sq) summary.setAttribute('role', 'status');
          content.append(summary);
        }
        else content.append(session === 'qualifying' ? qualifyingClassification(data, r) : classification(data, r));
        if (session === 'race') content.append(raceReport(data, r));
        td.append(content); detail.append(td); tbody.append(detail);
      }
    }
    table.append(tbody);
    const pills = el('div', 'season-segment season-zone-toggle'); pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', 'Session');
    const sessions = [['race', 'Race'], ['qualifying', 'Qualifying']];
    if (data.rounds.some(r => r.sprint?.length)) sessions.push(['sprint', 'Sprint'], ['sprintq', 'Sprint qualifying']);
    for (const [id, label] of sessions) {
      const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(session === id));
      b.addEventListener('click', () => { if (session === id) return; state.resultsSession = id; state.expanded = null; window.ApexUrl?.write('season', urlParams(), {replace: true}); paint(() => renderResults(data)); });
      pills.append(b);
    }
    const note = {race: 'Select a race for its classification and race report.', sprint: 'Select a sprint for its classification.',
      sprintq: 'Select a sprint weekend for the full sprint qualifying order and each driver’s best lap.',
      qualifying: 'Select a round for the full qualifying result, Q1 to Q3. Q3 cut: the slowest Q2 lap that still reached Q3.'}[session];
    return card('Grand Prix results', pills, el('p', 'season-footnote', note),
      rows.length ? wrap(table) : empty('No ' + sessionName.toLowerCase() + ' results published for ' + data.year + ' yet.'));
  }
  const lapTime = t => kit.lapClock(t);
  // Sprint qualifying: each sprint weekend's captured session, its classification and every driver's best timed lap.
  const sprintQualifying = new Map();
  function loadSprintQualifying(data) {
    const year = data.year, request = window.apexDataRequest;
    if (sprintQualifying.get(year) || typeof request !== 'function') return Promise.resolve();
    return Promise.all([seasonEvents(year), loadSeasonPace(year)]).then(([events, summary]) => Promise.all(data.rounds.filter(r => r.sprint?.length).map(async r => {
      const event = events.find(e => e.round === r.round);
      if (!event) return [r.round, []];
      // The season summary carries finished rounds (scripts/build-season-pace.mjs); only newer ones load the whole session.
      const saved = summary?.sprintQualifying?.[r.round];
      if (saved?.length) return [r.round, saved];
      const session = await request('/api/session?' + new URLSearchParams({year, gp: event.name, session: 'Sprint Qualifying', round: r.round})).catch(() => null);
      // Best lap in each part (SQ1, SQ2, SQ3 come through as Q1-Q3 phases) and overall.
      return [r.round, ApexLapRules.partBests(session)];
    }))).then(entries => { sprintQualifying.set(year, new Map(entries)); });
  }
  function sprintQualifyingClassification(data, rows) {
    const t = el('table', 'season-table season-mini');
    // As the Grand Prix qualifying table: every part each driver ran, and the gap to pole in the last part they reached.
    const parts = rows.some(x => x.q1 || x.q2 || x.q3);
    const head = el('tr'); head.append(el('th', 'num', 'Pos'), el('th', null, 'Driver'));
    if (parts) head.append(el('th', 'num', 'SQ1'), el('th', 'num', 'SQ2'), el('th', 'num', 'SQ3')); else head.append(el('th', 'num', 'Best lap'));
    head.append(el('th', 'num', 'Gap'));
    const thead = el('thead'); thead.append(head); t.append(thead);
    const tb = el('tbody'), pole = rows[0];
    for (const x of rows) {
      const id = Object.keys(data.drivers).find(k => data.drivers[k].code === x.code), tr = el('tr'), name = el('td');
      name.append(id ? who(data, id) : el('strong', null, x.code));
      const part = x.q3 ? 'q3' : x.q2 ? 'q2' : x.q1 ? 'q1' : 'best', mine = x[part], ref = pole?.[part];
      tr.append(el('td', 'num', String(x.position)), name);
      if (parts) tr.append(...['q1', 'q2', 'q3'].map(k => el('td', 'num', x[k] ? lapTime(x[k]) : '')));
      else tr.append(el('td', 'num', x.best ? lapTime(x.best) : '—'));
      tr.append(el('td', 'num season-muted', x.position === 1 ? 'pole' : mine && ref ? `+${(mine - ref).toFixed(3)}` : ''));
      tb.append(tr);
    }
    t.append(tb);
    return rows.length ? wrap(t) : el('p', 'season-muted', 'No sprint qualifying data for this weekend yet.');
  }

  // Full qualifying result: each driver's time in every part they ran, and the gap to pole in the last part they reached.
  function qualifyingClassification(data, r) {
    const t = el('table', 'season-table season-mini');
    t.innerHTML = '<thead><tr><th scope="col" class="num">Pos</th><th scope="col">Driver</th><th scope="col" class="num">Q1</th><th scope="col" class="num">Q2</th><th scope="col" class="num">Q3</th><th scope="col" class="num">Gap</th></tr></thead>';
    const tb = el('tbody');
    const pole = r.qualifying.find(x => x.position === 1);
    for (const q of [...r.qualifying].sort((a, b) => a.position - b.position)) {
      const tr = el('tr'), d = el('td'); d.append(who(data, q.driver));
      const part = Number.isFinite(q.q3) ? 'q3' : Number.isFinite(q.q2) ? 'q2' : 'q1';
      const gap = q.position !== 1 && Number.isFinite(q[part]) && Number.isFinite(pole?.[part]) ? `+${(q[part] - pole[part]).toFixed(3)}` : '';
      tr.append(el('td', 'num', String(q.position)), d, ...['q1', 'q2', 'q3'].map(k => el('td', 'num', Number.isFinite(q[k]) ? lapTime(q[k]) : '')), el('td', 'num season-muted', gap));
      tb.append(tr);
    }
    t.append(tb);
    return wrap(t);
  }
  // ----- race report: what happened, stints and pit stops (Results, an opened race row) -----
  // From the race's own lap data (/api/session, the Race laps the session view reads) and its pit stops
  // (/api/performance/pits, DHL stationary times), both published per race; loaded only when a row is opened.
  const eventsCache = {};
  const seasonEvents = year => {
    const request = window.apexDataRequest;
    if (typeof request !== 'function') return Promise.resolve([]);
    eventsCache[year] ||= request(`/api/events?year=${year}`).then(e => (Array.isArray(e) ? e : [])).catch(() => []);
    return eventsCache[year];
  };
  const reportCache = {};
  const TYRE = kit.TYRE_COLOURS;
  function loadReport(year, round) {
    const key = `${year}:${round}`;
    if (reportCache[key]) return reportCache[key];
    reportCache[key] = (async () => {
      const request = window.apexDataRequest, event = (await seasonEvents(year)).find(e => e.round === round);
      if (!event || typeof request !== 'function') return null;
      const [session, pits] = await Promise.all([
        request('/api/session?' + new URLSearchParams({year, gp: event.name, session: 'Race', round})).catch(() => null),
        request('/api/performance/pits?' + new URLSearchParams({year, gp: event.name, source: Number(year) >= 2027 ? 'openf1' : 'dhl-fallback-v2'}) + '&schema=3').catch(() => null)]);
      return session?.drivers?.length ? {session, pits} : null;
    })();
    reportCache[key].then(v => { if (!v) delete reportCache[key]; }, () => { delete reportCache[key]; });
    return reportCache[key];
  }
  function raceReport(data, r) {
    const box = el('div', 'season-report'); box.append(el('p', 'season-muted season-report-loading', 'Loading the race report…'));
    const byCode = {};
    for (const [id, d] of Object.entries(data.drivers)) if (d.code) byCode[d.code] = id;
    loadReport(state.year, r.round).then(report => {
      if (!report) { box.replaceChildren(el('p', 'season-muted', 'No lap data for this race yet.')); return; }
      const drivers = report.session.drivers.filter(d => d.laps?.length);
      // Stints: consecutive laps on one stint number, with their compound and length.
      // Stints: consecutive laps on one stint number. Its compound is the one its laps report (a lap the feed left blank takes
      // the stint's known compound); a set whose first lap is already past age 1 was used before (qualifying or an earlier run).
      const known = c => (c && c !== 'UNKNOWN' && c !== 'NONE' ? c : null);
      const stintsOf = d => {
        const out = [];
        for (const lap of d.laps) {
          const last = out.at(-1), c = known(String(lap.compound || '').toUpperCase());
          if (last && last.stint === lap.stint) { last.laps++; if (c) last.seen[c] = (last.seen[c] || 0) + 1; }
          else out.push({stint: lap.stint, laps: 1, from: lap.lap, age: lap.tyre_life, seen: c ? {[c]: 1} : {}});
        }
        for (const st of out) {
          st.compound = Object.entries(st.seen).sort((x, y) => y[1] - x[1])[0]?.[0] || '';
          st.used = Number.isFinite(st.age) && st.age > 1;
        }
        return out;
      };
      // Laps led: whoever starts the next lap first led the lap before it (the race end for the final lap).
      const starts = {};
      for (const d of drivers) for (const lap of d.laps) if (lap.date_start) (starts[lap.lap] ||= []).push([d.code, Date.parse(lap.date_start)]);
      const led = {};
      const maxLap = Math.max(...drivers.map(d => d.laps.at(-1).lap));
      for (let n = 1; n <= maxLap; n++) {
        const next = starts[n + 1];
        const leader = next?.length ? next.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : (n === maxLap ? r.race.find(x => x.position === 1) && data.drivers[r.race.find(x => x.position === 1).driver]?.code : null);
        if (leader) led[leader] = (led[leader] || 0) + 1;
      }
      // Neutralisations along the leader's laps: separate SC / VSC periods and red flags.
      const leaderCode = data.drivers[r.race.find(x => x.position === 1)?.driver]?.code;
      const leaderLaps = (drivers.find(d => d.code === leaderCode) || drivers[0]).laps;
      const periods = kind => leaderLaps.reduce((n, lap, i) => n + (lap.neutralised === kind && leaderLaps[i - 1]?.neutralised !== kind ? 1 : 0), 0);
      const sc = periods('SC'), vsc = periods('VSC'), red = periods('RED');
      const visits = (report.pits?.visits || []).filter(v => v.visit_type === 'service');
      const best = (list, key) => list.reduce((a, b) => (a == null || b[key] < a[key] ? b : a), null);
      const fastestLap = best(drivers.flatMap(d => d.laps.filter(ApexLapRules.timed).map(l => ({code: d.code, time: l.time, lap: l.lap}))), 'time');
      const longest = best(drivers.flatMap(d => stintsOf(d).map(s => ({code: d.code, laps: -s.laps, compound: s.compound}))), 'laps');
      const fastestStop = best(visits.filter(v => Number.isFinite(v.stop_duration)), 'stop_duration');
      const mover = best(r.race.filter(x => x.position && x.grid).map(x => ({id: x.driver, gain: -(x.grid - x.position)})), 'gain');
      const pole = r.qualifying.find(q => q.position === 1);
      const leadLeader = Object.entries(led).sort((a, b) => b[1] - a[1])[0];
      const retired = r.race.filter(x => !x.position && x.status !== 'Did not start').length;
      // What happened: one flat strip of facts (the Insight readout pattern), each a label, a driver and a number.
      const facts = el('div', 'season-report-facts');
      const fact = (label, id, value, note) => {
        const f = el('div'); f.append(el('span', 'season-muted', label));
        const line = el('b'); if (id && data.drivers[id]) line.append(who(data, id, {code: true, team: false})); else if (id) line.append(el('strong', null, id));
        if (value != null) line.append(el('span', null, value));
        f.append(line); if (note) f.append(el('small', 'season-muted', note)); facts.append(f);
      };
      if (pole) fact('Pole', pole.driver, Number.isFinite(pole.q3) ? lapTime(pole.q3) : null);
      if (fastestLap) fact('Fastest lap', byCode[fastestLap.code] || fastestLap.code, lapTime(fastestLap.time), `lap ${fastestLap.lap}`);
      if (leadLeader) fact('Most laps led', byCode[leadLeader[0]] || leadLeader[0], `${leadLeader[1]} laps`);
      if (longest) fact('Longest stint', byCode[longest.code] || longest.code, `${-longest.laps} laps`, longest.compound ? longest.compound.toLowerCase() : null);
      if (mover && mover.gain < 0) fact('Biggest mover', mover.id, `+${-mover.gain}`, 'places, grid to flag');
      if (fastestStop) fact('Fastest stop', byCode[fastestStop.driver] || fastestStop.driver, `${fastestStop.stop_duration.toFixed(2)} s`, 'stationary');
      const neutral = el('div'); neutral.append(el('span', 'season-muted', 'Interruptions'));
      neutral.append(el('b', null, sc + vsc + red ? [sc && `${sc} SC`, vsc && `${vsc} VSC`, red && `${red} red flag${red > 1 ? 's' : ''}`].filter(Boolean).join(' · ') : 'none'));
      neutral.append(el('small', 'season-muted', `${retired} retirement${retired === 1 ? '' : 's'}`)); facts.append(neutral);
      // Stints and pit stops, in finishing order: the tyre bar runs the race distance, one segment per stint.
      const order = r.race.map(x => data.drivers[x.driver]?.code).filter(Boolean);
      const rows = drivers.slice().sort((a, b) => (order.indexOf(a.code) + 1 || 99) - (order.indexOf(b.code) + 1 || 99));
      const t = el('table', 'season-table season-mini season-stints');
      const head = el('tr');
      head.append(el('th', 'num', 'Pos'), el('th', null, 'Driver'), el('th', 'num', 'Stops'), el('th', null, 'Tyres · laps per stint'), el('th', null, 'Stops, stationary'));
      const thead = el('thead'); thead.append(head); t.append(thead);
      const tb = el('tbody');
      for (const d of rows) {
        const res = r.race.find(x => data.drivers[x.driver]?.code === d.code), stints = stintsOf(d), mine = visits.filter(v => v.driver === d.code);
        const tr = el('tr'), bar = el('div', 'season-stint-bar');
        for (const s of stints) {
          const seg = el('span', `${s.used ? 'is-used' : 'is-new'}${s.compound ? '' : ' is-unknown'}`, s.laps >= 4 ? String(s.laps) : '');
          seg.style.flexGrow = String(s.laps); if (s.compound) seg.style.setProperty('--tyre', TYRE[s.compound] || 'var(--ui-tertiary)');
          seg.title = `${s.compound ? s.compound.charAt(0) + s.compound.slice(1).toLowerCase() : 'Compound not in the timing feed'} · ${s.used ? `used set (${s.age - 1} laps old at the start)` : 'new set'} · ${s.laps} laps from lap ${s.from}`;
          bar.append(seg);
        }
        bar.style.setProperty('--race', String(maxLap)); bar.style.width = `${(d.laps.at(-1).lap / maxLap * 100).toFixed(1)}%`;
        const name = el('td'); name.append(res ? who(data, res.driver, {code: true, team: false}) : el('strong', null, d.code));
        const stops = el('td', 'season-stop-times', mine.length ? mine.map(v => (Number.isFinite(v.stop_duration) ? `${v.stop_duration.toFixed(1)} s` : '—')).join(' · ') : '—');
        if (mine.length) stops.title = mine.map(v => `Lap ${v.lap}: ${Number.isFinite(v.lane_duration) ? v.lane_duration.toFixed(1) + ' s in the pit lane' : ''}${Number.isFinite(v.stop_duration) ? ', ' + v.stop_duration.toFixed(2) + ' s stationary' : ''}`).join('\n');
        const barCell = el('td'); barCell.append(bar);
        tr.append(el('td', 'num season-muted', res?.position ? String(res.position) : (res?.status === 'Did not start' ? 'DNS' : 'DNF')), name, el('td', 'num', String(mine.length || Math.max(0, stints.length - 1))), barCell, stops);
        tb.append(tr);
      }
      t.append(tb);
      const tyres = el('div', 'season-legend season-tyre-key');
      const all = rows.flatMap(stintsOf);
      for (const [k, c] of Object.entries(TYRE)) { if (!all.some(s => s.compound === k)) continue; const s = el('span', null, k.charAt(0) + k.slice(1).toLowerCase()); s.dataset.tone = 'custom'; s.style.setProperty('--tone', c); tyres.append(s); }
      const sw = (cls, label) => { const s = el('span', `season-tyre-swatch ${cls}`, label); tyres.append(s); };
      sw('is-new', 'New set'); sw('is-used', 'Used set');
      if (all.some(s => !s.compound)) sw('is-unknown', 'Compound not in the timing feed');
      const analysis = el('nav', 'season-toolbar');
      analysis.setAttribute('aria-label', `Investigate ${r.name}`);
      for (const [label, view, params] of [
        ['Inspect race laps', 'session', {round: r.round, session: 'Race'}],
        ['Compare race pace', 'cars', {scope: 'tracks', races: r.round, run: '1'}]
      ]) {
        const link = el('a', 'season-link', label);
        link.href = window.ApexUrl.href(view, {year: data.year, ...params});
        analysis.append(link);
      }
      box.replaceChildren(el('h4', 'season-report-title', 'What happened'), facts, analysis, el('h4', 'season-report-title', 'Stints and pit stops'), wrap(t), tyres,
        el('p', 'season-footnote', 'From the race’s lap data and pit timing. Laps led: whoever starts the next lap first. Interruptions count separate safety car, virtual safety car and red-flag periods. Stop times are stationary (DHL); hover for the time in the pit lane. A tyre change during a red flag starts a stint without a stop.'));
    });
    return box;
  }

  function classification(data, r) {
    const t = el('table', 'season-table season-mini');
    t.innerHTML = '<thead><tr><th scope="col" class="num">Pos</th><th scope="col">Driver</th><th scope="col" class="num">Grid</th><th scope="col" class="num">+/-</th><th scope="col" class="num">Time / status</th><th scope="col" class="num">Pts</th></tr></thead>';
    const tb = el('tbody');
    for (const row of r.race) {
      const tr = el('tr'); const change = row.position && row.grid ? row.grid - row.position : null;
      const time = row.position === 1 && row.time_ms ? msTime(row.time_ms) : row.gap || row.status;
      const delta = el('td', `num ${change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}`, change == null ? '—' : change > 0 ? `+${change}` : String(change));
      const d = el('td'); d.append(who(data, row.driver));
      const name = d.querySelector('strong');
      if (name) name.title = name.textContent;
      tr.append(el('td', 'num', row.position_text), d, el('td', 'num', row.grid ? String(row.grid) : 'Pit'), delta, el('td', 'num', time || ''), el('td', 'num', row.points ? String(row.points) : ''));
      tb.append(tr);
    }
    t.append(tb);
    return wrap(t);
  }
  const msTime = ms => { const s = ms / 1000, h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = (s % 60).toFixed(3).padStart(6, '0'); return `${h}:${String(m).padStart(2, '0')}:${r}`; };

  // ----- standings -----
  const standingsRoundByYear = new Map();
  const standingsEntrant = new Map();
  function renderStandings(data) {
    const drivers = state.standings === 'drivers', evo = data.standings[drivers ? 'drivers' : 'teams'];
    const toggle = el('div', 'season-segment');
    for (const [id, label] of [['drivers', 'Drivers'], ['teams', 'Constructors']]) {
      const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(state.standings === id));
      b.addEventListener('click', () => { state.standings = id; window.ApexUrl?.write('season', urlParams(), {replace: true}); paint(() => renderStandings(data)); });
      toggle.append(b);
    }
    if (!evo.length) return [toggle, empty('No races yet this season.')];
    const selectedIndex = evo.findIndex(entry => entry.round === standingsRoundByYear.get(data.year));
    const index = selectedIndex < 0 ? evo.length - 1 : selectedIndex;
    const through = evo[index].round;
    const rounds = data.rounds.filter(r => r.round <= through);
    const last = evo[index].table, previous = evo[index - 1]?.table;
    const choose = el('select'); choose.setAttribute('aria-label', 'Standings after Grand Prix');
    for (const entry of [...evo].reverse()) {
      const name = data.rounds.find(r => r.round === entry.round)?.name || code(entry.round);
      choose.append(new Option(`After ${name}`, String(entry.round)));
    }
    choose.value = String(through);
    choose.addEventListener('change', () => {
      standingsRoundByYear.set(data.year, Number(choose.value)); window.ApexUrl?.write('season', urlParams(), {replace: true}); paint(() => renderStandings(data));
    });
    const shell = el('div', 'select-shell season-select'); shell.append(choose);
    const controls = el('div', 'season-toolbar'); controls.append(toggle, shell);
    const colour = id => teamColour(drivers ? data.drivers[id]?.team : id);
    const label = id => drivers ? driverName(data, id) : teamName(data, id);
    const table = el('table', 'season-table season-standings');
    table.innerHTML = `<thead><tr><th scope="col" class="num">Pos</th><th scope="col"></th><th scope="col">${drivers ? 'Driver' : 'Constructor'}</th><th scope="col" class="num">Wins</th><th scope="col" class="num" title="Points from the last five rounds, sprints included">Last 5</th>${drivers ? '' : '<th scope="col">Split</th>'}<th scope="col" class="num season-points">Points</th><th scope="col" class="num">Gap</th></tr></thead>`;
    const tb = el('tbody');
    const leaderPoints = last[0].points;
    // Form: points over the last five completed rounds. Constructors: each driver's share of the team's points.
    const recent = rounds.filter(r => r.race.length).slice(-5);
    const form = id => recent.reduce((sum, r) => sum + roundPoints(r, drivers ? 'driver' : 'team', id), 0);
    const split = team => {
      const by = {};
      for (const r of rounds) for (const x of [...r.race, ...r.sprint]) if (x.team === team && x.points) by[x.driver] = (by[x.driver] || 0) + x.points;
      return Object.entries(by).sort((a, b) => b[1] - a[1]);
    };
    for (const e of last) {
      const before = previous?.find(x => x.id === e.id)?.position, change = before ? before - e.position : 0;
      const tr = el('tr'); tr.dataset.id = e.id;
      const name = el('td'); name.append(drivers ? who(data, e.id) : teamTag(data, e.id));
      tr.append(el('td', 'num season-pos', String(e.position)), el('td', `season-move ${change > 0 ? 'is-up' : change < 0 ? 'is-down' : ''}`, change > 0 ? `▲${change}` : change < 0 ? `▼${-change}` : ''),
        name, el('td', 'num', String(e.wins)), el('td', 'num season-muted', String(Math.round(form(e.id) * 10) / 10)));
      if (!drivers) {
        const parts = split(e.id), total = parts.reduce((a, [, v]) => a + v, 0), cell = el('td', 'season-split');
        const bar = el('span', 'season-split-bar');
        parts.forEach(([d, v], i) => { const seg = el('i'); seg.style.width = `${total ? v / total * 100 : 0}%`; seg.style.background = colour(e.id); seg.style.opacity = String(i ? .45 : 1); seg.title = `${driverName(data, d)}: ${v} points`; bar.append(seg); });
        cell.append(bar); cell.title = parts.map(([d, v]) => `${driverCode(data, d)} ${v}`).join(' · ');
        tr.append(cell);
      }
      const pointsCell = el('td', 'num season-strong season-points', String(e.points));
      if (leaderPoints > 0) pointsCell.append(pointsGauge(e.points, leaderPoints, colour(e.id)));
      tr.append(pointsCell, el('td', 'num season-muted', e.position === 1 ? 'Leader' : `−${(leaderPoints - e.points).toFixed(0)}`));
      tb.append(tr);
    }
    table.append(tb);
    const history = evo.slice(0, index + 1);
    const ids = last.map(e => e.id);
    const entrantKey = `${data.year}:${state.standings}`;
    const entrant = el('select'); entrant.setAttribute('aria-label', 'Highlight in standings charts');
    entrant.append(new Option('All entrants', ''));
    for (const id of ids) entrant.append(new Option(label(id), id));
    entrant.value = ids.includes(standingsEntrant.get(entrantKey)) ? standingsEntrant.get(entrantKey) : '';
    entrant.addEventListener('change', () => standingsEntrant.set(entrantKey, entrant.value));
    const entrantShell = el('div', 'select-shell season-select'); entrantShell.append(entrant);
    controls.append(entrantShell);

    const points = lineChart(history.map(s => s.round), ids.map(id => ({id, colour: colour(id), label: label(id), short: drivers ? driverCode(data, id) : teamName(data, id),
      values: history.map(s => s.table.find(x => x.id === id)?.points ?? null)})), {title: 'Points after each round', format: value => `${value} pts`, endLabels: drivers ? 6 : 5, height: 310, width: 680});
    const ranks = bumpChart(history.map(s => s.round), ids.map(id => ({id, colour: colour(id), label: drivers ? driverCode(data, id) : teamName(data, id),
      values: history.map(s => s.table.find(x => x.id === id)?.position ?? null)})), {width: 680, row: 15});
    const layout = el('div', 'season-two season-standings-layout');
    const standingsColumn = el('div', 'season-stack'); standingsColumn.append(card('Championship standings', wrap(table)));
    if (index === evo.length - 1) { const fight = titleFight(data, drivers); if (fight) standingsColumn.append(fight); }
    layout.append(standingsColumn, el('div', 'season-stack'));
    layout.lastChild.append(card('Championship progression', points), card('Championship position', ranks));
    const pins=linkHover(layout, entrant);
    const swing=el('output','standings-swing');
    let chosenRound=through;
    const updateSwing=()=>{
      const n=history.findIndex(s=>s.round===chosenRound);
      const round=rounds.find(r=>r.round===chosenRound);
      if(n<0||!round)return;
      const pair=[...new Set([...pins,entrant.value,...ids].filter(Boolean))].slice(0,2);
      if(pair.length!==2)return;
      const scores=entries=>pair.map(id=>entries.filter(x=>x[drivers?'driver':'team']===id).reduce((sum,x)=>sum+x.points,0));
      const gap=pair=>pair[0]-pair[1];
      const race=gap(scores(round.race)), sprint=gap(scores(round.sprint));
      const standing=i=>pair.map(id=>i<0?0:history[i].table.find(row=>row.id===id)?.points);
      const before=standing(n-1), after=standing(n);
      const valid=[...before,...after].every(Number.isFinite);
      const change=valid?gap(after)-gap(before):race+sprint;
      const parts=['R'+chosenRound+' · '+pair.map(id=>drivers?driverCode(data,id):teamName(data,id)).join(' − '),
        'Race '+signed(race,1)];
      if(pins.size===2 && after.every(Number.isFinite)){
        parts[0]='R'+chosenRound+' · '+pair.map((id,i)=>(drivers?driverCode(data,id):teamName(data,id))+' '+after[i]).join(' / ')+' · Gap '+Math.abs(gap(after))+' pts';
      }
      if(round.sprint.length)parts.push('Sprint '+signed(sprint,1));
      if(valid&&Math.abs(change-race-sprint)>.001)parts.push('Other '+signed(change-race-sprint,1));
      parts.push((valid?'Swing ':'Scored ')+signed(change,1)+' pts');
      const key = parts.join('  ·  ');
      if (swing.getAttribute('aria-label') === key) return;
      swing.setAttribute('aria-label', key);
      swing.replaceChildren(el('strong', null, parts[0]), el('span', null, parts.slice(1,-1).join(' · ')), el('b', null, parts.at(-1)));
    };
    layout.lastChild.prepend(swing);
    updateSwing();
    for(const type of ['pointerover','pointerdown','focusin','click'])layout.addEventListener(type,e=>{
      const hit=e.target.closest?.('[data-synced-round]');
      if(hit)chosenRound=Number(hit.dataset.syncedRound);
      if(hit||type==='click')updateSwing();
    });
    layout.addEventListener('pinscleared',updateSwing);
    entrant.addEventListener('change',updateSwing);
    return [controls, layout];
  }
  // Who can still win: points scored (sprints included) against the most still available.
  function titleFight(data, drivers) {
    const key = drivers ? 'driver' : 'team';
    const points = {};
    for (const r of data.rounds) for (const row of [...r.race, ...r.sprint]) points[row[key]] = (points[row[key]] || 0) + row.points;
    const ranked = Object.entries(points).sort((x, y) => y[1] - x[1]);
    if (!ranked.length) return null;
    const racesLeft = data.rounds.filter(r => !r.race.length).length;
    const sprintsLeft = data.rounds.filter(r => !r.race.length && r.sprint_weekend && !r.sprint.length).length;
    const left = racesLeft * (drivers ? 25 : 43) + sprintsLeft * (drivers ? 8 : 15);
    const [leaderId, leaderPoints] = ranked[0];
    const table = data.standings[drivers ? 'drivers' : 'teams'].at(-1)?.table || [];
    const wins = id => table.find(e => e.id === id)?.wins || 0;
    // Level on points is settled on countback, first on wins: a rival who can only tie needs to be able to out-win the leader.
    const alive = ranked.filter(([id, p]) => p + left > leaderPoints || id === leaderId || (p + left === leaderPoints && wins(id) + racesLeft > wins(leaderId)));
    const name = id => (drivers ? driverName(data, id) : teamName(data, id));
    const lead = leaderPoints - (ranked[1]?.[1] || 0);
    const headline = !racesLeft ? `${name(leaderId)} won the ${drivers ? 'drivers\u2019' : 'constructors\u2019'} title.`
      : alive.length === 1 ? `${name(leaderId)} has the title won: a ${lead}-point lead with ${left} points left.`
      : `${alive.length} can still win it. ${left} points are left from ${racesLeft} Grand${racesLeft === 1 ? '' : 's'} Prix${sprintsLeft ? ` and ${sprintsLeft} sprint${sprintsLeft === 1 ? '' : 's'}` : ''}.`;
    const c = card(drivers ? 'Title fight' : 'Constructors\u2019 title fight');
    c.classList.add('season-title-fight');
    c.append(el('p', 'season-headline', headline));
    const shown = (alive.length > 1 ? alive : ranked.slice(0, 3)).slice(0, 6);
    const scale = Math.max(...shown.map(([, p]) => p + left), 1);
    const list = el('div', 'season-bars');
    for (const [id, p] of shown) {
      const row = el('div', 'season-bar-row'); row.append(drivers ? who(data, id, {team: false, family: true}) : teamTag(data, id));
      const bar = el('span', 'season-bar is-reach'); const colour = teamColour(drivers ? data.drivers[id]?.team : id);
      const now_ = el('i'); now_.style.width = `${p / scale * 100}%`; now_.style.background = colour;
      const reach = el('i', 'is-ghost'); reach.style.width = `${left / scale * 100}%`; reach.style.setProperty('--team', colour);
      const mark = el('b', 'season-bar-mark'); mark.style.left = `${leaderPoints / scale * 100}%`;
      bar.append(now_, reach, mark);
      row.append(bar, el('b', null, String(Math.round(p * 10) / 10)));
      list.append(row);
    }
    const legend = el('div', 'season-legend'); legend.append(el('span', null, 'Solid: points now'), el('span', null, 'Outline: the most still possible'), el('span', null, 'Line: the leader'));
    c.append(list, legend);
    return c;
  }
  // quali: each round's qualifying position instead (purple pole, light into Q3, grey out before Q3).
  // The command search (linear-workspace.js): the Season pages, and with a query this season's drivers, teams and circuits.
  let currentData = null;
  window.ApexSeasonCommands = query => {
    const pages = TABS.map(([id, label]) => ({label: label === 'Home' ? 'Home' : `${label}`, detail: id === 'home' ? 'Start page' : `Season ${state.year}`, action: () => show(id)}));
    // Before any Season page has opened, the first keystroke starts loading this season; the next shows its names.
    if (query && !currentData) load('season', state.year).then(d => { currentData ||= d; setCodes(d); }).catch(() => {});
    if (!query || !currentData) return pages;
    const data = currentData;
    const people = Object.keys(data.drivers).map(id => ({label: driverName(data, id), detail: `Driver · ${teamName(data, data.drivers[id]?.team)} · ${data.year}`, action: () => { delete state.views.drivers; show('drivers', {driver: id}); }}));
    const teams = Object.keys(data.teams).map(id => ({label: teamName(data, id), detail: data.year >= FIA_DOCUMENTS_FROM.upgrades ? `Team · development ${data.year}` : `Team · standings ${data.year}`,
      action: () => (data.year >= FIA_DOCUMENTS_FROM.upgrades ? (state.type = null, show('upgrades', {team: id})) : (state.standings = 'teams', show('standings')))}));
    const circuits = data.rounds.map(r => ({label: r.name, detail: `Circuit · ${[r.circuit, r.locality].filter(Boolean).join(', ')}`, action: () => openTrack(r.name)}));
    return [...pages, ...people, ...teams, ...circuits];
  };
  // Escape closes an opened Grand Prix on Results.
  let collapseOpenRow = null;
  // Going to a Grand Prix's full result (Results, By Grand Prix, that round open and in view) or to a circuit's page.
  function openResult(data, round, session = 'race') {
    delete state.views.results;
    show('results', {year: data.year, round, session});
  }
  const openTrack = name => { delete state.views.tracks; show('tracks', {track: name}); page.scrollIntoView?.({block: 'start'}); };
  function trackLink(year, name, classes, label) {
    const link = el('a', classes, label);
    link.href = window.ApexUrl.href('season', {year, tab: 'tracks', track: name});
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openTrack(name);
    });
    return link;
  }
  // A round's flag and code as a link to its full result (rounds still to run stay plain).
  function roundLink(data, r, session = 'race') {
    if (!(session === 'qualifying' ? r.qualifying?.length : session.startsWith('sprint') ? r.sprint?.length : r.race?.length)) return roundMark(r);
    const link = el('a', 'season-round-link');
    link.href = window.ApexUrl.href('season', {year: data.year, tab: 'results', round: r.round, session});
    link.title = r.name + ': full result';
    const mark = roundMark(r);
    link.setAttribute('aria-label', `${mark.textContent} · ${r.name} full result`);
    link.append(mark);
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); openResult(data, r.round, session);
    });
    return link;
  }
  // Sprint weekends in Results by round: each driver's sprint finish (kind 'sprint') or sprint qualifying place ('sprintq',
  // read with the sprint qualifying sessions). Columns are the sprint weekends only; the last two the mean and median.
  function sprintMatrix(data, table, kind) {
    const rounds = data.rounds.filter(r => r.sprint_weekend);
    const sq = sprintQualifying.get(data.year);
    const t = el('table', 'season-table season-matrix season-grid');
    const head = el('tr'); head.append(el('th', null, 'Driver'));
    for (const r of rounds) { const th = el('th', 'num'); th.append(roundLink(data, r, kind)); head.append(th); }
    head.append(pin(el('th', 'num', 'Mean'), 0, 2), pin(el('th', 'num', 'Median'), 1, 2));
    const thead = el('thead'); thead.append(head); t.append(thead);
    const tb = el('tbody');
    const codeOf = id => data.drivers[id]?.code;
    for (const e of table) {
      const tr = el('tr'); tr.dataset.id = e.id;
      const name = el('th'); name.append(who(data, e.id, {code: true, team: false})); tr.append(name);
      const places = [];
      for (const r of rounds) {
        if (!r.sprint?.length) { tr.append(upcomingCell(r)); continue; }
        const td = el('td', 'num');
        if (kind === 'sprint') {
          const x = r.sprint?.find(y => y.driver === e.id);
          if (x) {
            td.dataset.tone = !x.position ? 'out' : x.position === 1 ? 'win' : x.position <= 3 ? 'podium' : x.points > 0 ? 'points' : 'none';
            td.append(el('span', null, x.position ? String(x.position) : x.position_text === 'R' ? 'DNF' : x.position_text));
            td.title = `${r.name} sprint: ${x.position ? 'P' + x.position : x.status}${x.points ? ` · ${x.points} pts` : ''}`;
            if (x.position) places.push(x.position);
          }
        } else {
          const x = sq?.get(r.round)?.find(y => y.code === codeOf(e.id));
          if (x) {
            td.dataset.tone = x.position === 1 ? 'win' : x.position <= 10 ? 'points' : 'none';
            td.append(el('span', null, String(x.position)));
            td.title = `${r.name}: sprint qualifying P${x.position}`;
            places.push(x.position);
          }
        }
        tr.append(td);
      }
      const mid = median(places);
      tr.append(pin(el('td', 'num season-strong', places.length ? (places.reduce((a, b) => a + b, 0) / places.length).toFixed(1) : '—'), 0, 2),
        pin(el('td', 'num season-strong', mid == null ? '—' : (Number.isInteger(mid) ? String(mid) : mid.toFixed(1))), 1, 2));
      tb.append(tr);
    }
    t.append(tb);
    return wrap(t);
  }
  // A grid's season column(s), pinned at the right edge: i of n, the first carrying the edge line.
  function pin(cell, i = 0, n = 1) { cell.classList.add('season-sum'); if (i === 0) cell.classList.add('is-edge'); cell.style.right = `${(n - 1 - i) * 52}px`; return cell; }
  function resultsMatrix(data, drivers, table, points = !drivers, quali = false) {
    const key = drivers ? 'driver' : 'team';
    const rounds = data.rounds;
    const t = el('table', 'season-table season-matrix season-grid');
    const head = el('tr'); head.append(el('th', null, drivers ? 'Driver' : 'Constructor'));
    // A round that has run opens its full result: the By Grand Prix view with that Grand Prix open.
    for (const r of rounds) { const th = el('th', 'num'); th.append(roundLink(data, r, quali ? 'qualifying' : 'race')); head.append(th); }
    // The season columns (points, or mean and median) are pinned at the right edge, so the total stays in view while the
    // rounds scroll sideways; the first of them carries the edge line.
    if (points) head.append(pin(el('th', 'num', 'Pts'), 0, 1)); else head.append(pin(el('th', 'num', 'Mean'), 0, 2), pin(el('th', 'num', 'Median'), 1, 2));
    const thead = el('thead'); thead.append(head); t.append(thead);
    const tb = el('tbody');
    const maxPoints = points ? Math.max(1, ...rounds.flatMap(r => table.map(e => roundPoints(r, key, e.id)))) : 1;
    for (const e of table) {
      const tr = el('tr'); tr.dataset.id = e.id;
      const name = el('th'); name.append(drivers ? who(data, e.id, {code: true, team: false}) : teamTag(data, e.id)); tr.append(name);
      for (const r of rounds) {
        if (quali ? !r.qualifying?.length : notRun(r)) { tr.append(upcomingCell(r)); continue; }
        const td = el('td', 'num');
        if (quali) {
          const q = r.qualifying.find(x => x.driver === e.id);
          if (q) {
            td.dataset.tone = !q.position ? 'out' : q.position === 1 ? 'win' : q.position <= 10 ? 'points' : 'none';
            td.append(el('span', null, q.position ? String(q.position) : '–'));
            td.title = `${r.name}: qualified ${q.position ? 'P' + q.position : 'without a time'}`;
          }
        } else if (!points) {
          const row = r.race.find(x => x.driver === e.id), sprint = r.sprint.find(x => x.driver === e.id);
          if (row) {
            td.dataset.tone = !row.position ? 'out' : row.position === 1 ? 'win' : row.position <= 3 ? 'podium' : row.points > 0 ? 'points' : 'none';
            td.append(el('span', null, row.position ? String(row.position) : row.position_text === 'R' ? 'DNF' : row.position_text));
            if (sprint?.points) td.append(el('sup', null, String(sprint.position)));
            td.title = `${r.name}: ${row.position ? 'P' + row.position : row.status}${row.grid ? ' from P' + row.grid : ''}${sprint ? ` · sprint P${sprint.position_text}` : ''}`;
          }
        } else {
          const pts = roundPoints(r, key, e.id), ran = !drivers || r.race.some(x => x.driver === e.id) || r.sprint.some(x => x.driver === e.id);
          td.textContent = pts ? String(pts) : ran ? '0' : '';
          if (!pts && ran) td.classList.add('is-zero');
          if (pts) { td.classList.add('is-heat'); td.style.setProperty('--heat', String(.12 + .7 * pts / maxPoints)); td.style.setProperty('--team', teamColour(drivers ? data.drivers[e.id]?.team : e.id)); }
          td.title = ran || pts ? `${r.name}: ${pts} point${pts === 1 ? '' : 's'}` : '';

        }
        if(!td.textContent.trim()){
          const entered=r.race.some(x=>drivers?x.driver===e.id:x.team===e.id);
          td.classList.add('result-empty');
          td.textContent=entered?'—':'NE';
          td.title=r.name+(entered?' · Not measured':' · No result entry');
          td.classList.add('season-muted');
        }
        tr.append(td);
      }
      if (points) tr.append(pin(el('td', 'num season-strong', String(e.points)), 0, 1));
      else {
        // Qualifying position, or Grand Prix finishing place (classified finishes), over the season: mean and median.
        const places = rounds.map(r => (quali ? r.qualifying : r.race).find(x => x.driver === e.id)?.position).filter(Number.isFinite);
        const mid = median(places);
        tr.append(pin(el('td', 'num season-strong', places.length ? (places.reduce((a, b) => a + b, 0) / places.length).toFixed(1) : '—'), 0, 2),
          pin(el('td', 'num season-strong', mid == null ? '—' : (Number.isInteger(mid) ? String(mid) : mid.toFixed(1))), 1, 2));
      }
      tb.append(tr);
    }
    t.append(tb);
    const frame=wrap(t);
    const statusKey=el('caption','season-muted','NE · no result entry   — · not measured   DNF · retired');
    t.prepend(statusKey);
    return frame;
  }

  // Hover or focus previews an entrant. Leaving the layout restores the explicit selection.
  // Clicking a table row pins that entrant, so several lines can be compared; clicking it again unpins it.
  function linkHover(scope, picker) {
    const entries = [...scope.querySelectorAll('[data-id]')];
    const pinned = new Set();
    let current;
    const idOf = target => target?.closest?.('[data-id]')?.dataset.id;
    const highlight = (preview = '') => {
      const ids = new Set(pinned);
      if (preview) ids.add(preview);
      if (!ids.size && picker.value) ids.add(picker.value);
      const key = [...ids].sort().join('|');
      if (key === current) return;
      current = key;
      scope.classList.toggle('has-entrant', ids.size > 0);
      for (const node of entries) {
        node.classList.toggle('is-entrant', ids.has(node.dataset.id));
        if (node.tagName === 'TR') { node.classList.toggle('is-pinned', pinned.has(node.dataset.id)); node.setAttribute('aria-selected', String(pinned.has(node.dataset.id))); }
      }
    };
    scope.addEventListener('click', event => {
      const row = event.target.closest?.('tr[data-id]');
      if (!row || event.target.closest('a, button, select, input')) return;
      const id = row.dataset.id;
      if (pinned.has(id)) pinned.delete(id); else pinned.add(id);
      current = null; highlight(id);
    });
    // Escape clears the pins, as it does on Car performance (the listener goes with the layout it belongs to).
    const clearPins = event => {
      if (!scope.isConnected) { document.removeEventListener('keydown', clearPins); return; }
      if (event.key !== 'Escape' || !pinned.size || event.defaultPrevented || event.target.closest?.('dialog, [popover], input, select, textarea')) return;
      pinned.clear(); current = null; highlight();
      scope.dispatchEvent(new Event('pinscleared'));
    };
    document.addEventListener('keydown', clearPins);
    scope.addEventListener('pointerover', event => highlight(idOf(event.target)));
    scope.addEventListener('pointerleave', () => highlight(scope.contains(document.activeElement) ? idOf(document.activeElement) : ''));
    scope.addEventListener('focusin', event => highlight(idOf(event.target)));
    scope.addEventListener('focusout', event => highlight(idOf(event.relatedTarget)));
    picker.addEventListener('change', () => highlight());
    highlight();
    return pinned;
  }

  // ---------- derived data ----------
  const notStarted = row => /did not start|withdr/i.test(row.status || '') || row.position_text === 'W';
  const bestLap = q => (q ? Math.min(...[q.q1, q.q2, q.q3].filter(Number.isFinite)) : Infinity);
  const roundPoints = (round, key, id) => [...round.race, ...round.sprint].filter(x => x[key] === id).reduce((sum, x) => sum + x.points, 0);
  const family = (data, id) => data.drivers[id]?.family || driverName(data, id);
  // Teammates' qualifying gap: the deepest session both set a time in, as a share of the second driver's lap.
  function qualiGap(round, a, b) {
    const qa = round.qualifying.find(x => x.driver === a), qb = round.qualifying.find(x => x.driver === b);
    if (!qa || !qb) return null;
    for (const k of ['q3', 'q2', 'q1']) {
      if (Number.isFinite(qa[k]) && Number.isFinite(qb[k])) return {session: k.toUpperCase(), seconds: qa[k] - qb[k], percent: (qa[k] - qb[k]) / qb[k] * 100};
    }
    return null;
  }
  const signed = (v, digits = 2, unit = '') => kit.signed(v, digits, unit);
  const median = kit.median;

  // ---------- race codes: three letters per Grand Prix, as F1's own graphics use ----------
  const RACE_CODES = [['australia', 'AUS'], ['chin', 'CHN'], ['japan', 'JPN'], ['bahrain', 'BHR'], ['saudi', 'KSA'], ['miami', 'MIA'],
    ['emilia', 'EMI'], ['monaco', 'MON'], ['canad', 'CAN'], ['barcelona', 'BAR'], ['spanish', 'ESP'], ['madrid', 'MAD'], ['austria', 'AUT'],
    ['styria', 'STY'], ['70th', '70A'], ['british', 'GBR'], ['hungar', 'HUN'], ['belgi', 'BEL'], ['dutch', 'NED'], ['italian', 'ITA'],
    ['tuscan', 'TUS'], ['russian', 'RUS'], ['azerbaijan', 'AZE'], ['singapore', 'SIN'], ['turkish', 'TUR'], ['portug', 'POR'], ['eifel', 'EIF'],
    ['united states', 'USA'], ['mexic', 'MEX'], ['paulo', 'BRA'], ['brazil', 'BRA'], ['las vegas', 'LVG'], ['qatar', 'QAT'], ['abu dhabi', 'ABU'],
    ['sakhir', 'SKH'], ['french', 'FRA'], ['german', 'GER'], ['malaysia', 'MAL']];
  let codes = {}, roundNames = {};
  const flags = {};   // round -> ISO country code, for the flag above each round label in charts
  function setCodes(data) {
    seasonHex = TEAM_HEX_BY_YEAR[data.year] || {};
    codes = {}; roundNames = {};
    const used = new Set();
    for (const r of data.rounds) {
      const name = String(r.name || '').toLowerCase();
      let c = (RACE_CODES.find(([k]) => name.includes(k)) || [])[1] || String(r.name || `R${r.round}`).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
      if (used.has(c)) c = c.slice(0, 2) + (r.round % 10);   // a second race in one country that year
      used.add(c); codes[r.round] = c; roundNames[r.round] = r.name;
      const cc = window.grandPrixCountryCode?.({name: r.name, country: r.country}); if (/^[A-Z]{2}$/.test(cc || '')) flags[r.round] = cc.toLowerCase();
    }
  }
  const code = n => codes[n] || `R${n}`;
  const roundTip = n => `${code(n)} · ${roundNames[n] || `Round ${n}`}`;

  // ---------- one hover card for every chart ----------
  // Marks carry data-tip ("title line\nother lines"); the card follows the pointer inside the season page.
  let tipCard = null;
  function hideChartTip() { if (tipCard) tipCard.hidden = true; }
  // Chart marks with a value card: one tab stop per plot, each mark named by its card. Sections that fill in after the page
  // (Head-to-head's pace) run this again on what they add.
  // Every value explanation uses the value card, not the browser's slow native tooltip: a data element's title moves to
  // data-tip (controls keep theirs). One tab stop per chart, table or bar group; arrows move within it.
  const TIP_GROUP = 'svg,.season-dist,table,.season-stint-bar,.season-report-facts,.season-strip,.season-h2h-weeks,.season-bars,.season-ranked';
  function markTips(root) {
    for (const node of root.querySelectorAll('[title]')) {
      if (node.closest('button, a, select, input, summary, label, .season-sort-button') || node.closest('svg') && node.tagName === 'title') continue;
      node.dataset.tip = node.title; node.removeAttribute('title');
    }
    for (const mark of root.querySelectorAll('[data-tip]')) {
      const plot = mark.closest(TIP_GROUP) || mark.parentElement;
      mark.setAttribute('tabindex', mark === plot.querySelector('[data-tip]') ? '0' : '-1');
      if (mark.closest('svg,.season-dist')) {   // a chart mark: an image named by its value card, the plot a group
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', mark.dataset.tip.replaceAll('\n', ', '));
        plot.setAttribute('role', 'group');
      } else mark.setAttribute('aria-description', mark.dataset.tip.replaceAll('\n', ', '));   // a cell keeps its own content
    }
  }
  function bindTips(scope) {
    if (scope.dataset.tips) return;
    scope.dataset.tips = '1';
    const showTip = (mark, x, y) => {
      if (!mark) { hideChartTip(); return; }
      if (!tipCard) {
        tipCard = el('div', 'season-tip'); tipCard.setAttribute('role', 'tooltip'); document.body.append(tipCard);
        tipCard.addEventListener('pointerleave', hideChartTip);
      }
      const [head, ...rest] = mark.dataset.tip.split('\n');
      // The first line heads the card; a "label  value" line (two spaces apart) is a row of two aligned columns.
      tipCard.replaceChildren(el('b', null, head), ...rest.filter(line => line.trim()).map(line => {
        const [k, ...v] = line.split(/\s{2,}/);
        if (!v.length) return el('span', null, line);
        const row = el('span', 'season-tip-row'); row.append(el('span', null, k), el('span', null, v.join('  '))); return row;
      }));
      tipCard.hidden = false;
      const w = tipCard.offsetWidth, h = tipCard.offsetHeight;
      // Right of the pointer, unless that would cover a chart's end labels (pointer in the right part of the chart).
      const chartBox = mark.closest?.('svg')?.getBoundingClientRect();
      const leftSide = chartBox && x > chartBox.left + chartBox.width * .6;
      tipCard.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, leftSide ? x - w - 14 : x + 14))}px`;
      // Above the pointer when it fits, otherwise below it: the card stays next to what it describes.
      const above = y - h - 12, below = y + 18;
      tipCard.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, above >= 8 ? above : below))}px`;
    };
    scope.addEventListener('pointermove', event => {
      let mark = event.target.closest?.('[data-tip]');
      const chart = !mark && event.target.closest?.('svg.season-chart');
      // Lines and markers can sit over a round's transparent hit region. The value must remain available there too.
      if (chart) mark = [...chart.querySelectorAll('[data-tip]')].find(node => {
        const box = node.getBoundingClientRect();
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      });
      showTip(mark, event.clientX, event.clientY);
    });
    scope.addEventListener('focusin', event => {
      const mark = event.target.closest?.('[data-tip]');
      if (!mark) { hideChartTip(); return; }
      const box = mark.getBoundingClientRect(); showTip(mark, box.left + box.width / 2, box.top);
    });
    scope.addEventListener('focusout', hideChartTip);
    scope.addEventListener('keydown', event => {
      const mark = event.target.closest?.('[data-tip]');
      if (mark) kit.stepMarks(event, [...(mark.closest(TIP_GROUP) || mark.parentElement).querySelectorAll('[data-tip]')], mark);
    });
    scope.addEventListener('pointerleave', event => { if (!tipCard?.contains(event.relatedTarget)) hideChartTip(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape') hideChartTip(); });
  }

  // ---------- SVG charts (numbers only go into markup; labels are escaped) ----------
  // Round labels along the bottom: every code when there is room for it, else every other one.
  // Every round is labelled; when the chart is drawn narrow (svg-scale.js measures the real spacing) every other label hides,
  // always keeping the last, and the one before it gives way so the two never touch.
  // Charts are drawn on a fixed canvas and stretched to their card. On a phone a 640–900 unit canvas shrank to a third of
  // its height (a 260 unit chart drew 90 px tall); there the canvas takes the card's own width, so the chart keeps its
  // height and its text, and crowded round labels thin out (svg-scale.js).
  const fitWidth = width => {
    const hub = document.getElementById('seasonHub'), room = (hub?.clientWidth || 0) - 26;
    return room > 0 && room < width && room < 640 ? Math.max(300, room) : width;
  };
  const xLabels = (rounds, xOf, H) => rounds.map((r, i) => {
    const last = rounds.length - 1, alt = i !== last && (i % 2 === 1 || i === last - 1);
    // A second step for the narrowest charts (320 px phones, where every other label still overlapped): every fourth round
    // and the last, the ones just before the last giving way.
    const alt2 = i !== last && (i % 4 !== 0 || last - i < 3);
    const cls = `${alt ? ' is-alt' : ''}${alt2 ? ' is-alt2' : ''}`;
    // The race's flag above its code, at real size (season.css .x-flag); the code alone when there is no flag.
    const f = flags[r] ? `<image class="x-flag${cls}" href="assets/flags/${flags[r]}.svg" x="${xOf(i).toFixed(1)}" y="${H - 6}" width="16" height="12" preserveAspectRatio="xMidYMid slice" aria-hidden="true"/>` : '';
    return `${f}<text class="axis x-label${cls}" x="${xOf(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(code(r))}</text>`;
  }).join('');
  // A bar rounded only at its outer end (top for positive values, bottom for negative).
  function barPath(x, y0, y1, w, r = 2) {
    const h = Math.abs(y1 - y0); r = Math.min(r, w / 2, h);
    if (y1 <= y0) return `M${x} ${y0}V${y1 + r}Q${x} ${y1} ${x + r} ${y1}H${x + w - r}Q${x + w} ${y1} ${x + w} ${y1 + r}V${y0}Z`;
    return `M${x} ${y0}V${y1 - r}Q${x} ${y1} ${x + r} ${y1}H${x + w - r}Q${x + w} ${y1} ${x + w} ${y1 - r}V${y0}Z`;
  }
  // Straight segments between points (Linear's charts draw no curves): values and positions alike.
  const linePath = points => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  // Break the path when an observation is absent. Rejoining would imply data for an unmeasured round.
  function roundPath(values, x, y) {
    return values.map((value, i) => value == null ? '' :
      `${i && values[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join('');
  }

  // One bar per round, up for positive values; `extra` stacks a second, lighter value on top (sprint points).
  function barChart(rounds, raw, {width = 640, height = 190, colour = () => 'var(--ui-accent, #5e6ad2)', format = v => String(v), tips = [], title = '', extra = null, clip = false} = {}) {
    const W = fitWidth(width), H = height, R = 8, T = 12, B = 48;   // B: round code with its flag above
    const sizes = raw.filter(Number.isFinite).map(Math.abs).sort((x, y) => y - x);
    const limit = clip && sizes.length > 2 && sizes[0] > 2 * sizes[1] ? sizes[1] * 1.3 : Infinity;
    const values = raw.map(v => (Number.isFinite(v) ? Math.max(-limit, Math.min(limit, v)) : v));
    const totals = values.map((v, i) => (Number.isFinite(v) ? v + (extra?.[i] || 0) : null));
    const finite = totals.filter(Number.isFinite).concat(values.filter(Number.isFinite));
    const ticks = niceTicks(Math.min(0, ...finite), Math.max(0, ...finite), 4);
    const top = Math.max(0, ...finite, ticks.at(-1) ?? 0), bottom = Math.min(0, ...finite, ticks[0] ?? 0);
    const L = axisRoom(ticks.map(format));
    const y = v => T + (top - v) / ((top - bottom) || 1) * (H - T - B);
    const n = Math.max(1, rounds.length), bw = (W - L - R) / n, mid = i => L + i * bw + bw / 2;
    let svg = `<svg class="season-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
    for (const t of ticks) svg += `<line class="grid${t === 0 ? ' is-zero' : ''}" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${esc(format(t))}</text>`;
    values.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      const w = Math.min(bw * .62, 28), x = mid(i) - w / 2, y0 = y(0), y1 = y(v), clipped = Math.abs(raw[i]) > limit;
      const tip = `${tips[i] || roundTip(rounds[i])}\n${format(raw[i])}${extra?.[i] ? ` + ${format(extra[i])} sprint` : ''}${clipped ? '\nBar cut short: an outlier' : ''}`;
      svg += `<rect class="hit" x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${H - T - B}" data-tip="${esc(tip)}"/>`;
      if (extra?.[i]) {
        const y2 = y(v + extra[i]);
        svg += `<path class="bar" d="${barPath(x, y0, y1, w, 0)}" style="fill:${esc(colour(v, i))}"/><path class="bar is-extra" d="${barPath(x, y1, y2, w)}" style="fill:${esc(colour(v, i))}"/>`;
      } else svg += `<path class="bar${clipped ? ' is-clipped' : ''}" d="${barPath(x, y0, y1, w)}" style="fill:${esc(colour(v, i))}"/>`;
      if (clipped) svg += `<path class="clip-mark" d="M${x.toFixed(1)} ${(y1 + (v < 0 ? -4 : 4)).toFixed(1)}l${(w / 2).toFixed(1)} ${v < 0 ? 4 : -4}l${(w / 2).toFixed(1)} ${v < 0 ? -4 : 4}"/>`;
    });
    return htmlNode(svg + xLabels(rounds, mid, H, bw) + '</svg>');
  }
  // Grid slot to finishing position for each round: a hollow dot where the car started, a filled one where it finished.
  function gridFinishChart(rounds, rows, colour) {
    const W = fitWidth(640), H = 236, L = 36, R = 8, T = 10, B = 48;
    const maxP = Math.max(20, ...rows.flatMap(r => [r.grid || 0, r.finish || 0]));
    const y = p => T + (p - 1) / (maxP - 1) * (H - T - B);
    const n = Math.max(1, rounds.length), bw = (W - L - R) / n, mid = i => L + i * bw + bw / 2;
    let svg = `<svg class="season-chart season-dumbbell" viewBox="0 0 ${W} ${H}" role="img" aria-label="Grid to finish, each round">`;
    for (const p of [1, 5, 10, 15, 20].filter(p => p <= maxP)) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(p)}" y2="${y(p)}"/><text class="axis" x="${L - 8}" y="${y(p) + 3.5}" text-anchor="end">P${p}</text>`;
    rows.forEach((r, i) => {
      const x = mid(i).toFixed(1);
      svg += `<rect class="hit" x="${(L + i * bw).toFixed(1)}" y="${T}" width="${bw.toFixed(1)}" height="${H - T - B}" data-tip="${esc(`${roundTip(rounds[i])}\n${r.tip}`)}"/>`;
      if (r.grid && r.finish) {
        const cls = r.finish < r.grid ? 'is-gain' : r.finish > r.grid ? 'is-loss' : '';
        svg += `<g class="${cls}"><line class="link" x1="${x}" x2="${x}" y1="${y(r.grid)}" y2="${y(r.finish)}"/><circle class="from" cx="${x}" cy="${y(r.grid)}" r="3.5"/><circle class="to" cx="${x}" cy="${y(r.finish)}" r="4.5" style="fill:${esc(colour)}"/></g>`;
      } else if (r.grid || r.finish) {
        const at = y(r.grid || r.finish);
        svg += `<g class="is-out"><circle class="from" cx="${x}" cy="${at}" r="3.5"/><path class="cross" d="M${+x - 4} ${at + 9}l8 8m0 -8l-8 8"/></g>`;
      }
    });
    return htmlNode(svg + xLabels(rounds, mid, H, bw) + '</svg>');
  }
  // Values over the season. One series gets a soft area under it and its last value at the end; several series
  // stay plain lines (hover one to bring it forward), and the hover card lists the leaders at that round.
  // endLabels: name every series at the end of its line (spread apart so they never overlap), all in their team colours;
  // hovering any line or table row still brings it forward.
  // Updates by team and Grand Prix: the grid (count per weekend), or a chart of each team's running total, where the
  // slope is the rate of development and a flat stretch a pause.
  function updatesByRound(data, teams, items, matrix) {
    const view = () => state.updatesView === 'chart' ? cumulative() : wrap(matrix);
    const rounds = data.rounds.filter(r => r.race.length).map(r => r.round);
    const cumulative = () => {
      const series = teams.map(t => { let total = 0; return {id: t, colour: teamColour(t), label: teamName(data, t), short: teamName(data, t),
        values: rounds.map(r => (total += items.filter(i => i.team === t && i.round === r).length))}; });
      return lineChart(rounds, series, {title: 'Updates so far, by team', height: 300, endLabels: teams.length});
    };
    const toggle = el('div', 'season-segment season-zone-toggle'); toggle.setAttribute('role', 'group'); toggle.setAttribute('aria-label', 'Show updates as');
    let body = view();
    const note = el('p', 'season-footnote');
    const say = () => { note.textContent = state.updatesView === 'chart' ? 'Each team’s running total of declared updates; a steeper line is a faster rate of development.' : 'Updates declared at each Grand Prix; deeper colour means more. Empty boxes are the rounds still to run.'; };
    for (const [id, label] of [['grid', 'Grid'], ['chart', 'Running total']]) {
      const b = el('button', null, label); b.type = 'button'; b.dataset.mode = id; b.setAttribute('aria-pressed', String((state.updatesView || 'grid') === id));
      b.addEventListener('click', () => {
        if ((state.updatesView || 'grid') === id) return;
        state.updatesView = id;
        toggle.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.mode === id)));
        const next = view(); body.replaceWith(next); body = next; say();
      });
      toggle.append(b);
    }
    say();
    return card('Upgrades by team and race', toggle, body, note);
  }
  // area: a soft fill between each line and the zero line (as the season battle log), for a few series only.
  let inspectedRound=null;
  function inspectRound(key){
    if(key===inspectedRound&&document.querySelector('.is-inspected-round'))return;
    inspectedRound=key;
    document.querySelectorAll('#seasonHub [data-synced-round]').forEach(node=>node.classList.toggle('is-inspected-round',key!=null&&node.dataset.syncedRound===key));
  }
  for(const type of ['pointerover','pointerdown','focusin'])document.addEventListener(type,event=>{
    const hit=event.target.closest?.('[data-synced-round]');
    if(hit)inspectRound(hit.dataset.syncedRound);
    else if(inspectedRound)inspectRound(null);
  });
  document.addEventListener('keydown',event=>{if(event.key==='Escape')inspectRound(null);});
  function lineChart(rounds, series, {title = '', invert = false, height = 260, width = 640, min = null, max = null, format = v => String(v), endLabels = 0, area = false} = {}) {
    // Every series is drawn in its team colour and named at its end (teammates dashed); with many series the chart grows so
    // the names, 13 px apart, never collide, and the points shrink so the lines stay readable.
    const named = endLabels && series.length > 1, dense = series.length > 8;
    // Named lines leave a short run beyond the last round for the leaders to their names (endKey).
    const W = fitWidth(width), H = named ? Math.max(height, Math.min(series.length, 10) * 20 + 50) : height, R = series.length === 1 ? 44 : named ? 52 : 12, T = 12, B = 48;
    const dashed = teammateDashes(series);
    // A crowded chart (the whole grid) colours the six leaders at the last round; the rest stay as faint context lines that
    // light up on hover or when picked, so the chart reads as a story rather than a tangle.
    const lastOf = s => s.values.filter(v => v != null).at(-1);
    const leaders = dense ? new Set([...series].filter(s => lastOf(s) != null).sort((a, b) => invert ? lastOf(a) - lastOf(b) : lastOf(b) - lastOf(a)).slice(0, 6)) : null;
    const faint = s => leaders && !leaders.has(s);
    const values = series.flatMap(s => s.values.filter(v => v != null));
    // Values (not positions) get round outer ticks that enclose the data; the scale then runs to those ticks.
    const dataLo = min ?? Math.min(0, ...values), dataHi = max ?? Math.max(1, ...values);
    const ticks = niceTicks(dataLo, dataHi, invert ? Math.min(5, dataHi - dataLo) : 4, {outward: !invert && min == null && max == null});
    const lo = Math.min(dataLo, ticks[0] ?? dataLo), hi = Math.max(dataHi, ticks.at(-1) ?? dataHi);
    const L = Math.max(area ? 56 : 0, axisRoom(ticks.map(t => (invert ? 'P' + t : format(t)))));
    const x = i => L + (rounds.length < 2 ? 0 : i / (rounds.length - 1) * (W - L - R));
    const y = v => invert ? T + (v - lo) / ((hi - lo) || 1) * (H - T - B) : H - B - (v - lo) / ((hi - lo) || 1) * (H - T - B);
    const gid = `g${Math.random().toString(36).slice(2, 8)}`;
    const viewHeight = H + (area ? 10 : 0); // Keep phone round labels inside the drawing after the real-size font adjustment.
    let svg = `<svg class="season-chart${dense ? ' is-dense' : ''}" viewBox="0 0 ${W} ${viewHeight}" role="img" aria-label="${esc(title)}">`;
    for (const t of ticks) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${esc(invert ? 'P' + t : format(t))}</text>`;
    const slot = rounds.length > 1 ? (W - L - R) / (rounds.length - 1) : 40;
    rounds.forEach((r, i) => {
      const at = series.map(s => [s, s.values[i]]).filter(([, v]) => v != null).sort((p, q) => (invert ? p[1] - q[1] : q[1] - p[1]));
      const lines = at.slice(0, 8).map(([s, v]) => `${s.label}  ${invert ? 'P' + v : format(v)}`).join('\n');
      svg += `<rect class="hit" data-synced-round="${r}" x="${(x(i) - slot / 2).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${H - T - B}" data-tip="${esc(`${roundTip(r)}\n${lines}`)}"/>`;
    });
    // Close each measured run against zero. Closing a compound path draws a diagonal across gaps.
    if (area && series.length <= 3) {
      const base = y(Math.max(lo, Math.min(hi, 0))).toFixed(1);
      for (const s of [...series].reverse()) {
        let run = [];
        for (let i = 0; i <= s.values.length; i++) {
          if (s.values[i] != null) {
            run.push([x(i), y(s.values[i])]);
            continue;
          }
          if (run.length > 1) {
            const firstX = run[0][0].toFixed(1), lastX = run.at(-1)[0].toFixed(1);
            svg += `<path class="line-area" style="fill:${esc(s.colour)}" d="${linePath(run)}L${lastX} ${base}L${firstX} ${base}Z"/>`;
          }
          run = [];
        }
      }
    }
    for (const s of [...series].reverse()) {
      const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
      if (!pts.length) continue;
      const d = roundPath(s.values, x, y);
      svg += `<path data-id="${esc(s.id)}" class="line${dashed.has(s) ? ' is-dashed' : ''}${faint(s) ? ' is-faint' : ''}" style="stroke:var(--series-stroke, ${esc(s.colour)})" d="${d}"/>`;
      // A dot on every round, as Car performance's trend chart; a crowded chart keeps only its lines.
      if (!dense) svg += `<g class="pts${dashed.has(s) ? ' is-hollow' : ''}" data-id="${esc(s.id)}" style="--c:var(--series-stroke, ${esc(s.colour)})">${pts.map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}"/>`).join('')}</g>`;
      if (series.length === 1) {
        const [ex, ey] = pts.at(-1), last = s.values.filter(v => v != null).at(-1);
        svg += `<circle class="end" cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="3" style="fill:${esc(s.colour)}"/><text class="label is-value" x="${(ex + 8).toFixed(1)}" y="${(ey + 3.5).toFixed(1)}">${esc(invert ? 'P' + last : format(last))}</text>`;
      }
    }
    if (named) {
      const sorted = [...series]
        .map(s => {
          const i = s.values.findLastIndex(v => v != null);
          return i < 0 ? null : {id: s.id, colour: faint(s) ? 'var(--ui-tertiary)' : s.colour, name: s.short || s.label, x: x(i), y: y(s.values[i]), minor: dense ? faint(s) : false, quiet: faint(s)};
        })
        .filter(Boolean);
      // Only visible contenders (leaders in dense view) pack via endKey so labels stay cleanly inside [T, H - B];
      // remaining drivers still carry .selected-end at their exact line end for hover/selection.
      const shown = dense ? sorted.filter(e => !e.minor) : sorted;
      const hidden = dense ? sorted.filter(e => e.minor) : [];
      svg += endKey(shown, W - R + 12, dense ? 16 : 14, H - B, T + 8);
      for (const e of hidden) {
        svg += `<g class="end-key is-minor" data-id="${esc(e.id)}"><text class="label is-value selected-end" x="${(W - R + 16).toFixed(1)}" y="${(e.y + 3.5).toFixed(1)}">${esc(e.name)}</text></g>`;
      }
    }
    const chart = htmlNode(svg + xLabels(rounds, x, H, slot) + '</svg>');
    if (!(named && dense)) return chart;
    // Phones draw this chart at half size, too small for every name at the line ends: a key of all of them follows instead
    // (season.css shows one or the other by width), teammates marked as on the lines.
    const wrap = el('div', 'season-chart-keyed'), key = el('div', 'season-legend season-chart-key');
    for (const s of series) { const k = el('span', dashed.has(s) ? 'is-dashed' : null, s.short || s.label); k.dataset.tone = 'custom'; k.style.setProperty('--tone', s.colour); k.dataset.id = s.id; key.append(k); }
    wrap.append(chart, key);
    return wrap;
  }
  // End labels (docs/linear-components.md, Chart): the series name in its colour beside the line's last point, at least
  // 14 px apart so names never overlap. entries: [{id, colour, name, x, y, value}].
  // bottom: the lowest a name may sit; names pushed past it move back up, so a cluster of lines ending together (many
  // drivers near zero points) stacks upward inside the chart. A name moved off its line's end gets a hairline leader.
  function endKey(entries, labelX, gap = 14, bottom = Infinity, top = -Infinity) {
    const list = [...entries].sort((a, b) => a.y - b.y);
    list.forEach((e, i) => { e.ly = i ? Math.max(e.y, list[i - 1].ly + gap) : e.y; });
    for (let i = list.length - 1; i >= 0; i--) list[i].ly = Math.min(list[i].ly, i === list.length - 1 ? bottom : list[i + 1].ly - gap);
    for (let i = 0; i < list.length; i++) list[i].ly = Math.max(list[i].ly, i ? list[i - 1].ly + gap : top);
    // On a phone a dense chart labels its first ten lines only (season.css .end-key.is-minor); every line stays in the tips.
    return list.map((e, rank) => {
      // Every moved label is tied to its line's end, the quiet ones by a fainter leader, so no name floats unattached.
      // The leader leaves the line's end level and turns towards the name only past the last round, dotted, so a moved name
      // never reads as the line itself jumping in the final round.
      const bend = Math.max((e.x ?? labelX) + 6, labelX - 10);
      const leader = Math.abs(e.ly - e.y) > 3 && e.x != null
        ? `<path class="end-leader${e.quiet ? ' is-quiet' : ''}" d="M${(e.x + 3).toFixed(1)} ${e.y.toFixed(1)}L${bend.toFixed(1)} ${e.y.toFixed(1)}L${(labelX - 1).toFixed(1)} ${e.ly.toFixed(1)}" style="stroke:${esc(e.colour)}"/>` : '';
      return `<g class="end-key${rank >= 10 || e.minor ? ' is-minor' : ''}" data-id="${esc(e.id)}">${leader}<text class="label is-value selected-end" x="${(labelX + 4).toFixed(1)}" y="${(e.y + 3.5).toFixed(1)}">${esc(e.name)}</text><text class="label packed-end" style="fill:${esc(e.colour)}" x="${(labelX + 4).toFixed(1)}" y="${(e.ly + 3.5).toFixed(1)}">${esc(e.name)}${e.value != null ? `<tspan class="key-value" dx="5">${esc(e.value)}</tspan>` : ''}</text></g>`;
    }).join('');
  }
  // Teammates share a team colour: the second series of a colour is dashed, so the two can be told apart.
  function teammateDashes(series) {
    const seen = new Set(), out = new Set();
    for (const s of series) { if (seen.has(s.colour)) out.add(s); seen.add(s.colour); }
    return out;
  }
  function bumpChart(rounds, series, {width = 640, row = 18} = {}) {
    const n = series.length, W = fitWidth(width), H = Math.max(224, n * row + 54), L = 26, R = 52, T = 10, B = 46;
    const dashed = teammateDashes(series);
    const x = i => L + (rounds.length < 2 ? 0 : i / (rounds.length - 1) * (W - L - R));
    const y = p => T + (p - 1) / Math.max(1, n - 1) * (H - T - B);
    const slot = rounds.length > 1 ? (W - L - R) / (rounds.length - 1) : 40;
    let svg = `<svg class="season-chart${n > 8 ? ' is-dense' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Championship position after each round">`;
    rounds.forEach((r, i) => {
      const order = series.map(s => [s, s.values[i]]).filter(([, v]) => v != null).sort((p, q) => p[1] - q[1]).slice(0, 5).map(([s, v]) => `P${v}  ${s.label}`).join('\n');
      svg += `<rect class="hit" data-synced-round="${r}" x="${(x(i) - slot / 2).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${H - T - B}" data-tip="${esc(`${roundTip(r)}\n${order}`)}"/>`;
    });
    // Hairline rows with the position on the left (P1, P5, P10, ...), as the other charts' value axes.
    for (const p of [1, 5, 10, 15, 20].filter(p => p <= n)) svg += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(p).toFixed(1)}" y2="${y(p).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(y(p) + 3.5).toFixed(1)}" text-anchor="end">P${p}</text>`;
    const ends = [];
    for (const s of [...series].reverse()) {
      const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
      if (!pts.length) continue;
      const lastIndex = s.values.findLastIndex(value => value != null);
      const lastValue = s.values[lastIndex];
      // The front of the field (top six at the last round) in colour; the rest faint until hovered or picked.
      const front = n <= 8 || lastValue <= 6;
      ends.push({id: s.id, colour: front ? s.colour : 'var(--ui-tertiary)', name: s.label, x: x(lastIndex), y: y(lastValue), minor: lastValue > 10, quiet: !front});
      svg += `<g class="bump-series${front ? ' is-front' : ' is-faint-group'}" data-id="${esc(s.id)}"><path class="line is-bump${dashed.has(s) ? ' is-dashed' : ''}${front ? '' : ' is-faint'}" style="stroke:var(--series-stroke, ${esc(s.colour)})" d="${roundPath(s.values, x, y)}"/>`;
      if (n <= 8) svg += `<g class="pts${dashed.has(s) ? ' is-hollow' : ''}" style="--c:var(--series-stroke, ${esc(s.colour)})">${pts.map(([px, py]) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}"/>`).join('')}</g>`;
      svg += '</g>';
    }
    svg += endKey(ends, W - R + 12, row, H - B);
    const chart = htmlNode(svg + xLabels(rounds, x, H, slot) + '</svg>');
    if (n <= 8) return chart;
    // As the points chart: a phone draws this at under half size, where names one position apart overlap, so a key of
    // every line follows instead (season.css shows one or the other by width), teammates marked as on the lines.
    const wrap = el('div', 'season-chart-keyed'), key = el('div', 'season-legend season-chart-key');
    for (const s of series) { const k = el('span', dashed.has(s) ? 'is-dashed' : null, s.short || s.label); k.dataset.tone = 'custom'; k.style.setProperty('--tone', s.colour); k.dataset.id = s.id; key.append(k); }
    wrap.append(chart, key);
    return wrap;
  }
  // Round ticks for a value range. Outward (the default): the first tick is at or below the smallest value and the last at or
  // above the largest, so the labelled range always encloses the data and nothing runs past the outer gridlines. Inward
  // keeps every tick inside the range (positions: there is no P0).
  const niceTicks = kit.niceTicks;
  // Room left of the plot for the longest axis label (about 6.2 px a character at the axis size, plus the gap).
  const axisRoom = labels => Math.max(36, Math.ceil(Math.max(...labels.map(t => String(t).length)) * 6.2 + 12));
  function htmlNode(markup) { const t = document.createElement('template'); t.innerHTML = markup; return t.content.firstElementChild; }

  // ----- form: pace over the season and recent results -----
  // Race pace per driver and round comes from the race analysis Car performance publishes (/api/performance, session R):
  // each driver's estimated clean-air pace as a % gap. Rounds are matched by number through /api/events, whose names
  // are the ones that analysis uses ("São Paulo Grand Prix" where the classification says "Brazilian").
  const formCache = {};
  // The season's race and practice pace in one file (scripts/build-season-pace.mjs): a round found there needs no
  // request; a round it lacks (a race since the file was built) is still asked for.
  const seasonPaceCache = new Map();
  const loadSeasonPace = year => {
    if (!seasonPaceCache.has(year)) seasonPaceCache.set(year, fetch(`assets/data/season-pace/${year}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null));
    return seasonPaceCache.get(year);
  };
  function loadForm(year, data) {
    if (formCache[year]) return formCache[year];
    const request = typeof window.apexDataRequest === 'function' ? window.apexDataRequest : null;
    if (!request) return Promise.resolve({race: {}, failed: 0});
    formCache[year] = (async () => {
      const [events, summary] = await Promise.all([seasonEvents(year), loadSeasonPace(year)]);
      const done = data.rounds.filter(r => r.race?.length), byCode = {};
      for (const [id, d] of Object.entries(data.drivers)) if (d.code) byCode[d.code] = id;
      const race = {}, speed = {}, weights = {...summary?.weights};
      let failed = 0;
      const jobs = done.map(r => async () => {
        const known = summary?.method==='season-pace-v2' && summary.race?.[r.round];
        speed[r.round] = Object.fromEntries(Object.entries(summary?.speed?.[r.round] || {}).filter(([c, v]) => Number.isFinite(v) && byCode[c]).map(([c, v]) => [byCode[c], v]));
        if(!known && weights[r.round]===0){ failed++; return; }
        if (known) {
          const rows = Object.entries(known).filter(([c, v]) => Number.isFinite(v) && byCode[c]);
          if (rows.length) {
            const best = Math.min(...rows.map(([, v]) => v));
            race[r.round] = Object.fromEntries(rows.map(([c, v]) => [byCode[c], v - best]));
            return;
          }
        }
        const event = (Array.isArray(events) ? events : []).find(e => e.round === r.round);
        if (!event) { failed++; return; }
        try {
          const result = await request('/api/performance?' + new URLSearchParams({year, gp: event.name, session: 'R'}));
          weights[r.round] = result?.race_conditions?.weight ?? 1;
          const rows = (result?.teams || []).flatMap(t => t.race_drivers || []).filter(x => Number.isFinite(x.pace) && byCode[x.driver]);
          if (!rows.length) { failed++; return; }
          const best = Math.min(...rows.map(x => x.pace));
          race[r.round] = Object.fromEntries(rows.map(x => [byCode[x.driver], x.pace - best]));
          speed[r.round] = Object.fromEntries((result?.teams || []).flatMap(t => t.race_speed_drivers || [])
            .filter(x => Number.isFinite(x.race_speed_trap_median) && byCode[x.driver]).map(x => [byCode[x.driver], x.race_speed_trap_median]));
        } catch { failed++; }
      });
      const queue = [...jobs];
      await Promise.all(Array.from({length: 4}, async () => { while (queue.length) await queue.shift()(); }));
      return {race, speed, failed, weights};
    })();
    formCache[year].catch(() => { delete formCache[year]; });
    return formCache[year];
  }
  // Qualifying pace per round, like for like: each driver's lap in the last part they ran (Q3, Q2 or Q1) as a % gap to the
  // fastest lap in that same part, so a wet Q1 is never measured against a dry Q3 pole. A part reached only by eliminating
  // others keeps its own reference: a Q1 exit is compared with the Q1 benchmark. Laps over 107% of that benchmark (the
  // sport's own line for an unrepresentative lap) are left out.
  function qualiGapsByRound(done) {
    const quali = {};
    for (const r of done) {
      const parts = ['q3', 'q2', 'q1'], fastest = Object.fromEntries(parts.map(k => [k, Math.min(...r.qualifying.map(q => q[k]).filter(Number.isFinite))]));
      const rows = r.qualifying.map(q => { const k = parts.find(p => Number.isFinite(q[p])); return k && Number.isFinite(fastest[k]) ? [q.driver, q[k] / fastest[k]] : null; }).filter(Boolean);
      if (rows.length) quali[r.round] = Object.fromEntries(rows.filter(([, ratio]) => ratio <= 1.07).map(([d, ratio]) => [d, (ratio - 1) * 100]));
    }
    return quali;
  }
  const poleSeconds = r => Math.min(...r.qualifying.flatMap(q => [q.q1, q.q2, q.q3]).filter(Number.isFinite));
  // A driver's own outliers: rounds far above their typical gap (no real attempt before a grid penalty, damage, a car stuck
  // in the garage) are left out of their pace. A genuinely poor weekend is not an outlier: a round is left out only when it
  // is more than 2% of a lap (about 1.8 s on a 90 s lap) beyond the driver's median and also well outside their usual
  // spread (four times the median absolute deviation, scaled to a standard deviation). Returns {kept, dropped}.
  function trimOutliers(points) {
    if (points.length < 4) return {kept: points, dropped: []};
    const vals = points.map(([, v]) => v), med = median(vals), mad = median(vals.map(v => Math.abs(v - med)));
    const limit = med + Math.max(2, 4 * 1.4826 * mad);
    return {kept: points.filter(([, v]) => v <= limit), dropped: points.filter(([, v]) => v > limit)};
  }
  // Recent rounds weigh more: each earlier round counts 0.7 of the one after it (the latest weighs 1, the one before 0.7…).
  const ROLLING_DECAY = 0.7;
  function rolling(points, weights, decay=ROLLING_DECAY) {
    let num = 0, den = 0;
    points.forEach(([round, v], i) => { const w = (weights?.[round] ?? 1) * decay ** (points.length - 1 - i); num += w * v; den += w; });
    return den ? num / den : null;
  }
  // A tiny line of a driver's gap at each round (lower is quicker), the latest point marked.
  // Shared scales across drivers. Leave absent or excluded weekends blank.
  function sparkline(points, rounds, hi, colour) {
    const values = new Map(points);
    let path = '', dots = '';
    rounds.forEach((round, i) => {
      if (!values.has(round)) return;
      const x = (2 + i / Math.max(1, rounds.length - 1) * 60).toFixed(1);
      const y = (3 + values.get(round) / hi * 16).toFixed(1);
      const joined = values.has(rounds[i - 1]);
      path += (joined ? 'L' : 'M') + x + ' ' + y;
      const latest = i === rounds.length - 1;
      if (latest || (!joined && !values.has(rounds[i + 1]))) {
        dots += `<circle cx="${x}" cy="${y}" r="${latest ? 2 : 1.4}" style="fill:${esc(colour)}"/>`;
      }
    });
    return htmlNode(`<svg class="season-spark" viewBox="0 0 64 22" width="64" height="22" aria-hidden="true"><path d="${path}" style="stroke:${esc(colour)}"/>${dots}</svg>`);
  }
  function renderForm(data, form) {
    const done = data.rounds.filter(r => r.race?.length);
    if (!done.length) return [empty('Form needs a finished race.')];
    // Seconds on that weekend's pole lap, so a gap reads as time per lap whatever the circuit (the % is in the tooltip).
    const poleTime = Object.fromEntries(done.map(r => [r.round, Math.min(...r.qualifying.flatMap(q => [q.q1, q.q2, q.q3]).filter(Number.isFinite))]));
    const quali = qualiGapsByRound(done);
    const paceTable = (title, perRound, note) => {
      const ids = Object.keys(data.drivers), rounds = done.map(r => r.round).filter(n => perRound[n]);
      const seriesAll = id => rounds.filter(n => Number.isFinite(perRound[n][id])).map(n => [n, perRound[n][id]]);
      const series = id => trimOutliers(seriesAll(id)).kept;
      const toSeconds = ([n, pct]) => [n, pct / 100 * (Number.isFinite(poleTime[n]) ? poleTime[n] : 90)];
      const weights = perRound === form?.race ? form.weights : undefined;
      const rankBy = upTo => ids.map(id => [id, rolling(series(id).filter(([n]) => n <= upTo).map(toSeconds), weights)])
        .filter(([, v]) => v != null).sort((a, b) => a[1] - b[1]).map(([id]) => id);
      const last = rounds.at(-1), prev = rounds.at(-2);
      const now = rankBy(last), before = prev ? rankBy(prev) : [];
      const rows = now.map(id => {
        const pts = series(id), secs = pts.map(toSeconds), dropped = trimOutliers(seriesAll(id)).dropped;
        return {id, roll: rolling(secs,weights), season: rolling(secs,weights,1), pct: rolling(pts,weights), n: pts.length, secs, dropped,
          move: before.includes(id) ? before.indexOf(id) - now.indexOf(id) : 0};
      }).filter(r => r.n >= 2);
      if (!rows.length) return null;
      // Gaps read from the best: the quickest rolling (and season) figure is 0, as a ranking reads; the averaged gap to each
      // race's quickest driver is kept in the tooltip.
      const bestRoll = Math.min(...rows.map(r => r.roll)), bestSeason = Math.min(...rows.map(r => r.season));
      for (const r of rows) { r.raw = r.roll; r.roll -= bestRoll; r.season -= bestSeason; }
      const worst = Math.max(...rows.map(r => r.roll), 0.001);
      const trendMax = Math.max(0.2, ...rows.flatMap(r => r.secs.map(([, v]) => v)));
      const trendRounds = done.map(r => r.round);
      const tbl = el('table', 'season-table season-form');
      tbl.createCaption().append('Earlier rounds ×'+ROLLING_DECAY+' each · Move since previous round');
      const head = el('tr');
      head.append(el('th', 'num', '#'), el('th', null, 'Driver'), el('th', null, 'Rolling, s'), el('th', 'num', 'Season'), el('th', null, 'Trend'), el('th', 'num', 'Move'));
      head.children[2].title='Recent rounds weighted more heavily · ◆ quickest';
      head.children[5].title='Rank movement since the previous round';
      head.children[3].title = 'Plain average over the season, seconds per lap';
      const thead = el('thead'); thead.append(head); tbl.append(thead);
      const tb = el('tbody');
      rows.forEach((r, i) => {
        const tr = el('tr'), colour = teamColour(data.drivers[r.id]?.team);
        const bar = el('span', 'season-form-bar'); bar.style.setProperty('--w-n', (r.roll / worst).toFixed(3)); bar.style.setProperty('--team', colour);
        const cell = el('td', 'season-form-pace'); cell.title = `On average +${r.raw.toFixed(3)} s (+${r.pct.toFixed(2)}%) to each round’s quickest, weighted to recent rounds (${r.n} rounds)${r.dropped.length ? `
Left out as unrepresentative: ${r.dropped.map(([n, v]) => `${code(n)} +${v.toFixed(2)}%`).join(', ')}` : ''}`;
        cell.append(el('b', null, r.roll < 0.0005 ? '◆ 0.000' : `+${r.roll.toFixed(3)}`), bar);
        const trend = el('td', 'season-form-trend'); trend.append(sparkline(r.secs, trendRounds, trendMax, colour));
        trend.title = [`${driverCode(data, r.id)} · gap to each round’s quickest`, ...r.secs.map(([n, v]) => `${code(n)}  ${v < 0.0005 ? 'quickest' : '+' + v.toFixed(3) + ' s'}`)].join('\n');
        trend.setAttribute('aria-label', trend.title);
        cell.setAttribute('aria-label',r.roll<0.0005?'Quickest':cell.textContent);
        const move = el('td', `num season-form-move${r.move > 0 ? ' is-up' : r.move < 0 ? ' is-down' : ''}`, r.move > 0 ? `▲${r.move}` : r.move < 0 ? `▼${-r.move}` : '–');
        const name = el('td'), driver = who(data, r.id, {team: false});
        driver.append(el('strong', 'form-code', driverCode(data, r.id)));
        driver.setAttribute('aria-label', driverName(data, r.id));
        name.append(driver);
        tr.append(el('td', 'num season-muted', String(i + 1)), name, cell, el('td', 'num', r.season < 0.0005 ? '◆ 0.000' : `+${r.season.toFixed(3)}`), trend, move);
        tb.append(tr);
      });
      tbl.append(tb);
      return card(title, wrap(tbl), el('p', 'season-footnote', note));
    };
    const racePace = form && Object.keys(form.race).length
      ? paceTable('Race pace', form.race, `Each driver’s representative dry race pace (Car performance’s race analysis) as a gap to the quickest driver in that race, in seconds on that weekend’s pole lap. Rolling pace weighs recent races more (each earlier race counts ${ROLLING_DECAY} of the next); Season omits recency weighting. Both reduce the influence of thin or unstable race samples and read from the quickest driver on that measure. A race far outside a driver’s usual gap (damage, a stricken car) is left out of their figures; hover a value for which. Move: places gained or lost since the previous race.${form.failed ? ` ${form.failed} race${form.failed === 1 ? ' is' : 's are'} excluded for insufficient dry data.` : ''}`)
      : card('Race pace', empty('The race pace analysis is not available here yet.'));
    const qualiPace = paceTable('Qualifying pace', quali, 'Each driver’s lap in the last part of qualifying they ran, against the fastest lap in that same part (so changing conditions between Q1 and Q3 do not count), in seconds. Laps over 107% are left out, and so is a session far outside a driver’s usual gap (no real attempt before a grid penalty, a car that stopped); hover a value for which. Rolling and Season as for race pace.')
      || card('Qualifying pace', empty('No qualifying times yet.'));
    // Recent form: the last five races' finishing places in the colours of the Standings grid.
    const lastFive = done.slice(-5), ids = Object.keys(data.drivers).filter(id => lastFive.some(r => r.race.some(x => x.driver === id)));
    const formRows = ids.map(id => {
      const res = lastFive.map(r => r.race.find(x => x.driver === id));
      const finishes = res.filter(x => x?.position).map(x => x.position);
      return {id, res, avg: finishes.length ? finishes.reduce((a, b) => a + b, 0) / finishes.length : null, points: res.reduce((a, x) => a + (x?.points || 0), 0)};
    }).sort((a, b) => b.points - a.points || (a.avg ?? 99) - (b.avg ?? 99));
    const ft = el('table', 'season-table season-matrix season-grid season-form-recent');
    const head = el('tr'); head.append(el('th', null, 'Driver'));
    for (const r of lastFive) { const th = el('th', 'num'); th.append(roundMark(r)); head.append(th); }
    head.append(el('th', 'num', 'Average'), el('th', 'num', 'Points'));
    const thead = el('thead'); thead.append(head); ft.append(thead);
    const fb = el('tbody');
    for (const row of formRows) {
      const tr = el('tr'), name = el('th'); name.scope = 'row'; name.append(who(data, row.id, {code: true, team: false})); tr.append(name);
      row.res.forEach((x, k) => {
        const n = x?.position, td = el('td', 'num', !x ? '' : n ? String(n) : (x.status === 'Did not start' ? 'DNS' : 'DNF'));
        td.dataset.tone = !x ? 'none' : !n ? 'out' : n === 1 ? 'win' : n <= 3 ? 'podium' : x.points > 0 ? 'points' : 'none';
        td.title = `${lastFive[k].name}: ${!x ? 'did not race' : n ? 'P' + n : x.status}`;
        tr.append(td);
      });
      tr.append(el('td', 'num season-strong', row.avg != null ? `P${row.avg.toFixed(1)}` : '—'), el('td', 'num', String(row.points)));
      fb.append(tr);
    }
    ft.append(fb);
    const recent = card('Form guide · last 5 races', wrap(ft),
      el('p', 'season-footnote', 'Finishing places in the last five races, ordered by the points scored in them; the average counts classified finishes only.'));
    const two = el('div', 'season-two season-form-pair'); two.append(racePace, qualiPace);
    return [two, recent];
  }

  // ----- driver stats -----
  function driverPicker(data, current, onPick, label = 'Driver') {
    const select = el('select'); select.setAttribute('aria-label', label);
    const order = data.standings.drivers.at(-1)?.table.map(e => e.id) || Object.keys(data.drivers);
    for (const id of [...order, ...Object.keys(data.drivers).filter(id => !order.includes(id))]) select.append(new Option(`${driverName(data, id)} · ${teamName(data, data.drivers[id]?.team)}`, id));
    select.value = current;
    select.addEventListener('change', () => onPick(select.value));
    const shell = el('div', 'select-shell season-select'); shell.append(select);
    return shell;
  }
  // Form's data for this season, kept for repaints (choosing a driver redraws the page without loading it again).
  let driversForm = null;
  // A page split into views (Drivers, Head-to-head, Tracks): pills at the top choose one; the first is the default and
  // the choice is kept in the URL (part=), so a link opens the same view.
  const pageView = (tab, options) => (options.some(([id]) => id === state.views[tab]) ? state.views[tab] : options[0][0]);
  function viewPills(tab, options, rerender) {
    const current = pageView(tab, options), group = el('div', 'season-segment season-view-pills');
    group.setAttribute('role', 'group'); group.setAttribute('aria-label', 'View');
    for (const [id, label] of options) {
      const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(id === current));
      b.addEventListener('click', () => {
        if (id === pageView(tab, options)) return;
        const restoreFocus = group.contains(document.activeElement);
        if (id === options[0][0]) delete state.views[tab]; else state.views[tab] = id;
        window.ApexUrl?.write('season', urlParams()); rerender();
        if (restoreFocus) body.querySelector('.season-view-pills [aria-pressed="true"]')?.focus({preventScroll: true});
      });
      group.append(b);
    }
    group.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
      const all = [...group.querySelectorAll('button')], i = all.indexOf(document.activeElement); if (i < 0) return;
      event.preventDefault();
      const next = all[(i + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length];
      next.focus({preventScroll: true});
      next.click();
    });
    return group;
  }
  const DRIVER_VIEWS = [['driver', 'Driver'], ['field', 'All drivers']];   // 'field' stays the address (part=field)
  function renderDrivers(data, form = null) {
    if (form) driversForm = {year: data.year, form}; else if (driversForm?.year === data.year) form = driversForm.form;
    const rerender = () => paint(() => renderDrivers(data, form));
    const views = viewPills('drivers', DRIVER_VIEWS, rerender);
    // Field: every driver's season, race pace and recent form; Driver: one driver's season.
    if (pageView('drivers', DRIVER_VIEWS) === 'field') {
      const bar = el('div', 'season-toolbar'); bar.append(views);
      return [bar, ...[].concat(fieldTable(data), form ? renderForm(data, form) : [])];
    }
    const order = data.standings.drivers.at(-1)?.table.map(e => e.id) || Object.keys(data.drivers);
    if (!state.driver || !data.drivers[state.driver]) state.driver = order[0];
    const id = state.driver, s = data.driver_stats[id];
    if (!s) return [empty('No races yet this season.')];
    const pick = driverPicker(data, id, value => { state.driver = value; window.ApexUrl?.write('season', urlParams()); rerender(); });
    // Step through the field in championship order without opening the picker.
    const stepTo = d => { const i = order.indexOf(id), nextId = order[(i + d + order.length) % order.length]; state.driver = nextId; window.ApexUrl?.write('season', urlParams()); rerender(); };
    const stepper = el('span', 'season-stepper');
    for (const [d, label, path] of [[-1, 'Previous driver', 'm10 4-4 4 4 4'], [1, 'Next driver', 'm6 4 4 4-4 4']]) {
      const b = el('button', 'season-step'); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label;
      b.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
      b.addEventListener('click', () => stepTo(d)); stepper.append(b);
    }
    const pairing = mainPair(data, id), partner = pairing && (pairing.a === id ? pairing.b : pairing.a);
    const versus = partner ? el('a', 'season-link season-compare', `Compare with ${family(data, partner)}`) : null;
    if (versus) { versus.href = '#'; versus.addEventListener('click', event => { event.preventDefault(); delete state.views.h2h; show('h2h', {a: id, b: partner}); }); }
    const standing = data.standings.drivers.at(-1)?.table.find(e => e.id === id);
    const table = data.standings.drivers.at(-1)?.table || [];
    const ahead = standing && table[standing.position - 2], behind = standing && table[standing.position];
    const mate = mainPair(data, id);
    const mateId = mate && (mate.a === id ? mate.b : mate.a);
    const team = data.drivers[id]?.team, driver = data.drivers[id];
    const head = el('section', 'season-card season-driver-head');
    head.style.setProperty('--team', teamColour(team));
    const hero = el('div', 'season-hero');
    const portrait = el('div', 'season-hero-portrait'); portrait.append(avatar(data, id, 'lg'));
    const ident = el('div', 'season-hero-id');
    if (driver?.number) ident.append(el('span', 'season-hero-number', driver.number));
    ident.append(el('h2', null, driverName(data, id)), teamTag(data, team));
    const credit = photoCredit(id); if (credit) ident.append(credit);
    const side = el('div', 'season-driver-pos');
    side.append(el('b', 'season-big', standing ? `P${standing.position}` : '—'), el('span', 'season-muted', standing ? `${standing.points} points` : ''));
    hero.append(portrait, ident, side);
    head.append(hero);
    const facts = el('div', 'season-facts');
    const fact = (label, value, note) => { const f = el('div'); f.append(el('span', 'season-muted', label), el('b', null, value)); if (note) f.append(el('small', 'season-muted', note)); facts.append(f); };
    if (ahead) fact('To the car ahead', `−${(ahead.points - standing.points).toFixed(0)} pts`, driverName(data, ahead.id));
    else if (behind) fact('Lead', `+${(standing.points - behind.points).toFixed(0)} pts`, `over ${driverName(data, behind.id)}`);
    if (s.team_share != null) fact('Share of team points', `${(s.team_share * 100).toFixed(1)}%`, teamName(data, data.drivers[id].team));
    if (mateId) {
      const ms = data.driver_stats[mateId];
      fact('Against teammate', `${s.points - ms.points >= 0 ? '+' : '−'}${Math.abs(s.points - ms.points).toFixed(0)} pts`, driverName(data, mateId));
    }
    head.append(facts);
    // The season's numbers in three groups, each a short list (the measure, its value, a note): Results, Qualifying and
    // Race craft, side by side, instead of one grid of fourteen mixed tiles.
    const groups = {results: [], qualifying: [], race: [], sprint: []};
    const tile = (group, label, value, note) => groups[group].push([label, value ?? '—', note]);
    tile('results', 'Wins', String(s.wins), s.sprint_wins ? `+${s.sprint_wins} sprint` : null);
    tile('results', 'Podiums', String(s.podiums));
    tile('results', 'Points finishes', `${s.points_finishes}/${s.starts}`);
    if (s.finish_rate != null) tile('race', 'Finish rate', `${Math.round(s.finish_rate * 100)}%`, `${s.starts - s.retirements} of ${s.starts} starts`);
    tile('race', 'Retirements', String(s.retirements), s.mechanical_retirements ? `${s.mechanical_retirements} car failure${s.mechanical_retirements === 1 ? '' : 's'}` : null);
    tile('qualifying', 'Poles', String(s.poles), `${s.front_rows} front rows`);
    tile('qualifying', 'Q3 appearances', `${s.q3}/${s.starts}`);
    {
      const qs = data.rounds.map(r => r.qualifying.find(x => x.driver === id)?.position).filter(Number.isFinite), mq = median(qs);
      if (qs.length) tile('qualifying', 'Average qualifying', (qs.reduce((x, y) => x + y, 0) / qs.length).toFixed(2), `median P${Number.isInteger(mq) ? mq : mq.toFixed(1)}, before penalties`);
    }
    tile('qualifying', 'Best qualifying', s.best_qualifying ? `P${s.best_qualifying}` : '—');
    tile('race', 'Average grid', s.average_grid != null ? s.average_grid.toFixed(2) : '—', 'start position, after penalties');
    tile('race', 'Average finish', s.average_finish != null ? s.average_finish.toFixed(2) : '—', 'classified races');
    if (s.average_result != null) tile('race', 'Average result', s.average_result.toFixed(2), 'a retirement counts as last');
    // Sprints: from each sprint weekend's result (seasons with sprints only).
    const sprints = data.rounds.filter(r => r.sprint?.length).map(r => r.sprint.find(x => x.driver === id)).filter(Boolean);
    if (sprints.length) {
      const placed = sprints.map(x => x.position).filter(Number.isFinite);
      tile('sprint', 'Sprint wins', String(placed.filter(p => p === 1).length));
      tile('sprint', 'Sprint podiums', String(placed.filter(p => p <= 3).length));
      tile('sprint', 'Sprint points', String(s.sprint_points), `from ${sprints.length} sprint${sprints.length === 1 ? '' : 's'}`);
      if (placed.length) tile('sprint', 'Average sprint finish', (placed.reduce((a, b) => a + b, 0) / placed.length).toFixed(2), 'classified sprints');
    }
    const raceOrder = ['Average grid', 'Average finish', 'Average result', 'Finish rate', 'Retirements'];
    groups.race.sort((x, y) => raceOrder.indexOf(x[0]) - raceOrder.indexOf(y[0]));
    const tiles = el('div', 'season-stat-groups');
    for (const [key, title] of [['results', 'Results'], ['qualifying', 'Qualifying'], ['race', 'Race craft'], ['sprint', 'Sprints']]) {
      if (!groups[key].length) continue;
      const list = el('dl', 'season-stat-list');
      for (const [label, value, note] of groups[key]) {
        const row = el('div'), dd = el('dd'); dd.append(el('b', null, value)); if (note) dd.append(el('small', 'season-muted', note));
        row.append(el('dt', null, label), dd); list.append(row);
      }
      tiles.append(card(title, list));
    }
    // Keep the complete calendar visible. The finish is the primary value, with the grid underneath.
    const strip = el('div', 'season-strip');
    const classes = {R: 'DNF', D: 'DSQ', E: 'EXC', W: 'DNS', N: 'NC', F: 'DNQ'};
    for (const r of s.by_round) {
      const place = Number(r.finish), classified = r.finish != null && place > 0 && Number.isFinite(place);
      const finish = classified ? 'P' + place : (classes[r.finish] || (r.finish ? 'DNF' : 'DNS'));
      const grid = r.grid > 0 ? 'P' + r.grid : r.grid === 0 ? 'Pit lane' : '—';
      const cell = el('button', 'season-strip-cell is-link'); cell.type = 'button';
      const round = data.rounds.find(x => x.round === r.round), roundName = round?.name || code(r.round);
      const tone = finish === 'DNF' ? 'out' : place === 1 ? 'win' :
        classified && place <= 3 ? 'podium' : r.race_points > 0 ? 'points' : 'none';
      cell.dataset.tone = tone;

      cell.addEventListener('click', () => openResult(data, r.round));
      const head = el('small'), image = round && flag(round);
      if (image) head.append(image);
      head.append(code(r.round));
      // The visible text starts the accessible name (flag code, finish, start); the race's name follows for screen readers.
      cell.append(head, el('b', null, finish), el('span', 'season-strip-status', r.grid === 0 ? 'from pit lane' : r.grid > 0 ? `from ${grid}` : ' '),
        el('span', 'visually-hidden', `, ${roundName}: open the result`));
      strip.append(cell);
    }
    for (const r of data.rounds.filter(notRun)) {
      const cell = el('div', 'season-strip-cell is-upcoming'), head = el('small'), image = flag(r);
      if (image) head.append(image);
      head.append(code(r.round));
      cell.title = notRunNote(r);
      cell.append(head, el('b', null, '—'), el('span', 'season-strip-status', 'To come'));
      strip.append(cell);
    }
    strip.setAttribute('aria-label', 'Race-by-race results');
    strip.setAttribute('role', 'group');
    const counts = s.finish_counts, maxCount = Math.max(1, ...Object.values(counts));
    const dist = el('div', 'season-dist'); dist.style.setProperty('--team', teamColour(data.drivers[id]?.team));
    dist.setAttribute('aria-label', 'Race finishing positions');
    for (let p = 1; p <= 22; p++) {
      const n = counts[String(p)] || 0, col = el('div', 'season-dist-col'); col.dataset.tip = `P${p}\n${n} finish${n === 1 ? '' : 'es'}`;
      const stack = el('div', 'season-dist-stack'), bar = el('i'), share = n / maxCount * 100, count = el('span', null, n ? String(n) : '');
      bar.style.height = `${share}%`; count.style.bottom = `calc(${share}% + 3px)`;
      stack.append(count, bar);
      col.append(stack, el('small', null, String(p)));
      dist.append(col);
    }
    const positions = lineChart(s.position_after.map(p => p.round), [{id, colour: teamColour(data.drivers[id].team), label: driverName(data, id),
      values: s.position_after.map(p => p.position)}], {title: 'Championship position after each round', invert: true, min: 1, max: Math.max(5, ...s.position_after.map(p => p.position || 1)), height: 200});
    const legend = el('p', 'season-footnote', 'Grid → finish in each Grand Prix. DNF did not finish, DNS did not start, DSQ disqualified, NC not classified.');
    // Order: who (the head and the numbers), then the season round by round (finishes, then points), then the standing
    // (championship position beside the spread of finishes), then the comparisons (places gained, the teammate gap).
    const toolbar = el('div', 'season-toolbar'); toolbar.append(...[views, pick, stepper, versus].filter(Boolean));
    const extras = driverExtras(data, id, mateId).flatMap(node => (node.classList?.contains('season-two') && !node.querySelector('h3')?.textContent.startsWith('Positions') ? [...node.children] : [node]));
    const pointsCard = extras.find(node => node.querySelector?.('h3')?.textContent === 'Points per race');
    const rest = extras.filter(node => node !== pointsCard);
    const standingRow = el('div', 'season-two'); standingRow.append(card('Championship position', positions), card('Finishing positions', dist, el('p', 'season-footnote', 'Classified finishes only.')));
    return [toolbar, head, card('Race-by-race results', strip, legend), tiles, pointsCard, standingRow, ...rest].filter(Boolean);
  }
  const FIELD_STATS = {
    race: [['points', 'Points'], ['wins', 'Wins'], ['podiums', 'Podiums'], ['points_finishes', 'Points finishes'], ['average_finish', 'Average finish', true, 2],
      ['average_result', 'Average result', true, 2], ['finish_rate', 'Finish rate', false, 'pct'], ['retirements', 'Retirements', true], ['sprint_points', 'Sprint points'], ['gained', 'Places gained']],
    qualifying: [['poles', 'Poles'], ['front_rows', 'Front rows'], ['q3', 'Q3 appearances'], ['average_grid', 'Average grid', true, 2], ['best_qualifying', 'Best qualifying', true, 'P']],
  };
  function fieldTable(data) {
    // Every driver, every stat: a table in the Reliability look. Race or Qualifying pills choose the columns; each value
    // sits in a chip shaded by where it ranks in its column (deeper is better; for lower-is-better stats, lower is deeper).
    // Headers sort (best first, again for worst first, a third time back to points order). A row opens that driver above.
    const group = state.fieldGroup === 'qualifying' ? 'qualifying' : 'race';
    const stats = FIELD_STATS[group];
    const valueOf = (st, key) => key === 'gained'
      ? st.by_round.reduce((sum, r) => { const n = Number(r.finish); return sum + (r.grid && Number.isFinite(n) ? r.grid - n : 0); }, 0)
      : st[key];
    const show = (stat, v) => { const [key, , , fmt] = stat; if (!Number.isFinite(v)) return '—';
      return fmt === 'pct' ? `${Math.round(v * 100)}%` : fmt === 'P' ? `P${v}` : typeof fmt === 'number' ? v.toFixed(fmt) : key === 'gained' ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)}` : String(v); };
    const drivers = Object.entries(data.driver_stats).filter(([, st]) => st.starts);
    const range = stats.map(stat => { const v = drivers.map(([, st]) => valueOf(st, stat[0])).filter(Number.isFinite); return v.length ? [Math.min(...v), Math.max(...v)] : null; });
    const sort = state.fieldSort?.group === group ? state.fieldSort : group === 'race' ? {group, key: 'points', dir: 1} : null;
    const col = sort ? stats.findIndex(s => s[0] === sort.key) : -1;
    const rows = [...drivers].sort(([, x], [, y]) => {
      if (col >= 0) {
        const [key, , lower] = stats[col], vx = valueOf(x, key), vy = valueOf(y, key);
        if (!Number.isFinite(vx) || !Number.isFinite(vy)) return Number.isFinite(vx) ? -1 : Number.isFinite(vy) ? 1 : 0;
        const better = lower ? vx - vy : vy - vx;
        if (better) return sort.dir * better;
      }
      return y.points - x.points;
    });
    const table = el('table', 'season-table season-units season-field');
    const head = el('tr'), th0 = el('th', null, 'Driver'); th0.scope = 'col'; head.append(el('th', 'num season-field-rank', '#'), th0);
    const box = card('Driver statistics');
    const redraw = () => { const next = fieldTable(data); box.replaceWith(next); markTips(next); };
    stats.forEach(([key, label, lower], i) => {
      const th = el('th', 'num season-sortable'); th.scope = 'col';
      const b = el('button', 'season-sort-button', label); b.type = 'button'; b.setAttribute('aria-label', `Sort by ${label}`);
      if (i === col) th.setAttribute('aria-sort', (sort.dir === 1) === !lower ? 'descending' : 'ascending');
      if (lower) th.title = 'Lower is better';
      b.addEventListener('click', () => { state.fieldSort = i !== col ? {group, key, dir: 1} : sort.dir === 1 ? {group, key, dir: -1} : null; redraw(); });
      th.append(b); head.append(th);
    });
    const thead = el('thead'); thead.append(head); table.append(thead);
    const tb = el('tbody');
    rows.forEach(([id, st], n) => {
      const tr = el('tr', 'season-field-line'); if (state.driver === id) tr.setAttribute('aria-current', 'true');
      const open = el('button', 'season-row-toggle season-field-open'); open.type = 'button'; open.append(who(data, id, {team: false, family: true}));
      open.addEventListener('click', () => { state.driver = id; delete state.views.drivers; window.ApexUrl?.write('season', urlParams()); paint(() => renderDrivers(data)); });
      const name = el('td'); name.append(open);
      tr.append(el('td', 'num season-field-rank', String(n + 1)), name);
      stats.forEach((stat, i) => {
        const [key, , lower] = stat, v = valueOf(st, key), td = heatChip(el('td', 'num season-heat-cell', show(stat, v)));
        if (range[i] && Number.isFinite(v)) {
          const [lo, hi] = range[i], share = hi > lo ? (v - lo) / (hi - lo) : 0, heat = lower ? 1 - share : share;
          if (heat > 0) td.style.setProperty('--heat', String(heat));
        }
        tr.append(td);
      });
      tb.append(tr);
    });
    table.append(tb);
    const groupPills = el('div', 'season-segment season-zone-toggle'); groupPills.setAttribute('role', 'group'); groupPills.setAttribute('aria-label', 'Session');
    for (const [gid, text] of [['race', 'Race'], ['qualifying', 'Qualifying']]) {
      const btn = el('button', null, text); btn.type = 'button'; btn.setAttribute('aria-pressed', String(group === gid));
      btn.addEventListener('click', () => { if (group === gid) return; state.fieldGroup = gid; redraw(); });
      groupPills.append(btn);
    }
    box.append(groupPills, wrap(table), el('p', 'season-footnote', 'Drivers with at least one start. Deeper shading is better within the column (for average finish, grid and result, retirements and best qualifying, lower is better). Choose a column to sort, a driver to open them above.'));
    return box;
  }
  function driverExtras(data, id, mateId) {
    const s = data.driver_stats[id], colour = teamColour(data.drivers[id]?.team);
    const rounds = s.by_round.map(r => r.round), name = n => data.rounds.find(x => x.round === n)?.name || `Round ${n}`;
    const rows = s.by_round.map(r => {
      const n = Number(r.finish);
      return {grid: r.grid || null, finish: Number.isFinite(n) ? n : null,
        tip: `${name(r.round)}: ${r.grid ? 'P' + r.grid : 'pit lane'} → ${Number.isFinite(n) ? 'P' + n : r.finish || 'did not start'}`};
    });
    const gained = rows.filter(r => r.grid && r.finish).reduce((sum, r) => sum + (r.grid - r.finish), 0);
    const legend = el('div', 'season-legend');
    legend.append(el('span', null, 'Hollow: grid'), el('span', null, 'Filled: finish'), el('span', 'is-up', 'Green: places gained'), el('span', 'is-down', 'Red: places lost'), el('span', null, `Net ${gained >= 0 ? '+' : '−'}${Math.abs(gained)} places`));
    const gridCard = card('Positions gained', gridFinishChart(rounds, rows, colour), legend);
    let qualiCard = null;
    if (mateId) {
      const gaps = data.rounds.filter(r => r.qualifying.length).map(r => ({round: r.round, gap: qualiGap(r, id, mateId), name: r.name}));
      const values = gaps.map(g => (g.gap ? -g.gap.percent : null));
      const ahead = values.filter(v => v > 0).length, counted = values.filter(Number.isFinite).length, med = median(values);
      const chart = barChart(gaps.map(g => g.round), values, {height: 230, clip: true, colour: v => (v >= 0 ? colour : 'var(--ui-tertiary)'), format: v => signed(v, 2, '%'),
        tips: gaps.map(g => g.gap ? `${g.name} (${g.gap.session}, ${signed(-g.gap.seconds, 3, ' s')})` : g.name), title: 'Qualifying gap to teammate'});
      qualiCard = card(`Qualifying gap to ${family(data, mateId)}`, chart, el('p', 'season-footnote',
        `Above zero: faster than ${family(data, mateId)}, in % of a lap, from the last session both set a time in. Ahead ${ahead} of ${counted}; median ${med == null ? '—' : signed(med, 3, '%')}.`));
    }
    const race = s.by_round.map(r => r.race_points), sprint = s.by_round.map(r => r.sprint_points);
    const per = s.starts ? s.points / s.starts : 0;
    // The wide canvas only where the card spans a wide row: on a phone the single column draws the 640 one at a readable size.
    const pts = card('Points per race', barChart(rounds, race, {width: mateId && innerWidth > 760 ? 1280 : 640, height: 200, extra: sprint, colour: () => colour, tips: rounds.map(name), title: 'Points by round'}),
      el('p', 'season-footnote', `${per.toFixed(1)} points per Grand Prix weekend. The lighter top of a bar is sprint points.`));
    const two = el('div', 'season-two'); two.append(gridCard, qualiCard || pts);
    return qualiCard ? [two, pts] : [two];
  }

  // ----- head-to-head -----
  function renderH2H(data) {
    const order = data.standings.drivers.at(-1)?.table.map(e => e.id) || Object.keys(data.drivers);
    if (!state.a || !data.drivers[state.a]) state.a = order[0];
    if (!state.b || !data.drivers[state.b] || state.b === state.a) {
      const pair = mainPair(data, state.a);
      state.b = pair ? (pair.a === state.a ? pair.b : pair.a) : order.find(x => x !== state.a);
    }
    const a = state.a, b = state.b, sa = data.driver_stats[a], sb = data.driver_stats[b];
    const repaint = () => { window.ApexUrl?.write('season', urlParams()); paint(() => renderH2H(data)); };
    const toolbar = el('div', 'season-toolbar season-h2h-toolbar');
    // Between the pickers, a swap: the second driver becomes the first (left side, first colour) and the other way round.
    const swap = el('button', 'season-swap'); swap.type = 'button'; swap.setAttribute('aria-label', 'Swap the two drivers'); swap.title = 'Swap drivers';
    swap.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h10M10.5 3 13 5.5 10.5 8M13 10.5H3M5.5 8 3 10.5 5.5 13"/></svg>';
    swap.addEventListener('click', () => { [state.a, state.b] = [state.b, state.a]; repaint(); });
    toolbar.append(driverPicker(data, a, v => { state.a = v; if (state.b === v) state.b = null; repaint(); }, 'First driver'), swap,
      driverPicker(data, b, v => { state.b = v; repaint(); }, 'Second driver'));
    const result = compare(data, a, b);
    const ca = teamColour(data.drivers[a]?.team), cb0 = teamColour(data.drivers[b]?.team), cb = cb0 === ca ? (document.documentElement.dataset.theme === 'light' ? '#6b6b73' : '#a1a1aa') : cb0;   // a teammate in the same colour: a calm grey, not white (white bars glared beside the team colour)
    let rows = el('div', 'season-h2h');
    const face = (id, colour, mirrored) => {
      const side = el('div', `season-h2h-side${mirrored ? ' is-right' : ''}`); side.style.setProperty('--team', colour);
      const portrait = el('div', 'season-hero-portrait'); portrait.append(avatar(data, id, 'lg'));
      const ident = el('div', 'season-hero-id'); ident.append(el('h2', null, driverName(data, id)), teamTag(data, data.drivers[id]?.team));
      const st = data.driver_stats[id], pos = data.standings.drivers.at(-1)?.table.find(e => e.id === id)?.position;
      const line = el('div', 'season-hero-line');
      for (const [k, v] of [['Position', pos ? `P${pos}` : '\u2014'], ['Points', st?.points ?? 0], ['Wins', st?.wins ?? 0], ['Poles', st?.poles ?? 0]]) { const d = el('div'); d.append(el('b', null, String(v)), el('span', null, k)); line.append(d); }
      ident.append(line);
      side.append(portrait, ident);
      return side;
    };
    // The scoreboard: race weekends ahead large, then qualifying, race and sprint each as a split bar in the two drivers'
    // colours (the count on each side), and the median qualifying gap in words.
    const versus = el('div', 'season-h2h-score');
    versus.append(el('span', 'season-h2h-score-label', 'Race weekends ahead'), el('b', 'season-h2h-score-big', `${result.tally.race[0]} – ${result.tally.race[1]}`));
    const board = el('div', 'season-h2h-board');
    for (const [kind, label] of [['qualifying', 'Qualifying'], ['race', 'Race'], ['sprint', 'Sprint']]) {
      const [x, y] = result.tally[kind]; if (!(x + y)) continue;
      const row = el('div', 'season-h2h-tally'), bar = el('span', 'season-h2h-tally-bar'), fa = el('i'), fb = el('i');
      fa.style.flex = String(Math.max(x, .0001)); fb.style.flex = String(Math.max(y, .0001)); fa.style.background = ca; fb.style.background = cb;
      bar.append(fa, fb);
      row.append(el('b', x > y ? 'is-ahead' : null, String(x)), el('span', 'season-h2h-tally-name', label), el('b', y > x ? 'is-ahead' : null, String(y)), bar);
      board.append(row);
    }
    versus.append(board);
    const qGaps = data.rounds.map(r => qualiGap(r, a, b)).filter(Boolean);
    const qMedian = median(qGaps.map(g => g.seconds));
    if (qMedian != null) versus.append(el('span', 'season-h2h-pace', Math.abs(qMedian) < 0.0005 ? 'Level in qualifying' : `${driverCode(data, qMedian < 0 ? a : b)} quicker by ${Math.abs(qMedian).toFixed(3)} s`),
      el('small', 'season-muted', `median qualifying gap, ${qGaps.length} sessions`));
    const hero = el('div', 'season-h2h-hero'); hero.append(face(a, ca, false), versus, face(b, cb0, true));
    // Linear list rows: the measurement, then each driver's value either side of one split bar. The bar is the share of the
    // better quantity (for "lower is better" rows, the other driver's share of the total), so the longer side is the one ahead;
    // the leader's value is in the label colour and 590, the other in the secondary colour.
    let wonA = 0, wonB = 0;
    // The photo says who (the bars below carry the colour), so no colour dot.
    const nameCell = (id, colour, right) => { const n = el('span', `season-h2h-name${right ? ' is-right' : ''}`); n.append(avatar(data, id), el('b', null, family(data, id))); if (right) n.append(n.firstChild); return n; };
    const headRow = el('div', 'season-h2h-row season-h2h-head');
    headRow.append(nameCell(a, ca), el('span'), nameCell(b, cb0, true));
    rows.append(headRow);
    const section = title => rows.append(el('div', 'season-h2h-section', title));
    // Field rank of a driver_stats value among everyone who started (ties share the better rank).
    const starters = Object.values(data.driver_stats).filter(st => st.starts > 0);
    const fieldRank = (key, value, lower) => {
      if (!key || value == null) return null;
      const vals = starters.map(st => st[key]).filter(v => v != null);
      return 1 + vals.filter(v => (lower ? v < value : v > value)).length;
    };
    const ordinal = n => `${n}${(n % 100 > 10 && n % 100 < 14 ? '' : ['', 'st', 'nd', 'rd'][n % 10]) || 'th'}`;
    const metric = (label, va, vb, {lower = false, format = v => String(v), key = null} = {}) => {
      const row = el('div', 'season-h2h-row');
      const better = va == null || vb == null || va === vb ? 0 : (lower ? va < vb : va > vb) ? -1 : 1;
      if (better < 0) wonA++; else if (better > 0) wonB++;
      // Mirrored: each driver's bar grows outward from the label in the middle, its length that driver's share (the longer
      // side leads; for lower-is-better values the shares are swapped). The side behind is drawn faint.
      const bar = el('span', 'season-h2h-split');
      if (va != null && vb != null) {
        // One shared width, without a minimum-size stub that exaggerates zero.
        const x = Math.abs(va), y = Math.abs(vb), share = x + y === 0 ? .5 : lower ? y / (x + y) : x / (x + y);
        const fa = el('i'), fb = el('i');
        fa.style.flex = String(share); fb.style.flex = String(1 - share);
        fa.style.background = ca; fb.style.background = cb;
        fa.hidden = share === 0; fb.hidden = share === 1;
        bar.append(fa, fb);
        bar.title = `${family(data, a)} ${format(va)} · ${family(data, b)} ${format(vb)}`;
      }
      const name = el('span', 'season-h2h-label', label);
      if (lower) { name.title = 'Lower is better'; name.append(el('small', null, ' ↓')); }
      const valueCell = (v, cls) => {
        const cell = el('b', cls, v == null ? '—' : format(v)), rank = fieldRank(key, v, lower);
        // The value at the outer edge, its rank inside; every row keeps the rank's space so the values line up.
        const r = el('small', 'season-h2h-rank', rank ? ordinal(rank) : '');
        if (rank) r.title = `${ordinal(rank)} of ${starters.length} drivers this season`; else r.setAttribute('aria-hidden', 'true');
        if (cls.includes('is-right')) cell.prepend(r); else cell.append(r);
        return cell;
      };
      if (better===0 && va!=null && vb!=null) {
        bar.classList.add('is-tied');
        name.append(el('small','tie-label','Equal'));
      }
      row.append(valueCell(va, `season-h2h-value${better < 0 ? ' is-better' : ''}`), name,
        valueCell(vb, `season-h2h-value is-right${better > 0 ? ' is-better' : ''}`), bar);
      rows.append(row);
    };
    // Two cards, as the sessions are: Qualifying and Race. Each has its own name row and comparison rows, then a strip of
    // every round's margin (one dot per round, on the side of whoever was ahead).
    const freshRows = () => { const r = el('div', 'season-h2h'); const h = el('div', 'season-h2h-row season-h2h-head'); h.append(nameCell(a, ca), el('span'), nameCell(b, cb0, true)); r.append(h); return r; };
    rows = freshRows();
    metric('Qualifying ahead', result.tally.qualifying[0], result.tally.qualifying[1]);
    metric('Poles', sa.poles, sb.poles, {key: 'poles'});
    metric('Front rows', sa.front_rows, sb.front_rows, {key: 'front_rows'});
    metric('Q3 appearances', sa.q3, sb.q3, {key: 'q3'});
    // Each driver's qualifying sessions: how often they reached Q2 and Q3 (share of sessions they took part in), went out
    // in Q1, and their mean and median qualifying position (before grid penalties).
    const qualiOf = id => data.rounds.map(r => r.qualifying.find(x => x.driver === id)).filter(Boolean);
    const qa = qualiOf(a), qb = qualiOf(b);
    const share = (rows, test) => (rows.length ? rows.filter(test).length / rows.length : null);
    const inQ2 = q => Number.isFinite(q.q2) || (q.position && q.position <= 15), inQ3 = q => Number.isFinite(q.q3) || (q.position && q.position <= 10);
    const pct = v => `${Math.round(v * 100)}%`;
    metric('Reached Q3', share(qa, inQ3), share(qb, inQ3), {format: pct});
    metric('Reached Q2', share(qa, inQ2), share(qb, inQ2), {format: pct});
    metric('Out in Q1', qa.filter(q => !inQ2(q)).length, qb.filter(q => !inQ2(q)).length, {lower: true});
    const places = rows => rows.map(q => q.position).filter(Number.isFinite);
    const meanOf = v => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : null);
    metric('Mean qualifying', meanOf(places(qa)), meanOf(places(qb)), {lower: true, format: v => v.toFixed(2)});
    metric('Median qualifying', median(places(qa)), median(places(qb)), {lower: true, format: v => (Number.isInteger(v) ? `P${v}` : `P${v.toFixed(1)}`)});
    if (sa.best_qualifying && sb.best_qualifying) metric('Best qualifying', sa.best_qualifying, sb.best_qualifying, {lower: true, format: v => `P${v}`});
    metric('Average grid', sa.average_grid, sb.average_grid, {lower: true, format: v => v.toFixed(2), key: 'average_grid'});
    const qualiRows = rows;
    rows = freshRows();
    metric('Race ahead', result.tally.race[0], result.tally.race[1]);
    if (result.weekends.some(w => w.raceMechanical)) metric('Race ahead, car failures left out', result.clean[0], result.clean[1]);
    if (result.tally.sprint[0] + result.tally.sprint[1]) metric('Sprint ahead', result.tally.sprint[0], result.tally.sprint[1]);
    metric('Points', sa.points, sb.points, {key: 'points'});
    metric('Wins', sa.wins, sb.wins, {key: 'wins'});
    metric('Podiums', sa.podiums, sb.podiums, {key: 'podiums'});
    metric('Points finishes', sa.points_finishes, sb.points_finishes, {key: 'points_finishes'});
    metric('Average finish', sa.average_finish, sb.average_finish, {lower: true, format: v => v.toFixed(2), key: 'average_finish'});
    // Median classified finish, and places gained from the grid per classified finish.
    const raceOf = id => data.rounds.map(r => r.race.find(x => x.driver === id)).filter(x => x?.position);
    const ra = raceOf(a), rb = raceOf(b);
    metric('Median finish', median(ra.map(x => x.position)), median(rb.map(x => x.position)), {lower: true, format: v => (Number.isInteger(v) ? `P${v}` : `P${v.toFixed(1)}`)});
    const gained = rows => { const g = rows.filter(x => x.grid > 0); return g.length ? g.reduce((t, x) => t + (x.grid - x.position), 0) / g.length : null; };
    metric('Places gained per race', gained(ra), gained(rb), {format: v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`});
    if (sa.finish_rate != null && sb.finish_rate != null) metric('Finish rate', sa.finish_rate, sb.finish_rate, {format: v => `${Math.round(v * 100)}%`, key: 'finish_rate'});
    metric('Best finish', sa.best_finish, sb.best_finish, {lower: true, format: v => `P${v}`});
    metric('Retirements', sa.retirements, sb.retirements, {lower: true, key: 'retirements'});
    const raceRows = rows;
    // The strips: qualifying gap in seconds (last part both ran), race margin in finishing places.
    const qMargins = data.rounds.map(r => { const g = qualiGap(r, a, b); return g ? {round: r, v: -g.seconds, tip: `${r.name} (${g.session})\n${driverCode(data, g.seconds <= 0 ? a : b)} quicker by ${Math.abs(g.seconds).toFixed(3)} s`} : null; }).filter(Boolean);
    const rMargins = data.rounds.filter(r => r.race?.length).map(r => {
      const x = r.race.find(e => e.driver === a), y = r.race.find(e => e.driver === b);
      if (!x?.position || !y?.position) return null;
      return {round: r, v: y.position - x.position, tip: `${r.name}\n${driverCode(data, a)} P${x.position} · ${driverCode(data, b)} P${y.position}`};
    }).filter(Boolean);
    const qualiCard = card('Qualifying', qualiRows, el('p', 'season-chart-sub', 'Gap at each round · seconds'), marginStrip(qMargins, ca, cb, {unit: ' s', digits: 2, cap: 1, a: driverCode(data, a), b: driverCode(data, b)}));
    const raceCard = card('Race', raceRows, el('p', 'season-chart-sub', 'Margin at each round · finishing places, both classified'), marginStrip(rMargins, ca, cb, {unit: '', digits: 0, cap: 15, a: driverCode(data, a), b: driverCode(data, b)}));
    const sessionCards = el('div', 'season-two season-h2h-sessions'); sessionCards.append(qualiCard, raceCard);
    // Each weekend as a grid (the Recent form look): rounds across, then three rows. Qualifying: the gap in seconds, filled
    // in the quicker driver's colour, deeper for a bigger gap. Then each driver's race finish in the Standings grid colours.
    const weeks = el('table', 'season-table season-matrix season-grid season-h2h-grid');
    const gapMax = Math.max(0.3, Math.min(1, Math.max(...data.rounds.map(r => Math.abs(qualiGap(r, a, b)?.seconds ?? 0)))));
    const ghead = el('tr'); ghead.append(el('th', null, ''));
    for (const r of data.rounds) { const th = el('th', 'num'); th.append(roundLink(data, r)); ghead.append(th); }
    // The season's count, pinned at the right: qualifying sessions ahead (first–second), then each driver's race weekends ahead.
    const aheadHead = pin(el('th', 'num', 'Ahead')); aheadHead.title = 'Sessions each driver was ahead (qualifying, then race weekends); on the gap row, the median gap'; ghead.append(aheadHead);
    const gthead = el('thead'); gthead.append(ghead); weeks.append(gthead);
    const gbody = el('tbody');
    // Every weekend in five rows: each driver's qualifying place, the gap between them right under those, then each
    // driver's race finish (the small number their sprint finish). The pinned column counts the sessions each was ahead.
    const label = id => { const th = el('th'); th.scope = 'row'; th.append(who(data, id, {code: true, team: false})); return th; };
    // A section's own header row: its name in the first column, the rest of the row left clear.
    const sectionRow = name => { const tr = el('tr', 'season-section-row'); const th = el('th', null, name); th.scope = 'rowgroup'; tr.append(th); for (let i = 0; i < data.rounds.length; i++) tr.append(el('td')); tr.append(pin(el('td'))); return tr; };  // the pinned column runs unbroken through it
    gbody.append(sectionRow('Qualifying'));
    for (const id of [a, b]) {
      const tr = el('tr'); tr.append(label(id));
      for (const r of data.rounds) {
        const td = el('td', 'num');
        if (notRun(r)) { td.classList.add('is-upcoming'); tr.append(td); continue; }
        const q = r.qualifying.find(x => x.driver === id);
        if (q) {
          td.dataset.tone = !q.position ? 'out' : q.position === 1 ? 'win' : q.position <= 10 ? 'points' : 'none';
          td.append(el('span', null, q.position ? String(q.position) : '–'));
          td.title = `${r.name}: ${driverCode(data, id)} qualified ${q.position ? 'P' + q.position : 'without a time'}`;
        } else td.textContent = '—';
        tr.append(td);
      }
      tr.append(pin(el('td', 'num season-strong', String(result.tally.qualifying[id === a ? 0 : 1]))));
      gbody.append(tr);
    }
    const qRow = el('tr', 'season-gap-row'), qHead = el('th', null, 'Gap'); qHead.scope = 'row'; qRow.append(qHead);
    for (const r of data.rounds) {
      const g = !notRun(r) && qualiGap(r, a, b), td = el('td', 'num');
      if (notRun(r)) td.classList.add('is-upcoming');
      else if (g) {
        const quick = g.seconds <= 0 ? a : b;
        // The quicker driver's colour says who (the key above the grid names the colours); the pill holds the gap only.
        td.textContent = Math.abs(g.seconds) < 0.0005 ? '0.000' : Math.abs(g.seconds).toFixed(Math.abs(g.seconds) < 10 ? 3 : 1);
        td.classList.add('is-heat'); td.style.setProperty('--team', quick === a ? ca : cb);
        td.style.setProperty('--heat', String(0.35 + 0.3 * Math.min(Math.abs(g.seconds), gapMax) / gapMax));   // the quicker driver's colour reads at a glance; capped so text stays readable on a white team colour
        td.title = `${r.name}, ${g.session}: ${driverCode(data, quick)} quicker by ${Math.abs(g.seconds).toFixed(3)} s`;
      } else td.textContent = '—';
      qRow.append(td);
    }
    const medianGap = median(data.rounds.map(r => qualiGap(r, a, b)?.seconds).filter(Number.isFinite));
    const gapTotal = pin(el('td', 'num season-strong', medianGap == null ? '—' : `${Math.abs(medianGap).toFixed(3)}`)); if (medianGap != null) gapTotal.title = `Median gap: ${driverCode(data, medianGap <= 0 ? a : b)} quicker`;
    qRow.append(gapTotal);
    gbody.append(qRow);
    gbody.append(sectionRow('Race'));
    for (const id of [a, b]) {
      const tr = el('tr'); tr.append(label(id));
      for (const r of data.rounds) {
        const td = el('td', 'num');
        if (notRun(r)) { td.classList.add('is-upcoming'); tr.append(td); continue; }
        const x = r.race.find(e => e.driver === id), n = x?.position;
        td.textContent = !x ? '—' : n ? String(n) : x.status === 'Did not start' ? 'DNS' : 'DNF';
        td.dataset.tone = !x ? 'none' : !n ? 'out' : n === 1 ? 'win' : n <= 3 ? 'podium' : x.points > 0 ? 'points' : 'none';
        const w = result.weekends.find(e => e.round === r.round);
        // The sprint finish, small, as in Results by round (sprint weekends only).
        const sprint = r.sprint?.find(e => e.driver === id);
        if (sprint?.position) td.append(el('sup', null, String(sprint.position)));
        td.title = `${r.name}: ${driverCode(data, id)} ${!x ? 'did not race' : n ? 'P' + n : x.status}${w?.raceMechanical && !n ? ' (car failure)' : ''}${sprint ? ` · sprint ${sprint.position ? 'P' + sprint.position : sprint.status}` : ''}`;
        tr.append(td);
      }
      tr.append(pin(el('td', 'num season-strong', String(result.tally.race[id === a ? 0 : 1]))));
      gbody.append(tr);
    }
    const pRow = el('tr', 'season-gap-row'), pHead = el('th', null, 'Points'); pHead.scope = 'row'; pRow.append(pHead);
    const pointsMax = Math.max(1, ...data.rounds.map(r => Math.abs(roundPoints(r, 'driver', a) - roundPoints(r, 'driver', b))));
    let pointsA = 0, pointsB = 0;
    for (const r of data.rounds) {
      const td = el('td', 'num');
      if (notRun(r)) { td.classList.add('is-upcoming'); pRow.append(td); continue; }
      const pa = roundPoints(r, 'driver', a), pb = roundPoints(r, 'driver', b), diff = pa - pb;
      pointsA += pa; pointsB += pb;
      if (!pa && !pb) td.textContent = '—';
      else if (!diff) { td.textContent = 'level'; td.classList.add('season-muted'); }
      else {
        const more = diff > 0 ? a : b;
        td.textContent = `+${Math.abs(diff)}`;
        td.classList.add('is-heat'); td.style.setProperty('--team', more === a ? ca : cb);
        td.style.setProperty('--heat', String(0.35 + 0.3 * Math.abs(diff) / pointsMax));
      }
      td.title = `${r.name}: ${driverCode(data, a)} ${pa} pts · ${driverCode(data, b)} ${pb} pts (race and sprint)`;
      pRow.append(td);
    }
    const pTotal = pin(el('td', 'num season-strong', pointsA === pointsB ? 'level' : `+${Math.abs(pointsA - pointsB)}`));
    pTotal.title = `Season: ${driverCode(data, a)} ${pointsA} pts · ${driverCode(data, b)} ${pointsB} pts`;
    pRow.append(pTotal);
    gbody.append(pRow);
    weeks.append(gbody);
    // Every teammate battle, one compact row per pairing: the pair, the three scores (weekends ahead, each with a thin split
    // bar in the team colour, the leader's number bright), the median qualifying gap and their season points. A row opens
    // that pairing; the pair being compared is marked.
    const battles = el('table', 'season-table season-battles-table');
    const bh = el('tr');
    bh.append(el('th', null, 'Teammates'), el('th', 'num', 'Qualifying'), el('th', 'num', 'Race'), el('th', 'num', 'Sprint'), el('th', 'num', 'Quali gap'), el('th', 'num', 'Season points'));
    bh.children[4].title = 'Median qualifying gap over the sessions both set a time in the same part';
    const bthead = el('thead'); bthead.append(bh); battles.append(bthead);
    const btb = el('tbody');
    const score = (x, y, colour) => {
      const td = el('td', 'num season-battle-score');
      if (!(x + y)) { td.textContent = '—'; return td; }
      const nums = el('span'); nums.append(el('b', x > y ? 'is-better' : null, String(x)), el('span', 'season-muted', '–'), el('b', y > x ? 'is-better' : null, String(y)));
      const bar = el('i'); bar.style.setProperty('--share', `${(x / (x + y) * 100).toFixed(1)}%`); bar.style.setProperty('--team', colour);
      td.append(nums, bar); return td;
    };
    // The driver with the better record (race weekends ahead, then qualifying) is named first, so every row reads leader
    // on the left: bright numbers and the solid part of each bar line up down the table.
    // Teams in the latest constructors' standings order; within a team, the pair with the most weekends together first.
    const teamRank = new Map((data.standings.teams?.at(-1)?.table || []).map(e => [e.id, e.position]));
    const ordered = data.teammates.map(q => {
      const t = compare(together(data, q), q.a, q.b).tally, swap = t.race[1] > t.race[0] || (t.race[1] === t.race[0] && t.qualifying[1] > t.qualifying[0]);
      return swap ? {...q, a: q.b, b: q.a} : q;
    }).sort((x, y) => (teamRank.get(x.team) ?? 99) - (teamRank.get(y.team) ?? 99) || together(data, y).rounds.length - together(data, x).rounds.length);
    for (const p of ordered) {
      const tr = el('tr', 'season-battle-row'), colour = teamColour(p.team);
      if (p.a === a && p.b === b || p.a === b && p.b === a) tr.setAttribute('aria-current', 'true');
      const open = el('button', 'season-row-toggle season-battle-open'); open.type = 'button';
      const mark = teamMark(data, p.team);
      open.append(mark, who(data, p.a, {code: true, team: false}), el('span', 'season-muted', 'vs'), who(data, p.b, {code: true, team: false}));
      open.append(el('span', 'visually-hidden', `, ${teamName(data, p.team)}. Compare this pair.`));
      const name = el('td'); name.append(open);
      const view = together(data, p);
      const gaps = view.rounds.map(r => qualiGap(r, p.a, p.b)?.seconds).filter(Number.isFinite), gm = median(gaps);
      const gap = el('td', 'num season-battle-gap', gm == null ? '—' : `${driverCode(data, gm <= 0 ? p.a : p.b)} ${Math.abs(gm).toFixed(3)} s`);
      const pts = view === data ? [data.driver_stats[p.a]?.points ?? 0, data.driver_stats[p.b]?.points ?? 0] : [pointsIn(data, view, p.a), pointsIn(data, view, p.b)];
      const ptsCell = el('td', 'num season-battle-points'); ptsCell.append(el('b', pts[0] > pts[1] ? 'is-better' : null, String(pts[0])), el('span', 'season-muted', '–'), el('b', pts[1] > pts[0] ? 'is-better' : null, String(pts[1])));
      const t = compare(view, p.a, p.b).tally;   // the same counting as the comparison below, over their weekends together
      if (view !== data) open.append(el('small', 'season-muted season-battle-span', `${view.rounds.length} weekend${view.rounds.length === 1 ? "" : "s"} together`));
      tr.append(name, score(...t.qualifying, colour), score(...t.race, colour), score(...t.sprint, colour), gap, ptsCell);
      tr.addEventListener('click', () => { state.a = p.a; state.b = p.b; delete state.views.h2h; repaint(); });   // the button's click bubbles here; a pair opens on Overview
      btb.append(tr);
    }
    battles.append(btb);
    const allBattles = card('Teammate head-to-heads', wrap(battles), el('p', 'season-footnote', 'Weekends each driver finished ahead of their teammate (first-named driver first), the median qualifying gap, and each driver’s season points, including any scored for another team. Choose a pair to compare them below.'));
    // Views: Overview (the scoreboard and every weekend), Sessions (qualifying and race in detail), Pace (race and practice
    // pace, loaded only when shown), Points (the points gap and finishes), All teammates (every pairing, to pick from).
    const H2H_VIEWS = [['overview', 'Overview'], ['sessions', 'Sessions'], ['pace', 'Pace'], ['points', 'Points'], ['battles', 'All teammates']];
    toolbar.prepend(viewPills('h2h', H2H_VIEWS, () => paint(() => renderH2H(data))));
    const view = pageView('h2h', H2H_VIEWS);
    // Overview shows the full hero; the other views a compact one (names, numbers and the score, no portraits or bars), so
    // their own cards start near the top instead of below a third of a screen of repeated header.
    if (view !== 'overview') hero.classList.add('is-compact');
    if (view === 'sessions') return [toolbar, hero, sessionCards];
    if (view === 'pace') { const paceTwo = el('div', 'season-two'); paceTwo.append(h2hPace(data, a, b, ca, cb), practicePace(data, a, b, ca, cb)); return [toolbar, hero, paceTwo]; }
    if (view === 'points') return [toolbar, hero, h2hExtras(data, a, b, ca, cb)];
    if (view === 'battles') return [toolbar, allBattles];
    const colourKey = el('div', 'season-legend season-h2h-key');
    for (const [id, colour] of [[a, ca], [b, cb]]) { const k = el('span', null, driverName(data, id)); k.dataset.tone = 'custom'; k.style.setProperty('--tone', colour); colourKey.append(k); }
    return [toolbar, hero, card('Race-by-race', colourKey, wrap(weeks), el('p', 'season-footnote', `Each driver’s qualifying place (purple pole, bright into Q3, grey out before Q3), then the gap between them in the last session both set a time in, filled in the quicker driver’s colour (deeper for a bigger gap; ${gapMax.toFixed(1)} s or more is the deepest). Race: each driver’s finish (the small number their sprint finish), purple a win, green a podium, white points, red a retirement; then who scored more that weekend, race and sprint, and by how many points.`))];
  }
  // Head-to-head pace: the two drivers' rolling race and qualifying pace and typical top speed (from Form's data), and
  // their race pace at every round. Filled in when the race analysis has loaded.
  function h2hPace(data, a, b, ca, cb) {
    const box = card('Pace', el('p', 'season-muted', 'Loading the race analysis…'));
    const done = data.rounds.filter(r => r.race?.length);
    loadForm(state.year, data).then(form => {
      if (state.a !== a || state.b !== b) return;
      const quali = qualiGapsByRound(done);
      const secs = (perRound, id) => {
        const kept = new Set(trimOutliers(done.filter(r => Number.isFinite(perRound[r.round]?.[id])).map(r => [r.round, perRound[r.round][id]])).kept.map(([n]) => n));
        return done.filter(r => kept.has(r.round)).map(r => [r.round, perRound[r.round][id] / 100 * (Number.isFinite(poleSeconds(r)) ? poleSeconds(r) : 90)]);
      };
      const raceA = secs(form.race || {}, a), raceB = secs(form.race || {}, b), qA = secs(quali, a), qB = secs(quali, b);
      const rows = el('div', 'season-h2h-pace-rows');
      // Each line: the measure, both drivers' values, and who is quicker by how much.
      const line = (label, va, vb, {unit = ' s', digits = 3, higher = false, note = ''} = {}) => {
        if (va == null && vb == null) return;
        const row = el('div'), diff = va != null && vb != null ? (higher ? va - vb : vb - va) : null;
        const aBetter = diff != null && diff > 0, bBetter = diff != null && diff < 0;
        const v = (x, better, colour) => { const n = el('b', better ? 'is-better' : null, x == null ? '—' : `${x.toFixed(digits)}${unit}`); n.style.setProperty('--tone', colour); return n; };
        const verdict = diff == null ? '' : Math.abs(diff) < 10 ** -digits ? 'level' : `${driverCode(data, aBetter ? a : b)} by ${Math.abs(diff).toFixed(digits)}${unit}`;
        // What the measure means goes in the label's tooltip, not in the verdict column, which keeps to one short line.
        const name = el('span', 'season-muted', label); if (note) { name.dataset.tip = `${label}: ${note}`; name.classList.add('has-tip'); }
        row.append(name, v(va, aBetter, ca), v(vb, bBetter, cb), el('small', 'season-muted', verdict));
        rows.append(row);
      };
      const head = el('div', 'season-h2h-pace-head');
      head.append(el('span'), paceHead(data, a), paceHead(data, b), el('span'));
      rows.append(head);
      line('Rolling race pace', rolling(raceA,form.weights), rolling(raceB,form.weights), {note: 'gap to each race’s quickest, recent races weigh more'});
      line('Season race pace', rolling(raceA,form.weights,1), rolling(raceB,form.weights,1));
      line('Rolling qualifying pace', rolling(qA), rolling(qB), {note: 'gap to pole'});
      // Pace at every round, both drivers on one scale (lower is quicker): race or qualifying, chosen by pills. The scale
      // runs from zero to the next half second above the largest gap shown, so no point is cut off.
      const at = (list, n) => list.find(([m]) => m === n)?.[1] ?? null;
      const paceChart = kind => {
        const [la, lb] = kind === 'qualifying' ? [qA, qB] : [raceA, raceB];
        const rounds = done.map(r => r.round).filter(n => at(la, n) != null || at(lb, n) != null);
        if (rounds.length < 2) return el('p', 'season-muted', 'Not enough rounds yet.');
        const top = Math.max(.5, Math.ceil(Math.max(...[...la, ...lb].map(([, v]) => v)) * 2) / 2);
        const traceColour = colour => document.documentElement.dataset.theme === 'light'
          ? `color-mix(in srgb, ${colour} 55%, var(--ui-label))` : colour;
        return lineChart(rounds, [
          {id: a, label: driverCode(data, a), short: driverCode(data, a), colour: traceColour(ca), values: rounds.map(n => at(la, n))},
          {id: b, label: driverCode(data, b), short: driverCode(data, b), colour: traceColour(cb), values: rounds.map(n => at(lb, n))}],
        {title: kind === 'qualifying' ? 'Qualifying pace by round' : 'Race pace by round', height: 240, endLabels: 2, min: 0, max: top, format: v => `+${v.toFixed(1)}`, area: true});
      };
      const kind = state.h2hPaceKind === 'qualifying' ? 'qualifying' : 'race';
      const pills = el('div', 'season-segment season-zone-toggle'); pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', 'Pace chart');
      const chartSlot = el('div'), chartTitle = el('h4', 'season-report-title');
      const drawPace = k => {
        chartTitle.textContent = k === 'qualifying' ? 'Qualifying pace at each round · seconds behind pole, lower is quicker' : 'Race pace at each round · seconds behind the quickest, lower is quicker';
        chartSlot.replaceChildren(paceChart(k)); markTips(chartSlot);
        pills.querySelectorAll('button').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.kind === k)));
      };
      for (const [id, label] of [['race', 'Race'], ['qualifying', 'Qualifying']]) {
        const btn = el('button', null, label); btn.type = 'button'; btn.dataset.kind = id;
        btn.addEventListener('click', () => { state.h2hPaceKind = id; drawPace(id); });
        pills.append(btn);
      }
      drawPace(kind);
      box.replaceChildren(el('h3', null, 'Pace'), rows, pills, chartTitle, chartSlot,
        el('p', 'season-footnote', 'Race pace: each driver’s clean-air pace in Car performance’s race analysis, as a gap to the quickest driver in that race, in seconds on that weekend’s pole lap. Qualifying pace: best lap against pole.'));
      markTips(box);
    }).catch(() => box.replaceChildren(el('h3', null, 'Pace'), el('p', 'season-muted', 'The race analysis is not available here yet.')));
    return box;
  }

  // One dot per round on a horizontal axis centred on zero: right of centre the first driver was ahead, left the second
  // (each in their colour); dots at the same spot stack. A margin beyond `cap` sits at the edge with an arrow.
  function marginStrip(points, ca, cb, {unit = '', digits = 2, cap = 1, a = '', b = ''} = {}) {
    if (!points.length) return el('p', 'season-muted', 'No rounds to compare yet.');
    // A dot histogram: every round a dot at its margin, rounds with the same margin stacked upward from the axis, so a
    // column's height is how many rounds ended that way.
    const W = 560, mid = W / 2, half = W / 2 - 28, r = 4.5, step = r * 2.2;
    const x = v => mid + Math.max(-1, Math.min(1, v / cap)) * half;
    const placed = [], stacks = [];
    for (const p of [...points].sort((m, n) => Math.abs(m.v) - Math.abs(n.v))) {
      const px = x(p.v); let k = 0;
      while (placed.some(([qx, qk]) => qk === k && Math.abs(qx - px) < r * 2.05)) k++;
      placed.push([px, k]); stacks.push([p, px, k]);
    }
    // Room above for the side labels, below for the numbered axis.
    const tall = Math.max(...stacks.map(([, , k]) => k)) + 1, H = Math.max(96, 26 + tall * step + 34), base = H - 34;
    let svg = `<svg class="season-chart season-strip-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="Margin at each round">`;
    svg += `<line class="grid" x1="${mid}" x2="${mid}" y1="6" y2="${base + 4}"/><line class="grid strip-axis" x1="${mid - half}" x2="${mid + half}" y1="${base + r + 3}" y2="${base + r + 3}"/>`;
    // Numbered ticks: five steps each side of zero (places, or tenths of the cap in seconds), the margin without a sign.
    const tickStep = cap >= 10 ? 5 : cap / 2, ticks = [];
    for (let v = -cap; v <= cap + 1e-9; v += tickStep) ticks.push(Math.round(v * 100) / 100);
    for (const v of ticks) {
      const tx = x(v).toFixed(1);
      svg += `<line class="grid" x1="${tx}" x2="${tx}" y1="${base + r + 3}" y2="${base + r + 8}"/><text class="axis strip-tick" x="${tx}" y="${base + r + 20}" text-anchor="middle">${v === 0 ? '0' : `${Math.abs(v)}${unit.trim() ? unit.trim() : ''}`}</text>`;
    }
    for (const [p, px, k] of stacks) {
      const py = base - k * step;
      const colour = p.v > 0 ? ca : p.v < 0 ? cb : 'var(--ui-tertiary)';
      svg += `<circle class="strip-dot${Math.abs(p.v) > cap ? ' is-beyond' : ''}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" style="--c:${esc(colour)}" data-tip="${esc(p.tip)}"/>`;
    }
    svg += `<text class="label strip-side" x="${mid - half}" y="12" text-anchor="start" style="fill:${esc(cb)}">← ${esc(b)} ahead</text><text class="label strip-side" x="${mid + half}" y="12" text-anchor="end" style="fill:${esc(ca)}">${esc(a)} ahead →</text>`;
    const med = median(points.map(p => p.v));
    svg += `</svg>`;
    const box = el('div', 'season-strip-wrap'); box.append(htmlNode(svg));
    box.append(el('p', 'season-footnote', med == null ? '' : `Median ${med === 0 ? 'level' : `${med > 0 ? a : b} ahead by ${Math.abs(med).toFixed(digits)}${unit}`} over ${points.length} rounds.`));
    return box;
  }
  // Each Grand Prix contributes one signed position margin. Unclassified results have a separate marker.
  function battleLog(data, a, b, ca, cb) {
    const kind = state.battleKind === 'qualifying' ? 'qualifying' : 'race';
    const rows = r => (kind === 'qualifying' ? r.qualifying : r.race) || [];
    const rounds = data.rounds.filter(r => rows(r).length);
    const W = 760, H = 360, L = 40, R = 16, T = 14, B = 48;
    const pts = rounds.map((r, i) => {
      const p = rows(r).find(e => e.driver === a), q = rows(r).find(e => e.driver === b);
      if (p?.position && q?.position) return {i, r, v: q.position - p.position, p, q};
      if (p?.position && q) return {i, r, edge: 1, p, q};
      if (q?.position && p) return {i, r, edge: -1, p, q};
      return {i, r, none: true};
    });
    const most = Math.max(5, ...pts.filter(p => p.v != null).map(p => Math.abs(p.v)));
    const cap = Math.ceil(most / 5) * 5;
    const slot = (W - L - R) / Math.max(1, rounds.length), barWidth = Math.min(24, slot * .64);
    const E = cap + Math.max(2.5, cap * .2), x = i => L + (i + .5) * slot, y = v => T + (E - v) / (E * 2) * (H - T - B);
    let svg = `<svg class="season-chart season-battle-log" viewBox="0 0 ${W} ${H}" role="img" aria-label="${kind === 'qualifying' ? 'Qualifying' : 'Race'} margin at each round">`;
    for (let t = -cap; t <= cap; t += 5) svg += `<line class="grid${t === 0 ? ' is-zero' : ''}" x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="axis" x="${L - 8}" y="${(y(t) + 3.5).toFixed(1)}" text-anchor="end">${t === 0 ? '0' : Math.abs(t)}</text>`;
    const zero = y(0);
    for (const p of pts) {
      if (p.v != null) {
        const colour = p.v > 0 ? ca : p.v < 0 ? cb : 'var(--ui-tertiary)';
        const top = Math.min(y(p.v), zero), height = Math.abs(y(p.v) - zero);
        svg += `<rect class="battle-bar" x="${(x(p.i) - barWidth / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${height || 2}" style="--c:${esc(colour)}"/>`;
      } else if (p.edge) {
        const up = p.edge > 0, ty = y(up ? cap + (E - cap) / 2 : -cap - (E - cap) / 2), cx = x(p.i), colour = up ? ca : cb;
        svg += `<path class="battle-edge" style="--c:${esc(colour)}" d="M${(cx - 6).toFixed(1)} ${(ty + (up ? 5 : -5)).toFixed(1)}L${(cx + 6).toFixed(1)} ${(ty + (up ? 5 : -5)).toFixed(1)}L${cx.toFixed(1)} ${(ty + (up ? -6 : 6)).toFixed(1)}Z"/>`;
      }
      const fin = e => (!e ? '\u2014' : e.position ? `P${e.position}` : kind === 'qualifying' ? 'no time' : 'DNF');
      let tip = `${p.r.name}\n${driverCode(data, a)}  ${fin(p.p)}\n${driverCode(data, b)}  ${fin(p.q)}`;
      if (p.v) tip += `\n${driverCode(data, p.v > 0 ? a : b)} ahead by ${Math.abs(p.v)} ${Math.abs(p.v) === 1 ? 'place' : 'places'}`;
      if (kind === 'qualifying') { const g = qualiGap(p.r, a, b); if (g) tip += `\nGap  ${Math.abs(g.seconds).toFixed(3)} s (${g.session})`; }
      svg += `<rect class="hit" x="${(x(p.i) - slot / 2).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${H - T - B}" data-tip="${esc(tip)}"/>`;
    }
    svg += `<text class="label battle-side" x="${W - R}" y="${(y(E) + 11).toFixed(1)}" text-anchor="end">${esc(driverCode(data, a))} ahead \u2191</text><text class="label battle-side" x="${W - R}" y="${(y(-E) - 5).toFixed(1)}" text-anchor="end">${esc(driverCode(data, b))} ahead \u2193</text>`;
    const chart = htmlNode(svg + xLabels(rounds.map(r => r.round), x, H, slot) + '</svg>');
    const [wa, wb] = [pts.filter(p => p.v > 0 || p.edge > 0).length, pts.filter(p => p.v < 0 || p.edge < 0).length];
    const pills = el('div', 'season-segment season-zone-toggle'); pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', 'Session');
    const box = card('Gap to teammate', pills,
      el('p', 'season-chart-sub', `${kind === 'qualifying' ? 'Qualifying' : 'Race'} margin at each round, in places \u00b7 ${driverCode(data, a)} ahead ${wa}, ${driverCode(data, b)} ahead ${wb}`), chart,
      el('p', 'season-footnote', `Bars show the gap in places. Above zero, ${family(data, a)} led. Below zero, ${family(data, b)} led. A triangle means only one driver ${kind === 'qualifying' ? 'set a time' : 'was classified'}.`));
    for (const [id, label] of [['race', 'Race'], ['qualifying', 'Qualifying']]) {
      const btn = el('button', null, label); btn.type = 'button'; btn.setAttribute('aria-pressed', String(kind === id));
      btn.addEventListener('click', () => {
        if (kind === id) return;
        state.battleKind = id;
        const next = battleLog(data, a, b, ca, cb);
        box.replaceWith(next); markTips(next);
        next.querySelector('button[aria-pressed="true"]')?.focus({preventScroll: true});
      });
      pills.append(btn);
    }
    return box;
  }
  // Practice pace: each driver's best timed lap in every practice session of the last six weekends (the published session
  // data), as the gap between the two. The latest weekend session by session, then every session as a strip.
  const practiceCache = new Map();
  function loadPractice(data) {
    const request = window.apexDataRequest, year = data.year;
    if (practiceCache.has(year)) return practiceCache.get(year);
    const job = typeof request !== 'function' ? Promise.resolve([]) : Promise.all([seasonEvents(year), loadSeasonPace(year)]).then(([events, summary]) => {
      const rounds = data.rounds.filter(r => r.race?.length), jobs = [];
      for (const r of rounds) for (const name of ['Practice 1', 'Practice 2', 'Practice 3']) {
        const event = events.find(e => e.round === r.round);
        if (event && (event.sessions || []).includes(name)) jobs.push({r, name, event});
      }
      const out = [], queue = [...jobs];
      return Promise.all(Array.from({length: 4}, async () => {
        while (queue.length) {
          const {r, name, event} = queue.shift();
          const known = summary?.practice?.[r.round]?.[name];
          if (known) { out.push({r, name, best: known}); continue; }
          const session = await request('/api/session?' + new URLSearchParams({year, gp: event.name, session: name, round: r.round})).catch(() => null);
          const best = {};
          for (const d of session?.drivers || []) {
            const t = (d.laps || []).filter(ApexLapRules.timed).map(l => l.time);
            if (t.length) best[d.code] = Math.min(...t);
          }
          out.push({r, name, best});
        }
      })).then(() => out.sort((m, n) => m.r.round - n.r.round || m.name.localeCompare(n.name)));
    });
    practiceCache.set(year, job);
    return job;
  }
  // A pace table column heading: the driver's photo and code (the column says who; no colour needed).
  const paceHead = (data, id) => { const h = el('b', 'season-pace-who'); h.append(avatar(data, id), driverCode(data, id)); return h; };
  function practicePace(data, a, b, ca, cb) {
    const box = card('Practice pace', el('p', 'season-muted', 'Loading the season\u2019s practice sessions\u2026'));
    const codeA = driverCode(data, a), codeB = driverCode(data, b);
    loadPractice(data).then(sessions => {
      if (state.a !== a || state.b !== b) return;
      const both = sessions.filter(x => Number.isFinite(x.best[codeA]) && Number.isFinite(x.best[codeB]));
      if (!both.length) { box.replaceChildren(el('h3', null, 'Practice pace'), el('p', 'season-muted', 'No practice session with a timed lap from both yet.')); return; }
      // Per weekend: the median of (B - A) over its practice sessions, so above zero the first driver was quicker.
      const rounds = [...new Set(both.map(x => x.r))];
      const perRound = rounds.map(r => { const g = both.filter(x => x.r === r).map(x => x.best[codeB] - x.best[codeA]); return {r, v: median(g), n: g.length}; });
      const aAhead = both.filter(x => x.best[codeA] < x.best[codeB]).length, med = median(both.map(x => x.best[codeB] - x.best[codeA]));
      const summary = el('div', 'season-practice-summary');
      const stat = (big, small) => { const d = el('div'); d.append(el('b', null, big), el('span', 'season-muted', small)); summary.append(d); };
      stat(`${aAhead}–${both.length - aAhead}`, `practice sessions quicker (${codeA}–${codeB})`);
      stat(med == null || Math.abs(med) < .0005 ? 'level' : `${med > 0 ? codeA : codeB} ${Math.abs(med).toFixed(3)} s`, 'median gap, best laps');
      stat(String(rounds.length), 'weekends with both timed');
      // 340 units tall: beside Pace (a table, pills and a chart) on the Pace view, a 200-unit chart left a third of the card empty.
      const chart = barChart(perRound.map(x => x.r.round), perRound.map(x => x.v), {height: 340, clip: true,
        colour: v => (v >= 0 ? ca : cb), format: v => signed(v, 2, ' s'),
        tips: perRound.map(x => `${x.r.name}\n${x.v >= 0 ? codeA : codeB} quicker by ${Math.abs(x.v).toFixed(3)} s\nmedian of ${x.n} session${x.n === 1 ? '' : 's'}`), title: 'Practice gap by weekend'});
      box.replaceChildren(el('h3', null, 'Practice pace'), summary, el('p', 'season-chart-sub', `Gap at each weekend · above zero ${codeA} quicker, below ${codeB}`), chart,
        el('p', 'season-footnote', 'Each driver\u2019s best timed lap in every practice session (in- and out-laps left out); a weekend\u2019s bar is the median gap over its sessions. Practice runs differ in fuel and tyres, so a gap here is a hint, not a ranking.'));
      markTips(box);
    });
    return box;
  }

  function h2hExtras(data, a, b, ca, cb) {
    const rounds = data.rounds.filter(r => r.race.length);
    let total = 0;
    const per = rounds.map(r => roundPoints(r, 'driver', a) - roundPoints(r, 'driver', b));
    const cumulative = per.map(v => (total += v));
    const nums = rounds.map(r => r.round), tips = rounds.map(r => r.name);
    const gapLine = lineChart(nums, [{id: 'gap', colour: ca, label: `${family(data, a)} \u2212 ${family(data, b)}`, values: cumulative}], {title: 'Cumulative points gap', height: 190});   // 190 + 150: the two charts fill the card beside Gap to teammate
    const perBars = barChart(nums, per, {height: 150, colour: v => (v >= 0 ? ca : cb), tips, title: 'Points gap per round', format: v => signed(v, 0)});
    const sub = text => el('p', 'season-chart-sub', text);
    // Two views: the gap between the pair (running total and each weekend), or each driver's gap to the championship leader.
    const pointsView = ['leader', 'points'].includes(state.pointsGapView) ? state.pointsGapView : 'pair';
    const gapPills = el('div', 'season-segment season-zone-toggle'); gapPills.setAttribute('role', 'group'); gapPills.setAttribute('aria-label', 'Points gap view');
    let pointsCard;
    if (pointsView === 'points') {
      const evo = data.standings.drivers || [];
      const at = id => evo.map(st => st.table.find(e => e.id === id)?.points ?? 0);
      const pointsLine = lineChart(evo.map(st => st.round), [
        {id: a, label: driverCode(data, a), short: driverCode(data, a), colour: ca, values: at(a)},
        {id: b, label: driverCode(data, b), short: driverCode(data, b), colour: cb, values: at(b)}],
      {title: 'Championship points after each round', height: 400, endLabels: 2, area: true});
      pointsCard = card('Points', gapPills, el('p', 'season-chart-sub', 'Championship points after each round'), pointsLine);
    } else if (pointsView === 'leader') {
      const evo = data.standings.drivers || [];
      const behind = id => evo.map(st => { const lead = Math.max(0, ...st.table.map(e => e.points)); return (st.table.find(e => e.id === id)?.points ?? 0) - lead; });   // 0 leads, below zero is behind
      const leaderLine = lineChart(evo.map(st => st.round), [
        {id: a, label: driverCode(data, a), short: driverCode(data, a), colour: ca, values: behind(a)},
        {id: b, label: driverCode(data, b), short: driverCode(data, b), colour: cb, values: behind(b)}],
      {title: 'Points behind the championship leader', height: 400, endLabels: 2, max: 0, area: true, format: v => (v < 0 ? `−${Math.abs(Math.round(v))}` : '0')});
      pointsCard = card('Points gap', gapPills, sub('Points behind the leader after each round'), leaderLine, el('p', 'season-footnote', 'Zero: leading the championship after that round.'));
    } else pointsCard = card('Points gap', gapPills, sub('Running total'), gapLine, sub('Each weekend, sprint included'), perBars, el('p', 'season-footnote', `Above zero: ${family(data, a)} ahead.`));
    for (const [id, label] of [['points', 'Points'], ['pair', 'Between them'], ['leader', 'To the leader']]) {
      const btn = el('button', null, label); btn.type = 'button'; btn.setAttribute('aria-pressed', String(pointsView === id));
      btn.addEventListener('click', () => { if (pointsView === id) return; state.pointsGapView = id; const next = h2hExtras(data, a, b, ca, cb); pointsCard.closest('.season-h2h-extras')?.replaceWith(next); markTips(next); });
      gapPills.append(btn);
    }
    if(rounds.length){
      const panel=el('details','weekend-availability');
      panel.append(el('summary',null,'Grid to finish and points swing'));
      const table=el('table','season-table');
      const head=el('tr');
      for(const title of ['Round',driverCode(data,a),driverCode(data,b),'Race Δ','Sprint Δ','Total Δ'])head.append(el('th',null,title));
      table.append(head);
      for(const r of rounds){
        const tr=el('tr');
        const result=id=>{
          const row=r.race.find(d=>d.driver===id);
          if(!row)return '—';
          const grid=row.grid===0?'Pit lane':row.grid>0?'P'+row.grid:'—';
          const finish=row.dnf?'DNF':row.position?'P'+row.position:'—';
          return grid+' → '+finish+(row.status && !/^(Finished|\+.*Lap)/i.test(row.status)?' · '+row.status:'');
        };
        const diff=rows=>[a,b].map(id=>rows.find(x=>x.driver===id)?.points).reduce((x,y)=>Number.isFinite(x)&&Number.isFinite(y)?x-y:null);
        const format=v=>v==null?'—':(v>0?'+':'')+v;
        for(const value of [code(r.round),result(a),result(b),format(diff(r.race)),format(diff(r.sprint)),format(roundPoints(r,'driver',a)-roundPoints(r,'driver',b))])tr.append(el('td',null,value));
        table.append(tr);
      }
      panel.append(table,el('p','season-footnote','Positive points favour '+driverCode(data,a)+'. Classified points only. — indicates no paired result.'));
      pointsCard.append(panel);
    }
    const q = data.rounds.filter(r => r.qualifying.length).map(r => ({round: r.round, name: r.name, gap: qualiGap(r, a, b)}));
    const values = q.map(g => (g.gap ? -g.gap.percent : null));
    const med = median(values);
    const finish = rounds.map(r => { const x = r.race.find(y => y.driver === a)?.position, y = r.race.find(z => z.driver === b)?.position; return x && y ? y - x : null; });
    const two = el('div', 'season-h2h-extras'); two.append(pointsCard, battleLog(data, a, b, ca, cb));
    return two;
  }
  // Same rules as season_data.compare, for any two drivers.
  function compare(data, a, b) {
    const tally = {qualifying: [0, 0], race: [0, 0], sprint: [0, 0]}, clean = [0, 0], weekends = [];
    for (const r of data.rounds) {
      const find = (rows, id) => rows.find(x => x.driver === id);
      const entry = {round: r.round};
      const qa = find(r.qualifying, a), qb = find(r.qualifying, b);
      if (qa?.position && qb?.position) { const side = qa.position < qb.position ? 0 : 1; tally.qualifying[side]++; entry.qualifying = side; }
      for (const [kind, rows] of [['race', r.race], ['sprint', r.sprint]]) {
        const x = find(rows, a), y = find(rows, b);
        if (x && y && (x.position || y.position)) {
          const side = (x.position || 99) < (y.position || 99) ? 0 : 1; tally[kind][side]++; entry[kind] = side;
          // The loser's car failed (reported cause): a result the winner did not have to earn on track.
          const loser = side === 0 ? y : x;
          if (kind === 'race') { if (!loser.position && loser.cause === 'mechanical') entry.raceMechanical = true; else clean[side]++; }
        }
      }
      if (Object.keys(entry).length > 1) weekends.push(entry);
    }
    return {tally, clean, weekends};
  }

  // A teammate pair counts only the weekends both drove for that team (a driver moved mid-season: Lawson's three Red Bull
  // weekends are his battle with Verstappen, not the whole season). The season seen through those rounds only.
  const teamOf = (r, id) => (r.race.find(x => x.driver === id) || r.qualifying.find(x => x.driver === id))?.team;
  function together(data, p) {
    const rounds = data.rounds.filter(r => teamOf(r, p.a) === p.team && teamOf(r, p.b) === p.team);
    return rounds.length === data.rounds.filter(r => teamOf(r, p.a) || teamOf(r, p.b)).length ? data : {...data, rounds};
  }
  // Points scored in those rounds (race and sprint).
  const pointsIn = (data, view, id) => { const rounds = new Set(view.rounds.map(r => r.round)); return (data.driver_stats[id]?.by_round || []).filter(x => rounds.has(x.round)).reduce((sum, x) => sum + (x.race_points || 0) + (x.sprint_points || 0), 0); };
  // The pair a driver belongs to for the most weekends.
  const mainPair = (data, id) => data.teammates.filter(p => p.a === id || p.b === id).sort((x, y) => together(data, y).rounds.length - together(data, x).rounds.length)[0];

  // ----- upgrades -----
  // 'Mirror stay' and 'Mirror Stay' are one component: shown in sentence case.
  const componentLabel = name => { const t = String(name || '').trim().replace(/\s+/g, ' '); return t && t[0].toUpperCase() + t.slice(1).toLowerCase(); };
  function renderUpgrades(data, ups) {
    const items = (ups.items || []).filter(i => i.team);
    if (!items.length) return [card(null, empty(`The FIA's documents for ${data.year} include no car presentation submissions, so there are no team upgrade lists for this season.`))];
    const teams = [...new Set(items.map(i => i.team))].sort((x, y) => items.filter(i => i.team === y).length - items.filter(i => i.team === x).length);
    const types = [...new Set(items.map(i => i.reason_type))];
    const filtered = items.filter(i => (!state.team || i.team === state.team) && (!state.type || i.reason_type === state.type));
    const filters = el('div', 'season-filters');
    const chip = (label, pressed, onClick, colour, team) => {
      const b = el('button', 'season-filter', label); b.type = 'button'; b.setAttribute('aria-pressed', String(pressed));
      if (team) { const mark = teamMark(data, team); b.prepend(mark); b.classList.add('has-mark'); } else if (colour) b.style.setProperty('--team', colour);
      b.addEventListener('click', onClick); return b;
    };
    const repaint = () => { window.ApexUrl?.write('season', urlParams()); paint(() => renderUpgrades(data, ups)); };
    // All teams carries a neutral ring in the slot the team dots use, so the row's pills line up alike.
    const allTeams = chip('All teams', !state.team, () => { state.team = null; repaint(); }); allTeams.classList.add('has-mark', 'is-all');
    filters.append(allTeams);
    for (const t of teams) filters.append(chip(teamName(data, t), state.team === t, () => { state.team = state.team === t ? null : t; repaint(); }, teamColour(t), t));
    const typeFilters = el('div', 'season-filters');
    typeFilters.append(chip('All reasons', !state.type, () => { state.type = null; repaint(); }));
    for (const t of types) typeFilters.append(chip(t, state.type === t, () => { state.type = state.type === t ? null : t; repaint(); }));
    // Summary: per team (stacked by reason), per reason, most-updated components.
    const typeColour = {Performance: '#5e6ad2', 'Circuit specific': '#f2994a', Reliability: '#4cb782', 'Cooling range': '#26b5ce', 'Balance range': '#bb87fc', Unspecified: '#8a8f98'};
    const perTeam = el('div', 'season-bars');
    const maxTeam = Math.max(1, ...teams.map(t => items.filter(i => i.team === t).length));
    for (const t of teams) {
      const row = el('div', 'season-bar-row'); row.append(teamTag(data, t));
      const bar = el('span', 'season-bar is-stacked');
      for (const ty of types) { const n = items.filter(i => i.team === t && i.reason_type === ty).length; if (!n) continue; const seg = el('i'); seg.style.width = `${n / maxTeam * 100}%`; seg.style.background = typeColour[ty] || '#8a8f98'; seg.title = `${ty}: ${n}`; bar.append(seg); }
      row.append(bar, el('b', null, String(items.filter(i => i.team === t).length))); perTeam.append(row);
    }
    const legend = el('div', 'season-legend');
    for (const ty of types) { const s = el('span'); s.style.setProperty('--tone', typeColour[ty] || '#8a8f98'); s.dataset.tone = 'custom'; s.textContent = `${ty} · ${items.filter(i => i.reason_type === ty).length}`; legend.append(s); }
    // Teams type component names freely: group them ignoring case and spacing, and leave unnamed ones out of the ranking.
    const componentKey = name => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const tally = filtered.reduce((acc, i) => {
      const key = componentKey(i.component);
      if (!key) return acc;
      acc[key] ||= {name: componentLabel(i.component), n: 0};
      acc[key].n++;
      return acc;
    }, {});
    const components = Object.values(tally).sort((x, y) => y.n - x.n || x.name.localeCompare(y.name)).slice(0, 10).map(c => [c.name, c.n]);
    const comp = el('ol', 'season-ranked');
    for (const [name, n] of components) { const li = el('li'); li.append(el('span', null, name), el('b', null, String(n))); comp.append(li); }
    // Matrix: teams by round.
    const roundsWith = [...new Set(items.map(i => i.round).filter(Boolean))].sort((x, y) => x - y);
    const matrix = el('table', 'season-table season-matrix season-grid');
    const headRow = el('tr'); headRow.append(el('th', null, ''));
    for (const r of roundsWith) { const th = el('th', 'num'); const round = data.rounds.find(x => x.round === r); th.append(round ? roundLink(data, round) : document.createTextNode(code(r))); headRow.append(th); }
    const ahead = data.rounds.filter(r => notRun(r) && !roundsWith.includes(r.round));
    for (const r of ahead) { const th = el('th', 'num'); th.append(roundMark(r)); headRow.append(th); }
    headRow.append(pin(el('th', 'num', 'Total')));
    const thead = el('thead'); thead.append(headRow); matrix.append(thead);
    const mbody = el('tbody'); const maxCell = Math.max(1, ...teams.flatMap(t => roundsWith.map(r => items.filter(i => i.team === t && i.round === r).length)));
    for (const t of teams) {
      const tr = el('tr'); const name = el('th'); name.append(teamTag(data, t)); tr.append(name);
      for (const r of roundsWith) {
        const n = items.filter(i => i.team === t && i.round === r).length, td = el('td', 'num');
        if (n) {
          td.textContent = String(n); td.style.setProperty('--heat', String(.15 + .85 * n / maxCell)); td.style.setProperty('--team', teamColour(t)); td.classList.add('is-heat', 'is-link');
          td.title = `${teamName(data, t)}, ${data.rounds.find(x => x.round === r)?.name || code(r)}: ${n} update${n === 1 ? '' : 's'} · open them`;
          const drill = el('button', 'season-cell-drill', String(n)); drill.type = 'button';
          drill.setAttribute('aria-label', td.title); td.replaceChildren(drill);
          drill.addEventListener('click', () => { state.team = t; state.type = ''; delete state.views.upgrades; state.expandedUpdate = r; repaint(); requestAnimationFrame(() => document.querySelector(`#seasonHub .season-update-group[data-round="${r}"]`)?.scrollIntoView({block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'})); });
        }
        if(!n){td.textContent='—';td.title='No development reported';td.classList.add('season-muted');}
        tr.append(td);
      }
      for (const r of ahead) tr.append(upcomingCell(r));
      tr.append(pin(el('td', 'num season-strong', String(items.filter(i => i.team === t).length))));
      mbody.append(tr);
    }
    matrix.append(mbody);
    // The updates themselves, newest round first: one row per Grand Prix that opens to its updates. The newest is open;
    // with a filter narrow enough to read in full (30 updates or fewer) every Grand Prix is.
    const list = el('div', 'season-updates');
    const byRound = [...new Set(filtered.map(i => i.round))].sort((x, y) => (y || 0) - (x || 0));
    byRound.forEach((r, k) => {
      const group = filtered.filter(i => i.round === r);
      const section = el('details', 'season-update-group'); section.dataset.round = String(r);
      if (k === 0 || filtered.length <= 30 || r === state.expandedUpdate) section.open = true;
      const head = el('summary', 'season-update-round');
      const round = data.rounds.find(x => x.round === r), f = round && flag(round);
      if (f) head.append(f);
      head.append(el('strong', null, group[0].round_name || 'Unassigned'), el('span', 'season-muted', r ? `R${r}` : ''));
      const dots = el('span', 'season-update-teams');
      for (const t of [...new Set(group.map(i => i.team))]) { const d = el('i'); d.style.background = teamColour(t); d.title = teamName(data, t); dots.append(d); }
      head.append(dots, el('b', 'season-update-count', `${group.length} update${group.length === 1 ? '' : 's'}`));
      section.append(head);
      for (const i of group) {
        const row = el('details', 'season-update');
        const summary = el('summary');
        summary.append(teamTag(data, i.team), el('strong', null, componentLabel(i.component) || 'Component not named'), el('span', 'season-chip', i.reason_type));
        if (i.reason_detail) summary.append(el('span', 'season-muted', i.reason_detail));
        row.append(summary, el('p', null, i.description || 'No description given.'));
        if (i.geometry) row.append(el('p', 'season-muted', `Geometry: ${i.geometry}`));
        const src = el('a', 'season-link', 'FIA document'); src.href = i.document; src.target = '_blank'; src.rel = 'noopener'; row.append(src);
        section.append(row);
      }
      // A long season opens with its six latest Grands Prix; the rest wait behind one button.
      if (k >= 6 && byRound.length > 8 && !byRound.slice(6).includes(state.expandedUpdate)) section.hidden = true;
      list.append(section);
    });
    const hiddenRounds = [...list.children].filter(x => x.hidden);
    if (hiddenRounds.length) {
      const more = el('button', 'season-link season-updates-more', `Show ${hiddenRounds.length} earlier Grands Prix`); more.type = 'button';
      more.addEventListener('click', () => { for (const x of hiddenRounds) x.hidden = false; more.remove(); });
      list.append(more);
    }
    const busiest = roundsWith.map(r => [r, items.filter(i => i.round === r).length]).sort((x, y) => y[1] - x[1])[0];
    const perf = items.filter(i => i.reason_type === 'Performance').length;
    const total = el('div', 'season-numbers');
    for (const [label, value, note] of [['Updates', items.length, `${filtered.length} shown`], ['Grands Prix', roundsWith.length, `${(items.length / Math.max(1, roundsWith.length)).toFixed(1)} per race`],
      ['Most updated', teams[0] ? teamName(data, teams[0]) : '\u2014', teams[0] ? `${items.filter(i => i.team === teams[0]).length} updates` : null],
      ['Busiest weekend', busiest ? code(busiest[0]) : '\u2014', busiest ? `${data.rounds.find(r => r.round === busiest[0])?.name} \u00b7 ${busiest[1]}` : null],
      ['For performance', items.length ? `${Math.round(perf / items.length * 100)}%` : '\u2014', `${perf} updates`]]) {
      const d = el('div'); d.append(el('span', 'season-muted', label), el('b', null, String(value))); if (note) d.append(el('small', 'season-muted', note)); total.append(d);
    }
    const filterRow = (label, node) => { const row = el('div', 'season-filter-row'); row.append(el('span', 'season-filter-label', label), node); return row; };
    const head = card(null, total, filterRow('Team', filters), filterRow('Reason', typeFilters)); head.classList.add('season-upgrades-head');
    // One page: the filters, the grid of updates by team and race (a cell opens that weekend's updates below), the declared
    // updates themselves, then the season's patterns by reason and component.
    const source = el('p', 'season-footnote', 'Source: the teams’ FIA Car Presentation Submissions. Image-only submissions are excluded.');
    const pair = el('div', 'season-two');
    pair.append(card('Upgrades by team and reason', perTeam, legend), card('Most-upgraded components', comp));
    return [head, updatesByRound(data, teams, items, matrix), card('Declared updates', filtered.length ? list : empty('No updates match these filters.')), pair, source];
  }

  // ----- power units -----
  // Power units by manufacturer. Manufacturers supply different numbers of cars, so counts are set against shares: each
  // manufacturer's share of the grid next to its share of the season's replacement elements (every element beyond the
  // first set each car starts with), and replacements per car, element by element.
  const PU_MAKERS = [[/RBPT/, 'Honda RBPT', 'red_bull'], [/RB Ford|\bFord\b/, 'Red Bull Ford', 'red_bull'], [/Honda/, 'Honda', 'aston_martin'],
    [/Mercedes/, 'Mercedes', 'mercedes'], [/Ferrari/, 'Ferrari', 'ferrari'], [/Audi/, 'Audi', 'audi'], [/Renault/, 'Renault', 'alpine']];
  function puMaker(label) { const hit = PU_MAKERS.find(([re]) => re.test(label || '')); return hit ? {name: hit[1], team: hit[2]} : null; }
  // Reported retirement causes that are the power unit's: the engine and its energy, cooling and fuel systems.
  const PU_CAUSES = /engine|power unit|\bpu\b|battery|\bers\b|energy|mgu|turbo|exhaust|water pressure|oil pressure|oil leak|coolant|overheat|fuel/i;
  // Sortable power-unit tables: select a column title to sort by it, again to reverse; the choice is kept per table.
  // col -1 is the name column. dir 1 = larger first (or A–Z for names), -1 the reverse.
  let unitsArgs = null;
  function sortLines(table, lines, columns, nameOf, defaultCol, defaultDir) {
    const saved = state.puSort?.[table];
    // Historical snapshots may omit allocation columns: retain only a sort that exists in this view.
    const sort = saved && (saved.col === -1 || columns[saved.col]) ? saved : {col: defaultCol, dir: defaultDir};
    state.puSort = {...state.puSort, [table]: sort};
    const value = sort.col < 0 ? g => nameOf(g) : columns[sort.col].value;
    lines.sort((a, b) => {
      const x = value(a), y = value(b);
      if (typeof x === 'string') return sort.dir * String(x).localeCompare(String(y));
      return sort.dir * ((Number.isFinite(y) ? y : Number.MAX_VALUE) - (Number.isFinite(x) ? x : Number.MAX_VALUE));
    });
  }
  // A shaded value sits in its own chip inside a normally padded, right-aligned cell, so neighbouring highlights keep a
  // clear gap and never run to the cell edges. --heat (0-1) on the cell sets the chip's depth; no --heat, no fill.
  function heatChip(td) {
    const chip = el('span', 'season-heat-value'); chip.append(...td.childNodes); td.append(chip);
    return td;
  }

  function sortHeader(th, table, col) {
    const sort = state.puSort?.[table];
    th.classList.add('season-sortable'); th.scope = 'col';
    th.setAttribute('aria-label', th.textContent);
    const button = el('button', 'season-sort-button'); button.type = 'button';
    button.setAttribute('aria-label', `Sort by ${th.textContent}`);
    button.dataset.sortTable = table; button.dataset.sortColumn = String(col);
    button.append(...th.childNodes); th.append(button);
    if (sort && sort.col === col) th.setAttribute('aria-sort', sort.dir === 1 ? (col < 0 ? 'ascending' : 'descending') : (col < 0 ? 'descending' : 'ascending'));
    const go = () => {
      const now = state.puSort?.[table];
      const restoreFocus = document.activeElement === button;
      state.puSort = {...state.puSort, [table]: {col, dir: now && now.col === col ? -now.dir : 1}};
      if (unitsArgs) {
        paint(() => renderUnits(...unitsArgs));
        if (restoreFocus) document.querySelector(`[data-sort-table="${table}"][data-sort-column="${col}"]`)?.focus({preventScroll: true});
      }
    };
    button.addEventListener('click', go);
    return th;
  }
  function reliabilityCard(data, pu) {
    // The same groupings as the elements table (state.unitsView), in the same heat-table look. Counts from each race
    // classification's reported retirement causes and from qualifying, plus the FIA elements table for units fitted.
    const view = ['teams', 'makers'].includes(state.unitsView) ? state.unitsView : 'drivers';
    const makerOf = new Map();
    for (const r of pu.rows) { const m = puMaker(r.label), team = data.drivers[r.driver]?.team || r.team; if (m && team) makerOf.set(team, m); }
    const groups = new Map(), failures = [];
    const keyOf = x => (view === 'drivers' ? x.driver : view === 'teams' ? x.team : makerOf.get(x.team)?.name);
    const group = x => {
      const key = keyOf(x); if (!key) return null;
      if (!groups.has(key)) groups.set(key, {key, team: view === 'makers' ? makerOf.get(x.team)?.team : x.team, teams: new Set(), starts: 0, finished: 0, pu: 0, mechanical: 0, incident: 0, dns: 0, qualis: 0, noTime: 0, laps: 0, possible: 0});
      const g = groups.get(key); g.teams.add(x.team); return g;
    };
    for (const r of data.rounds) {
      const leaderLaps = Math.max(0, ...r.race.map(x => x.laps || 0));
      for (const x of r.race) {
        const g = group(x); if (!g) continue;
        if (x.status === 'Did not start') { g.dns++; continue; }
        g.starts++; g.laps += Math.min(x.laps || 0, leaderLaps); g.possible += leaderLaps;
        if (x.position) g.finished++;
        else if (x.cause === 'mechanical') {
          if (PU_CAUSES.test(x.cause_text || '')) { g.pu++; failures.push({round: r, x, kind: 'pu'}); } else g.mechanical++;
        } else if (x.cause === 'incident') g.incident++;
      }
      for (const q of r.qualifying) { const g = group(q); if (!g) continue; g.qualis++; if (q.q1 == null && q.q2 == null && q.q3 == null) { g.noTime++; failures.push({round: r, x: q, quali: true}); } }
    }
    // Units fitted, from the FIA's cumulative elements table: internal combustion engines (one per power unit) and every
    // element used beyond its season allowance (each one past the allowance brings a grid penalty).
    const allowances = pu.allowances || {}, fitted = new Map();
    for (const r of pu.rows) {
      const team = data.drivers[r.driver]?.team || r.team;
      const key = view === 'drivers' ? r.driver : view === 'teams' ? team : makerOf.get(team)?.name;
      if (!key) continue;
      if (!fitted.has(key)) fitted.set(key, {ice: 0, over: 0, teams: new Set()});
      const f = fitted.get(key); f.teams.add(team); f.ice += r.elements?.ICE || 0;
      for (const [el_, used] of Object.entries(r.elements || {})) if (allowances[el_] && used > allowances[el_]) f.over += used - allowances[el_];
    }
    const lines = [...groups.values()].filter(g => g.starts || g.dns);
    if (lines.length < 2) return null;
    for (const g of lines) {
      const f = fitted.get(g.key);
      g.ice = f?.ice || 0; g.over = f ? f.over : null; g.cars = view === 'drivers' ? 1 : 2 * (f?.teams.size || g.teams.size);
    }
    const hasAllowances = Object.keys(allowances).length > 0;
    // Columns: label, a value to sort by, the text shown, and how it is shaded (worse = deeper): 'up' when a larger value is
    // worse, 'down' when a smaller one is (laps per failure).
    const lapsPerFailure = g => (g.pu ? g.laps / g.pu : Infinity);
    const columns = [
      {label: 'Starts', value: g => g.starts},
      {label: 'Finish rate', value: g => (g.starts ? g.finished / g.starts : 0), text: g => (g.starts ? `${Math.round(g.finished / g.starts * 100)}%` : '—')},
      {label: 'Distance run', value: g => (g.possible ? g.laps / g.possible : 0), text: g => (g.possible ? `${(g.laps / g.possible * 100).toFixed(1)}%` : '—'), title: 'Laps completed as a share of the winner’s laps in the races started'},
      {label: 'PU failures', value: g => g.pu, heat: 'up', title: 'Race retirements blamed on the power unit: engine, battery or ERS, cooling, fuel'},
      {label: 'Other failures', value: g => g.mechanical, heat: 'up', title: 'Other mechanical retirements: gearbox, brakes, suspension, hydraulics…'},
      {label: 'Incidents', value: g => g.incident, heat: 'up', title: 'Retirements after an accident, collision or damage'},
      {label: 'Did not start', value: g => g.dns, heat: 'up'},
      {label: 'Quali, no time', value: g => g.noTime, heat: 'up', title: 'Qualifying sessions where the car set no time'},
      {label: 'Laps per PU failure', value: lapsPerFailure, heat: 'down', text: g => (g.pu ? Math.round(g.laps / g.pu).toLocaleString() : `none in ${g.laps.toLocaleString()}`),
        title: 'Race laps run for each power-unit failure (mean distance between failures): higher is more reliable. Distance, not starts, because power-unit elements are changed between races.'},
      {label: 'Units failed', value: g => (g.ice ? g.pu / g.ice : NaN), heat: 'up',
        text: g => (g.ice ? `${g.pu}/${g.ice} · ${Math.round(g.pu / g.ice * 100)}%` : '—'),
        title: 'Race power-unit failures as a share of the engines (ICEs) fitted this season. Most units are retired on schedule, so this asks how many of them ended in a failure rather than how far they ran.'},
      ...(hasAllowances ? [{label: 'Over allocation', value: g => (g.over == null ? NaN : g.over / g.cars), heat: 'up',
        text: g => (g.over == null ? '—' : view === 'drivers' ? String(g.over) : (g.over / g.cars).toFixed(1)),
        title: `Power-unit elements fitted beyond the season allowance (${Object.entries(allowances).map(([k, v]) => `${k} ${v}`).join(', ')}), summed over every element${view === 'drivers' ? '' : ', per car'}. Each one past the allowance brings a grid penalty.`}] : []),
    ];
    sortLines('reliability', lines, columns, g => (view === 'drivers' ? driverName(data, g.key) : g.key), 8, -1);
    const range = columns.map(c => { if (!c.heat) return null; const v = lines.map(c.value).filter(Number.isFinite); return v.length ? [Math.min(...v), Math.max(...v)] : null; });
    const table = el('table', 'season-table season-units season-reliability');
    const head = el('tr'); head.append(sortHeader(el('th', null, {drivers: 'Driver', teams: 'Team', makers: 'Manufacturer'}[view]), 'reliability', -1));
    columns.forEach((c, i) => { const th = el('th', 'num', c.label); if (c.title) th.title = c.title; head.append(sortHeader(th, 'reliability', i)); });
    const thead = el('thead'); thead.append(head); table.append(thead);
    const tb = el('tbody');
    for (const g of lines) {
      const tr = el('tr'), name = el('td');
      if (view === 'drivers') name.append(data.drivers[g.key] ? who(data, g.key) : el('span', null, g.key));
      else if (view === 'teams') name.append(teamTag(data, g.key));
      else { const dot = el('i', 'season-maker-dot'); dot.style.background = teamColour(g.team); name.classList.add('season-maker'); name.append(dot, el('strong', null, g.key), el('small', null, `${g.teams.size} team${g.teams.size === 1 ? '' : 's'}`)); }
      tr.append(name);
      columns.forEach((c, i) => {
        const raw = c.value(g), td = el('td', `num${c.heat ? ' season-heat-cell' : ''}`, String(c.text ? c.text(g) : raw));
        if (c.heat) heatChip(td);
        if (c.heat && range[i] && Number.isFinite(raw)) {
          const [lo, hi] = range[i], share = hi > lo ? (raw - lo) / (hi - lo) : 0, heat = c.heat === 'down' ? 1 - share : share;
          if (heat > 0 && (c.heat === 'down' ? true : raw > lo)) td.style.setProperty('--heat', String(heat));
        }
        tr.append(td);
      });
      tb.append(tr);
    }
    table.append(tb);
    const listing = el('ul', 'season-failures');
    for (const f of failures.sort((a, b) => b.round.round - a.round.round)) {
      const li = el('li'), maker = makerOf.get(f.x.team)?.name || '';
      li.append(roundMark(f.round), el('strong', null, driverCode(data, f.x.driver)), el('span', 'season-muted', maker),
        el('span', null, f.quali ? 'Qualifying · no time set' : `Race · ${f.x.cause_text}${f.x.laps != null ? ` · lap ${f.x.laps + 1}` : ''}`));
      listing.append(li);
    }
    const fold = failures.length ? (() => { const d = el('details', 'season-failures-wrap'); d.append(el('summary', null, `Show the ${failures.length} power-unit failures and qualifying no-shows`), listing); return d; })() : null;
    return card('Reliability', wrap(table), fold,
      el('p', 'season-footnote', 'From the reported retirement causes in each race classification: power-unit failures are those blamed on the engine, battery or ERS, cooling or fuel; other car failures add the gearbox, brakes, suspension, hydraulics and the rest. Sprints carry no causes and are not counted. A car with no time in qualifying usually could not run; the cause is not published. Laps per PU failure measures distance between failures; because most units are replaced on schedule before they fail, units failed compares race PU failures with the engines (ICEs) fitted, and over allocation counts elements used past the season allowance (per car for teams and manufacturers), from the FIA elements table. Deeper shading is worse. Select a column title to sort by it, again to reverse.'));
  }
  function renderUnits(data, pu) {
    unitsArgs = [data, pu];
    // One table, three groupings (pills): each driver's car, each team, each power-unit manufacturer. Teams and
    // manufacturers run different numbers of cars, so they show elements per car, their cars, and the total per car
    // against the average car (1.5x = 50% more).
    const view = ['teams', 'makers'].includes(state.unitsView) ? state.unitsView : 'drivers';
    const totalOf = el_ => pu.elements.reduce((s, e) => s + (el_[e] || 0), 0);
    let lines;
    if (view === 'drivers') lines = pu.rows.map(r => ({row: r, cars: 1, elements: r.elements, total: totalOf(r.elements)}));
    else {
      const groups = new Map();
      for (const r of pu.rows) {
        const maker = puMaker(r.label), team = data.drivers[r.driver]?.team || r.team;
        const key = view === 'makers' ? maker?.name : team;
        if (!key) continue;
        const g = groups.get(key) || {key, team: view === 'makers' ? maker.team : team, maker, teams: new Set(), cars: 0, sums: Object.fromEntries(pu.elements.map(e => [e, 0]))};
        g.cars++; g.teams.add(team);
        for (const e of pu.elements) g.sums[e] += r.elements[e] || 0;
        groups.set(key, g);
      }
      lines = [...groups.values()].map(g => { const elements = Object.fromEntries(pu.elements.map(e => [e, g.sums[e] / g.cars])); return {group: g, cars: g.cars, elements, total: totalOf(elements)}; });
    }
    const average = lines.reduce((s, r) => s + r.total * r.cars, 0) / Math.max(1, lines.reduce((s, r) => s + r.cars, 0));
    const max = Object.fromEntries(pu.elements.map(e => [e, Math.max(...lines.map(r => r.elements[e] || 0))]));
    const min = Object.fromEntries(pu.elements.map(e => [e, Math.min(...lines.map(r => r.elements[e] || 0))]));
    const fmt = v => (view === 'drivers' ? String(v) : v.toFixed(1));
    const table = el('table', 'season-table season-units season-pu-elements');
    // Sortable columns (sortHeader): cars, each element, the total and, grouped, against the average car.
    const grouped = view !== 'drivers';
    const cols = [...(grouped ? [{label: 'Cars', value: l => l.cars}] : []),
      ...pu.elements.map(e => ({label: e, value: l => l.elements[e] || 0, title: (ELEMENT_NAMES[e] || e) + (grouped ? ', per car' : '')})),
      {label: grouped ? 'Total per car' : 'Total', value: l => l.total},
      ...(grouped ? [{label: 'vs average', value: l => l.total / average, title: 'Total per car against the average car on the grid'}] : [])];
    const nameOf = l => (view === 'drivers' ? driverName(data, l.row.driver) || l.row.label : view === 'teams' ? teamName(data, l.group.key) : l.group.key);
    sortLines('elements-' + view, lines, cols, nameOf, cols.findIndex(c => c.label.startsWith('Total')), 1);
    const head = el('tr'); head.append(sortHeader(el('th', null, {drivers: 'Driver', teams: 'Team', makers: 'Manufacturer'}[view]), 'elements-' + view, -1));
    cols.forEach((c, i) => { const th = el('th', 'num', c.label); if (c.title) th.title = c.title; head.append(sortHeader(th, 'elements-' + view, i)); });
    const thead = el('thead'); thead.append(head); table.append(thead);
    const tb = el('tbody');
    for (const r of lines) {
      const tr = el('tr'); const name = el('td');
      if (view === 'drivers') { if (r.row.driver && data.drivers[r.row.driver]) name.append(who(data, r.row.driver)); else name.append(el('span', null, `#${r.row.number} ${r.row.label}`)); }
      else if (view === 'teams') name.append(teamTag(data, r.group.key));
      else { const dot = el('i', 'season-maker-dot'); dot.style.background = teamColour(r.group.team); name.classList.add('season-maker'); name.append(dot, el('strong', null, r.group.key), el('small', null, `${r.group.teams.size} team${r.group.teams.size === 1 ? '' : 's'}`)); }
      tr.append(name);
      if (view !== 'drivers') tr.append(el('td', 'num', String(r.cars)));
      for (const e of pu.elements) {
        const v = r.elements[e], td = heatChip(el('td', 'num season-heat-cell', v == null ? '—' : fmt(v)));
        // Shade by how far above the lowest in this view (no allocation limits are assumed).
        if (v != null && max[e] > min[e]) td.style.setProperty('--heat', String((v - min[e]) / (max[e] - min[e])));
        tr.append(td);
      }
      tr.append(el('td', 'num season-strong', fmt(r.total)));
      if (view !== 'drivers') { const ratio = r.total / average; tr.append(el('td', `num season-maker-ratio${ratio > 1.05 ? ' is-over' : ratio < .95 ? ' is-under' : ''}`, `${ratio.toFixed(2)}×`)); }
      tb.append(tr);
    }
    table.append(tb);
    const pills = el('div', 'season-segment season-zone-toggle'); pills.setAttribute('role', 'group'); pills.setAttribute('aria-label', 'Group by');
    for (const [id, label] of [['drivers', 'Drivers'], ['teams', 'Teams'], ['makers', 'PU manufacturers']]) {
      const btn = el('button', null, label); btn.type = 'button'; btn.setAttribute('aria-pressed', String(view === id));
      btn.addEventListener('click', () => { if (view === id) return; state.unitsView = id; paint(() => renderUnits(data, pu)); });
      pills.append(btn);
    }
    const legend = el('div', 'season-legend');
    for (const e of pu.elements) { const s = el('span'); s.textContent = `${e} · ${ELEMENT_NAMES[e] || e}`; legend.append(s); }
    const src = el('a', 'season-link', 'FIA document'); src.href = pu.document; src.target = '_blank'; src.rel = 'noopener';
    const note = el('p', 'season-footnote');
    note.append(`Elements each driver has used this season, as of ${pu.round_name || 'the latest Grand Prix'}${pu.round ? ` (R${pu.round})` : ''}. Shading compares each driver with the field's lowest count for that element; it does not show penalties or allocation limits. `, src);
    const out = [card('Power unit elements', pills, wrap(table), legend, note)];
    const history = (pu.history || []).filter(h => h.round);
    if (history.length > 1) {
      const hist = el('table', 'season-table season-matrix season-grid');
      const hrow = el('tr'); hrow.append(el('th', null, {drivers: 'Driver', teams: 'Team', makers: 'Manufacturer'}[view]));
      for (const h of history) { const th = el('th', 'num'); const r = data.rounds.find(x => x.round === h.round); th.title = h.round_name; if (r) th.append(roundMark(r)); else th.textContent = `R${h.round}`; hrow.append(th); }
      const ahead = data.rounds.filter(r => notRun(r) && !history.some(h => h.round === r.round));
      for (const r of ahead) { const th = el('th', 'num'); th.append(roundMark(r)); hrow.append(th); }
      hrow.append(pin(el('th', 'num', 'Total')));
      const hhead = el('thead'); hhead.append(hrow); hist.append(hhead);
      const hb = el('tbody');
      // Rows follow the table's pills: each driver, each team (its cars' elements added) or each manufacturer (per car, as
      // manufacturers supply different numbers of cars). A row's cells: the rise at each FIA table; a first table's total
      // is a muted pill (a starting total, not new parts).
      const keyOf = r => r.driver || r.number.replace(/^0+/, '');
      const rowsBy = new Map();
      for (const r of pu.rows) {
        const maker = puMaker(r.label), team = data.drivers[r.driver]?.team || r.team;
        const id = view === 'drivers' ? keyOf(r) : view === 'teams' ? team : maker?.name;
        if (!id) continue;
        const g = rowsBy.get(id) || {id, rows: [], team, maker};
        g.rows.push(r); rowsBy.set(id, g);
      }
      const perCar = view === 'makers';
      const cell = (h, g) => {
        const sum = field => g.rows.reduce((t, r) => t + (h[field]?.[keyOf(r)] ?? 0), 0);
        const has = field => g.rows.some(r => h[field]?.[keyOf(r)] != null);
        const k = perCar ? g.rows.length : 1;
        return {first: has('first') ? sum('first') / k : null, n: sum('new') / k};
      };
      const totalOf = g => g.rows.reduce((t, r) => t + pu.elements.reduce((u, e) => u + (r.elements[e] || 0), 0), 0) / (perCar ? g.rows.length : 1);
      const groupsList = [...rowsBy.values()].sort((x, y) => totalOf(y) - totalOf(x));
      const maxNew = Math.max(1, ...history.flatMap(h => groupsList.map(g => cell(h, g).n)));
      const num = v => (perCar ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v));
      for (const g of groupsList) {
        const tr = el('tr'); const name = el('th');
        if (view === 'drivers') { const r = g.rows[0]; name.append(r.driver && data.drivers[r.driver] ? who(data, r.driver, {code: true, team: false}) : el('span', null, `#${r.number}`)); }
        else if (view === 'teams') name.append(teamTag(data, g.id));
        else { const dot = el('i', 'season-maker-dot'); dot.style.background = teamColour(g.maker?.team); name.classList.add('season-maker'); name.append(dot, el('strong', null, g.id)); }
        tr.append(name);
        const who_ = view === 'drivers' ? 'this driver' : view === 'teams' ? 'this team' : 'this manufacturer';
        history.forEach(h => {
          const {first, n} = cell(h, g), td = el('td', 'num');
          if (first != null && first > 0) { td.textContent = num(first); td.classList.add('is-first'); td.title = `${h.round_name}: starting total, ${num(first)} elements${perCar ? ' per car' : ''} (the first FIA table listing ${who_})`; }
          else if (n > 0) { td.textContent = num(n); td.classList.add('is-heat'); td.style.setProperty('--team', 'var(--ui-accent)'); td.style.setProperty('--heat', String(.15 + .7 * n / maxNew)); td.title = `${h.round_name}: ${num(n)} new element${n === 1 ? '' : 's'}${perCar ? ' per car' : ''}`; }
          else {
            td.textContent='—';
            td.title=h.round_name+' · No new elements reported';
            td.classList.add('season-muted');
          }
          tr.append(td);
        });
        for (const r of ahead) tr.append(upcomingCell(r));
        tr.append(pin(el('td', 'num season-strong', num(totalOf(g)))));
        hb.append(tr);
      }
      hist.append(hb);
      const what = {drivers: 'each driver’s total', teams: 'each team’s total (its cars together)', makers: 'each manufacturer’s total per car'}[view];
      out.push(card('Power unit elements used per race', wrap(hist), el('p', 'season-footnote', `The rise in ${what} from one FIA table to the next. Muted pills show the starting total from the first FIA report that lists it.`)));
    }
    // Views: Power units (elements used, and fitted at each race) and Finishes (starts, finish rate, distance, failures).
    const UNIT_VIEWS = [['pu', 'Power units'], ['installations', 'Changes by round'], ['finishes', 'Finishes']];
    const bar = el('div', 'season-toolbar'); bar.append(viewPills('units', UNIT_VIEWS, () => paint(() => renderUnits(data, pu))));
    if (pageView('units', UNIT_VIEWS) === 'finishes') return [bar, reliabilityCard(data, pu) || empty('No finishes to show yet.')];
    if (pageView('units', UNIT_VIEWS) === 'installations') {
      const changes = out[1];
      if (!changes) return [bar, empty('At least two dated FIA reports are needed to compare rounds.')];
      changes.querySelector('h3').after(pills);
      return [bar, changes];
    }
    return [bar, out[0]];
  }

  // ---------- start ----------
  function boot() {
    build(); buildButton(); place();
    window.ApexUrl?.onRestore('season', params => show(params.tab || 'schedule', params, true));
    const initial = window.ApexUrl?.read();
    if (initial?.view === 'season') show(initial.params.tab || 'schedule', initial.params, true);

  }
  addEventListener('apex-skin', () => button && place());
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', boot); else boot();
  window.ApexSeason = Object.freeze({show, leave});
})();
