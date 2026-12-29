// How it works: what the figures mean, in words. The one page of text; the pages with the figures carry none. The methods, with what was tried and what came
// of it, are in docs/season-figures.md: a change there that alters what is said here changes this page too.
import {card} from '../core.js';

const HEAD = [
  ['Ratings', `<p>A lap time is mostly the car. The only fair comparison is between two drivers in the same car, so ratings rest on the gaps between teammates, every pairing since 2007 read together. If Norris beats Piastri by some amount, and Piastri has beaten others by some amount, all of them end up on one scale.</p>
    <p>Two things count beside the gaps: a driver’s first races, which cost him time, and how strong the teams were that hired him. The second matters most for a driver with few teammates. Later seasons also change what is known of earlier ones.</p>
    <p>50 is the average driver since 2018, in any season and over a career. 7 points are about a tenth of a percent of a lap, or .09 s on a 90 second lap.</p>
    <ul><li>One weekend counts for 1% at most, so a broken car does not decide a season.</li><li>A driver’s first two seasons are expected to be a little slower, and are read that way for his career.</li><li>Drivers whom strong teams keep choosing are rated a little higher than their gaps alone say.</li><li>A pairing counts after six race weekends.</li></ul>
    <p>The bar behind a mark shows how sure it is. Greyed numbers rest on too little to rank by.</p>
    <p>± is how far a season’s figure would typically move with other races in it: two times in three it stays inside. It is wide after a race or two and narrows from there. A gap smaller than its ± is grey.</p>`],
  ['Qualifying pace', `<p>Percent off the fastest. The track gets quicker from Q1 to Q3, so a driver knocked out in Q1 ran on a slower one. That improvement is measured from everyone who ran in both parts, and taken out.</p>
    <p>A team is its quicker car. The change through a season uses both cars.</p>`],
  ['Race pace', `<p>Percent off the quickest, from every representative lap of the race. Fuel, compound, tyre age, track and time spent behind another car are worked out from the race itself and taken out, so a car stuck in traffic is not marked down for it.</p>
    <p>Left out: the first two laps, laps in and out of the pits, and laps under a safety car, VSC or red flag. Two cars closer than the margin are level.</p>
    <p>Race time is the plain result instead: what a car lost a lap over the whole race, stops included.</p>`],
  ['Tyre degradation', `<p>Seconds a lap lost for every lap on the set, with fuel, track and traffic taken out. .05 means the 20th lap of a stint is about a second slower than the first would be.</p>`],
  ['Corners and straights', `<p>Time lost to the best car, from the telemetry of two qualifying laps a car. Corners are sorted by their slowest speed: under 120 km/h is slow, up to 200 medium, above that fast. Over a season it is a share of the lap, so long and short circuits count alike.</p>
    <p>Braking is the distance a car needs from the same speed, against the middle of the field. Minus stops shorter.</p>`],
  ['Comparing laps', `<p>Laps are lined up by their place on the track, corner by corner, and checked against the official sector times. The gap is where one car is ahead of the other at the same point.</p>
    <p>F1 publishes a car’s speed and pedals about four times a second. Between two readings the line is an estimate: about 10 m at speed. A difference of a few metres in a braking point is within that.</p>`],
  ['Where it comes from', `<p>Timing and telemetry: F1’s live timing feed, through <a href="https://openf1.org" target="_blank" rel="noopener">OpenF1</a>, <a href="https://github.com/theOehrly/Fast-F1" target="_blank" rel="noopener">FastF1</a> and <a href="https://github.com/TracingInsights" target="_blank" rel="noopener">TracingInsights</a>. Results: <a href="https://github.com/jolpica/jolpica-f1" target="_blank" rel="noopener">Jolpica</a>, and before 2018 <a href="https://github.com/f1db/f1db" target="_blank" rel="noopener">F1DB</a>. Upgrades and penalties: FIA documents. Flags: <a href="https://github.com/lipis/flag-icons" target="_blank" rel="noopener">flag-icons</a>. Photos are credited where they are shown.</p>
    <p>Sessions appear once they have been processed. Unofficial: not associated with Formula 1, the FIA or any team.</p>`],
];
/** Driving style in full: what it is made from, then every figure on its pages and how it is worked out (lib/driving-style.mjs). */
const DATA = [
  ['The laps', 'Each driver’s best qualifying and sprint qualifying laps since 2018: up to ten a session, within 3% of his quickest. Deleted laps are left out, which the timing names from 2019 on.'],
  ['The readings', 'Speed, throttle, brake, gear and position from F1’s live timing, about four times a second. The brake is only on or off. There is no steering and no brake pressure. Where the feed breaks off, nothing is counted.'],
  ['The corners', 'Every corner that costs 35 km/h or more. Each driver is set against the field in that same corner.'],
  ['Taking the car out', 'Only gaps between teammates count, all seasons read together. Most of the car drops out that way.'],
  ['The score', 'From 1 to 99. 50 is the average driver, and two in three drivers are within 17 points of it. It is not a percentile. High or low is a habit, not a grade: only pace is better when higher. A career score is good to about 12 points either way, one season to less. Grey means not sure.'],
];
const TRAITS = [
  ['Pace', [
    ['Qualifying', 'The gap to teammates in the parts of qualifying and sprint qualifying both ran, every pairing since 2007. The qualifying gaps under Drivers are made the same way.'],
    ['Race pace', 'The same in the race, with fuel, tyres, track and traffic taken out.'],
    ['Minimum speed', 'The lowest speed in each corner. Also split into slow (under 120 km/h), medium, and fast corners (over 200).'],
  ]],
  ['Braking', [
    ['Late braking', 'Where the first 20 km/h are lost before the corner. Later scores higher.'],
    ['Deceleration', 'How quickly the first half of the speed is lost, in corners that cost over 100 km/h. It is what the car does, not how hard he presses.'],
    ['Time on the brake', 'Share of the whole lap with the brake on. Light and heavy braking count the same, as the feed only says on or off.'],
    ['Late downshifts', 'Time from touching the brake to the first gear down.'],
  ]],
  ['Cornering', [
    ['Exit over entry speed', 'Average speed over 50 m after the slowest point, against 50 m before it.'],
    ['U/V-shaped corners', 'Metres driven within 10 km/h of the lowest speed. Many is a U, few is a V. It is the shape of his speed, not of his line.'],
    ['Coasting', 'Share of the whole lap on neither pedal: brake off and under 5% throttle.'],
  ]],
  ['Throttle', [
    ['Early throttle', 'Where the throttle first passes 10% and stays there for 25 m, from his slowest point. Often that is before it.'],
    ['Early full throttle', 'Where the throttle first reaches 95%.'],
    ['Part throttle', 'Share of the whole lap on 5 to 95% throttle.'],
    ['Throttle under braking', 'Time with the brake on and 2 to 30% throttle in the same reading. A light overlap: more than that is not counted.'],
  ]],
  ['Comparing drivers', [
    ['Similarity', 'The gap over all eleven traits, each counting the same, against the usual gap between two drivers: closer than that is alike, wider is unlike. In words, because it is too rough for a number.'],
    ['Technique and speed', 'The same with minimum speed as a twelfth trait. It goes with how quick a driver is, so on its own technique leaves it out.'],
    ['Into and out of corners', 'The same score, from only the traits on the way in or on the way out.'],
    ['Favours', 'Whose side of the trait goes with a quicker qualifying lap. Shown only where chance alone would do it less than one time in twenty.'],
    ['Lap time by trait', 'Seconds a 90 s lap that go with 17 points more of a trait, between teammates. They come together; one need not cause the other.'],
    ['Distinct', 'How far a driver is from average over every trait. About 1 is usual.'],
    ['Before 2026', 'The same scores without the 2026 season and its new cars.'],
  ]],
];
const terms = list => `<dl>${list.map(([name, text]) => `<div><dt>${name}</dt><dd>${text}</dd></div>`).join('')}</dl>`;
export const render = () => ({title: 'How it works', heading: 'How it works', noYear: true, noCredits: true, html: `<div class="grid how">${HEAD.map(([title, text]) => card(title, text, {cls: 's6'})).join('')}</div>${card('Driving style', `<div class="how-style">${[['How it is made', DATA], ...TRAITS].map(([title, list]) => `<section><h3>${title}</h3>${terms(list)}</section>`).join('')}</div>`)}`});
