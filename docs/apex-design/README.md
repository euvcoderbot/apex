# Apex Data

The design system for the F1 telemetry site. Every page, chart and update follows it, in light and dark.

## What it is for

People come to compare laps, live and after a session. Everything else supports that. Three rules decide most questions:

1. **Data first.** Keep every value the site has. Show three decimals on lap times and gaps.
2. **Dense, not crowded.** Rows are 23 to 27 px. Space comes from grouping, not from making things bigger.
3. **Colour means something.** If a colour does not carry data, it is grey, black or white.
4. **Show, don't list.** A figure that can be compared is drawn where it stands: a dot on a line among the others, a bar, a shaded cell. Words and plain numbers are only for facts.
5. **One main thing a page.** It comes first and is the largest. The rest is plainly less.

## Words on the page

- Titles are names: "Corner speed", "Race control". No sentences, no explanations, no notes about how a chart works.
- Sentence case everywhere. No capitals for emphasis.
- Put units once, in the title or column heading: "Slowest speed in each corner, km/h".
- Use a real minus sign (−0.050) and tabular figures.
- Leave a missing value blank, or a faint "–" named "Not recorded" in a shaded table. Never show 0 for "no data".
- Use Formula 1's own terms: DNF, DNS, DSQ, DNQ, NC, WD, P2, fastest (not quickest), degradation (not wear), upgrades (not updates), out lap, in lap, push lap, cooldown, ideal lap, gap to P1. Never a one-letter code.
- No fold-outs. If something matters it is on the page; if not, it is on another page.

## Text

- Ten sizes, `--t1` (10.5 px) to `--t10` (32 px), and four weights: 400, 500, 600, 700. Always by name; `scripts/test-next-design.mjs` refuses a typed size.
- On a phone a cut name is a fault: use the surname in a drop-down, the code in a narrow lap card, and one step down the scale at 360 px and under.
- Chart text is drawn at its true size. A chart's left margin grows with its longest scale label, and round codes stand in two rows where one is too tight.

## Shaded cells

The signature of the site. Any table that compares a set of values uses them.

- Shade runs from `well` to `heat-9`. Closer to the best is stronger. Shade each column on its own scale.
- The best value sits in solid `ink` with `on-ink` text. In timing tables the best is `session-best` instead.
- A driver with under half the season's starts is shown but never marked best. A plain count (stops, visits, laps) is not a ranking: it is never shaded or marked.
- The number is always printed, so shade is never the only signal.
- Cells are 4 px apart with a 6.3 px radius (`radius-cell`). No lines between rows or columns.

## No blank without a reason

A cell with no figure says why: `DNS`, `DNF` (its title gives the laps done), `NT` for no qualifying time, `PIT` for a pit lane start. A driver who was not
entered has an empty cell. A dash is only for something that ran and was not recorded. Where nothing means none (no DNF that weekend), leave it empty (`gaps: false`).
A view with nothing to show says so in words (`nothing()`); a table with only a heading is a fault, and `next-site.spec.mjs` presses every option to find one.

## One card, not two

Two tables of the same kind for different subjects (drivers and constructors, stationary time and pit lane) share a card with a `segmented` control. A choice that changes
the whole page goes beside the page title.

A table and the chart of the same figures are one card with Table and Chart. A chart of more than a dozen lines has `manyControl()`: Top 6, Top 10 or All, one choice for
the whole site, kept in the browser. Its height comes from `roomFor()`, so every name tag has its own place. Teams are always all drawn.

## Drivers

- **Number pill** only where the driver's name or code stands beside it: team colour, car number, 26 by 18 px.
- A white team colour stays white in a pill and takes a 1 px edge in `--muted` (`rim`), never a grey fill.
- **Name box** where no name stands beside it (season strip, track map, chart axes, summary figures): the same pill with the three-letter code, `tag()` in `next/core.js`. Never a bare number.
- Both: White number where it reaches 4.5:1, otherwise near-black. If white falls just short, darken the fill slightly.
- **Portrait** where a driver is the subject of the page or a podium: Home, Race weekend, Profile, Head to head and Driving style. One part everywhere, `stand()`: his team's colour, his name and number on one side, the portrait on the other, never over each other. At the head of a profile the words stand under it. The tile is a little lighter behind the head and darker at the foot. Every portrait is framed alike (`scripts/portrait_edges.py`): one size from eyes to chin, eyes at one height, the same bit of shoulder running out into the tile, never the head. The whole head shows with room above it; a photo that cut a cap or the hair off is rounded off there. Cut-outs have soft edges and none of the old background.
- **Small photo** where drivers are one of many: the lap cards on Telemetry and Live, pairs of teammates, the cards on Driving style, line-ups, search. A rounded square (radius 27% of size) on the team's colour. Never in a table row.
- Any page with a photo credits it in one line at the foot, from `assets/drivers/credits.json`. The licences require it.
- With no photo, use the number at photo size on the team colour.

