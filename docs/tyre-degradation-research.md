# Can Apex identify the best team at managing tyres?

Apex v311 at 104d042 · research and replay, no production changes

**Use clean air to inspect individual runs. Remove the season podium from this view.** A real change in measured pace can be a poor indicator of tyre management. A driver saving the tyres early and pushing late can appear better than a driver who was faster throughout. For example, 90.5 → 90.5 seconds over ten age steps beats 90.0 → 90.4 on slope, despite losing on every lap under linear interpolation. Always show initial pace and cumulative time alongside the slope.

## Evidence from outside Apex

- [Pirelli on Bahrain](https://press.pirelli.com/in-bahrain-with-prior-knowledge/) distinguishes rear thermal degradation from wear and graining. [McLaren in Spain](https://www.mclaren.com/racing/formula-1/2025/spanish-grand-prix/strategy-debrief/) describes hard tyres sliding enough to degrade as fast as softer alternatives. Never force a compound hierarchy or turn elapsed laps into remaining rubber.
- [Mercedes strategy](https://www.mercedesamgf1.com/news/what-goes-into-f1-strategy) combines pre-event simulation with race information. [Optimal tyre management research](https://www.sciencedirect.com/science/article/abs/pii/S2405896320318577) treats temperature and wear as dynamic states influenced by how the car is driven. A lap-time trend includes driver choices.
- [F1 and AWS](https://aws.amazon.com/sports/f1/) draw on motion and slip information. Our timing extracts lack direct tyre temperatures, slip energy, wheel loads, measured fuel mass and team targets. A public estimate of seconds lost cannot replicate private telemetry.
- [F1 Pace’s Bahrain analysis](https://f1pace.com/p/2024-bahrain-gp-tire-degradation/) estimates traffic-adjusted time change with regression. Estimating a traffic effect preserves observations, but the gap also depends on both cars’ pace. Costs cannot be assumed equal across corners, circuits or eras.
- [State-space study](https://arxiv.org/html/2512.00640v1) separates an assumed fuel contribution from evolving tyre pace, resets on stops and tests predictive performance. Its case is Hamilton in a relatively clean Austrian GP in 2025. A useful architecture, with insufficient evidence to transfer its calibration across the grid.
- [Pirelli’s 2026 changes](https://press.pirelli.com/pirelli-reveals-2026-f1-tyres-a-fresh-logo-design-and-new-compounds) and [F1’s account of regulatory changes](https://www.formula1.com/en/latest/article/refinements-to-2026-f1-regulations-agreed-by-all-stakeholders.1xA0TRau0DvyId6R7oZjFv.1xA0TRau0DvyId6R7oZjFv) justify separate calibration by era and event. [FIA regulations](https://www.fia.com/regulation/category/110) constrain energy use. A legal maximum cannot tell us actual deployment on a lap. Harvesting, clipping and deliberate lift can change pace at constant tyre condition. Use versioned event rules and observable straight-line anomalies as sensitivity checks. Avoid converting a speed trace alone into battery state.

## Reconstructing the order

In performance.py each uninterrupted dry segment gets a robust fit with residual screening. Support requires six points spanning at least five age steps and a slope standard error no greater than 0.08 s per lap. SC, VSC and red flags split runs. car-performance.js uses a local middle-age trend where available, then a steady curve slope or a robust straight slope. Within each GP and grade, take medians of segments then stints per driver and average drivers. Average available grades per event and take the season median. Comparisons can include different tracks and grades. The default uses all screened laps. The clean variant refits on known checkpoint gaps above two seconds. Unknown gaps fail this test. Checkpoint clearance says little about the rest of the lap or heat accumulated behind another car.

The table reconstructs lower-is-better rankings from local race captures and verified grade mappings. Each column changes one thing.

| Season | All eligible | Same segments as both fits, all laps | Same segments, clean laps | All eligible clean fits |
|---|---|---|---|---|
| 2025 | Aston Martin (869) | Haas (509) | Alpine (509) | Alpine (521) |
| 2026 | Alpine (1,002) | Audi (565) | Red Bull (565) | Cadillac (589) |

A clean-only fit can qualify when the all-lap fit fails its quality checks. In 2026 Cadillac moves 4 → 11 → 2 → 1 and Red Bull moves 8 → 8 → 1 → 4. In 2025 Alpine goes 3 → 10 → 1 → 1. On paired segments at least one age endpoint shifted by three or more laps in 271/509 and 259/565 respectively. Median absolute slope shifts were 12.3 and 16.0 ms per age step, with 83 and 91 shifts exceeding 50 ms. Selection, age coverage and the fit itself all matter.

Resampling whole events with replacement 5,000 times, keeping teammates together, gave 2025 Alpine first in 34.9% of draws (middle 90% P1–P10). In 2026 Cadillac led in 18.2% (P1–P11), Red Bull 25.6% (P1–P9). On paired segments alone Red Bull led 36.8%. These measure sensitivity to the calendar, not probabilities of true ability. They omit uncertainty within a race.

## Does the ranking repeat?

For each team pair compare the same GP and C grade, averaging grade differences within a GP. Predict the sign of the held-out difference from the median of at least five other shared GP differences that season. Average accuracy within event then equally over events. Ties score half. For common support require all-lap, clean and joint estimates. The joint diagnostic fits relative slopes with lap effects and stint intercepts. It has no absolute fuel anchor.

| Year | All screened, widest sample | All on common sample | Clean on common sample | Joint on common sample |
|---|---:|---:|---:|---:|
| 2021 |55.6%|59.6%|55.6%|59.8%|
| 2022 |62.8%|54.7%|57.2%|62.0%|
| 2023 |57.6%|55.1%|57.9%|54.0%|
| 2024 |49.9%|51.5%|51.0%|50.6%|
| 2025 |62.4%|56.4%|44.6%|49.8%|
| 2026 |58.9%|50.7%|47.5%|52.9%|

Common sample in 2025 and 2026 respectively covers 757 comparisons at 20 events and 808 at 21. Pairs share teams and are dependent. This tests repetition of each metric against itself, with earlier and later races available. It cannot establish true wear or prove the order should be inverted. The wider sample changes the test population.

## Can we predict the next three laps?

Use available 2021–26 screened dry inputs, known gaps, ages four and up, uninterrupted lap and age increments, one window per run. Fit on the first 12, score the next three by mean absolute error in seconds per lap, giving each run one vote. All models use a median intercept on their training observations. The current local slope is repurposed for forecasting. Existing interpolation tests address a different task. Screening and eligibility are retrospective, including the requirement to survive 15 laps, so this is a conditional backtest.

2,418 runs across 118 events supported the local fit. Only 1,195 supported a clean training fit. Below every method uses those same runs. The clear-target subset averages only test laps above two seconds within each run that has one.

| Sample | Runs | Current local | Clean fit | Robust whole window | Pooled robust |
|---|---:|---:|---:|---:|---:|
| All years |1195|0.4606|0.4227|0.4005|0.3747|
| Clear targets |1032|0.3711|0.3193|0.3108|0.2816|
| 2025 |238|0.4416|0.4085|0.3763|0.3542|
| 2026 |186|0.4435|0.4223|0.3845|0.3764|
| 2026 clear targets |161|0.3602|0.3240|0.3037|0.3020|

Flat training median scored 0.4366 overall. The prototype averages the driver’s median pairwise slope with the median of same-compound peer slopes through the cutoff. Require three other runs of at least seven observations ending within five laps of cutoff, else use the driver alone. Peers may include teammates or multiple runs per driver. The 50% weight is a transparent trial choice. No future gaps are needed.

Pooled error fell 11.4% vs clean, improving 95/117 event means. Equal-event difference −49.6 ms (95% paired event bootstrap −66.7 to −32.4 ms, 10,000 draws). For 2026 clear targets the interval spans zero (−115 to +28 ms). A continuous proximity adjustment estimated on other cars gave 0.3450 when supplied actual future gaps, but 0.3785 assuming clear running ahead. Reject the former as a blind forecast. Pooling can erase team differences. In 2026 across 89 teammate pairs relative to other teams on the same grade and event, robust correlation was 0.018 and pooled −0.086. These exploratory checks use a shared comparator. Neither supports a definitive team order.

## Recommended product and modelling choices

1. Show observed pace change in seconds per ten tyre-age steps alongside starting pace, actual age range, laps, GP count, traffic coverage and rank sensitivity. Separate warm-up, steady running and late loss when supported. Keep clear laps as a diagnostic. Mark insufficient comparisons and show overlapping estimates together.
2. Use the pooled estimate for a short-horizon forecast trial. Retain a robust individual baseline. Before deployment, test on new races with strictly online screens, multiple horizons and coverage of prediction intervals.
3. For a car comparison, target extra time lost relative to rivals on the same race laps, grade and overlapping age band. Fit stint intercepts and common race-lap effects with partially pooled driver and team age slopes constrained around a field mean. Require connected comparisons. Separate traffic exposure before the lap from the current gap. Test lagged exposure, tow, passes, weather, restarts and 2026 energy anomalies by removing each in turn. Report missingness and rerun excluding inferred histories. Evaluate held-out events and teammates before displaying a rank.
4. Within a stint tyre age equals race lap plus a constant. Common linear fuel gain and linear age loss cannot be separated with stint intercepts alone. Adding 0.060 s per lap to every slope shifts every score equally and leaves rank unchanged. Keep any fuel correction an explicit scenario. Do not infer physical wear or assume a slower compound must last longer.

## Replay

Use the accompanying scripts from a checkout of 104d042 with local captures, modern Node supporting Object.groupBy, Python with Apex dependencies and NumPy. Pipe each CJS file via stdin to node from the repository root. tyre-ranks uses paired fits, tyre-full includes clean-only fits, tyre-table writes the paired CSV. Save tyre-segments output as UTF-8 tyre-segments.psv beside tyre-repeat.py. Set PYTHONPATH to the repo root and run tyre-repeat.py, tyre-forecast.py then tyre-stats.py. The archive includes screened pace-inputs and generated tables for replay. No production model or site change.
