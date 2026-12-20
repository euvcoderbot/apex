# Full UI audit: checklist

Branch `redesign/full-ui-audit` (from `codex/season-2027` at v308). Maintained during the audit; every issue found is listed
with its status. Evidence: screenshots and findings from `scripts/redesign/shoot.mjs`, interactions from
`scripts/redesign/functional.mjs`, and the repository audits (`audit-linear`, `audit-charts`, `audit-a11y`).

Status: **fixed** (changed on this branch, verified by the named check), **by design** (reviewed, kept, reason given),
**limitation** (needs data or a decision outside this branch).

## 1. Inventory reviewed

Every page state below was rendered with the replay fixtures or the static Season snapshot (populated data, not error
screens), scrolled top to bottom and captured at 390 and 1440 px in dark and light. Ten representative states were also
captured at 320, 360, 412, 430, 768, 1024, 1280, 1920, 2560 and 3440 px.

| Area | States (scripts/redesign/states.mjs) | Components covered |
| --- | --- | --- |
| Shell | every state; `search-open`, `compute-settings` | top bar, section items, search (command menu), season select, compute settings popover, appearance menu, explanations toggle, phone tab bar, footer |
| Session analysis | `session-empty`, `session-loaded`, `session-laptimes`, `session-distribution`, `session-summary`, `session-inputs`, `session-corners`, `session-choose-laps` | toolbar (event, Grand Prix and session pickers, Load session, views, Choose laps), comparison tray and lap chips, lap summary cards with sector bars, speed trace with zoom tools, Display and Screenshot menus, Measure interval, timing delta, driver inputs, Inspect telemetry values, data gaps note, Where the time went (waterfall, losses and gains), mini-sector map (Dominance, Inputs, Guide), Corners and straights picker, minimum corner speeds table, insight readout, lap chart, distribution, driver summary table, lap sheet (drivers, tyres, phases, lap tiles), empty state |
| Car performance | `cars-empty`, `cars-pace`, `cars-corners`, `cars-straight`, `cars-braking`, `cars-pits`, `cars-tyres`, `cars-trend`, `cars-results`, `cars-starts` | scope and race pickers, Analyse, On this page, report tabs and phone picker, headline strip, segmented choices, ranked bars, dumbbell, interval plots, scatter plots, heat tables, strengths table, trend chart, launch profile, retirement table, Compare two entrants, table folds, error group, Reload snapshot |
| Season | `season-home`, `season-schedule`, `season-schedule-expanded`, `season-results`, `season-standings`, `season-form`, `season-drivers`, `season-h2h`, `season-upgrades`, `season-units`, `season-tracks` | page tabs and phone picker, copy link, saved note, summary cells, round strip, weekend card (sessions, weather, circuit facts, previous winners), calendar rows and expanded round, results tables, standings with title fight, progression, position and points charts, driver hero and race-by-race strip, histograms, head-to-head grid, upgrades grid and declared updates, power-unit table, track map, sectors and full-throttle tables, photo credits |
| Live | `live-timing`, `live-race`, `live-compare` | replay source bar and seek, timing tower (current and best sectors), track map, conditions, race control, race view (stints), compare view (lap chips, lap chart) |
| States | loading skeletons (Season), empty (`session-empty`, `cars-empty`), unavailable (`cars-empty` error group, "No supported measurement" notes), published-snapshot notes | — |

## 2. Issues