## One way to do each thing

What is asked of one page holds on all of them. Before drawing anything, use the part that is there.

| To show | Use | Never |
| --- | --- | --- |
| Up to eight figures | one row of `stats()` | a row that wraps to a third line on a desktop |
| Many figures of one driver or circuit | `kinds()`: a line a figure, a dot for each of the others and this one lit, side by side under faint heading lines. Better is always to the right for a driver | a list of numbers, a rank in words |
| Facts that compare with nothing | `factLists()`, or one short row of `stats()` | label over number in a grid |
| A table of more than ten measures | `table({groups})`: headings over the columns that belong together, a word or two under each, and a box only behind the better half of a column | one long run of grey cells |
| A choice of up to seven, or of a figure over the seasons | `segmented()` or `figureRow()`, all in sight | a drop-down |
| A choice of a driver, team, race, corner or trait | `picker()` with its number, flag or colour | the browser's list |
| A driver as the subject | `stand()` | a small photo at the head of a page |
| A name in a table | number pill and surname, `driverCell()` | letters in a box beside the name |
| A driver with no room for his name | `tag()`, his three letters | a bare number |
| A ranking of a few | `leaders()` | bars of another kind |
| What is being read or chosen | a quiet grey row or column | an outline |
| Bars of twelve or more | the card's whole width | bars that stop short of its edge |

- Rows keep their height. A card beside a taller one is given more to show or another place, never stretched rows or a gap of over 45 px.
- A card's title says what is in it and never repeats the page's title or its season: Map, Every team, Every driver.

## Groups inside a card

