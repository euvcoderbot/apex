// How it works: what the figures mean, in words. The one page of text; the pages with the figures carry none. The methods, with what was tried and what came
// of it, are in docs/season-figures.md: a change there that alters what is said here changes this page too.
import {card} from '../core.js';

const HEAD = [
  ['Ratings', `<p>A lap time is mostly the car. The only fair comparison is between two drivers in the same car, so ratings use nothing but the gaps between teammates, every pairing since 2007 read together. If Norris beats Piastri by some amount, and Piastri has beaten others by some amount, all of them end up on one scale.</p>
    <p>50 is the average driver since 2018, in any season and over a career. 7 points are about a tenth of a percent of a lap, or .09 s on a 90 second lap.</p>
    <ul><li>One weekend counts for 1% at most, so a broken car does not decide a season.</li><li>A driver’s first two seasons are expected to be a little slower, and are read that way for his career.</li><li>Drivers whom strong teams keep choosing are rated a little higher than their gaps alone say.</li><li>A pairing counts after six race weekends.</li></ul>
    <p>The bar behind a mark shows how sure it is. Greyed numbers rest on too little to rank by.</p>`],
  ['Qualifying pace', `<p>Percent off the fastest. The track gets quicker from Q1 to Q3, so a driver knocked out in Q1 ran on a slower one. That improvement is measured from everyone who ran in both parts, and taken out.</p>
    <p>A team is its quicker car. The change through a season uses both cars.</p>`],
  ['Race pace', `<p>Percent off the quickest, from every representative lap of the race. Fuel, compound, tyre age, track and time spent behind another car are worked out from the race itself and taken out, so a car stuck in traffic is not marked down for it.</p>
    <p>Left out: the first two laps, laps in and out of the pits, and laps under a safety car, VSC or red flag. Two cars closer than the margin are level.</p>
    <p>Race time is the plain result instead: what a car lost a lap over the whole race, stops included.</p>`],
  ['Tyre degradation', `<p>Seconds a lap lost for every lap on the set, with fuel, track and traffic taken out. .05 means the 20th lap of a stint is about a second slower than the first would be.</p>`],
  ['Corners and straights', `<p>Time lost to the best car, from the telemetry of two qualifying laps a car. Corners are sorted by their slowest speed: under 120 km/h is slow, up to 200 medium, above that fast. Over a season it is a share of the lap, so long and short circuits count alike.</p>
    <p>Braking is the distance a car needs from the same speed, against the middle of the field. Minus stops shorter.</p>`],
  ['Driving style', `<p>How a driver takes a corner, from his best qualifying laps of each weekend, against his teammate in the same car. 50 is the season’s average. A high or low number is a habit, not a grade: only the ratings are better when higher.</p>
    <p>Similarity is how close two drivers stand over all thirteen traits and minimum speed, from 0 to 100: 100 is identical, 50 is usual between two drivers. The same driver scores about 71 against himself in other seasons. What moves the most time through a corner counts most: minimum speed, entry against exit speed, the braking point and early full throttle.</p>
    <p>Lap time by trait shows which habits come with a quicker lap, from teammates in the same car. They come together; one need not cause the other.</p>`],
  ['Comparing laps', `<p>Laps are lined up by their place on the track, corner by corner, and checked against the official sector times. The gap is where one car is ahead of the other at the same point.</p>
    <p>F1 publishes a car’s speed and pedals about four times a second. Between two readings the line is an estimate: about 10 m at speed. A difference of a few metres in a braking point is within that.</p>`],
  ['Where it comes from', `<p>Timing and telemetry: F1’s live timing feed, through <a href="https://openf1.org" target="_blank" rel="noopener">OpenF1</a>, <a href="https://github.com/theOehrly/Fast-F1" target="_blank" rel="noopener">FastF1</a> and <a href="https://github.com/TracingInsights" target="_blank" rel="noopener">TracingInsights</a>. Results: <a href="https://github.com/jolpica/jolpica-f1" target="_blank" rel="noopener">Jolpica</a>, and before 2018 <a href="https://github.com/f1db/f1db" target="_blank" rel="noopener">F1DB</a>. Upgrades and penalties: FIA documents. Flags: <a href="https://github.com/lipis/flag-icons" target="_blank" rel="noopener">flag-icons</a>. Photos are credited where they are shown.</p>
    <p>Sessions appear once they have been processed. Unofficial: not associated with Formula 1, the FIA or any team.</p>`],
];
export const render = () => ({title: 'How it works', heading: 'How it works', noYear: true, noCredits: true, html: `<div class="grid how">${HEAD.map(([title, text]) => card(title, text, {cls: 's6'})).join('')}</div>`});
