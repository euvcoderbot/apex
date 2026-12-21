/* Presentation-only workspace. Original controls are reparented, never cloned:
   existing listeners, URL state and loaded data remain owned by the app. */
(() => {
  const anchors = new Map();
  let rail, dialog, search, results, returnFocus, lapHeader;
  const move = (node, destination) => {
    if (!node || !destination) return;
    if (!anchors.has(node)) {
      const anchor = document.createComment('linear workspace restore');
      node.before(anchor); anchors.set(node, anchor);
    }
    destination.append(node);
  };
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  const modKey = isMac ? '⌘K' : 'Ctrl K';
  function commands(query = '') {
    const sessionLoaded = document.querySelectorAll('#loadedLaps .loaded-lap-pill').length > 0;
    const list = [
      {group: 'Navigation', label: 'Session analysis', detail: 'Compare laps and telemetry', action: () => document.querySelector('[data-analysis-view="session"]')?.click()},
      {group: 'Navigation', label: 'Car performance', detail: 'Explore team and driver measurements', action: () => document.querySelector('[data-analysis-view="performance"]')?.click()},
      {group: 'Session', label: 'Choose comparison laps', detail: 'Open lap selector', action: () => { document.querySelector('[data-analysis-view="session"]')?.click(); document.getElementById('lapWorkspaceToggle')?.click(); }},
      ...(sessionLoaded ? [
        {group: 'Session', label: 'Expand telemetry charts', detail: 'Full-window trace focus', action: () => { document.querySelector('[data-session-pane="telemetry"]')?.click(); document.querySelector('[data-trace-focus="open"]')?.click(); }},
        {group: 'Session', label: 'Corners and track map', detail: 'Jump to corner inspector', action: () => { document.querySelector('[data-session-pane="telemetry"]')?.click(); document.getElementById('sessionInspector')?.scrollIntoView({behavior: 'smooth', block: 'start'}); }},
      ] : []),
      {group: 'Session', label: 'Load selected session', detail: 'Fetch lap data', action: () => document.getElementById('loadSession')?.click()},
      // Each appearance is its own command, applied at once (as the Appearance menu's options are).
      ...[['light', 'Light appearance', 'Switch to the light appearance'], ['dark', 'Dark appearance', 'Switch to the dark appearance'],
        ['black', 'Black appearance', 'Dark on true black, for OLED screens'], ['system', 'System appearance', 'Follow the device’s light or dark setting']]
        .map(([value, label, detail]) => ({group: 'Appearance', label, detail, action: () => window.applyTheme?.(value)})),
      {group: 'Workspace', label: 'Toggle explanations', detail: 'Show or hide measurement guidance', action: () => document.getElementById('explanationsToggle')?.click()},
      // Every report, from any page: an analysed report is one click; one not yet analysed opens through its address (the
      // same route a shared link takes), which analyses it for the season shown. Searching "pit" on Session analysis found
      // nothing before, because the report tabs stay disabled until a report has run.
      ...[...document.querySelectorAll('#performanceCategoryList button')].map(button => {
        const label = button.querySelector('.category-label')?.textContent.trim() || button.getAttribute('aria-label') || button.textContent.trim();
        const metric = button.id.replace('category-tab-', '');
        return {group: 'Car performance', label, detail: button.disabled ? 'Analyse this report' : 'Car performance report', action: () => {
          document.querySelector('[data-analysis-view="performance"]')?.click();
          if (!button.disabled) { button.click(); return; }
          const year = document.querySelector('.linear-year select')?.value || document.getElementById('performanceYear')?.value || '';
          history.pushState({apexView: 'cars'}, '', window.ApexUrl?.href('cars', {...(window.ApexUrl?.remembered('cars') || {}), year, metric, run: '1'}));
          dispatchEvent(new PopStateEvent('popstate'));
        }};
      }),
      // Season pages, and once typing starts its drivers, teams and circuits (season.js).
      ...(window.ApexSeasonCommands?.(query) || []).map(item => ({group: 'Season', ...item})),
    ];
    return list;
  }
  function renderCommands() {
    const query = search.value.toLowerCase().trim();
    results.replaceChildren();
    const matched = commands(query).filter(item => (item.label + ' ' + item.detail + ' ' + (item.group || '')).toLowerCase().includes(query));
    let currentGroup = null;
    for (const command of matched) {
      if (command.group && command.group !== currentGroup) {
        currentGroup = command.group;
        const heading = document.createElement('div');
        heading.className = 'linear-command-group';
        heading.setAttribute('role', 'presentation');
        heading.textContent = currentGroup;
        results.append(heading);
      }
      const button = document.createElement('button'); button.type = 'button';
      const label = document.createElement('span'); label.className = 'linear-cmd-label'; label.textContent = command.label;
      const right = document.createElement('span'); right.className = 'linear-cmd-meta';
      const detail = document.createElement('small'); detail.textContent = command.detail;
      right.append(detail);
      if (command.shortcut) {
        const kbd = document.createElement('kbd'); kbd.className = 'linear-kbd'; kbd.textContent = command.shortcut;
        right.append(kbd);
      }
      button.append(label, right);
      button.addEventListener('click', () => { dialog.close(); command.action(); });
      results.append(button);
    }
    if (!results.querySelector('button')) {
      const empty = document.createElement('p'); empty.textContent = 'No matching commands.'; results.append(empty);
    }
  }
  function ensureDialog() {
    if (dialog) return;
    dialog = document.createElement('dialog'); dialog.id = 'linearCommandMenu'; dialog.setAttribute('aria-label', 'Search Apex commands');
    dialog.innerHTML = '<div class="linear-command-input"><svg class="linear-command-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg><label for="linearCommandSearch">Search commands</label><input id="linearCommandSearch" type="search" placeholder="Type a command or search…" autocomplete="off"><button type="button" aria-label="Close command search">Esc</button></div><div class="linear-command-results" aria-label="Commands"></div><div class="linear-command-footer"><span>↑ ↓ navigate · ↵ run</span><span>Esc close</span></div>';
    document.body.append(dialog);
    search = dialog.querySelector('input'); results = dialog.querySelector('.linear-command-results');
    dialog.querySelector('[aria-label="Close command search"]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { if (returnFocus?.isConnected) returnFocus.focus(); });
    dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
    search.addEventListener('input', renderCommands);
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); dialog.close(); return; }
      const buttons = [...results.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!buttons.length) return;
        const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : (index <= 0 ? buttons.length - 1 : index - 1);
        buttons[next]?.focus();
      } else if (event.key === 'Enter' && document.activeElement === search) {
        event.preventDefault();
        if (buttons[0]) buttons[0].click();
        else window.ApexMotion?.bounce?.(dialog);
      }
    });
  }
  function openCommands(event) {
    ensureDialog();
    returnFocus = event?.currentTarget instanceof HTMLElement ? event.currentTarget : document.activeElement;
    search.value = ''; renderCommands(); dialog.showModal(); search.focus();
  }
  // A rail section: a heading button that folds its content, as Linear's "Workspace" and "Favorites" headings do.
  function section(id, label, content, extra = '') {
    return `<div class="linear-rail-section" data-section="${id}"><button type="button" class="linear-nav-heading linear-section-toggle ${extra}" aria-expanded="true" aria-controls="linearSection-${id}">${label}</button><div id="linearSection-${id}" class="linear-section-body">${content}</div></div>`;
  }
  function syncView() {
    if (!rail) return;
    const performance = document.querySelector('[data-analysis-view="performance"]')?.getAttribute('aria-selected') === 'true';
    rail.dataset.view = performance ? 'performance' : 'session';
    placeTitle(); syncYear();
  }
  // The page title ("Compare laps", with the data status under it) leads the active page's toolbar.
  function placeTitle() {
    const title = document.querySelector('.window-title');
    const view = document.body?.dataset.view;
    const bar = view === 'performance' ? document.querySelector('#performanceSidebar .performance-controls')
      : view === 'session' ? document.querySelector('#sessionSidebar .session-controls') : null;
    if (title && bar && title.parentElement !== bar) { move(title, bar); bar.prepend(title); }
  }
  // One season control in the header. It drives the active page's own season select (value + change event),
  // so each page keeps sole ownership of what a season change does.
  let yearProxy = null;
  function yearTarget() {
    const body = document.body;
    if (body.classList.contains('live-view')) return null;
    if (body.classList.contains('season-view')) return document.getElementById('seasonYear');
    return document.getElementById(body.dataset.view === 'performance' ? 'performanceYear' : 'year');
  }
  function syncYear() {
    if (!yearProxy) return;
    const target = yearTarget(), shell = yearProxy.closest('.linear-year');
    shell.hidden = !target || !target.options.length;
    if (shell.hidden) return;
    const options = [...target.options].map(o => [o.value, o.textContent]);
    if (options.length !== yearProxy.options.length || options.some(([v, t], i) => yearProxy.options[i].value !== v || yearProxy.options[i].textContent !== t))
      yearProxy.replaceChildren(...options.map(([v, t]) => new Option(t, v)));
    if (yearProxy.value !== target.value) { yearProxy.value = target.value; yearProxy.dispatchEvent(new Event('apex-sync')); }
  }
  // The report is replaced as the selected events arrive. Observe only its
  // headings, without rebuilding the links on hover, focus or chart animation.
  function reportIndex() {
    const report = document.getElementById('performanceResults');
    if (!report) return;
    let frame, headings = [];
    // A menu on the Car performance toolbar ("On this page ⌄"), listing every chart of the report in order.
    const index = document.createElement('nav');
    index.className = 'report-index'; index.id = 'reportIndex'; index.popover = 'auto';
    index.setAttribute('aria-label', 'Charts on this page');
    const menu = document.createElement('div'); menu.className = 'report-index-menu'; menu.hidden = true;
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'report-index-toggle';
    toggle.setAttribute('popovertarget', 'reportIndex'); toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = '<span>On this page</span><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="m4.5 6.5 3.5 3.5 3.5-3.5"/></svg>';
    menu.append(toggle, index);
    index.addEventListener('toggle', event => {
      const open = event.newState === 'open'; toggle.setAttribute('aria-expanded', String(open));
      if (!open) return;
      const r = toggle.getBoundingClientRect();
      index.style.top = `${Math.round(r.bottom + 6)}px`;
      index.style.left = `${Math.round(Math.max(8, Math.min(r.right - index.offsetWidth, innerWidth - index.offsetWidth - 8)))}px`;
    });
    // Mark every visible chart, including a side-by-side pair. The rail never
    // steals focus or scrolls when charts arrive during a background update.
    const visible = new Map();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const link = visible.get(entry.target);
        if (link) link.classList.toggle('in-view', entry.isIntersecting);
      }
    }, {rootMargin: '-60px 0px -12% 0px'});
    const refresh = () => {
      frame = 0;
      const charts = report.offsetWidth
        ? [...report.querySelectorAll('.perf-chart-heading')].filter(h => h.offsetHeight && h.textContent.trim()) : [];
      if (charts.length === headings.length && charts.every((h, i) =>
        h === headings[i] && h.textContent.trim() === index.children[i + 1]?.textContent)) return;
      headings = charts;
      observer.disconnect();
      visible.clear();
      if (charts.length < 2) { menu.hidden = true; return; }
      const title = document.createElement('strong');
      title.textContent = 'On this page';
      index.replaceChildren(title);
      menu.hidden = false;
      charts.forEach((heading, i) => {
        const link = document.createElement('button');
        link.type = 'button';
        link.dataset.index = String(i + 1).padStart(2, '0');
        link.textContent = heading.textContent.trim();
        link.addEventListener('click', () => {
          if (index.matches(':popover-open')) index.hidePopover();
          heading.tabIndex = -1;
          heading.focus({preventScroll: true});
          heading.scrollIntoView({block: 'start'});
        });
        const card = heading.closest('.performance-chart-card') || heading;
        visible.set(card, link);
        observer.observe(card);
        index.append(link);
      });
      const bar = document.querySelector('#performanceSidebar .performance-controls');
      if (bar && menu.parentElement !== bar) bar.append(menu);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(refresh); };
    new ResizeObserver(schedule).observe(report);
    new MutationObserver(records => {
      if (records.some(record => (record.target.parentElement?.closest('.perf-chart-heading') ||
        record.target.matches?.('.perf-chart-heading')) || [...record.addedNodes, ...record.removedNodes].some(node =>
        node.matches?.('.perf-chart-heading') || node.querySelector?.('.perf-chart-heading')))) schedule();
    }).observe(report, {childList: true, characterData: true, subtree: true});
  }
  // Car performance: a headline strip under the category's title. For each ranked chart on screen (up to five), the entrant
  // it lists first and the next one, read from the rows' own readings (data-tip, as the chart shows them): no value is
  // computed here, and a chart's ordering is its own.
  function performanceHighlights() {
    const report = document.getElementById('performanceResults');
    if (!report) return;
    const strip = document.createElement('div'); strip.className = 'performance-highlights';
    strip.setAttribute('role', 'list'); strip.setAttribute('aria-label', 'First in each chart');
    let last = '';
    const read = row => { const tip = row.dataset.tip || '', at = row.dataset.entrant && tip.startsWith(row.dataset.entrant + ': ') ? row.dataset.entrant.length : tip.indexOf(': '); return at > 0 ? {name: tip.slice(0, at), value: tip.slice(at + 2)} : null; };
    const refresh = () => {
      const panel = document.getElementById('performanceMetricPanel');
      if (!panel) { strip.remove(); return; }
      const items = [], charts = [];
      for (const card of panel.querySelectorAll('.performance-chart-card')) {
        if (!card.offsetParent) continue;
        const rows = [...card.querySelectorAll('.performance-bar-row[data-tip]:not(.pace-compare-row)')].filter(row => row.offsetParent);
        const title = card.querySelector('.perf-chart-heading')?.textContent.trim();
        if (title && rows.length > 1 && !charts.some(chart => chart.title === title)) charts.push({title, rows});
      }
      const colour = row => row.querySelector('.performance-team')?.style.getPropertyValue('--team-color');
      if (charts.length > 1) {
        for (const {title, rows} of charts.slice(0, 5)) {
          const first = read(rows[0]), next = read(rows[1]);
          if (first && next) items.push({label: title, name: first.name, detail: `${first.value} · then ${next.name} ${next.value}`, colour: colour(rows[0])});
        }
      } else if (charts.length === 1) {
        // One ranked chart: its first three and its last, in its own order.
        const {title, rows} = charts[0];
        const picks = [[0, '1st'], [1, '2nd'], [2, '3rd'], [rows.length - 1, `Last of ${rows.length}`]].filter(([i], k, all) => i < rows.length && all.findIndex(([j]) => j === i) === k);
        for (const [i, place] of picks) { const r = read(rows[i]); if (r) items.push({label: `${place} · ${title}`, name: r.name, detail: r.value, colour: colour(rows[i])}); }
      }
      const signature = JSON.stringify(items);
      const heading = panel.querySelector('.metric-heading');
      if (signature === last && (items.length < 2 || strip.previousElementSibling === heading)) return;
      last = signature;
      if (items.length < 2) { strip.remove(); return; }
      strip.replaceChildren(...items.map(({label: text, name: who, detail: reading, colour}) => {
        const tile = document.createElement('div'); tile.className = 'performance-highlight'; tile.setAttribute('role', 'listitem');
        if (colour) tile.style.setProperty('--team', colour);
        const label = document.createElement('small'); label.textContent = text; label.title = text;
        const name = document.createElement('strong'); name.textContent = who; name.title = who;
        const detail = document.createElement('span'); detail.textContent = reading;
        tile.append(label, name, detail); return tile;
      }));
      if (heading) heading.after(strip); else panel.prepend(strip);
    };
    // Placed in the same task as the charts (an observer runs before the next paint), so it never pushes them down
    // after they are drawn. Its own changes and tooltip text are ignored.
    new MutationObserver(records => {
      if (records.every(record => strip.contains(record.target) || record.target.closest?.('[role="tooltip"], .chart-value-tip, .performance-tooltip'))) return;
      refresh();
    }).observe(report, {childList: true, subtree: true});
  }
  // Session analysis toolbar: the loaded event as the title, then the views (Telemetry and the overview's own views,
  // each delegated to the overview's buttons) and Choose laps. One pane shows at a time: Telemetry is the lap cards,
  // traces and track map; the others are the overview (its tiles and chart) at the full width.
  let sessionTabs, sessionPaneChosen = null, overviewClickAt = 0, lastLapCount = 0;
  function sessionToolbar() {
    const bar = document.querySelector('#sessionSidebar .session-controls');
    if (!bar || sessionTabs) return;
    const actions = document.createElement('div'); actions.className = 'session-toolbar-actions';
    sessionTabs = document.createElement('div'); sessionTabs.className = 'session-view-tabs'; sessionTabs.setAttribute('role', 'group'); sessionTabs.setAttribute('aria-label', 'Session view');
    actions.append(sessionTabs); bar.append(actions);
    const toggle = document.getElementById('lapWorkspaceToggle');
    if (toggle) { move(toggle, actions); toggle.classList.replace('comparison-choose', 'is-toolbar-action'); toggle.dataset.uiPrimary = ''; }
    sessionTabs.addEventListener('click', event => {
      const button = event.target.closest('button[data-session-pane]'); if (!button) return;
      const pane = button.dataset.sessionPane;
      sessionPaneChosen = pane === 'telemetry' ? 'telemetry' : 'overview';
      if (pane !== 'telemetry') document.querySelector(`#sessionOverview [data-overview-view="${CSS.escape(pane)}"]`)?.click();
      syncSessionPane();
      sessionTabs.querySelector(`[data-session-pane="${CSS.escape(pane)}"]`)?.focus({preventScroll: true});
    });
    const overview = document.getElementById('sessionOverview');
    overview?.addEventListener('click', () => { overviewClickAt = Date.now(); }, true);
    if (overview) new MutationObserver(() => requestAnimationFrame(syncSessionPane)).observe(overview, {childList: true, attributes: true, attributeFilter: ['hidden']});
    const laps = document.getElementById('loadedLaps');
    if (laps) new MutationObserver(() => requestAnimationFrame(syncSessionPane)).observe(laps, {childList: true});
    const context = document.getElementById('loadedSessionContext');
    if (context) new MutationObserver(() => requestAnimationFrame(sessionTitle)).observe(context, {childList: true, characterData: true, subtree: true, attributes: true});
    sessionTitle(); syncSessionPane();
  }
  // "2026 · Bahrain Grand Prix · Qualifying" (session-corners.js renderAll) becomes the toolbar title: flag and event,
  // then the season and session beside the data status.
  function sessionTitle() {
    const context = document.getElementById('loadedSessionContext'), title = document.querySelector('.window-title');
    if (!context || !title) return;
    let event = title.querySelector('.session-event');
    const [year, name, session] = (context.hidden ? '' : context.textContent).split(' · ').map(part => part.trim());
    if (!name) { event?.remove(); title.classList.remove('has-event'); return; }
    if (!event) { event = document.createElement('span'); event.className = 'session-event'; title.prepend(event); }
    const flag = context.querySelector('.title-flag')?.cloneNode();
    const strong = document.createElement('strong'); strong.textContent = name;
    const meta = document.createElement('span'); meta.className = 'session-event-meta'; meta.textContent = [year, session].filter(Boolean).join(' / ');
    event.replaceChildren(...(flag ? [flag] : []), strong, meta);
    title.classList.add('has-event');
  }
  function syncSessionPane() {
    if (!sessionTabs) return;
    const overview = document.getElementById('sessionOverview');
    const lapCount = document.querySelectorAll('#loadedLaps .loaded-lap-pill').length;
    const views = overview && !overview.hidden ? [...overview.querySelectorAll('[data-overview-view]')] : [];
    // Without a choice, laps decide: none loaded shows the overview; the first laps loaded (other than by picking points
    // on the overview's own chart) show their telemetry.
    if (lapCount && !lastLapCount) {
      if (Date.now() - overviewClickAt > 800) sessionPaneChosen = 'telemetry';
      else if (!sessionPaneChosen) sessionPaneChosen = 'overview';   // picking points on the lap chart stays on the chart
    }
    lastLapCount = lapCount;
    const pane = !views.length ? 'telemetry' : sessionPaneChosen || (lapCount ? 'telemetry' : 'overview');
    document.body.dataset.sessionPane = pane;
    const wanted = [['telemetry', 'Telemetry', lapCount], ...views.map(b => [b.dataset.overviewView, b.textContent.trim(), 0, b.getAttribute('aria-pressed') === 'true'])];
    const current = [...sessionTabs.children].map(b => b.dataset.sessionPane + '|' + b.dataset.count).join(',');
    if (current !== wanted.map(([key, , count]) => key + '|' + (count || '')).join(',') || [...sessionTabs.children].some((b, i) => b.firstChild?.textContent !== wanted[i][1])) {
      sessionTabs.replaceChildren(...wanted.map(([key, label, count]) => {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.sessionPane = key; b.dataset.count = count || '';
        b.append(label);
        if (count) { const n = document.createElement('span'); n.className = 'session-tab-count'; n.textContent = count; n.setAttribute('aria-label', `${count} lap${count === 1 ? '' : 's'}`); b.append(n); }
        return b;
      }));
    }
    for (const b of sessionTabs.children) {
      const on = b.dataset.sessionPane === 'telemetry' ? pane === 'telemetry'
        : pane === 'overview' && overview?.querySelector(`[data-overview-view="${CSS.escape(b.dataset.sessionPane)}"]`)?.getAttribute('aria-pressed') === 'true';
      b.setAttribute('aria-pressed', String(!!on));
    }
    sessionTabs.hidden = wanted.length < 2;
  }
  function mount() {
    rail = document.createElement('header'); rail.id = 'linearWorkspace'; rail.setAttribute('aria-label', 'Apex workspace'); rail.hidden = true;
    // Static authored markup only; labels from data always use textContent.
    // One 56 px bar: the brand, the sections, then search, the season and the display tools.
    rail.innerHTML = '<div class="linear-workspace-top"><div class="linear-workspace-brand"><span class="apex-mark" aria-hidden="true"></span><strong>Apex Data</strong></div></div>'
      + '<div class="linear-rail-section is-plain" data-section="analysis"><nav id="linearSection-analysis" class="linear-section-body" aria-label="Sections"><div class="linear-navigation"></div></nav></div>'
      + '<div class="linear-header-tools">'
      + `<button type="button" class="linear-search" aria-haspopup="dialog" aria-label="Search ${modKey}" title="Search commands · ${modKey}"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg><span class="linear-search-label">Search</span> <kbd class="linear-kbd">${modKey}</kbd></button>`
      + '<div class="linear-year select-shell" hidden><select aria-label="Season"></select></div>'
      + '</div>';
    rail.addEventListener('click', event => {
      const heading = event.target.closest('.linear-section-toggle'); if (!heading) return;
      const open = heading.getAttribute('aria-expanded') !== 'true';
      heading.setAttribute('aria-expanded', String(open));
      document.getElementById(heading.getAttribute('aria-controls')).hidden = !open;
    });
    document.querySelector('.site-header').before(rail);
    performanceHighlights();   // no "On this page" menu: the reports are short enough to scroll
    const find = rail.querySelector('.linear-search');
    find.addEventListener('click', openCommands);
    move(document.querySelector('.site-header .workspace-tools'), rail.querySelector('.linear-header-tools'));
    yearProxy = rail.querySelector('.linear-year select');
    yearProxy.addEventListener('change', () => {
      const target = yearTarget(); if (!target || target.value === yearProxy.value) return;
      target.value = yearProxy.value; target.dispatchEvent(new Event('change', {bubbles: true}));
    });
    // Any page's own season change (a stepper, a link, history) is mirrored back.
    document.addEventListener('change', event => { if (event.target !== yearProxy && event.target.matches?.('#year, #performanceYear, #seasonYear')) requestAnimationFrame(syncYear); }, true);
    new MutationObserver(() => requestAnimationFrame(syncView)).observe(document.body, {attributes: true, attributeFilter: ['class', 'data-view']});
    for (const id of ['year', 'performanceYear']) { const select = document.getElementById(id); if (select) new MutationObserver(() => requestAnimationFrame(syncYear)).observe(select, {childList: true}); }
    // There is no sidebar to fold in the top bar: a fold saved by an earlier version is undone.
    if (document.body.classList.contains('is-sidebar-hidden')) document.getElementById('windowSidebarToggle')?.click();
    // The whole filter chip opens its menu ("Season 2026 ⌄"), not only the value part.
    document.addEventListener('click', event => {
      const chip = event.target.closest?.('.app-sidebar .control-field');
      if (!chip || event.target.closest('.select-trigger, .select-menu, button, input, a')) return;
      const trigger = chip.querySelector('.select-trigger'); if (!trigger) return;
      event.preventDefault(); trigger.click(); trigger.focus({preventScroll: true});
    });
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); if (dialog?.open) dialog.close(); else openCommands();
      }
    });
    // The inspector starts below a wrapping toolbar until the page scrolls.
    const inspector = document.getElementById('sessionInspector');
    const toolbar = document.getElementById('sessionSidebar');
    if (inspector && toolbar) {
      let pending = false;
      const fitInspector = () => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          if (!inspector.getClientRects().length || getComputedStyle(inspector).position !== 'sticky') return;
          const top = Math.ceil(Math.max(inspector.getBoundingClientRect().top, parseFloat(getComputedStyle(inspector).top) || 0));
          const offset = top + 'px';
          if (inspector.style.getPropertyValue('--inspector-start') !== offset) inspector.style.setProperty('--inspector-start', offset);
        });
      };
      const layoutObserver = new ResizeObserver(fitInspector);
      layoutObserver.observe(toolbar);
      layoutObserver.observe(inspector);
      new MutationObserver(fitInspector).observe(document.getElementById('cornerAnalysis'), {attributes: true, attributeFilter: ['hidden']});
      window.addEventListener('scroll', fitInspector, {passive: true});
      window.addEventListener('resize', fitInspector);
      fitInspector();
    }
    new MutationObserver(syncView).observe(document.querySelector('.performance-tabs'), {subtree: true, attributes: true, attributeFilter: ['aria-selected']});
    lapHeader = document.createElement('div'); lapHeader.className = 'linear-lap-header'; lapHeader.hidden = true;
    lapHeader.innerHTML = '<strong>Comparison laps</strong><div class="linear-lap-actions"></div><button type="button" aria-label="Close lap chooser">Done</button>';
    lapHeader.querySelector('button').addEventListener('click', () => document.getElementById('lapWorkspaceToggle')?.click());
    document.getElementById('lapSelectionBody').prepend(lapHeader);
    // One density only: forget a compact choice saved by earlier versions.
    try { localStorage.removeItem('apex-linear-density'); } catch { /* storage is optional */ }
  }
  function reconcile() {
    if (!rail) return;
    rail.hidden = false; lapHeader.hidden = false;
    move(document.querySelector('.performance-tabs'), rail.querySelector('.linear-navigation'));
    // The PC service can attach Live to the original tabs before the header mounts.
    if (rail.querySelector('.performance-tabs #liveViewButton')) window.dispatchEvent(new Event('apex-navigation-ready'));
    move(document.getElementById('lapWorkspaceActions'), lapHeader.querySelector('.linear-lap-actions'));
    sessionToolbar();
    syncView(); requestAnimationFrame(() => window.ApexUI?.decorate(document));
    revealWhenSettled();
    // The driver list's placement belongs to dashboard-ui.js (arrangeDriverRail); a resize makes it re-place the list now that the rail exists.
    window.dispatchEvent(new Event('resize'));
  }
  // The pages are shown once the view the address names is the one on screen, so the first paint is the final layout
  // (skins.css keeps them invisible until then, and shows them after a second whatever happens).
  function revealWhenSettled() {
    const body = document.body;
    if (body.classList.contains('is-workspace-ready')) return;
    const view = window.ApexUrl?.read?.().view;
    const shown = id => { const node = document.getElementById(id) || document.querySelector(id); return !!node && !node.hidden && getComputedStyle(node).display !== 'none'; };
    const settled = () => view === 'cars' ? shown('carPerformance') && !shown('main#top')
      : view === 'season' ? shown('seasonHub') : shown('main#top') && !shown('carPerformance');
    const done = () => { observer.disconnect(); requestAnimationFrame(() => body.classList.add('is-workspace-ready')); };
    const observer = new MutationObserver(() => { if (settled()) done(); });
    if (!view || settled()) return done();
    observer.observe(body, {attributes: true, attributeFilter: ['class', 'data-view', 'hidden'], subtree: true});
    setTimeout(done, 1000);
  }
  addEventListener('DOMContentLoaded', () => { mount(); reconcile(); });
  addEventListener('apex-skin', reconcile);
})();
