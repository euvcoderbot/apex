# Linear audit of 84a56112

Left is before, right is after. Both are captured at the same viewport, theme and scroll anchor. The bottom anchor keeps the same section in view when the content above changes.

## Starts comparison

| Before | After |
|---|---|
| ![Starts comparison before](starts-before.jpg) | ![Starts comparison after](starts-after.jpg) |

The two driver selectors have their own row when the heading and both full labels cannot fit. The driver photo, grid slot and Compare action are visible.

## Braking highlights

| Before | After |
|---|---|
| ![Braking highlights before](rank-before.jpg) | ![Braking highlights after](rank-after.jpg) |

Four rankings fit in two rows on phones. Long team names wrap inside the card and more of the chart fits on screen.

## Race cornering

| Before | After |
|---|---|
| ![Race cornering before](labels-before.jpg) | ![Race cornering after](labels-after.jpg) |

The label column shows full constructor names, including Red Bull Racing and Haas F1 Team. Bars retain their shared origin.

## Bahrain stint

| Before | After |
|---|---|
| ![Bahrain stint before](stint-before.jpg) | ![Bahrain stint after](stint-after.jpg) |

One metric and value table replaces three wide tables. Missing measurements drop out, zero costs remain visible, and the chart names both axes in laps and seconds. The band description follows Show explanations.

## Head-to-head results

| Before | After |
|---|---|
| ![Head-to-head results before](gap-before.jpg) | ![Head-to-head results after](gap-after.jpg) |

Gap is labelled in seconds. Only rounds containing either selected driver appear. The pinned season column also contains the median and points.

## Head-to-head pickers

| Before | After |
|---|---|
| ![Head-to-head pickers before](picker-before.jpg) | ![Head-to-head pickers after](picker-after.jpg) |

Both selectors allow space for the full name and team at desktop widths.

## Classification formatting

| Before | After |
|---|---|
| ![Classification formatting before](edge-before.jpg) | ![Classification formatting after](edge-after.jpg) |

Controlled renderer test using the two revisions. The lap deficit takes priority over an inconsistent numeric gap and a single point reads 1 pt. The same margin formatter is used for Home, Race and Sprint.

## Sparse braking data

| Before | After |
|---|---|
| ![Sparse braking data before](short-before.jpg) | ![Sparse braking data after](short-after.jpg) |

When neither ranking is supported, the report shows available measurements against the event median. Unsupported rows and columns are omitted. The same component handles Straight line.

## Starts with many distances

| Before | After |
|---|---|
| ![Starts with many distances before](long-before.jpg) | ![Starts with many distances after](long-after.jpg) |

The session name appears once. A distance selector gives access to each measured mark on phones. The 25–100 m split stays alongside it when supported. Desktop retains all columns.

### Additional checks

The picker test removes a control during a click to reproduce the disconnected popover error. This exception has no stable visual state. The comparison picker above is the affected control. The type check cleanup and Windows newline test have no rendered output.

[Capture inventory](matrix.csv) covers 680 browser states. Automated checks exercise available vertical scroll areas and a visible menu per state. A trigger name records the action, not a guarantee that every option was exercised. Recorded sessions, the local 2026 season archive and the Live replay are used. The Live comparison fixture reuses a trace and is suitable for checking layout only.

Development was recaptured in light mode at all five widths after a preview rebuild. Race cornering uses available recorded observations, with no imputation. The comparison image for long Starts uses the intermediate build after selector alignment.

Verification included 487 passing unit tests with two skipped, 12 passing browser checks across Chromium and WebKit, 26 Chromium visual checks and 28 Linear layout renders. The 16 Chromium report baselines previously dated from v312 and were refreshed.
