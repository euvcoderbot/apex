# Full UI/UX pass: report

Baseline 960d3c10 (deployed), branch `redesign/full-pass-960d3c10`. Nothing deployed, published or merged; no performance data, calculations or publishing scripts changed.

## Issues and fixes

| # | Req. | Where | Problem | Now | Owner |
| --- | --- | --- | --- | --- | --- |
| 1 | R8.1 | Home, Results | A lapped finisher showed seconds behind the winner (Hamilton, P9, "+4.427") because the source labels him "Lapped" and that status was not recognised; 141 finishers in 2026 were affected. | Laps down are shown ("+1 lap"). | season.js raceGap |
| 2 | R8.1 | Car performance highlights | The driver highlight named the team: Pit stops said "Red Bull Racing" for the quickest driver. | It names the driver (VER). | BarChart.tsx |
| 3 | R8.1 | Home | The +/- column mixed a hyphen and a minus sign. | One minus sign. | season.js |
| 4 | R2.5 | Cornering | The balance plot drew Audi in raw red instead of the site's Audi colour, and used three-letter codes. | Site colours and full team names. | SpeedView.tsx |
| 5 | R2.5 | Season | Bahrain's option carried the wrong flag in round pickers (the 2026 race is in Malaysia). | Options take the round's own country. | season.js roundOption |
| 6 | R2.3 | Every tab strip | After a click the selected tab lost its teal fill for as long as the pointer stayed on it: the hover rule outranked the selected rule. | Hover no longer applies to the chosen one. | skins.css segments |
| 7 | R2.3 | Season, Live | Season page tabs and the Live tower switch had a different selected look from other tabs. | All use the segment look. | ui-system.js |
| 8 | R2.6 | All | Chart cards carried their own 12/16 px margins on top of grid gaps, so spacing ran from 24 to 44 px. | Cards have no margin; containers use one 16 px gap. | car-performance.css, workspace-ui.css, ui-controls.css, hig-system.css |
| 9 | R2.1 | All | Sixteen labels were 10 px. | 11 px, the spec's smallest size. | season.css, skins.css, live-linear.css |
| 10 | R2.4 | Starts, Driver summary | Driver names sat about 2 px above their numbers. | Names and numbers are centred on one line. | car-performance.css, skins.css |
| 11 | R3.1 | Pace | Qualifying-against-race sat alone at the foot of the page, and the plot and bars had uneven cells. | Four equal cards, two to a row; the scatter grows with its card. | PaceView.tsx, ui-controls.css |
| 12 | R3.1 | Cornering | Exit acceleration sat alone under the three bands beside an empty half-page, with its title twice. | It is the fourth card of a two-by-two grid, with one title. | SpeedView.tsx |
| 13 | R5.1 | Straight line, Braking, Tyres, Finishes | A highlight strip repeated the first three rows and the last row of the one chart below it. | The strip is dropped where there is a single ranked chart. | linear-workspace.js |
| 14 | R5.1 | Pace, Cornering, Pits | Highlights named a leader but not by how much. | Each one gives the lead ("0.17% ahead of Ferrari"). | linear-workspace.js |
| 15 | R3.2 | Starts | The launch chart was squeezed into a third of the row, so its title wrapped around the pickers. | Chart and table share the row equally; the pickers stay on the title line. | car-performance.css, skins.css |
| 16 | R4.1 | Pit stops | The driver table had no photos, and "Consistency · IQR" and "10% trimmed" wrapped on phones. | Photos added; labels are "IQR" and "Trimmed". | PitsView.tsx |
| 17 | R7.1 | Pit stops at 900 px | 22 driver rows ran beside 11 team rows, leaving half a card empty. | The two cards stack until the driver list has room for two columns. | skins.css |
| 18 | R6.3 | Session, nothing loaded | Two messages and an empty chart frame with dead controls, on a page 1,946 px tall. | One centred message; the page is one screen tall. | apple-ui.css, skins.css |
| 19 | R6.3 | Session, laps cleared | A line of small text; no way on from the middle of the page. | "No laps chosen" with a Choose laps button. | session-hover.js, skins.css |
| 20 | R3.3 | Session toolbar | View tabs were pushed to the right, next to Choose laps. | Tabs on the left, Choose laps on the right; before loading, everything is on one row. | skins.css |
| 21 | R3.1 | Session | Lap times and gaps appeared on the chips and again on the cards below. | The chips name the laps only. | session-laps.js |
| 22 | R4.1 | Head-to-head | The score block had a fixed width and ran over the right-hand driver. | It keeps to its column at every width. | season.css |
| 23 | R7.2 | Head-to-head, phone | "All teammates" fell onto a second line. | Renamed "Teammates"; five views fit on one line at 390 px. | season.js |
| 24 | R4.1 | Tracks | Bars sat 2–3 px below their numbers, cells were 8 px left of the card title, and DRS zones put the number before the bar. | Aligned, with the same order in every table. | season.css |
| 25 | R4.4 | Tracks, phone | The map was drawn small and its corner numbers shrank to about 5 px. | Drawn at the card's width; the numbers keep their size. | season.js trackMap |
| 26 | R7.1 | Tracks, tablet | Nine facts in two columns with a hole at the end. | Three by three. | season.css |
| 27 | R7.1 | Home, tablet | The championship chart was 130 px tall with flags over its axis; "Verstappen" was cut short; the copy link had a row to itself. | Full height; the name goes under the number; the link shares the date's line. | season.js fitWidth, season.css |
| 28 | R3.1 | Home | An empty band and hairline sat under the season strip. | Removed. | season.css |
| 29 | R7.2 | Cornering, phone | Names, headers and values overlapped in the corner-speed table. | All three bands are readable at 320 and 390 px. | skins.css |
| 30 | R7.2 | Standings, phone | The gap column was off the side. | Family names only, so the gap is on screen at 390 px. | season.css |
| 31 | R7.2 | Results, phone | Race names broke onto two lines. | "Australian", under a Grand Prix heading. | season.js, season.css |
| 32 | R4.1 | Results | Second and third in Best average finish had their rank above the name. | On one line. | season.css |
| 33 | R5.1 | Standings, Drivers, Reliability, Live race, Session | Keys such as "Solid: points now" and "Point to a lap or use the arrow keys" were always shown. | They appear with Show explanations. | season.js, live-linear.css, session-overview.js |
| 34 | R6.3 | Season, failed load | Two small lines in the corner. | Centred reason and Retry. | season.css |
| 35 | R7.3 | Live, Black | Every best lap sat in a grey box. | Plain table values. | ui-system.js |
| 36 | R4.1 | Live | Race-control times touched their flag stripe. | A 10 px inset. | live-linear.css |
| 37 | R7.2 | Phones | Scope buttons were 22 px tall and the footer link 15 px. | 28 and 27 px. | skins.css, hig-system.css |
| 38 | R3.1 | All | The footer was indented past the page. | In line with the content. | hig-system.css |
| 39 | R6.3 | Development, Reliability | The second data file waited for the first, though a test required both to start together. | Both start at once. | season.js |

