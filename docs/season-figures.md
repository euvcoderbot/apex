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

Drivers' style comes from the lap telemetry of qualifying and sprint qualifying, 2018 to 2026: each driver's best ten laps within 3% (six within 1.5% scored a little lower on both tests; leaving out wet sessions gained nothing). Every lap is laid on one line of
the circuit, made from everybody's positions, so the same metre is the same place for all; that alone took downshifts, brake release and throttle from about .7 to .8 to .95.
Every corner slowed for by 35 km/h or more is read against the field in that corner, in that corner's own spread.

The car is taken out as in the ratings: only gaps between teammates, all pairings since 2018 read together, each driver-season being a career level plus that season's
own difference. Two scores a trait: random halves of a season agreeing on the gap between teammates (2026 / 2022 to 2025), and the gap in a pairing the method had not seen.

| Trait | Halves | Unseen pairing | Trait | Halves | Unseen pairing |
| --- | --- | --- | --- | --- | --- |
| Downshifts | .95 / .95 | .74 | Braking force | .61 | .59 |
| Throttle build | .85 / .84 | .73 | Trail braking | .84 / .89 | .70 |
| Full throttle | .83 / .83 | .70 | Coasting | .80 / .89 | .70 |
| Upshift revs | .79 / .89 | .59 | Brake release | .75 / .89 | .70 |
| First throttle | .75 / .70 | .68 | Part throttle | .74 / .88 | .67 |
| Minimum speed | .70 / .79 | .65 | Corner shape | .77 (2018 to 2025) | .59 |
| Entry/exit speed | .57 / .77 | .56 | Braking point | .56 / .77 | .66 |

Minimum speed is kept with the ratings and not as style: it follows the qualifying gap between teammates (.79, 3 km/h a percent), so it says who is quicker. With that gap taken
out, unseen pairings fall from .65 to .35, and Verstappen, highest of all before, is at the average.

Braking force is the deceleration over the first half of the speed lost, where a corner costs over 100 km/h. Until 23 December it was the mean over the whole time on the brake (halves
.84): that followed trail braking at -.88, so a driver who trails the brake read as a soft one (Magnussen, Ocon). The new one is free of it (-.05), scores the same .59 on unseen
pairings, and goes with a later braking point (-.41 between different rounds). Three other traits come in near doubles, trail braking, brake release and coasting (.82, .86), and
throttle build, full and part throttle (.91, .78): a headline states one of them and each counts half in likeness.

Maintenance throttle, the time on 5 to 60% throttle within 60 m of the slowest point, was added: .85 / .86 between halves, .48 on unseen pairings, -.18 with qualifying pace, .63 at most
with another trait. Each corner trait is also kept for corners under and over 120 km/h (`corners-<year>.json`); a driver is much the same in both (.42 to .84), least so in first throttle and
corner shape. Tried and left out: lap-to-lap spread of each trait (.12 to .45 between halves), lifts at full throttle (.21 in 2026), and where in the corner the slowest point lies (.82 with entry/exit speed).
Every other trait was checked the same way: none follows pace beyond .30, and taking pace out changes their unseen score by .05 at most. On the page of every driver a
headline is stated only where it stands further from the middle than 1.3 times its margin; the next strongest fill up to four, in grey.

More teammates make a better reading: unseen pairings come out at .56 when a driver has one other teammate to go by, .68 with three and .79 with four or more.
Left out: lifting before the brake (.23), throttle kept in fast corners (.44), peak deceleration (.38), grip used on the way in (.37), share of speed kept (.27), and the full-throttle
share, which repeats full throttle. The driving line cannot be read: the feed's positions sit within 3 to 5 cm of one line for everyone. There is no steering or brake pressure in the feed.
Lap telemetry of 2018 to 2025 is the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0); only the results are kept here. The Telemetry
and Tracks pages read the same archive in the browser for laps of those seasons (`archivedLap` in `next/data.js`); nothing of it is copied.

