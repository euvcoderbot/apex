# Apex Data upgrade roadmap · v352
Planning baseline 073de79 on feature/parallel-work. The source review covers product capabilities. It does not establish live performance or failure rates.

## Product goal

Let someone start with an interesting result, locate the decisive moment, and check whether it recurs. Preserve dense tables, neutral dark surfaces, team identity colours, F1 timing colours and mini-sectors. Keep existing data accessible. Avoid a second navigation system. Use the existing chart and trace renderers.

## Wave 1 · One comparison from selection to finish

01 · Matched lap selector (M). In Telemetry replace the unused space alongside two drivers with aligned attempts grouped by qualifying phase or race stint. Start with fastest valid per selected driver and offer same phase, same compound, similar tyre age or nearest session time. Show excluded laps separately. Never substitute a different phase silently. Retain manual picks, multiple laps per driver and cross-session comparisons. Pass when two Q3 laps take one action after choosing drivers, a Q2 elimination gives a clear alternative, and a 390 px screen keeps the selection and Compare visible.

02 · Decisive sections (M). Extend the existing corner-by-corner table and row zoom. Show contributions as horizontal bars around zero, sorted by absolute gap or lap order. Include straights. Show how much of a gain survives to the next braking point. Use existing delta values at section boundaries. Only add non-overlapping sections. Show an explicit residual against official timing. Pass when swapping reference reverses signs, sections telescope to the measured delta, and incomplete traces never show a fabricated finish.

03 · Evidence at the cursor (M). Sync selection across trace, dominance map, pedal map and section table. Add press-to-pin on phones, keyboard stepping and one action to clear. Distinguish native samples, estimates and gaps in the readout. Pass when a pinned turn survives map-mode changes, never covers a selected value, and unpin restores free hover.

04 · Portable comparisons (S). Extend existing lap URL state to include reference order, selected distance range, map mode and comparison driver. Add Copy view alongside export. Pass when a clean browser opens the same comparison without local history, published-only links work on phones and PC-only sessions warn before sharing. No account or saved-comparison library.

## Wave 2 · Race and season analysis

05 · Pit-cycle breakdown (M). Extend undercuts and overcuts with a gap bridge from before the first stop to after both cars settle. Separate in-lap, pit lane, out-lap and other racing laps using disjoint intervals. Mark neutralisations and missing splits. Pass when the components reconcile to the observed swing and the UI never presents a hypothetical strategy gain as measured.

06 · Comparable stints (M). Overlay two stints by tyre age or lap in stint. Preserve raw laps and distinguish adjusted pace. Show compound, tyre age at start, traffic and interrupted laps in the same plot. Pass when used tyres do not start at age zero, missing laps stay missing and excluded points can be inspected. Reuse the existing race model.

07 · Car performance by circuit demand (L). Group existing figures by independently defined track demands, then compare a team's results across those groups. Use the same weekends for both entrants, expose which rounds contribute and avoid a single composite rating. Pass when a single unusual weekend can be removed, unsupported groups go blank, and group membership does not depend on the team being judged.

08 · Driver-style evidence (M). Keep Technique and Technique and speed matching. For each trait show a representative measured corner and the teammate comparison beside the season estimate. Choose examples near the median on the same weekend, qualifying phase and corner. Show timing source and uncertainty. Pass when examples reproduce the displayed local measurement, unavailable examples are explicit and one turn cannot be mistaken for the fitted season score. Requires retained per-corner evidence for historical examples.

09 · Testing to race weekend (M). Put a same-layout testing comparison inside existing circuit/session controls. Match compounds where meaningful, display date and conditions and flag unknown fuel and engine modes. Pass when a changed configuration prevents misleading alignment, packs load on demand and no testing-only lap becomes an official record.

## Wave 3 · Reliability, running alongside feature work

10 · Live recovery (L). Build on the existing offline indicator. Persist a session-specific last event cursor, backfill on reconnect, deduplicate by session and event identity and reconcile corrected or deleted laps. Keep live and replay clocks distinct. Pass recorded disconnect, restart, late S3, lap deletion and session rollover scenarios. No automatic lap selection or replay seek reset. Validate separately during a real session before claiming live reliability.

11 · Publication health (M). Add a private release matrix for sessions, telemetry, car figures, starts, testing and driver ratings. Record input hashes, expected coverage, exclusion reasons and last good publication. Extend existing rating and testing checks. Pass when a missing pack, stale input and partial rebuild identify the exact affected views and preserve the last good version. No automatic publication.

12 · Mobile and speed budget (M). Benchmark every route and major action on cold and warm caches. Start with lap switching, chart scrubbing, long result tables and Live. Track interaction delay, layout movement, transfer size and repeated requests. Pass when the lower navigation stays fixed through browser-bar and keyboard changes, the same pack is fetched once per session cache key, and the sampled phone profile meets a proposed 200 ms interaction target at p75. Establish baseline before promising gains.

## Order and release gates

Start 12 baseline and 11 inventory alongside 01. Deliver 01–04 as a single user journey. Prototype 05–06 next. Start 10 replay fixtures well before the next event. Gate 07–09 on actual data availability. S, M and L are relative effort bands. No numerical model changes, public uploads or deployment included. For each batch compare before/after at 390, 768 and 1440 px in both themes. Include keyboard, reduced motion, long names, empty and partial data, and historical seasons. Verify all existing data remains accessible.