Data correctness: only display text was changed (rows 1–3). The lapped rule is a labelling bug: the classification itself
carries laps completed and the status "Lapped"; the gap text ignored that status.

## Coverage

"Measured" = `sweep.mjs` checked overflow, clipping, wrapped headers, nested scrolling, covered controls, targets and type.
"Read" = screenshots inspected by eye, to the bottom of the page.

| Page states (57) | Measured, dark, 2560 / 1920 / 1440 / 1280 / 1024 / 768 / 430 / 390 / 360 / 320 | Read, dark 1440 and 390 | Read, light | Read, Black |
| --- | --- | --- | --- | --- |
| Home, menus open | all ten | yes; also 2560, 1024, 768, 320 | 1440, 390 | 1440 |
| Season: Calendar (and expanded), Results, Standings, Drivers, Form, Head-to-head, Development, Reliability, failed load | all ten | yes; Standings and Head-to-head also at 2560, 1024, 768, 320 | 1440 (not Calendar) | Standings 390 |
| Tracks: Las Vegas, Abu Dhabi, Monaco | all ten | yes; Las Vegas also at 2560, 1024, 768, 320 | Abu Dhabi 1440 | no |
| Session: nothing loaded, loaded, four views, map modes, guide, expanded, lap chooser, screenshot menu, search, compute | all ten | yes; loaded and summary also at 2560, 1024, 768, 320 | loaded, summary, distribution, lap chooser 1440 | loaded 1440 |
| Car performance: nine reports, Teams and Drivers, race corners, pinned team, no data | all ten | yes; Pace, Cornering, Trend and Starts also at 2560, 1024, 768, 320 | Pace, Cornering, Pits, Trend 1440; Cornering 390 | Pace 1440 |
| Live: timing, race, compare, disconnected | all ten | yes; timing also at 2560, 1024, 768, 320 | timing and race 1440; race 390 | timing 1440 |

