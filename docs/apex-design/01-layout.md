# Layout and navigation

## Where things live

| Section | Pages | The question it answers |
| --- | --- | --- |
| Home | one page | What just happened, what is next |
| Telemetry | one page | Where was one lap faster than another |
| Laps | one page | Who did what, lap by lap |
| Live | one page | What is happening now |
| Cars | Overview, Pace, Corners and straights, Tyres and stops, Starts, Upgrades, Reliability | Which car is good at what |
| Season | Standings, Results, Race weekend, By season | Who is winning; what one weekend was like |
| Drivers | Profile, Head to head, Driving style, All drivers | How one driver compares |
| Tracks | All circuits; a circuit opens from its card | What a circuit is like |

## Adding something new

1. Name the question it answers. Put it on the page that already answers that question.
2. If no page does, add a page to a section. A new top-level section needs a very good reason.
3. A page holds one main table or chart and up to about six supporting cards. When it passes that, split it.
4. Each table, chart and figure has one home. Other pages link to it and never repeat it. Cars, Overview is the one summary: a column a page.
   - One race: Race weekend. The season's races: Results. Points through the season: Standings. Stints: Laps. Quick laps of everyone: Telemetry before laps are chosen.
   - A driver's season: Profile. His career: the same page under Career. Two drivers, or one against all: Head to head. Every driver in every season: By season.

## The page

- 12 px around the page and between cards. Cards align to the top and share a row height.
- The main table or chart comes first and full width. Supporting cards follow.
- Header: title on the left with its filters, actions on the right, appearance button last. On a phone it is two lines at most: the title, and one line with everything else that slides sideways, the drop-down of the page's subject first.
- The sidebar holds only the pages. The race and the season are changed in the title: a page about one race has its name as a button, with arrows to its neighbours and a panel of every season and race; any other page has the season beside its title. The race goes along from page to page.
- A table slightly too wide for its card shrinks to fit, down to 84%. Past that it scrolls sideways.
- Tables that rank things sort by any heading.
- Headings in the Cars overview open the page behind them.

## Sizes

- **2000 and wider:** the page fills the window; there is no maximum width. On Telemetry the maps sit beside the traces.
- **1440 to 1999:** sidebar 204 px, full layout.
- **1100 to 1439:** sidebar becomes a 64 px icon rail with names on hover. Side cards drop below the main one.
- **768 to 1099:** two columns of cards. Wide tables scroll sideways with the first column fixed.
- **Under 768:** one column. A bottom bar holds Home, Telemetry, Live, Cars and More. Rows are 34 px, touch targets 44 px. The chart readout moves above the chart so a finger does not cover it.

## The trace tool

`next/traces.js` draws every comparison of laps along a distance, on Telemetry and Live. Do not draw another one.

- Shown by default: speed, gap, throttle, brake, gear, corner numbers, speed annotations and sector lines. The full-lap strip appears under the chart only when it is zoomed.
- Each channel is its own panel with a clear space between panels. Its name and unit stand beside its axis, never between two panels. Throttle, gear and RPM have the same height.
- A press moves nothing but what it changes. A switch stays under the pointer (`choose` in `next/app.js` holds it), tables keep their place sideways, and a control that comes and goes stands on the far side of the ones that stay: before them where the group ends at the right, after them on a phone. `press` redraws a part, never the page.
- An axis is named along itself: the vertical one upright at its left, the horizontal one centred underneath. Never above the chart or at its right end. A chart of places marks the last place too, with half a place of room beyond it (`placeScale`).
- Display holds the views, the channels, and every option as a switch, grouped into Labels, Colour and Layout, with a reset at the end. Screenshot saves or copies three pictures (`next/lap-picture.js`): flag, round, full lap cards as on the page, charts, photo credits. The lap cards and the picture read the same facts (`lapFacts`), so change both there.
- Words on a chart have a halo in the panel's colour, and speed labels keep clear of the sector lines.
- A new option goes there, and the choice is remembered. The estimated alignment is not remembered.
- Every corner carries its speed: the slowest, as in the corner table, or the speed at the corner where nobody slows. Peaks are marked too. All laps in one corner use the same measure. A label never sits on a line; one moved away is joined by a hairline.
- Fill the gap uses the colour of whichever lap is ahead at that point, as the track map does. Red and green are only for the figures.
- Corner numbers on a map sit in clear space beside the track, never on it.
- Zoom is one control: minus, the stretch shown (press it for the whole lap), plus. Dragging across the chart, pressing a corner number or a heading in the corner table also zooms.
- Sector boxes are purple, green or yellow, never neutral, unless there is no time.
- The chart takes the full width of the page below 2000 px. Maps go below it, or beside it from 2000 px. Display changes that either way.
- The gap panel draws the reference lap as a line at zero, in its own colour. Each lap's gap at the right edge of the view stands beside the panel, never on a line; a narrow chart leaves it to the lap cards.
- A dashed line marks a stretch where the car sent no data, and a gap in a pedal's row or the gears means the same. A missing reading says –, never Off or 0.
- Every reading is drawn at its own place, joined by straight lines, at any zoom; no grid. Zoomed in, each shows as a point. Where the brake comes on, the speed runs on a curve between its two readings. A pedal is solid where it was read, and faint up to the readings either side, where it began and ended.
- A speed no car can have had is left out (`impossible` in `next/engine/align.js`).
- Laps are laid on each other by position. Two other ways were tried at corners on 23 circuits in December 2026: speed with the sector times was worse, the two together .1 to .2 m better, too little to change for.

