# Apex (Apex Data): instructions for coding agents

The site is `next/`, served at `/apex/`. The site before it was removed on 23 December 2026; its last version is commit `8c680ff`, and its
addresses (`/apex/classic/…`) lead to the new pages. `next/engine/` holds the calculations taken over from it. At the root, `race-cornering.js`,
`corner-geometry.js`, `corner-position.js` and `lap-rules.js` prepare the published data: editing one changes the data's version, and what is
already published stops being used until it is made again.

## Where things are

| Path | What it is |
| --- | --- |
| `next/app.js`, `next/index.html`, `next/app.css` | Shell: navigation, page loading, all styles |
| `next/pages/*.js` | One file per page: home, telemetry, laps, live, cars, season, drivers, tracks. `how.js` is How it works, the only page of text: it says in words what `docs/season-figures.md` says in full, so change both |
| `next/data.js` | All data access. Published files first; this PC's service only for what is not published |
| `assets/data/driving-style/<year>.json`, `corners-<year>.json`, `career.json`, `career-2025.json` (and `corners-career-2025.json`: careers without the cars of 2026), `before.json`, `mates.json`, `sprint.json` | Every driver's style traits and car-free ratings, made by `scripts/build-driving-style.mjs` (method in `lib/driving-style.mjs`); ships with the site. Make it again after a round's qualifying telemetry or race pace is published: `node scripts/build-driving-style.mjs --data <data folder> <year>`. Earlier seasons' telemetry is not in the data folder; their files are made with `--archive` (see the script) and need no remaking |
| `assets/data/race-pace/<year>.json` | Race pace worked out once per race by `scripts/build-race-pace.mjs`; ships with the site. Make it again after a race is published, or after changing `next/race-pace.js`. A race it lacks is worked out in the browser |
| `assets/data/cars-season/<year>.json.gz`, `<year>-team.json.gz`, `<year>-driver.json.gz` | A season's results, pit stops and speeds for the Cars pages in three requests, made by `scripts/build-cars-season.mjs`; ships with the site. Make it again after a race is published. A round it lacks, or has from an older publication, is asked for one file at a time. It leaves out fields no page reads (listed in the script): a page that needs one, take it off that list |
| `assets/data/preseason/<year>.json` | The next season's calendar, line-ups and tests, made by `scripts/build-preseason.py`. Used until that season's own file is published; `CALENDAR_TO` in `next/core.js` names the last one |
| `assets/data/circuit-shapes/` | Every circuit's exact line since 2018 with its pole lap along it, made by `scripts/build-circuit-shapes.mjs` from every quick lap of the qualifying. Ships with the site; `next/data.js` puts it over the track profile of the same lap |
| `assets/data/seasons-before.json` | Every driver's and team's season from 1991 to 2017, for Season, By season; made once by `scripts/build-seasons-before.mjs` from F1DB (CC BY 4.0) |
| `assets/data/past-sessions/`, `scripts/data/past-speeds.json.gz` | Weekends never captured (Monza, São Paulo and Abu Dhabi 2018), made from the public archive by `build-past-sessions.mjs` (laps) and `build-past-performance.py` (race figures, pit visits, corner speeds; `--compare` checks it against a published round). Used only where nothing is published |
| `next/pages/career.js` | Career on the Drivers pages (`?year=career`): every season since 1991 added up |
| `next/traces.js`, `next/charts.js` | The lap traces and every other chart. Do not draw another of either |
| `next/live/` | Live with the timing service answering: `screen.js` (the timing screen, loaded only then), `service.js` (connection and state), `player.js` (replay bar), `map.js`, `sessions.js`, `figures.js` (reading times, pit loss), `signin.html`. Without the service `next/pages/live.js` shows the next race. A visitor's own computer is never contacted (`knownPC` in `next/compute.js`) |
| `live_timing.py`, `local_api.py`, `f1tv_login.py` | Live timing on this PC: F1's feed, recording, replays, F1 TV sign-in |
| `lib/local-*.mjs`, `lib/session-days.mjs`, `scripts/*local*.mjs` | Starting, updating and closing that service |
| `server.py`, `performance.py`, … | Calculations that prepare the published data |
| `worker/index.ts`, `lib/data-store.mjs` | The hosted Site: serves the pages, and data from R2 |
| `lib/served.mjs`, `lib/columns.mjs`, `lib/lean-race.mjs`, `lib/one-lap.mjs` | The form the Worker hands published files out in (`?as=1`, one lap with `&lap=` or `&time=`): without fields no page reads, and in columns. A page that needs a field left out: take it off the list and raise `SERVED`. The files themselves never change. Kept under `derived/` in R2, made on first request; where nothing makes the form (local servers), the whole file answers |
| `lib/index-slice.mjs`, `lib/track-slice.mjs` | A season's part of an index (`?year=`, a weekend's lap telemetry with `&gp=`), and track profiles as a list (`?part=list`) or one circuit (`?gp=`). `season/index.json?year=&as=1` answers with the season itself. Change what a slice holds: raise `SLICE` in `lib/data-store.mjs` |
| `assets/flags/all.webp`, `next/flags.js`; `assets/fonts/inter/inter-apex.woff2`; `assets/drivers/small/` | Made by `scripts/build-flags.mjs` (every flag in one file), `scripts/build-font.py` (Inter with the weights and characters the site uses) and `scripts/fetch-driver-photos.py` |