Nineteen main states were also measured at 1600×1000, 1309×818 and 1152×720 (browser zoom 90, 110 and 125 % of 1440×900),
at 932×430 and 844×390 (phone landscape), and at 1180, 900, 620 and 480 px. No page scrolls sideways at any size.

Interaction checks (`functional.mjs` 46/46; `interaction-checks.mjs`): Escape returns focus to the control that opened a panel,
every dropdown on Home, Head-to-head, Standings and Development trend opens inside the window at 1440, 390 and 844×390,
expanding a result keeps the scroll position and focus, and the inspector's last row is reachable.

## Traceability

| Req. | Evidence |
| --- | --- |
| R1.1–R1.6 | Coverage table above |
| R2.1–R2.6 | Issues 4–10; `test-linear-system.mjs`; Linear audit, 0 findings in 28 renders |
| R3.1–R3.3 | Issues 11, 12, 15, 20, 21, 28, 38; tests "Pace: four charts", "Cornering: exit acceleration" |
| R4.1–R4.4 | Issues 16, 22, 24, 25, 32, 36; `chart-interactions.spec` (keyboard values) |
| R5.1 | Issues 13, 14, 33. Low-confidence, unranked and partial-coverage warnings stay visible |
| R6.1–R6.3 | Issues 18, 19, 34, 39; interaction checks |
| R7.1–R7.3 | Issues 17, 23, 26, 27, 29, 30, 31, 35, 37; the two sweeps |
| R8.1 | Issues 1–3; test "a lapped finisher reads as laps down" |
| R9.1–R9.2 | Below; gallery of 29 matched pairs |
| R10.1 | This file and the gallery |

## Tests

| Check | Result |
| --- | --- |
| `npm test` | 487 passed, 2 skipped, 0 failed |
| `npm run typecheck` | clean |
| Playwright, Chromium | 206 of 207 pass. The one failure is the download budget: 201 KB of script against 200, the same as the baseline |
| `e2e/full-pass.spec.mjs` | 11 new regression tests, included above |
| Linear audit (`--quick`) | 0 findings |
| `test:visual`, Chromium | The stored images are from Windows, so the baseline was re-recorded on this machine and compared: 34 identical, 23 changed. The changes are the Car performance reports and the empty Session page, both redesigned here, plus a one-pixel text shift in one catalogue image |
| WebKit | Not run: the browser could not be downloaded in this environment |

Four baseline failures were specs that no longer matched the design or the data format (Starts, the phone lap card, the
corner inspector, head-to-head shading); they now assert the present behaviour. A fifth, power-unit loading, was a real
regression and is fixed in the code. In the first of the final runs `live-compare-time` failed once under parallel load and
passed on both repeats.

## Remaining limitations

- WebKit/Safari is untested. Run `npx playwright test --project=webkit` where the browser is installed.
- The Windows visual baselines need re-recording on Windows after review; they were not changed here.
- Initial script is 1 KB over its 200 KB budget, as it is in the deployed version.
- Light and Black were read on the main pages only (see Coverage).
- Wide tables still scroll sideways inside their own frame on phones: Pace strengths, Pit stops, Finishes, Results, Reliability,
  Development, Head-to-head rounds, Driver summary and Live. At 320 px Standings does too.
- A few reports have one chart and therefore an empty right half on wide screens (Straight line, Braking, Tyre trend), by the
  earlier decision not to stretch a lone chart.
- Local compute and a live connected session were checked with recorded data, not a running race.
