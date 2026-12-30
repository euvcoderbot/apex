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
| Gap between teammates | Every part of qualifying both ran, and sprint qualifying as one more weekend (`mateGap`, the same gaps as the ratings), steady mean | .88 and .53 halves | .88 and .65 |
| Reliability | Share of the race laps completed | mechanical failures a start | |

Tried and kept as they were, since nothing beat them by enough to matter: race pace, slow, medium and fast corners, straights, over 250 km/h, braking, speed loss,
the median pit stop, time off the line. A second, closer look at the weakest four changed nothing: time lost under braking scores .95, but only because it
follows the car's whole pace (.95 with qualifying; .67 with pace taken out, where the braking distance keeps .83); no other start mark or mix of marks beats the
time to 100 m (.71); nothing built from the straights' gates beats speed loss (.65) or the time over 250 km/h (.86).

Tried and dropped for degradation: corner times from race telemetry (.08 halves; the speed trace has a sample every quarter of a second), clear-air laps alone
(.48), a trend of the driver's own through the race, degradation as a share of the race's.

## Driving style and ratings

Read again on 29 December 2026, after an audit by Codex. All nine seasons were rebuilt from the public archive (for 2026 too, 23 rounds), 41,000 timed laps. Year: a season's gaps between teammates against
careers fitted on every other season (90). Pair: a pairing against what its drivers' other teammates say (39). Each change against the one before, on the same laps, with resampling:
- Deleted laps are left out: 897 of them, none before 2019, where the timing does not say; 5.0 % of the laps used in 2023 and 2.2 to 2.5 % in the other seasons since 2020.
- A brake of 104 is a hole as much as a throttle of 104. The audit wanted speed kept there. It cannot be: at a hole the feed repeats the last speed and revs, so those readings go too (`holesOf`). A reading stands for a
  quarter of a second to either side at most, so a gap in the feed is not counted as more of the pedal before it. First throttle is not looked for past the next corner's slowest point, nor a downshift into neutral.
  With the deleted laps: time on the brake .769 to .790 for pairs and medium and fast corners .55 to .58 and .60 (better in 99 % of resamples or more), corner shape .695 to .718 for years (100 %), deceleration .563 to .599
  (92 %); first throttle .725 to .683 for years (worse in 98 %). Kept all the same, as a deleted lap or a reading that never came is not evidence.
- No minimum speed or corner shape from a lap whose feed stood still (the same speed and revs twice) within 60 m of the slowest point: minimum speed .642 to .658 and .533 to .550 (better in 100 and 95 %).
  Leaving out every such reading for every trait gave .685 and .612 there, but lost Alonso and Stroll in 2026 altogether and made fast corners, deceleration and entry against exit worse.
- Tried and not used: entry against exit from the driver's own slowest point (.575 and .537 against .620 and .556), corner shape between grid points (.705 and .629 against .695 and .624, level).
Career scores moved by about 1 point, deceleration by 2; the most, Lawson in fast corners, by 11.

Matching: every trait counts the same, and minimum speed is a choice of its own (Technique; Technique and speed). On 40 splits of the seasons in two, a driver's own other half comes first 60 % of the time with eleven equal traits
and 62 % with twelve, against 56 % with the old weights, and in the first three 81, 84 and 79 %; the same two drivers' score agrees .57, .55 and .47. The weights below (`WEIGHTS`) are gone.

Lap time by trait: two pairings with a driver in common are no longer counted as separate cases, which widens the errors by about half (early full throttle in qualifying from 3.7 to 2.4 of them). Sure is now outside 95 %:
minimum speed and early full throttle, in qualifying and race.

The team term in the ratings (how strong the teams were that hired a driver) was tested forward, each season since 2019 from the years before it: qualifying .712 with it and .708 without, race .656 and .633, with the
same mean error. Such a test says little, as both drivers are then in the same team. It stays, and How it works says so. What a driver's first races cost is worth having (.675 and .613 without either).

