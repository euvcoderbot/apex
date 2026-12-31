# Motion

Motion explains a change. If it does not help someone follow what changed, leave it out.

## Durations and curves

| Name | Time | Use |
| --- | --- | --- |
| instant | 0 ms | Every number, the chart cursor, live values |
| quick | 100 ms | Press, and anything leaving |
| fast | 150 ms | Hover, menus, readouts, page change |
| base | 250 ms | Selection sliding, panels, rows changing place, theme |
| slow | 400 ms | Sorting, changing a lap, bars on first view |
| settle | 600 ms | The fade after a best lap, and nothing else |

| Curve | Value | Use |
| --- | --- | --- |
| enter | `cubic-bezier(.2, 0, 0, 1)` | Arriving, moving |
| exit | `cubic-bezier(.4, 0, 1, 1)` | Leaving |
| linear | `linear` | Cars on the map, colour fades |

## Rules

1. **Numbers never animate.** No counting up, no fading, no rolling digits. F1 removed exactly this from its own live timing after people called it visual overload.
2. **Only two things call for attention on Live:** a row changing place, and a session or personal best.
3. **Things keep their identity.** A row, trace or point moves to its new place. It is never swapped for another one that looks the same.
4. **Move one or two properties:** `transform` and `opacity`. Never width, height or top.
5. **Nobody waits.** A second click takes over at once, from where things are.
6. **Leaving is quicker than arriving.**
7. **At most three highlights a second** across the page. If more arrive, show them without the fade.
8. **Nothing loops** except the line along the top while loading.

## Each change

| Change | What happens |
| --- | --- |
| Hover | Fill changes, 150 ms. No movement, no growing |
| Press | Scale to 0.97, 100 ms |
| Tab, filter or sidebar item | The selection slides, 250 ms |
| Page or round | Content fades in, 150 ms. Nothing moves |
| Menu, search, lap picker | Scale from 0.96 and fade, from the button that opened it, 150 ms. Out in 100 ms |
| Chart cursor | Follows the pointer exactly. Line, dots, readout and map point move together |
| Change a driver or lap | The trace moves to its new shape, 400 ms. The other lap stays. If the scale changes, change it first, then the trace |
| Zoom into a corner | Scale and traces move together, 400 ms |
| Sort a table | Rows travel to their new places, 400 ms, all together |
| Overtake | Two rows change places, 250 ms, the gaining car on top |
| Best lap or sector | Cell turns full purple or green, then settles to its tint, 600 ms, once |
| Cars on the map | Played back 1.6 s behind the feed by the time each place was measured, along the track, with no sudden change of speed. Never drawn as they arrive: F1 sends them in bursts |
| New race control message | Slides in at the top, 250 ms |
| Flag changes | Swatch and word change at once. No flashing |
| First view of a bar chart | Bars grow from zero together, 400 ms. Later updates just change length, 250 ms |
| Theme | Colours only, 250 ms |
| Opening a page or session | The page being left stays. After 200 ms a 3 px line runs along the top until the next is ready |

## Pointing, choosing and focus

- Everything that can be pressed answers the pointer and has the hand; nothing else does. A row that opens nothing still lights faintly, to keep the eye on the line.
- Four fills and no others: `hover` for what lies on the page or a card, `lift` for a control with its own fill, `selected` for what is chosen or being read, `ink` for the page, driver or lap in use. Pointed at is always fainter than chosen. All are grey in both themes: a colour under the pointer would read as data.
- Pointed at is a step you can see on the ground it lies on: at least 3 in lightness (L*, 0 to 100). A menu, the sidebar and a switch have their own values, because their ground is another one.
- Pressed goes one step further at once, with no fade: a wash of ink over whatever fill it has, on links, rows, menu items and buttons alike (one rule at the end of `next/app.css`). A control in full ink gets a wash of the card's colour.
- What opens a page or changes a session is shown as chosen as soon as it is let go (`going()` in `next/app.js`), before the page is there.
- `node scripts/check-feedback.mjs [address]` points at and presses one of every kind of control on every page and names those that answer too faintly.
- A cell, portrait or tile whose colour is data keeps it and gets a little lighter. A link in words is underlined.
- A driver or team pointed at in one card is lit in every other card of the page: his row and his line.
- Never an outline, a change of weight or size, or anything that moves its neighbours.
- A finger leaves nothing lit: hover styles are inside `@media (hover:hover)`.
- The focus ring is 2 px turquoise, 2 px outside the control, or inside it where the box around it scrolls and would cut it.

## Scrolling

- Scrollbars are thin. The page's always shows; a table's, menu's or list's shows only while it is pointed at or used, and its room is always kept.
- Where a table or a row of choices goes on to the right, its edge fades. The driver's name stays in place.
- A menu, list, panel or the search keeps the wheel to itself. The page behind an open dialog stands still.
- Back, Forward and a reload return to where the page was left. A new page starts at the top.

## Loading, old and missing data

- Under 200 ms: show nothing. After that: the line along the top. Never dots or a blank page.
- A page that needs many files is drawn from the first of them; the rest take their places without moving anything.
- Never show zeros while waiting.
- On a slowed phone the main content is there within about 1 s (Cars 1.3 s, which adds up the season first) and the page is never busy for more than 0.15 s in all: `node scripts/check-speed.mjs` against a preview. Charts below the window are drawn after the first screen (`plot`), and what a long page needs further down is fetched on the way there (`near`).
- Live shows its state in words and the time of the last update: Live, Paused, Reconnecting, Offline.
- When updates stop, values fade to 55% and the notice appears. When they return, jump to the present. Never replay what was missed.
- Live can always be paused.

## Reduced motion

With the system setting on, all of the above happen instantly. A best lap keeps its tint, a new position keeps its arrow. Nothing is lost.

## Reading a chart

Every chart made with `plot()` answers the same way.

- Pointing at it draws a dashed line through the lap, round or distance, and a dot at the exact place on every line there. A dot is always on its line.
- Only what is under the pointer lights up: a name tag, a line within 11 px, a point, a row or a column. Never the nearest guess.
- Pressing a tag, line, point, row or column keeps it lit, and more can be added. Pressing it again lets it go. An empty spot or Escape lets all go. Enter goes through them one by one.
- The rest step back but their tags stay readable.
- A chart with single marks (race laps by tyre) names the one under the pointer.
- Maps and charts of the same lap move together, whichever is read. Maps shown together are the same size.