| # | Where | Issue | Status | Check |
| --- | --- | --- | --- | --- |
| 1 | Session · Lap times | The lap chart was a fixed 240 px strip at every width: on a desktop it filled a quarter of the view and left the rest empty. Its height now follows its width (240 px on a phone, up to 420 px). | fixed | screenshot `session-laptimes@1440` |
| 2 | Session · Distribution | A driver needed 64 px, so at 1440 px the 22-driver field overflowed and the last column was cut off at the card edge. Columns are now 58 px (the median time beneath each code is 52 px), so the whole field fits at 1440 px; narrower layouts scroll sideways as before. | fixed | screenshot `session-distribution@1440` |
| 3 | Session · Speed trace (phone) | The trace toolbar broke into three ragged rows: five unframed zoom buttons spread across the card, Expand and Screenshot, then the "Full lap" readout alone and centred under them. The readout and tools are now one filled 36 px bar of 32 px buttons, with Expand and Screenshot on the row below. | fixed | screenshot `session-loaded@390` |
| 4 | Season · Home and Calendar (phone) | Stacked weekend session rows kept the 44 px weather line reserved for aligning desktop columns, so each session without weather was an 80 px mostly empty block. Phone rows are now one line unless weather is shown. | fixed | screenshot `season-home@390`, `season-schedule@390` |
| 5 | Season · every chart (phone) | Charts drawn on a 640–900 unit canvas shrank to a third of their height on a phone (the Home progression chart drew about 90 px tall, with labels crowding the lines). On a phone a chart now takes the card's width as its canvas, so it keeps its height and real-size text; round labels thin out by the existing rule. | fixed | screenshots `season-*@390` |
| 6 | Season · Drivers | Race-by-race status lines broke inside words ("Schedul / ed", "from / P19") in the 44 px cells. They now stay on one line, and upcoming rounds read "To come", matching the Calendar filter. | fixed | screenshot `season-drivers@1440` |
| 7 | Car performance · every report | Table folds ("Matched straight times…", "Pace checks…", "Brake onset…", "GP-relative service times", "Relative tyre trends") kept a card's 18/20 px padding: their titles sat 20 px to the right of "Compare two entrants" directly above them, and each was 66 px tall. All disclosures now start at the content edge, 30 px tall and 8 px apart. | fixed | measured (x = 28, h = 30 for every disclosure) |
| 8 | Car performance · Development trend | The chart's reference picker was a label plus a full-width select inside the chart card. It is now a compact "Reference" control at the end of the card's header row. | fixed | screenshot `cars-trend@1440` |
| 9 | Car performance · Pit stops, Finishes | Heat columns were sized by their titles (Mean 189, Median 218, Quickest 239 px), so equal values read as unequal blocks. Every heat column now has the same width (144 px each at 1440). | fixed | measured column widths |
| 10 | Season · Reliability | The power-unit table's MGU-K, PU-CE and PU-ANC columns were 21–41 px wider than ICE, TC, EXH and ES. Element columns now share one width (136 px at 1440, 91 px at 1024). | fixed | measured column widths |
| 11 | Session · lap cards, lap diagnostics; Season · Tracks | Off-scale text: sector deltas at 9.35 px (0.85 of the caption size) and `small` text at the browser's 10.83 px. Now 10 and 11 px from the type ramp. | fixed | shoot findings (`tiny-text`) |
| 12 | Season, Car performance | Standalone text links and link buttons (Circuit guide, Compare with…, Observed wet track, Season upgrade declarations, a Home panel's title button) had 12–18 px tall targets, and a sort title as narrow as "ES" was 19 px wide. Targets are now at least 24 px (WCAG 2.5.8) without moving any text. | fixed | shoot findings (`small-target`) |
| 13 | Search | Car performance reports were listed only after a report had been analysed, so searching "pit" on Session analysis found nothing. Every report is now listed on every page; one not yet analysed opens through its address, which analyses it. | fixed | `functional.mjs`: "Search opens a report that has not been analysed yet" |
| 14 | Season · Drivers | The break mark on a clipped bar (Qualifying gap) was drawn with a scaling 2.5-unit stroke: 2.32 px on screen, the one finding of `audit-charts`. Now a real-size line. | fixed | `audit-charts.mjs` |
| 15 | Season · every page | A repaint of the same page (filter, view, selection) briefly swaps the page for a shorter loading skeleton. The page now keeps its height until the new content is painted, so the scroll position cannot be clamped while the skeleton shows. Preventive: the functional test passes before and after this change, because cached data paints in the same frame. | fixed | `functional.mjs`: "A Calendar filter keeps the scroll position" |
| 16 | Shell · top bar, 761–900 px | At 768 px the six sections ran under the search and season tools (Tracks was covered and unclickable). The 960 px rule meant to tighten the items never applied: the 1180 px rule after it overrode its padding. The rules are reordered, and below 900 px the sections drop their icons and keep their names (Live keeps its status dot). Verified at 768, 820, 905, 965, 1100 and 1190 px: the last section ends 85–118 px before the tools. | fixed | shoot findings (`covered` at 768), measured |
| 17 | Season, Car performance · 2560 px and wider | Tables, ranked bars and cards stretched to the full width: at 3440 px a five-column results table ran 1000 px wide. Above 2300 px both pages keep a centred 2200 px measure, with the Car performance toolbar's contents aligned to it (title, report heading and first card all at x 635 at 3440 px, x 28 at 1440 px). Session analysis and Live keep the full width for traces and the tower. | fixed | measured, screenshot at 3440 |
| 18 | Season · charts at 320 px | Thinning round labels to every other one still left them overlapping on the narrowest phones (the Home progression chart). A second step shows every fourth round and the last when every other one would still touch. | fixed | screenshot `season-home@320` |
| 19 | Season · Home race table at 320–520 px | Names broke inside words ("Verstapp / en", "Hülkenb / erg"). Names now wrap only between words; below 400 px the table shows the family name alone (full name kept in the tooltip and the accessible name). | fixed | screenshot `season-home@320` |
| 20 | Session · Distribution (phones) | Found by `summary-layout.spec.mjs`: at a 52 px column the 12 px median time (52 px wide) was clipped by its column on phones. Columns are 58 px. | fixed | `e2e/summary-layout.spec.mjs` |

### Reviewed and kept

| Where | Observation | Status |
| --- | --- | --- |
| Phones · controls | Most phone controls are 28 px (segments, pills, selects) and a few 24 px; `shoot.mjs` flags anything under 32 px. The site's documented rule (skins.css, "Touch and phone") is WCAG 2.5.8's 24 px minimum, which every control meets after #12; raising every control to 44 px would halve the density of every phone view. | by design |
| Phones · wide tables | Results, heat grids, the timing tower and the race strategy table scroll sideways inside their card with the name columns pinned (spec §10). | by design |
| Car performance · Starts | Beside the launch table the speed profile is sticky at 1400 px and wider, so the space under it is where it travels while the table scrolls. | by design |
| Session · lap sheet, search | Controls behind an open dialog are reported as covered by `shoot.mjs`; that is the dialog doing its job. | by design |
| Search | The results list is capped at min(46 dvh, 360 px) and scrolls. | by design |
| Car performance · Starts | The 25–100 m column reads "—" for every driver in the Monaco fixture: no measurement for that distance band, shown as missing rather than zero. | limitation (data) |

## 3. Design-system changes

All in the shared rules that own each look; no new layers, token blocks or version sections.

- **Disclosures** (`skins.css`): table folds use the same zero-padding rule as the other Car performance disclosures, so every disclosure under a report shares one left edge, height and gap.
- **Chart header controls** (`skins.css`, `.perf-chart-control`): a chart's own control sits at the end of its header row (12 px tertiary label, compact select), the pattern Development trend now uses.
- **Heat grids** (`skins.css`): heat columns share one width (`th.perf-heat-head`, and the power-unit element columns).
- **Season charts** (`season.js` `fitWidth`, `svg-scale.js`, `season.css`): on a phone every Season chart is drawn at the card's width; round labels thin in two steps (every other, then every fourth).
- **Type ramp**: off-scale 9.35 and 10.83 px text moved to 10 and 11 px.
- **Targets**: standalone text links and link buttons get a 24 px hit area by padding with an equal negative margin (no layout change).
- **Top bar** (`skins.css`): narrow-window rules in cascade order, and a tablet step (sections without icons below 900 px).
- **Page measure** (`skins.css`): Season and Car performance keep a centred 2200 px measure above 2300 px.
- **Phone trace toolbar** (`skins.css`): readout and zoom tools in one bar.
- **Search** (`linear-workspace.js`): every Car performance report is a command on every page.
- **Names** (`season.js` `who()`): a full name keeps its given name in its own span, so narrow tables can show the family name alone.

## 4. Before and after

Images in `docs/redesign/full-ui-audit/` (before on the left or top, after on the right or bottom):
`01-lap-times`, `02-distribution`, `03-phone-trace-toolbar`, `04-05-home-phone`, `05-drivers-phone-charts`, `06-race-strip`,
`07-disclosures`, `08-trend-reference`, `09-pit-heat-columns`, `10-power-unit-columns`, `16-top-bar-768`,
`17-ultrawide-season-home`, `17-ultrawide-car-performance`, `18-19-home-320`. The full sets (36 states × 390/1440 ×
dark/light, before and after, plus ten states at ten further widths) are produced by
`node scripts/redesign/shoot.mjs <dir> [--states …] [--widths …] [--themes …]`.

## 5. Responsive and functional results

- **Widths**: every state at 390 and 1440 px in dark and light, before and after; ten states at 320, 360, 412, 430, 768, 1024,
  1280, 1920, 2560 and 3440 px. After the fixes: no horizontal page overflow at any width, no element past the right edge
  outside a scroller, no control covered except behind an open dialog, no page errors.
- **Interactions** (`node scripts/redesign/functional.mjs 1440` and `390`): 46 of 46 checks pass at each width. Covered:
  Session views (each and twenty rapid switches), map modes, the lap sheet (open, Escape), trace zoom and Reset; every
  Car performance report by tab (picker on phones), Back and Forward, a segmented choice after a re-render; every Season
  page by tab (picker on phones), Back, a filter's scroll position; search (open, filter, Escape, focus return, opening an
  unanalysed report), compute settings (open, Escape), every appearance; no control covered after each step.