Ratings had been made before the race pace of 2018 was last changed. `build-driving-style.mjs --check` now compares the two, in the tests and before every deploy. A run that reads fewer rounds than a file already holds
writes nothing without `--fewer`, all files are written together at the end, and each season keeps the rounds of everyone it saw (`seen`), so careers no longer lose short appearances.

On the page since later on 26 December 2026: high-rev upshifts are left out (unseen .42, steady with a team more than with a driver; the figure is still in the data files). Hard braking is called deceleration.
Trail braking and coasting are now shares of the whole lap, on the brake and on neither pedal (`pedalShares`), added up from the car's own readings with nothing worked out:
- Time on the brake: unseen .74, 12+ rounds .81, against .75 and .81 for time on the brake where the corner loads the car, which it goes with (.92). Where turning was taken to start hardly mattered (.97 to .99 with the limit at 20, 50 or 70% of the peak load, or the point moved 15 m), but
  there is no steering in the feed to check it with, so the plainer figure is kept.
- Coasting: unseen .76 against .65 from brake to throttle corner by corner, better in 97% of resamples.
- Share of the lap on full throttle: not used. It goes with early full throttle (.87) and is weaker on unseen pairings (.72 against .86). Average throttle: .25.
Weights since then: minimum speed 5.2, entry against exit 4.35, braking point 3.4, full throttle 3.1, corner shape 1.9, time on the brake 1.85, coasting 1.75, part throttle 1.45, first throttle 1.25, deceleration 1.05, downshifts 1, both pedals .8.
Similarity is given as alike (50 of 100 and over, nearer than a usual two) or unlike, as the same two repeat only .41 between separate seasons. The names below are the older ones.

Drivers' style comes from the lap telemetry of qualifying and sprint qualifying, 2018 to 2026: each driver's best ten laps within 3% (six within 1.5% scored a little lower on both tests; leaving out wet sessions gained nothing). Every lap is laid on one line of
the circuit, made from everybody's positions, so the same metre is the same place for all; that alone took downshifts, brake release and throttle from about .7 to .8 to .95.
Every corner slowed for by 35 km/h or more is read against the field in that corner, in that corner's own spread.

The car is taken out as in the ratings: only gaps between teammates, all pairings since 2018 read together, each driver-season being a career level plus that season's
own difference.

Every trait was tested again on 24 December 2026, about 130 measures over the same laps. Halves: random halves of a season agreeing on the gap between teammates (2018 to 2025, 86
pairings). Unseen: the gap of a pairing against what the drivers' other teammates say (40 pairings; where they shared 12 rounds or more, 35). Choices were made on 2018 to 2025, with
2026 held back to confirm. A measure was replaced only where the new one was better on unseen pairings by every way of counting (long pairings, ranks, with 2026, season by season).

| Trait | What is measured | Halves | Unseen | 12+ rounds | Pace | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| Late braking | where the first 20 km/h are lost | .60 | .60 | .77 | -.14 | was where the brake came on: .69, .31, .66 |
| Hard braking | deceleration over the first half of the speed lost, corners costing 100 km/h | .61 | .60 | .62 | .04 | kept |
| Trail braking | time on the brake while the corner loads the car, from the car's own readings | .86 | .74 | .79 | -.19 | was from the first to the last braking, letting go between them counted too: .70, .75 |
| Late downshifts | from the brake to the first gear down | .95 | .75 | .78 | -.12 | was metres before the slowest point: .93, .47, .62 |
| Exit over entry speed | 60 m before against 60 m after the slowest point | .71 | .56 | .65 | -.23 | kept |
| U-shaped corners | metres within 10 km/h of the slowest point | .77 | .60 | .56 | -.08 | was seconds: .77, .46 |
| Coasting | from brake to throttle | .89 | .65 | .69 | -.10 | kept |
| Maintenance throttle | time on 5 to 60% throttle in the 60 m up to the slowest point | .86 | .55 | .55 | -.10 | taken out on 26 December 2026, see below |
| Early throttle | first throttle, from his slowest point | .72 | .68 | .77 | -.14 | kept |
| Early full throttle | full throttle, from the corner's slowest point | .81 | .86 | .86 | -.47 | was from his own slowest point: .80, .73, .73 |
| Part throttle | share of the lap on 5 to 95% | .87 | .71 | .70 | -.18 | kept |
| Throttle under braking | time with 2% throttle or more left on while the brake is on | .92 | .69 | .71 | -.01 | new |
| High-rev upshifts | revs at an upshift on full throttle | .88 | .42 | .48 | .17 | kept, the weakest: steady with one team, less so between teams |

