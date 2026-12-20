# Race pace audit against v310

## Zandvoort, 2025

Haas ranked second at +0.3348% because the team took its fastest eligible driver, Esteban Ocon. He had 12 clear laps on one hard set. Oliver Bearman had just one clear lap and his traffic estimate never entered that result. [Haas's race recap](https://www.haasf1team.com/news/dutch-grand-prix-race-recap-3) confirms both long opening hard runs. The screen already excluded lap 23, neutralisations, pit waves and unsettled restarts. Filtering these again cannot address tyre-age extrapolation.

Lando Norris supplied the benchmark on laps 10–21. Ocon shared only lap 21 with Norris. On laps 41–51 Ocon was a median 2.161 seconds slower than Oscar Piastri on hards 23 laps older. The fitted gap to Piastri was only about 0.173%. Eight of Ocon's clear laps exceeded every other standard driver's maximum hard age. No standard rival matched any of his laps on the same compound within three laps of age.

Refitting without Stroll's second stint put Ocon 2.253% behind Norris. Removing just Ocon's lap 21 put him 0.259 percentage points ahead. A linear age model gave +1.156%. Light smoothing alone still gave +0.540%. These are sensitivity calculations, not competing measurements of true car speed.

## Decision

A ranked driver needs ten clear laps and three distinct race laps matched to another team on the same compound within three laps of tyre age. This is a chosen minimum evidence threshold. It is neither an FIA rule nor a guarantee of accuracy. The cohort is pruned until the remaining drivers satisfy the overlap, identifiability and numerical stability tests together. Teammates cannot supply each other's only matches. Refit the shared race-lap and compound effects and apply a unit ridge penalty only to tyre-age terms. Keep all eligible clear laps for the retained cohort to preserve long-run information. Recheck all three traffic thresholds independently. Wet and all-condition views have their own eligibility.

An earlier trial on held-out laps found an average absolute error of 0.4203 percentage points without smoothing and 0.4620 with it among 105 weakly matched comparisons. Stronger smoothing made those results worse. This is why the fix separates unsupported estimates instead of relying on a penalty alone. Short clear runs and traffic recovery remain in the driver detail as diagnostics. They cannot set the zero or enter the team or driver rankings. No team names, expected ranks, grid positions or season priors enter the rule.

Refit after dropping each sampled stint and flag observed comparison ranges of at least 0.5 percentage points. The sensitivity range can include changes in other drivers, and deletion is informative only where both drivers remain identifiable. Relative to itself the reference has zero contrast by construction. The runner-up margin is a separate check. Solver iterations beyond 60 allow slow fits to settle to a tolerance of 0.000001 on fitted log times before the 200-iteration limit. This recovered China 2018 and Austria 2020.

## Validation

The baseline reproduced the dry team pace and selected driver for every available race at 84fa752. Inputs use the existing timing, tyre reconciliation, weather and checkpoint traffic rules. The audit covers 193 race snapshots across nine seasons. Italy, Brazil and Abu Dhabi 2018 have no race snapshot. Neither the alternate cache nor a new public timing request supplied lap records. No missing race, lap or tyre age was synthesised.

Run `scripts/audit-race-pace.py` on a folder of screened JSON race arrays with checkpoint gaps. Three folds rotate five-lap blocks of race numbers. Each score compares the fitted driver contrast against the median log-time ratio on at least three held-out laps on comparable tyres across teams. Race filters use the whole session before splitting. This is retrospective validation, not a forecast. The score tests relative pace on comparable tyres and does not independently verify private fuel loads, energy deployment, damage or strategic pace management.

The old fit yielded 8,838 scored comparisons, the new fit 8,685. All 8,685 were comparable in both models. Mean absolute error on this common sample fell from 0.29753 to 0.29312 percentage points. Of 176 events with a paired score, 96 improved. Weighting events equally gave a reduction of 0.00550 points, with a 95% event bootstrap range of 0.00086 to 0.01120 (10,000 draws, seed 310). Reusing the archive to evaluate model choices limits the interpretation of this interval.

Season | Paired scores | Previous error | Revised error
---|---:|---:|---:
2018 | 592 | 0.3080 | 0.3110
2019 | 1055 | 0.3143 | 0.3111
2020 | 596 | 0.2978 | 0.2877
2021 | 1174 | 0.3336 | 0.3364
2022 | 913 | 0.3101 | 0.2823
2023 | 946 | 0.2943 | 0.2943
2024 | 1304 | 0.2640 | 0.2611
2025 | 1053 | 0.2599 | 0.2570
2026 | 1052 | 0.3057 | 0.3040

See [event coverage](race-pace-events.csv) and [team comparisons](race-pace-comparison.csv). Blank cells mean unavailable. Ranks are within the supported field and changes can reflect removed competitors. A change of zero point can affect all gaps. A withdrawn ranking is not evidence that the team was slow.

## Archive results

The old model ranked 1,787 of 1,953 team entries. The new one ranks 1,600. All 180 races with an existing dry ranking retain a ranking. Twenty leaders changed. Of 39 previously top-three entries now unranked across 28 events, 22 had short samples, 10 depended on a traffic adjustment and seven lost direct or stable comparison support. Another 17 top-three entries changed selected driver. The current sensitivity test flags 252 team estimates for review. Exclusions are evidence limits, not disqualifications.

The other six former top-three cases that lost support despite ten clear laps were Hamilton at Monaco 2018, Ocon at Sakhir 2020, Sainz at Styria 2021, Albon at Zandvoort 2023, Piastri in Las Vegas 2023 and Verstappen at Monaco 2025. The Alpine lead at Monaco 2025 depended on Colapinto's short sample. Ferrari leads the six supported teams there. In Saudi Arabia 2021 only three teams share the retained identifiable group. A leader within that group cannot be interpreted as fastest over all entrants.

Zandvoort now has five supported teams. McLaren leads Red Bull (+0.9577%), Mercedes (+0.9701%), Racing Bulls (+1.1503%) and Williams (+1.8564%). Red Bull and Mercedes are effectively close. Norris remains a single-stint reference and the event weight is 0.402. Both Haas drivers remain available as unranked diagnostics.

## Execution record

P1 reproduced the 2025 Dutch fit and tested stint and lap removal. P2 reproduced every archived dry team headline and checked all 193 available races. P3 compared penalties and held-out errors and implemented the overlap and stability screen. P4 regenerated the three pace views and all nine season summaries. P5 records the archive limits and the local-only scope. No production deployment is part of this change.