## The compared laps

Each lap is one row when its panel is 1040 px or wider: driver, sectors, weather, lap time. Narrower, it is three short rows. The panel stays low so the traces start as high on the page as possible.

## Choosing laps

- Telemetry opens with nothing chosen: `next/lap-chooser.js` is the page until laps are picked. Never choose laps for the reader. The reader's own last choice comes back during the same visit, never on a later one.
- The chooser shows every run and lap with what the lap was (out, push, in, deleted), its run, time and tyre.
- Every lap in the bar has its own remove button.
- The Quicker map gives every stretch to the quickest lap. Grey for level stretches is an option in Display.
- Lap times run upwards: the slowest is at the top. Outside a race the chart goes by attempt, not lap number.

## Home, Teammates and a circuit

- Home is the last race, the champion or leader, every round's winner, the next race and the season's leaders. No standings and no points chart.
- Head to head opens on every pair of teammates, one card per pair that shared at least half the season, the driver ahead in the championship on the left. Shorter pairings are a table. One driver chosen is set against everyone; the second drop-down says Compare with and is empty until someone is added. The same holds on Driving style and By season.
- A driver stands in his team's colour (`stand` in `next/core.js`) on a podium, at the head of his page and in a comparison: the words on one side, the portrait on the other, never one over the other. The portraits are 256 px wide and are never drawn larger.
- A circuit is shown, not listed. One map, switched between speed and pedals; beside it the fastest lap as bars (sectors, pedals, full throttle, zones), and pointing at one lights it on the map. Under them every figure that can be compared is a dot on a line among the season's other circuits (`among`), never a rank in words. What is only a fact is one short row. Then the lap by distance; reading it moves the dot on the map.
- `leaders()` in `next/core.js` draws every short ranking.
- Pairs of teammates stand three abreast from 1380 px and four from 1800 px.
- Under them, Sessions and Most here share a row; with a forecast, Sessions and Forecast do and Most here takes the next.
- Home's winners slide on a phone, opened at the latest.

## Little to show

- Two tables of a few rows share a row (Telemetry: Corner by corner beside Pedals over the lap).
- By season shows one figure for everyone, back to the first season of the longest-serving driver. The figures stand as visible choices in three groups, never a drop-down; a cell is in the full colour of that season's team, one colour for a team over all its years (`teamAlways`), and a title has a gold border with a soft shadow from it into the pill: the one border a cell may have.
- Results has the races run, and those to come with their times in a card of its own while there are any. There is no separate calendar.
- The corner being read is one quiet column in the corner table, never an outlined cell. Brake and DRS stretches have square ends: where one begins is read against the other.
- By season draws place and points round by round when there are fewer than four seasons. Two points make no line.
- Off the line opens on the time behind the quickest car, small at the top. Speeds are one press away.
- A figure over a career is chosen on Profile and Head to head as on By season: every one in sight, in the same three groups.
- Head to head: the season's figures in two columns, and the chart of the rounds across the page below them.

## Before there is anything

- A first visit on a slow line shows the page's name and two empty cards after 0.2 s. Later visits keep the page being left.
- Not published, no connection and a fault are three different messages, and the last two offer Try again.

## Laps

A race shows every racing lap as a dot in its tyre's colour, one column per driver, quickest median first: the middle half shaded, the median a diamond joined from driver
to driver, its time or gap under the name. Qualifying has no such chart. Stints, Position, Gap and Lap times share one card beside Best sectors.

- A view is shaded by its own measure: the trap by speed, never by the lap's time.
- A phone shows one part at a time (Laps, Tyres, Stints, Sectors, Undercuts), and only that part is drawn. In Choose laps the drivers are one list, and a driver's laps open under his name.

## Live

- Between weekends the last race can be watched again, lap by lap, from the published laps: the order with its gaps and tyres beside the positions so far. Nothing of what is still to come is shown.
- Nothing to connect. The service on this PC starts by itself on session days and records every session; the page finds it. The only thing ever asked is the F1 TV sign-in.
- A session that is on opens by itself. A replay never stops its recording: "Watch live" returns to it with every lap.
- Track status, lap, closest battle, pit loss and weather are one 40 px line. From 1700 px timing with race control under it and telemetry share the first screen, and the three maps stand side by side under them.
- The session list is the calendar: every session of the season, those that cannot be played shown but not pressable. A replay that fails says why above the list.
- A replay opens at the session's start. "Go to" holds the start, the laps and the flags.

## Many figures at once

- More than eight figures of one driver stand among everyone's, on lines side by side under faint heading lines (`kinds`). Never a wrapping row of label over number.
- Who someone resembles is a table of scores, his own on top, shaded where they are alike. Never words to be compared by eye.

## Drop-downs

- One kind everywhere (`picker` in `next/core.js`, drawn by `next/menu.js`): the choice with its number, flag or colour, closed and open. Over twelve choices it can be searched. Never the browser's own list.
- Thirteen to 36 choices with a mark stand in two columns, so all are seen at once; one column on a phone.
- A choice of no one is the first line, None, shown only once someone is chosen, and the closed drop-down then says what it is for.