- **Unit tests** (`npm test`): 482 passed, 2 skipped, 0 failed.
- **Browser tests** (`npm run test:e2e`, Chromium, two workers): 190 of 195 pass in the final run. Four fail on the base
  commit too, without this branch's changes: `corner-inspector-fit` (6 px overflow at 1000 px), `loaded-session` "sector and
  comparison layouts … at 390px", `shell` "download, DOM and layout budgets" (202 KB of script against a 200 KB budget) and
  `season-loading` "power-unit data starts loading alongside the main season data". The fifth, `live-compare-time` "laps
  recorded live get their corners from the circuit guide", passed in the earlier full run and passes on its own: it is
  timing-sensitive under two parallel workers. `summary-layout` found issue #20, fixed on this branch.
- **Repository audits** (after): `audit-linear` (174 renders: 1440, 1024 and 390 px, dark and light) and `audit-a11y` (36
  renders) report no findings, and the linear audit counts two fewer distinct button looks (87, was 89); `audit-charts` reported
  one finding before (#14) and none after.

## 6. Limitations

- Visual regression baselines (`npm run test:visual`) are recorded on Windows; this environment renders on Linux, so the
  baselines cannot be compared here and were not updated. Re-record them on the PC after reviewing this branch.
- WebKit was not run here; the browser tests and audits ran in Chromium.
- Live was audited with the recorded replay (timing, race and compare views); a live session's connection states were not
  exercised.
- Data-dependent states were reviewed with the repository's fixtures (Bahrain 2026 qualifying, three Grands Prix for Car
  performance, the 2026 Season snapshot); seasons and sessions outside them were not rendered.