Late braking, late downshifts and maintenance throttle leave out corners over 200 km/h, where there is hardly any of them: unseen pairings .60 to .65, .75 to .79 and .55 to .59, better in 97% of
resamples or more, halves unchanged. The same was tried for every other corner trait, at 200, 160 and 130 km/h, and gained nothing. Corner shape was the one expected to gain, being hard to see in a
nearly flat corner (halves .41 there, .75 under 120 km/h), but it lost (.60 to .56), so it keeps them.

On 26 December 2026 three measures were read again (an audit by Codex asked for it), on 20,225 laps of all nine seasons, new against old on the same laps:
- Throttle under braking. The feed gives the brake as on or off some four times a second; laid out every 5 m, a reading with the brake on beside one with the throttle open made a moment of both. Six in ten corners
  with any had no reading of both. Now only the car's own readings count (`sentMarks`). The order of drivers is the same (.95 with the old one, unseen .68 against .69): the false time was much the same for everyone.
- Trail braking: about one corner in ten had time off the brake counted. Unseen .74 against .70, better in 87% of resamples.
- Early throttle: a first throttle must stay on for 25 m, so a dab does not count. Unseen .74 against .68, better in 87%.
Tried the same day and not used: revs at an upshift from the last reading (.32 against .42), corner shape between grid points or at 5 and 15 km/h (.56, .52, .51 against .60), full throttle that must
hold (.83 against .86), teammates only over corners both have (no difference on any trait), downshifts halfway between readings (.77 against .79), coasting from the readings (.67 against .65, no clear gain).

Maintenance throttle was taken out later that day: it goes with early throttle at .67 between teammates. Its limits were tested on all nine seasons (unseen pairings .59 as it was). The lower
one hardly matters (2, 10 and 15%: .56, .58, .59), nor do the metres before the slowest point (20 to 80 m: .58 to .59). Under 60% it is worse (30, 40, 50%: .46, .48, .49); above, better (70, 80, 95%: .68, .73,
.74), but only by turning into early throttle (.78, .85, .88). About half of what it counted lay in the 20 m after the slowest point; ending at the slowest point goes with early throttle at .87.
The other weights were left as they were: they were measured with it in.

Careers can be read without 2026 (`career-2025.json`; "Before 2026" on the page), the first season of the new cars. Leaving it out moves a score by 2.7 on average for drivers with 30 rounds or more
before it, against about 2 for any other season left out, and changes the closest match on the grid for 12 of 22 drivers against 4 to 7.

Dropped: brake release (-.84 with trail braking and .85 with coasting, which is all their halves allow: one habit three times over) and quick throttle build (.91 with full throttle).
Early full throttle goes with pace (-.47 between teammates): the quicker car is flat sooner, so read it beside the qualifying rating.

How much the throttle moves over a lap (the length of its trace) was shown for an evening as "busy throttle" (.74, .75) and taken out: it falls when a driver never closes the pedal, so Leclerc,
who leaves some on in a third of his braking corners (2% is usual; shut 7.4 s a lap against about 14), read as calm. Movement beyond one lift and one opening a corner is free of that but weak
(.67, .56, and .23 between halves of 2026).

