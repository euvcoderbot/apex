# Relative degradation in v312

Run node scripts/audit-tyres.cjs from the prepared checkout. The script reads the same function as the dashboard. The companion text file lists each team's race count, seconds per tyre-age lap, central 90% rank range and central 90% score range. The dashboard scales seconds to ten laps.

## Reading the result

Negative means pace fell off more slowly than the matched rivals. Cars may have different rivals. This is descriptive and includes driver strategy. Do not interpret it as physical rubber loss or battery state. The estimate requires a supported stable run and the dry pace screen. A pair needs six common race lap numbers at ages four or older, known gaps, the same event compound and ages within three. Lap numbers can correspond to different clock times for lapped cars. Take a Theil–Sen slope of pairwise time gaps, median within each opposing team then across at least two opposing teams. Median segments and stints within driver, average drivers per grade and available grades per GP, then median races. On season samples of at least five events require five scoring events. Resample 1,000 calendars together, seed 312. Intervals describe calendar sensitivity only.

Event-specific robust regression estimates current and lagged proximity costs from adjacent changes on the same run. Proximity fades linearly to zero at two seconds. Require 30 changes, 15 appreciable changes and full rank. Bound each cost to 0–1 seconds. Missing lag or unsupported fit gets no corresponding adjustment. Gap is endogenous. Inspect unadjusted and strictly clear pairs as diagnostics. From 2026 the speed sensitivity removes trap deviations exceeding the larger of 8 km/h or four median absolute deviations within a run. Missing traps cannot be screened. This proxy also reacts to tows and mistakes. No battery energy is imputed.

The inspector shows initial pace and cumulative gap alongside retention, measured as the change between the first and last three shared laps. Warm-up requires three observations through age five. Late and early windows use five points each. A possible cliff needs twelve points, a late slope increase of at least 0.15 s/lap and three consecutive final observations more than half a second above the pre-window extrapolation. The flagged age marks the window start. The next-three projection blends a driver's observed slope equally with the median of at least three contemporary rival drivers on the same compound. It is retrospective, includes eligibility screening, and assumes the same set continues. It is separate from the team order. Fuel scenarios belong to the individual age view because a constant correction cancels in matched differences.

## Validation

Omit each GP, using team pairs with five other common scoring events. Compare the sign of the difference in their other common-event medians with the held-out GP scores. Average agreement per race then across races. The two teams need not have faced one another directly. The teammate check correlates same-event, same-compound driver medians. These are dependent observations and neither test measures actual wear.

| Year | Events | Pair comparisons | Adjusted | Unadjusted | Teammate correlation | Lowest score and calendar ranks |
|---|---:|---:|---:|---:|---:|---|
|2025|20|847|56.68%|51.54%|0.113|McLaren P1–4|
|2026|22|1023|53.46%|52.20%|0.039|Red Bull P1–6|

The 2026 speed filter gave 51.36% over 1,007 pairs. Clear pairs gave 56.13% over 456 comparisons in 2025 and 55.34% over 533 in 2026. Coverage differences prevent a direct accuracy claim. Repeatability remains modest. The clean-air diagnostic preserves the prior 1.5-second overlapping-run method separately from the stricter two-second paired sensitivity.
