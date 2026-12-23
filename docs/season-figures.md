# How the season figures are worked out

Chosen in December 2026 by two tests: how well random halves of a season agree on the cars (1 is perfect), and how close a figure comes to a round it has not
seen. The code is `next/estimates.js`, `next/race-pace.js` and `next/pages/cars.js`.

| Figure | Method | Before | Now |
|---|---|---|---|
| Tyre degradation | One fit a race: driver, race lap, compound, stint, traffic, and each driver's own degradation. Races combined by how well each knew it | .40 halves, .40 on unseen clear-air laps (2019 to 2026) | .61, .51 |
| Qualifying pace | Driver + part of qualifying, so the track's improvement is taken out | .27% off in 2025, .30% in 2026 | .12%, .23% |
| Qualifying change | Both cars, against the field, one line a team fitted with each round's own level | .35 and .57 halves | .63 and .66 |
| Corner exit | Time lost in the exit phase of every corner, not acceleration alone | .32 and .29 halves | .78 and .97 |
| 160 to 250 km/h | A round far from the rest counts for less; every round measured counts | .29 and .85 halves | .63 and .90 |
| Race speed trap | A typical lap; the peak is one slipstream | .82 halves (2026) | .89 |
| Gap between teammates | Every part of qualifying both ran, steady mean | .88 and .53 halves | .88 and .65 |
| Reliability | Share of the race laps completed | mechanical failures a start | |

Tried and kept as they were, since nothing beat them by enough to matter: race pace, slow, medium and fast corners, straights, over 250 km/h, braking, speed loss,
the median pit stop, time off the line.

Tried and dropped for degradation: corner times from race telemetry (.08 halves; the speed trace has a sample every quarter of a second), clear-air laps alone
(.48), a trend of the driver's own through the race, degradation as a share of the race's.