Tyre care was taken off the site: random halves of a season agree on the gap between teammates at .16 (qualifying .77, race pace .81), however races are weighted (.05 to .16), and unseen pairings at .32.

Tried and not used: braking point from 1.5 to 3 g (.50 to .64 unseen, .52 between halves) and from a set speed (.43 to .59); braking force over the whole stop, as F1's own rating had it
(.82, .75, but -.89 with trail braking: it calls everyone who trails the brake soft), its peak (.57) and over the first .3 to .8 s (.18 to .63); trail braking as the speed still lost while
turning (.09 to .40); share of the stop spent trailing (.41); speed at a downshift (.71); entry against exit over 100 m (.66, but weaker in 2026); first throttle from the corner's
slowest point (.72, steadier between halves at .86, but on the right side for 69% of pairings against 87%); lowest gear (.13); lift before the brake (.02).

Outside check, against what Mark Hughes, Track Titan and F1's own analysts have written: Norris later on the brakes than Piastri and rounder in the corner, Hamilton harder and later on the brakes
than Leclerc, all come out so. Trail braking does not: they put Leclerc over Hamilton and Norris over Piastri. The feed gives the brake as on or off, so a light trail and a heavy one read the same.

Minimum speed is kept with the ratings and not as style: it follows the qualifying gap between teammates (.77, 3 km/h a percent), so it says who is quicker. With that gap taken
out, unseen pairings fall from .65 to .35, and Verstappen, highest of all before, is at the average.

Each corner trait is also kept for corners under and over 120 km/h (`corners-<year>.json`). On the page of every driver a headline is stated only where it stands further from the
middle than 1.3 times its margin; the next strongest fill up to four, in grey.

More teammates make a better reading: unseen pairings come out at .56 when a driver has one other teammate to go by, .68 with three and .79 with four or more.
Left out: lifting before the brake (.23), throttle kept in fast corners (.44), peak deceleration (.38), grip used on the way in (.37), share of speed kept (.27), and the full-throttle
share, which repeats full throttle. The driving line cannot be read: the feed's positions sit within 3 to 5 cm of one line for everyone. There is no steering or brake pressure in the feed.
Lap telemetry of 2018 to 2025 is the public archive of TracingInsights (github.com/TracingInsights/<year>, Apache-2.0); only the results are kept here. The Telemetry
and Tracks pages read the same archive in the browser for laps of those seasons (`archivedLap` in `next/data.js`); nothing of it is copied.

