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
the median pit stop, time off the line. A second, closer look at the weakest four changed nothing: time lost under braking scores .95, but only because it
follows the car's whole pace (.95 with qualifying; .67 with pace taken out, where the braking distance keeps .83); no other start mark or mix of marks beats the
time to 100 m (.71); nothing built from the straights' gates beats speed loss (.65) or the time over 250 km/h (.86).

Tried and dropped for degradation: corner times from race telemetry (.08 halves; the speed trace has a sample every quarter of a second), clear-air laps alone
(.48), a trend of the driver's own through the race, degradation as a share of the race's.

## Driving style and ratings

Drivers' style comes from the lap telemetry of qualifying: each driver's best five laps within 1.5%, every corner slowed for by 35 km/h or more, against the
field in the same corner. Random halves of 2026 agree on the gap between teammates, where the car is the same, by: coasting .78, full throttle .72, throttle
opening .71, brake release .71, corner speed .70, corner shape .68, part throttle .68, braking point .55. Left out as noise: throttle corrections .13, spread from
lap to lap .37, peak deceleration .48. Two rounds of 2026 (Qatar, Abu Dhabi) have no corner positions yet. Seasons before 2026 have no lap telemetry published.

Ratings take the car out by using only gaps between teammates, all pairings since 2018 read together. On pairings not seen: qualifying .74 correlation, race
pace .72, tyre care .51. Left out: places gained .05, consistency .13. 50 is the season's average driver; a tenth of a percent of a lap is 7 points.