Plain ES modules, no framework in `next/`. `npm run sync:apex` bundles it into `public/apex/`.

## Work on it

- A copy to look at on a PC without deploying: `npm run build`, then `node scripts/pack-preview.mjs <folder>`; `Open Apex.cmd` in it starts `serve-preview.mjs` (shared data folder first, then the live site).
- `npm ci`, `npm run -s sync:apex`, then `node scripts/serve-static.mjs 54140` and open `http://127.0.0.1:54140/apex/`.
- Checks for a change to the site: `npx eslint .` and `npx playwright test next-site`. For Live: `python scripts/test-live-timing.py`, and `python scripts/rehearse-live.py <recorded session>`, which plays a session to the real service as if it were on now.
  Do not run the full suite or CI for each change.
- The new site's branch is `feature/parallel-work`. Work in a checkout or worktree of your own; keep it clean when you finish.
- `C:\Users\eufra\apex-live` is not for work: it runs Live for the owner and updates itself from that branch. Never edit files there;
  one local edit stops its updates.

## How Live works

- F1 sends car data only over a connection signed in to F1 TV, and publishes a session's past laps only after it ends. So a service
  on the owner's PC records each session from ten minutes before its start, and the page reads it at `http://127.0.0.1:54123`.
- Windows asks every quarter of an hour whether there is a session today (`lib/session-days.mjs`). The service starts only on those
  days, and closes when the day is over and no page is open. "Start live timing" on the page starts it for a replay.
- The page finds the service by itself and opens a session that is on. There is no connect step; do not add one.
- A replay never stops the recording (`LiveManager.beside`). Downloaded sessions are kept in `apex-data/live/replays`.
- The F1 TV password is typed only into the page this PC serves (`/signin`). Never send it through the hosted site, log it or save it
  unencrypted.
- `requirements-live.txt` holds the live client's packages. `pyproject.toml` leaves them out of the API's environment on purpose.

## Data: one shared folder

- Everyone works from one copy of the data: `C:\Users\eufra\Documents\Codex\apex\assets\data` on the owner's PC. Prepare and publish from that
  checkout only, and do not keep a second copy of the data in another checkout, worktree or backup.
- What is published lives on the Site. `npm run data:pull` in that checkout brings back everything the folder lacks; it only reads and adds.
  Run it before preparing or publishing data, after publishing, and after a checkout or reset of that folder.
- `scripts/publish-data.mjs` refuses to publish from a folder that is behind the Site. Never work around that; pull first.
- `racePaceToRemake` in its report lists races whose laps were published again: run `node scripts/build-race-pace.mjs <year>` for them and commit the file.
- The season, calendar and track files there are also in git. After a pull, leave them changed; the redesign branch commits them.

## Words

Formula 1's own terms everywhere: DNF, DNS, DSQ, P2, fastest, degradation, upgrades, out lap, in lap, push lap, ideal lap.

## After a race

`npm run after-race -- 2027` once the race is published: makes race pace, season pace, the Cars files and the driving-style figures again, keeps what was there if a step fails, prints which
rounds each has and lists the files to commit. `--pull` fetches the published data first, `--check` only looks. Not in it, because they need the timing service: `start-execution.json`
(`export-start-execution.py`) and `start-lap1.json` (`export-start-lap1.py`).

`python scripts/rehearse-season.py COPY --data DATA --rounds N` writes a made-up next season into a throwaway copy of the site, N races old (`--friday`: only practice and sprint qualifying
of the first weekend). Do it before a season starts, and look at every page at 0, 1 and 3 races.

## Deploying

Only when the owner asks, and only the commit they name: a clean checkout, `npm ci`, `node scripts/prepare-deploy.mjs --data <the shared data folder>` (the Cars files of 2018 to 2025, the `APEX_DATA=r2` build, and a check that it asks for the published data: the versions are listed in the script and change only when new data is published), then package `dist`
The laps of pre-season tests (151 MB) stay in the package until `node scripts/publish-testing.mjs` has put them in online storage; from then on `prepare-deploy` leaves them out by itself.
exactly as built to the existing Site in `.openai/hosting.json`. Do not edit, minify or re-encode any built file, push to GitHub, or
upload or delete data as part of it. Data is published apart from the code (`scripts/publish-data.mjs`).

## UI work: the Apex design system

Read `docs/apex-design/` before changing anything visible: `README.md` (rules), `01-layout.md` (where things go),
`02-motion.md` (every animation), `tokens.json` (values).

- `next/app.css` has one token block per theme. Use its names; never type a colour, a radius or a duration by hand.
- Corners: only `--r-pill`, `--r-cell`, `--r-control`, `--r-card`, `--r-panel` and `--r-full`. Never rounder than the scale.
  Marks of 5px or less are the only exception. `scripts/test-next-design.mjs` checks this.
- Dark is neutral black. Surfaces and shaded cells carry no hue; colour is only ever data.
- Data only: no explanatory sentences on analysis pages, no fold-outs. Keep every value and three decimals on times and gaps.
- Numbers never animate. Honour reduced motion.
- Every chart has one tab stop, arrow, Home and End keys, exact values in words, and Escape to dismiss.
- Look at dark and light, at 1440 and 390 px, with loaded data before calling a visible change done.