## 7. Follow-up: data-only Car performance, overview Home (branch `redesign/cleanup-2`)

| # | Where | Change | Check |
| --- | --- | --- | --- |
| 21 | Car performance · every report | Data only: no fold-out sections (Compare two entrants, values tables, pace checks, matched corner exits, straight-line evidence, FIA energy limits, brake onset, GP-relative service times, relative tyre trends, corner gap matrix, measurement limits) and no explanatory sentences (chart keys such as "Dot = estimate · Line = 90% range", coverage, fuel-model and exclusion notes, matched-band notes, sources line). Loading, no-data and failure statuses stay. A row's range and evidence stay in its tooltip and accessible description. | screenshots, text inventory |
| 22 | Car performance · ranked rows | The 1 px tick at the start of every row's track and the separator line under every fifth row are gone (also under every fifth row of Session's driver summary). | screenshot, live inspection |
| 23 | Car performance · Starts | The Safety-car releases mode is removed; the report is "Starts". The 25–100 m column appears only when a launch reaches both marks (it read "—" for every driver). | screenshot |
| 24 | Car performance · Development trend | Rounds without data no longer leave blank bands with broken lines (R12, R13 and R20 in 2026): observed rounds are evenly spaced and each team's line runs across a round it has no value for, with no value invented. | live inspection, `test-react-views` |
| 25 | Car performance · toolbar | The Races group sat 9 px above Analyse and On this page (it stretched to the row with its header at the top); it is centred, and Change is 28 px like the other controls. | measured centre lines |
| 26 | Home | An overview in three parts: last race (summary, classification, both championships), next race, season (round winners, points chart at full width). Removed: rolling race pace, and the weekend card's qualifying, facts, links and data panel, which repeated the last race. | screenshot |
| 27 | Season · Calendar | The Testing view is removed (pre-season days are sessions in Session analysis); an old Testing link opens the calendar. | `e2e/testing-days.spec.mjs` |

## 8. Car performance layout (branch `redesign/cars-layout`)

| # | Where | Change | Check |
| --- | --- | --- | --- |
| 28 | Long lists (22 drivers in two columns) | Each row sized its own name and value columns, so a longer name pushed that row's bar right. Every row now takes the list's widest name and value (measured after each render), so bars start and end on one line in both columns. | measured track starts (804 and 1145 px, one per column), `layout-long-list-alignment` |
| 29 | Every ranked chart | The name column fits the longest name, up to 152 px, instead of a fixed share of the card, which cut "Red Bull Racing" and "Aston Martin" short in three-across cards. | no truncated names at 390, 1024, 1440 |
| 30 | Chart grids | Pairs (teams and drivers, Pace's two charts, trend and change, points and results, corner table and scatter) sit side by side once the report panel is 820 px wide, and the three corner bands once it is 900 px, instead of only above a 1181–1401 px window. At 1024 px everything had stacked into full-width charts. | `toolbar-alignment.spec.mjs` (2 columns at 1024 with tracks ≥ 160 px), `layout-1024-*` |
| 31 | Dot plots (pit stops) | Raw times were scaled from 0 s, so every dot sat in the last third of the track. Dot plots are scaled to their data. | `layout-1024-cars-pits` |
| 32 | Cornering | The corner-speed heat table fills its half of the row (230 px in a 480 px pane before). | measured |
| 33 | Tyre trend | "Traffic and speed sensitivity" drop-down removed; no closed drop-down is drawn anywhere in a report (the per-GP coverage list included). | screenshot |