Shown on the site: every score runs from 1 to 99 with the average driver at 50 (17 points a standard deviation). A trait is named after its high end, so more is more of what the name
says; that is not better (none follows pace beyond .30). Only the pace ratings are also better when higher. On the cards the words name his own side, with the number for that side.
The page of every driver (`career.json`) uses the career level alone: every season and teammate since 2018 together, from five qualifyings on. Its words are the traits
more than .7 of a standard deviation from the middle. Most alike is the cosine between two drivers' fourteen traits after the traits' own covariance over the field (`likenessOf`), so
the pattern counts and not how strong it is, and traits that go together count as one habit. Measured by fitting every driver twice, on seasons that do not overlap (34 splits, 27 drivers): his
own other half comes first 61% of the time and in the first three 83%; the cosine with hand-set weights before it gave 54% and 77%, plain distance 52% and 77%, chance 4% and 11%. Into the corner
(braking, downshifts, coasting, entry/exit speed) alone gives 43%, out of it (entry/exit speed, shape, throttle, revs) 38%; three parts gave 32, 18 and 22%, so the page shows two halves. 99 is the same, 50 unrelated.

Places over usual (All drivers): places gained follow the grid slot, 6 up from P20 and 1.1 down from P1. What the slot, the driver's usual slot and the retirements give on
average is taken away (`placesOverUsual`): halves .44 against .30, and no link left with the grid (.42 before). Launch times were checked against the slot and need nothing:
odd and even slots and front and back agree within the margin. Race pace since 2018 already allows for the car ahead; for 2007 to 2017 laps begun within a second of one are left out, and the two teammates' tyre ages are
put level (halves .53 against .46). Leaving out laps led by over 3 or 6 s, where a driver may be saving the car, did not help (.43).

Ratings take the car out by using only gaps between teammates, all pairings since 2007 read together: a driver is a career level plus each season's own difference.
Qualifying is the gap in % in Q1, Q2 and Q3, where both set a time: three parts the middle one, so a part gone wrong does not decide it, and one part the last
they shared (`partsGap`; halves .764, unseen pairings .680; the mean .76 and .68, the last part alone .74 and .62). Sprint qualifying counts as a qualifying of its own from 2023 on
(`sprint.json`). The last shared gaps of 2026 were checked against RacingNews365's season table: Verstappen and Hadjar .109 s (ours .110), Norris and Piastri .147 (.147), Alonso
and Stroll .426 (.426), and Verstappen and Hadjar in sprints .383 (.383);
race pace the gap in % with fuel, compound and tyre wear taken out (before 2018, the middle of the gaps lap by
lap over clean laps, `scripts/build-teammate-history.mjs`, `before.json`; source TracingInsights/RaceData, CC BY-NC-SA 4.0). Tyre care starts in 2018. The seasons from
2007 to 2017 are there to tie drivers together: on pairings since 2018 the method had not seen, qualifying went from .66 to .69, and from .76 to .84 between two who raced
before; race pace stayed level (.58, .57). From 2010 it was .67 and .87, from 1994 .64 and .72. `mates.json` holds every pairing for the table of a driver's teammates. Letting a driver's level drift from year to year, a rookie allowance and reading qualifying and race
together did no better. Left out: places gained on the first lap (.30), steadiness from lap to lap (.35). 50 is the season's average driver, or on the page of every driver
the average of those shown; a tenth of a percent of a lap is 7 points.
"Drives like" gives one match per driver, for the whole corner or either half. Like: both well to the same side of the average. Unlike: on
the other side of it from the driver named in the heading, in words about the driver of the row.

Corner shape is the metres driven within 10 km/h of the slowest point. It was the seconds spent there until December 2026: whoever carries more
speed is through it sooner, so a quick driver read as a V (-.33 with the qualifying gap; metres -.08). On the same 86 pairings of 2018 to 2025,
metres and seconds are equally steady (.77 between halves) and metres read an unseen pairing better (.59 against .46). Also tried: within 20 km/h
(.51), widths at a fifth and a third of the speed lost (.43, .44), and the lowest speed against the speed 30 to 120 m around it (.34 to .60).

## Seasons before 2018

Season, By season goes back to 1991. `scripts/build-seasons-before.mjs` makes `assets/data/seasons-before.json` once, from F1DB (CC BY 4.0,
credited on the page). A pole is first place on the grid, or the qualifying winner's where the pole car did not start. Checked against the
known totals of Schumacher, Hamilton, Alonso, Vettel, Räikkönen and Häkkinen: wins, podiums, poles and fastest laps.

The quali and race ratings start in 2018. Tried on earlier seasons, they picked the faster of two teammates they had not seen together 60% of
the time in qualifying and 63% in races (2007 to 2017), against 80% and 83% from 2018, so the older ones are left blank.