Shown on the site: every score runs from 1 to 99 with the average driver at 50 (17 points a standard deviation). A trait is named after its high end, so more is more of what the name
says; that is not better (only early full throttle follows pace, -.47). Only the pace ratings are also better when higher. On the cards the words name his own side, with the number for that side.
The page of every driver (`career.json`) uses the career level alone: every season and teammate since 2018 together, from five qualifyings on. Its words are the traits
more than .7 of a standard deviation from the middle. Similarity (`similarityOf`) is how far apart two drivers stand over the eleven
traits and minimum speed together (weighted root mean square, in standard deviations), from 100, no gap on any, over 50, the gap between a usual two, to 0, twice that. The same driver scores 71 on average against himself in other seasons, another driver 48.
Until later on 26 December 2026 it was a place among every two drivers, where 99 read as identical. Into the corner and out of it apart, by `HALVES`.
Until 26 December 2026 it was the cosine after the traits' own covariance: it asked whether two lean the same way and let a few strong habits in common outweigh the rest, so Hamilton and Leclerc came out at 71 into corners
though four of eight traits stand on opposite sides. Measured by fitting every driver twice, on seasons that do not overlap: the score of the same two drivers agrees .49 between the halves (cosine .36; into corners .48 and .36, out
of them .43 and .36); a driver's own other half comes first 61% of the time and in the first three 84% (cosine 68% and 88%). Teammates scored without their own pairing (35 of 15 rounds or more), against how far apart they then
were in the same car: .69 (cosine .52); adding each driver's margin to the distance, since drivers with few rounds are drawn to the middle, .70. Norris and Piastri, 94, are the closest of all 45 pairings of teammates measured directly. 
Weights (`WEIGHTS`), 26 December 2026: what a trait does to the time through corners, times how steady it is for the same driver between separate seasons (r). Time: each corner in five parts (braking, turn-in, middle, pick-up, exit), the gap between
teammates in each, fitted on their gap in the trait over 95 pairings of a season; what a usual gap moves, whatever way, summed over the parts, and averaged with the same with the other traits held. Alone, in ms a lap: entry against exit 218, minimum speed 211,
braking point 144, full throttle 121, trail braking 102, corner shape 81, upshift revs 59, maintenance and part throttle 50, hard braking 48, throttle under braking 41, first throttle 37, coasting 36, downshifts 32. With the others held, coasting (75), part (56) and first throttle (53)
come out higher, revs (25) and throttle under braking (15) lower. r: downshifts .87, full throttle .82, braking point .76, throttle under braking .71, trail braking .69, revs, coasting, first throttle and maintenance throttle .68, hard braking and corner shape .66, part throttle .63,
minimum speed .60, entry against exit .58. Minimum speed is compared too, though it is no style trait of its own. On 36 splits, 28 drivers: own half first 57% (weights by steadiness alone 65%, all alike 61%), in the first three 78% (85%, 82%), the same two drivers' score .41 (.54, .48).
The loss is accepted: downshifts tell drivers apart but change little of how a corner is taken. Also tried: the mean gap (.48, 58%), margins taken out (.53, 37%), distance after the covariance (.44, 61%).

What goes with lap time (`goesWith`, `pays` in `career.json`), 26 December 2026: no trait is better by its name, so each is set against pace: the gap between teammates in the trait against theirs in qualifying and race pace, 97 pairings of a season,
in ms of a 90 s lap for one standard deviation (17 points). Qualifying / race / the same two from round to round, against their own usual gap (2,113 rounds): high minimum speed 106 / 89 / 87, early full throttle 47 / 55 / 46, little part throttle 18 / 15 / 39,
little trail braking 20 / 16 / 30, hardly coasting 13 / 21 / 21, late braking 11 / 21 / 22, hard braking 12 / 11 / 32, early throttle 14 / 21 / 9, exit over entry speed 27 / 10 / 8, high-rev upshifts 22 / 25 / -2, little maintenance throttle 15 / -2 / 35. Nothing to be seen for downshifts, corner
shape and throttle under braking. Sure (outside 90%) in qualifying: the first two, exit over entry, revs and part throttle. The traits overlap, so the figures do not add up, and they say what comes together, not what causes what.

Places over usual (All drivers): places gained follow the grid slot, 6 up from P20 and 1.1 down from P1. What the slot, the driver's usual slot and the retirements give on
average is taken away (`placesOverUsual`): halves .44 against .30, and no link left with the grid (.42 before). Launch times were checked against the slot and need nothing:
odd and even slots and front and back agree within the margin. Race pace since 2018 already allows for the car ahead; for 2007 to 2017 laps begun within a second of one are left out, and the two teammates' tyre ages are
put level (halves .53 against .46). Leaving out laps led by over 3 or 6 s, where a driver may be saving the car, did not help (.43).

The ± beside a teammates' qualifying gap and beside a pace median is one standard error (`marginOf`): the rounds' own spread, with the usual spread (.33 % between teammates, .40 % off
the fastest) counted as five rounds more, over the square root of the rounds. Tested on 95 pairings and 90 cars since 2018 by hiding all but 1, 2, 3, 5 or 8 random rounds: the hidden rounds'
own figure fell within the stated margin .94 to 1.02 times as widely as it should between teammates, .82 to 1.05 for pace. A gap beyond its margin named the quicker teammate
83 % of the time after one round, 88 % after three and 92 % after seven; one within it is set faint.