## Evidence and checklist

A completed. Inspected AGENTS.md, next/pages/telemetry.js, laps.js, cars.js, drivers.js, style.js, tracks.js, weekend.js, live.js, next/live/screen.js, lib/driving-style.mjs and scripts/build-driving-style.mjs at 073de79. Existing features include ideal laps, undercuts, corner zoom, matching modes, weather, prerendered views, and deleted-lap filtering.
B completed. Twelve proposals with scope, dependencies and pass criteria above.
C completed. Sequenced roadmap only. No site changes.
Implementation tasks 01–12 pending per criteria above. V capture matched before and after every change. UI preserve density, themes and accessibility.

## In progress — local candidate
01–04 built. Austin same-phase picks ANT L14 and LEC L14 in Q3, default comparison gap +0.163 s with zero residual. Copy and cursor round trip testing pending.
05–07 built. Austin cycle and stint panels and circuit demand groups load. Verify controls and sums.
08–09 built. ANT and RUS examples use the existing model on Austin Q3. Bahrain testing 2026 packs load on demand. Verify mixed layout protection.
10 built. Scripted stream test passed late correction, deletion, rollover, fresh client and replay rewind. Active session validation outstanding.
11 built. Read-only local matrix reported zero missing indexed files. Test covers absent pack, stale dependent and dropped route. Previous good publication not supplied.
12 profile of 36 routes per width, preliminary. Visual comparison in progress at 390/768/1440 in both themes. Initial clean build Chromium run 86/109. Rechecking with shared local inputs and comparing baseline.

## Final local audit (supersedes progress entries)

No release, publication, push or commit. Base 073de79. Candidate in codex/apex-upgrades.
- 01 Completed and verified. matching.js and lap-chooser.js. Default ANT Q3 vs LEC Q2 → shared Q3 L14s. Unit test for Q2 elimination and no-match handling.
- 02 Completed and verified. telemetry.js. Austin official +0.163 s, residual 0, reversed −0.163 s. Net includes next straight only if contiguous. Missing lane splits and missing laps do not become zero.
- 03 Completed and verified in Chromium. traces.js and telemetry.js. Pin, step, map-mode change, unpin tested. Sample denotes exact alignment with a supplied point, not a guarantee of raw sensor provenance.
- 04 Completed and verified for public links. New browser at 390 opens desktop link with range, reference and speed map. Local-only telemetry guarded in data.js. No private recordings sent.
- 05 Completed and verified for observable intervals. Austin Stroll vs Sainz +1.988 +11.711 −0.869 = +12.830. Lane is disclosed as included, not additive. Only green cycles qualify. Exact lane crossing boundaries unavailable.
- 06 Completed and verified. Laps, raw and field-relative stints, tyre age and lap axes checked in Chromium. Reads existing race-pace fit.
- 07 Completed and verified. Circuit top thirds with common rounds, recalculated team medians. Exclusion pressed state checked, actual rounds displayed.
- 08 Completed and verified. Existing sessionStyle callback and style-example.js. Austin Q3 L14 examples for ANT and RUS, eleven trait rows. Illustrative sample computed on demand, not a rerun of season ratings.
- 09 Completed and verified for supported layouts. Sakhir 2025 cross-session loaded, Melbourne rejected. Layout allowlist Sakhir and Barcelona eras. No claim of identical tyre construction when the feed only labels a relative compound.
- 10 Incomplete field verification. live/service.js recovers from whole current-state snapshots and authoritative lap refresh. Mock event stream passed duplicate, late S3, deletion, fresh client, rollover and replay rewind. Cursor is local to tab. No event-by-event replay API. Real session verification blocked until a live session.
- 11 Completed and verified locally. scripts/publication-health.mjs and health.html. 16,372 distinct inputs hashed and zero missing indexed files. Missing, dropped and changed input tests passed. Comparison with actual last good blocked by absent trusted last-good manifest. No automated publication.
- 12 Completed and verified on local Chromium. evidence/speed.ndjson, speed.html. Sampled 36 route scenarios per width, both builds, cold/warm, controls and charts. Mobile p75 32 ms for each. Includes layout shifts through interactions, not a real-user metric. Browser geometry tests simulate mobile, no physical devices.
- V Completed and verified. evidence/index.html, batch-1.png through batch-3.png, Apex-comparisons.zip. 144 images decoded at 1440, 768 and 390 px dark/light. 11 and 12 compare reports. Live is simulated.
- UI Completed and verified. Existing tokens and chart components. 114 Chromium tests plus 5 prerender tests, 239 Node passes with optional native Sepang fixture absent, lint, git diff --check and four design checks. See evidence/regression.log, first.log and unit.log. The browser suite used evidence/playwright.config.mjs with the read-only session folder and production index slicing. Tests now wait for asynchronously mounted controls, isolate public routes from PC compute, and permit negative pit-cycle splits while checking other lap cards. Windows tests resolve file URLs portably.


## Release checklist
- R1 Push candidate to codex/apex-upgrades and verify remote SHA.
- R2 Build clean checkout and confirm Ready for app.apexdata.chatgpt.site.
- R3 Publish exact dist to existing project and verify live version. No data publication.