- A card with several groups in it gives each a heading of 13 px, bold, in full ink, with a 1 px line in `track` running from it to the end of its column. One rule in `next/app.css` draws it everywhere (Season leaders, a circuit's facts, a driver's style, a season's line-ups, How it works, search).
- The line replaces a rule between the groups: never both. Not on a table's column headings, not in or over a chart, not on a card's own title.

## Drop-downs

- One list for the whole site: `picker()` in `next/core.js`, items `[value, words, mark]`. A driver always has his number pill, a race its flag, a team its colour. The mark is written after the words, so typing a name finds it.
- A tyre is a whole ring in the compound's colour with its letter as a shape in the middle (`tyre()`), 20 px in lists. Never set the letter as text. 2018 had seven dry tyres in other colours
  (soft yellow, medium white, hard ice blue): `data-tyres` on the page's root carries the season, and `app.css` turns the colours for it.

## Flags and emoji

- **Country flags** are the SVG files in the site's `assets/flags`. Never flag emoji: Chrome on Windows shows letters instead. 18 by 14 px in lists, 14 by 10 above a round code, 30 by 22 in a title.
- **Track flags** (green, yellow, red, safety car, virtual safety car, blue, white, chequered) are drawn swatches, always with the word beside them.
- **Emoji** are allowed for these and nothing else: 🥇🥈🥉 podium, 🏆 title and wins, ☀️ ☁️ 🌧️ sky, 🌡️ air, 🛣️ track, 💨 wind, 💧 humidity. Never as a button or a page icon.

## Order and defaults

- Sessions are listed as they are run: sprint qualifying, sprint, qualifying, race. The latest one there is opens first.
- A card with Table and Chart opens on the table.
- A table's text starts under the card's title and ends under its controls. A line chart keeps 12 px clear above and 28 px below, so no line or name tag touches an edge or a label. No line is cut off at the edge of its chart.
- Live draws its laps with the Telemetry page's own parts (`traceChart`, `trackMap`, `cornerSpeeds`), at the same size. Never a smaller version.

## Choosing laps

- Two halves. On the left every driver in order of his fastest lap, with its tyre, time and gap, so who was quickest is never a question. On the right all the laps of one, in the order he drove them. A round tick adds a driver's fastest lap; pressing his name shows his laps. On a phone they open under his name.
- A run is a row: the tyre as its symbol with its name and whether it was new, then the laps from the out-lap to the in-lap. Under Q1, Q2 and Q3 in qualifying; a race has a row for each stint. Every lap is there. All cells are one size and stand in columns, each with the lap's number, its time and, outside a race, the gap; no sector times. An out, in, prep, cooldown or slow lap is grey; a deleted one is struck through, in every session. An out-lap that includes the wait in the garage says Garage, and its time is in its title.
- What is chosen stands above as pills in full team colour with tyre, name and time, and the lap's own cell takes that colour too. A press on a pill takes it away. There is no limit.
- One press chooses for the reader: Top three, Add teammates, Fastest laps, Same phase, Same compound, Closest in time, and Median pace in a race. Those that cannot be used yet are there, but faint, so nothing moves when they can.
- The session is chosen once, in the bar over the page. A list of other sessions appears only when a lap is chosen, and is called Add from another session.

## Comparing two laps

- Up to three laps: a card each. More than three: one table, a row for each lap, with everything the cards say: time, gap, tyre, lap, sectors with their gap and mini sectors, weather.
- A lap from another session at the circuit carries that session's name everywhere it is named (`label` from `loadTraces`): "ANT FP1". Its own session decides its sector colours and weather.
- On Telemetry and Live a lap takes its team's exact formula1.com colour, on traces, maps, corner cells and bars alike. A teammate, or a team whose colour is too close to one already there (Ferrari and Audi, Red Bull and Williams), takes a clearly different colour. `next/lap-colours.js` decides; pages use `--lap1`, `--lap2` and on (`colourOf()`) and never a team colour directly. After the spare colours come lighter and darker ones of each.
- More than six laps: no speeds written at the corners, the corner table has them; the lines keep the chart's height.
- A lap's colour can be changed on its chip.
- The first lap is the reference and says so. Any other lap can take its place with the swap button by its name.
- A difference to the reference is `--green` when better and `--b-text` when worse, with its sign: `delta()` in `next/core.js` (`high: true` for speeds). Never in the driver's colour.
- The site has two colours of its own: turquoise (`--a`) and apricot (`--s`); quicker is turquoise, slower apricot. Links and the focus ring are turquoise. Never for drivers.
- A page about two drivers has the class `pair-page` and calls `setPair(first, second)` (`next/lap-colours.js`): each is in his team's colour; a teammate, or a team with nearly the same colour, is white on dark and black on light. The first is a circle and the second a diamond, in charts (`shape: 'diamond'`), beside their names (`mark()`) and in the key of every card about them (`pairKey()`). Everyone else on those charts is grey.
- Red (`--b`) is never decoration: DNFs, braking, time lost.
- Any figure with a plus or a minus that means better or worse is green when better and red when worse, in cells (`signedColumn()`), in text (`delta()`) and in the bar beside it. Close to zero it has no colour. The sign always stays.
- Table cells are never outlined. A race pace level with the quickest within its margin of error says so in its title, with the stops and tyres.
- Never cut or break a chart's scale to fit an outlier. Bars stay in true proportion, however much one stands out.
- A line chart without a set range leaves 6% of air above and below, so no point sits on its frame (`lines()` in `next/charts.js`).
- One cursor drives everything: the line, the dots, the readout and the point on the track map. Arrow keys move it too.

## Before anything ships

- Text is 4.5:1 or better in both themes.
- Nothing is told by colour alone: add a number, a sign or a position.
- Every control works by keyboard and shows a 2 px `driver-a` focus ring.
- Checked at 2560, 1600, 1280 and 390 px wide, light and dark, with real data loaded and scrolled.
- Before and after pictures for every change to the interface.

## Corners

- Every corner uses one of six names: `radius-pill` 5.4 px, `radius-cell` 6.3 px, `radius-control` 11 px, `radius-card` 18 px, `radius-panel` 22 px, `radius-full` for buttons, segmented controls and bars. Driver photos use 27% of their size.
- Never type a radius by hand, and never go rounder than the scale. A big element uses `radius-card` or `radius-panel` however large it is.
- Marks of 5 px or less (swatches, flags, sector strips) are the only exception.

## Dark

- Dark is black. The page is `ground` #000000, cards are #141414, and every surface above is a neutral grey with no blue in it. Shaded cells in light mode are grey too, a darker grey the quicker.
- Shaded cells step from near black to grey, and the best is white. Colour on a dark page is always data: a driver, a team, a tyre, a session best.

## Keep separate things separate

- Weather belongs to a lap. It sits in that lap's own panel, never in a row of comparison figures.
- A page about two drivers shows only those two. All pairs of teammates have their own page.
- Every driver on one scale after another (`traitScales` in `next/trait-scale.js`): a dot in the team's colour, a diamond for a team's second driver, and his three letters stacked above (on a phone above and below), on a line that always runs straight up or down. A few words under the name say what it measures (`ABOUT` in `next/pages/style.js`), five at most. Pressing one keeps him lit on every line. The top line says what the scale is: a score from 1 to 99 with the average driver at 50.
- Every point on a scatter chart is always drawn, on top. Its name sits beside it and never covers a point.

## Whole pixels

Text in a small box looks off centre when the box lands between two pixels. So:

- Every line height, row, box and drawing has a whole number of pixels. Table rows are always even (`table()` rounds up).
- Number pills are 18px high. Never set a text line height as a plain factor on something above a table or chart.
- A chart or map gets its height in pixels, never `height: auto` from a width.
- Check at 100% and at 90% or 125% browser zoom: the digits may be off by at most half a pixel at 100%, one screen pixel otherwise.

A score runs from 1 to 99 with 50 as the average, and its name says what more of it means ("Late braking", not "Braking point"). Green and red are only for better and worse, so a driver's
style never has them.