Ratings take the car out by using only gaps between teammates, all pairings since 2007 read together: a driver is a career level plus each season's own difference.
Qualifying is the gap in % in Q1, Q2 and Q3, where both set a time: three parts the middle one, so a part gone wrong does not decide it, and one part the last
they shared (`partsGap`; halves .764, unseen pairings .680; the mean .76 and .68, the last part alone .74 and .62). Sprint qualifying counts as a qualifying of its own from 2023 on
(`sprint.json`). The last shared gaps of 2026 were checked against RacingNews365's season table: Verstappen and Hadjar .109 s (ours .110), Norris and Piastri .147 (.147), Alonso
and Stroll .426 (.426), and Verstappen and Hadjar in sprints .383 (.383);
race pace the gap in % with fuel, compound and tyre wear taken out (before 2018, the middle of the gaps lap by
lap over clean laps, `scripts/build-teammate-history.mjs`, `before.json`; source TracingInsights/RaceData, CC BY-NC-SA 4.0). The seasons from
2007 to 2017 are there to tie drivers together: on pairings since 2018 the method had not seen, qualifying went from .66 to .69, and from .76 to .84 between two who raced
before; race pace stayed level (.58, .57). From 2010 it was .67 and .87, from 1994 .64 and .72. `mates.json` holds every pairing for the table of a driver's teammates. Letting a driver's level drift from year to year and reading qualifying and race
together did no better. Left out: places gained on the first lap (.30), steadiness from lap to lap (.35). 50 is the average driver since 2018 by career level, in every season
and over a career, so seasons can be set beside each other (a season's own average runs from 50 in 2018 to 55 in 2026; a trait's 50 stays that season's average); a tenth of a percent of a lap is 7 points.
"Drives like" gives the closest matches, for the whole corner or either half; a card and the head of a comparison give the closest three and the three least alike, with their scores (`similarityOf`). Like: both well to the same side of the average. Unlike: on
the other side of it from the driver named in the heading, in words about the driver of the row.

Ratings, 24 December 2026: a round's gap counts for 1% at most, and a race by how sure its own gap is (`pairings`). Unseen pairings .588 to .614 in race pace and .653 to .672 in qualifying; scores
moved by 2 at most. Tried and not used: only races where both did 20 or 30 laps, wet races apart, gaps over 1.5% left out, the last shared part of qualifying (.61), best laps alone (.65), and a
steadier or looser season (.56, .61). The band behind a mark is one margin either side, about two in three; a career score further than 14 points out, or from one teammate, is set faint in the table. Within a season a score is faint only when its margin is over 1.25 times that season's usual one. Two drivers who were not teammates in the chosen season are set beside each other by career; choosing a season afterwards holds.

Same day, later: gaps to teammates alone left out what winning drivers are chosen for, and held a first season against a driver for good (Piastri has only ever had Norris beside him, Antonelli only Russell).
Three things were added (`careers` in `scripts/build-driving-style.mjs`, `known` in `carFree`), their worth found from the same gaps: a first season costs .15% in qualifying and .11% in races, a second about .08%;
and drivers of strong teams (points as a share of the best team's, over a career from 1991) are better than their gaps say, .7% from the weakest to the strongest (2.6 margins). The career level is pulled harder
to the average (.3 for .4), and a pairing needs six race weekends, or over half of those run so far: Bearman stood 4th in qualifying on two weekends beside Hülkenberg and four beside Câmara.
Predicting the next season's gaps: .645 to .669 in qualifying, .636 to .678 in races; unseen pairings .747 to .744 and .639 to .659. The six-weekend rule by itself changes neither: it is there because a rank
should not rest on so little. Wins and podiums instead of team strength pointed the same way, less surely. A good driver in a weak team loses a few points by it until a strong teammate shows otherwise.
A season's score is how he drove that season, early ones included; a career score is his level once settled.

Career, on the Drivers pages (`next/pages/career.js`): 2018 on from the season files, before that from `seasons-before.json`. Averages count every race once. Races between teammates before 2018 go by F1's own
order of classification, as after it. "Of the champion's points" is free of the changes in the points system, so points themselves are not set beside each other between drivers of different times.

## Seasons before 2018

Season, By season goes back to 1991. `scripts/build-seasons-before.mjs` makes `assets/data/seasons-before.json` once, from F1DB (CC BY 4.0,
credited on the page). A pole is first place on the grid, or the qualifying winner's where the pole car did not start. Checked against the
known totals of Schumacher, Hamilton, Alonso, Vettel, Räikkönen and Häkkinen: wins, podiums, poles and fastest laps.

The quali and race ratings start in 2018. Tried on earlier seasons, they picked the faster of two teammates they had not seen together 60% of
the time in qualifying and 63% in races (2007 to 2017), against 80% and 83% from 2018, so the older ones are left blank.

## Two faults found on 26 December 2026

Tyre degradation was blank on the live site. A driver who is the only one on a compound in a race (Colapinto, hard tyre, Abu Dhabi) has nobody to be compared with, so his margin is 0; written to five decimals in the
prepared file it became exactly 0 and his weight endless, which took the whole season with it. 2019 to 2024 had such sets too. They now count for the field's rate and not for the driver. A local copy worked the races out
itself and got 0.00003 instead, so it never showed.

Launches that ended at 50 or 75 m: the run was cut at the first brake reading and lost the stretch before it. It now goes half the way to that reading, and a foot resting on the brake at half throttle or more with the speed
holding no longer ends it (`finish()` in `scripts/export-start-lap1.py`). Verstappen and Sainz at Zandvoort, and Sainz in Canada, Monaco and Austin, reach 100 m. Runs still short had their speed frozen by the feed (China and Japan most of
all); the position feed froze with it, so there is nothing to time. Verstappen stalled in Monaco and got away badly in China, and those cells say so.

## Wrong speeds in the feed, 30 December 2026

`lib/bad-readings.mjs` finds single wrong speeds, packets sent twice and held speeds in a lap; `cleanSamples` leaves them out and puts the distance right, for every page that draws a lap (Telemetry, Tracks, Live, saved pictures).

- 2,246 laps of 2026 qualifying: 4,678 readings left out (.6%), on 1,071 laps, besides 11,323 in dropouts. China and Japan have most.
- Faults put into laps on purpose: single errors of 20 to 40 km/h 74% found, 40 to 80 97%, over 80 all; repeated packets 87%, a held speed 96%. About one good reading in a hundred laps is lost to a single error put in.
- Lap length, which should be alike for everyone: of 265 laps moved by over 5 m, 197 came closer to the circuit's usual length; the mean error went from 66 to 43 m.
- The gap against the positions, in the five rounds worst hit: 78 of 104 laps nearer, mean error .290 to .210 s.
- Speed bends only where the brake comes on, between four readings that were all measured within a second of each other.
- Driving style made again without them, 2018 to 2026: no figure moved by more than its own margin. Left as it is.
- Car speeds made again without them, 2026: a typical figure moves by .006 s or less; over .05 s in 399 of 5,910, most in Japan, Barcelona, Singapore and China. Those published still have them.
- `scripts/mend-speeds.py` makes a round's speeds again from its published lap files, and only where the same sums with nothing left out come to exactly what is published; `build-cars-season.mjs` uses them. Done for eleven rounds of 2026: China, Japan, Barcelona, Azerbaijan, Italy, Singapore, Austin, São Paulo, Las Vegas (read again since, typically .01 s off: `--near`), Qatar and Abu Dhabi.
- `scripts/correct-speeds.py` does the other twelve of 2026 and every round of 2018 to 2025 that has speeds, from the archive: what the wrong readings did is worked out there and added to the published figure. Against nine rounds made again exactly it takes the error from .051 to .028 s in slow corners, .047 to .027 in medium ones, .040 to .022 on the straights; fast corners and 160 to 250 km/h came out no better and are left.
- Alignment, corners of the same driver: median 2.3 m, 99th percentile 22 m; a mix of positions and sector times gives 2.3 and 16 m, but is worse at the timing lines (3.4 to 4.6 m). Kept as it was.
- A stretch where the car sent no speed takes the shape of his four laps nearest in time, matched by position and moved to meet his own readings (`lib/fill-gaps.mjs`). On 4,962 stretches cut out of good laps: 3 s under braking typically 4.7 km/h off where a straight line is 29, 2 s 4.8 against 13.5, 1 s 4.4 against 5.6. Speed from the positions was 10, a smooth curve 21. It stays dashed, reads ≈, and no corner figure is taken from it. The other laps are asked for only where over a second is missing (four laps in ten). The gap is nearer the positions on 87 of 104 laps, up from 78.
- The same test on every season, 2018 to 2026, 2,391 stretches of 1 to 3 s in qualifying: speed 9.0 to 12.0 km/h off with a straight line, 2.7 to 3.2 with his other laps, better at every circuit of every season. On the same stretches his own four laps come to 2.71 km/h, fifteen laps of other drivers to 2.85, both together to 2.72: his own are used. Where his laps differ from each other by over 12 km/h they are still 6 off against 23, so no stretch is refused for that. Throttle and revs are filled the same way: 15 points off against 6 in every season, 495 rpm against 307 in 2026. Brake, gear and DRS stay unknown.
- Corners and straights is ordered by qualifying pace, as the overview is. It was ordered by its columns added up, which put Ferrari over Mercedes by .01% in 2026 though Mercedes were quicker by .24% on those laps.
- A driver with fewer than three laps like it in the session gets his practice laps of the weekend too, the latest session first. On 1,338 stretches of eight 2026 qualifyings: one other qualifying lap 3.20 km/h, with final practice 2.69, final practice alone 2.76, up to four qualifying laps 2.67, eight laps of other drivers 2.79. Stretches up to 10 s are filled: at 10 s under braking typically 5 km/h off, a straight line 70. Each end is placed by up to 2 s of readings, as the position feed can stand still in a dropout (Albon, Monza 2026, 66 m).
- Which laps of his: the four nearest in time. For his fastest lap those are his next fastest. On 2,701 stretches: nearest four 2.67, fastest four 2.70, next fastest alone 3.15; on laps 1.5 to 5% off his best 3.08 against 3.20 and 3.69.
- Abu Dhabi 2026, Hadjar and Verstappen: a repeat now counts whatever its gear says, so does one followed by a step no car makes in that moment, and a late packet goes with its repeats. Repeated packets put in on purpose: 94% found, from 87%, with as few good ones lost. The car speeds of the season files were made with the check before this. His other laps are asked for over shorter stretches too, where the speed changes by 15 km/h or a wrong reading was left out.
- A stretch of over 10 s, or one the feed never came back from before the line, is filled too: where the car was says second by second when his other laps were there. 148 laps with 12 to 25 s cut out: typically 4.5 to 5.7 km/h off, 90% within 10. A stretch whose first or last reading has no place of its own used to miss his other laps altogether; it takes them now, for every driver and season.
- Every circuit is drawn on its own line (`scripts/build-circuit-shapes.mjs`), from every quick lap of each qualifying since 2018: the feed puts all cars on one line, so two halves of the laps agree to .02 m where one lap's straight pieces were up to 5 m off. A point every 8 m. Where the pole lap's car sent nothing, speed and pedals are his next fastest lap's. Five laps missed 150 m or more (Suzuka 2026 1.5 km), and their length, corners, straights and shares are counted again.
