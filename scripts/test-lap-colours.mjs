// Compared laps keep their team's colour, and no two of them can be mistaken for each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import {lapColours, onCard, apart} from '../next/lap-colours.js';
import {TEAM_HEX, TEAM_HEX_BY_YEAR} from '../next/team-colours.js';

const seasons = [TEAM_HEX, ...Object.values(TEAM_HEX_BY_YEAR)];
test('the first car keeps its team colour, and every pair of teams stays apart', () => {
  for (const theme of ['dark', 'light']) for (const teams of seasons) for (const a of Object.values(teams)) for (const b of Object.values(teams)) {
    const [x, y] = lapColours([a, b], theme); assert.equal(x, onCard(a, theme)); assert.ok(apart(x, y) >= .105, `${theme} ${a} ${b}: ${x} ${y}`);
    if (a === b) assert.notEqual(y, onCard(b, theme));
  }
});
test('two teams with different colours both keep them', () => {
  for (const theme of ['dark', 'light']) assert.deepEqual(lapColours([TEAM_HEX.mercedes, TEAM_HEX.ferrari, TEAM_HEX.mclaren], theme), [TEAM_HEX.mercedes, TEAM_HEX.ferrari, TEAM_HEX.mclaren].map(c => onCard(c, theme)));
});
test('six laps, three teams of two: all different', () => {
  for (const theme of ['dark', 'light']) { const list = lapColours(['mercedes', 'mercedes', 'red_bull', 'red_bull', 'ferrari', 'ferrari'].map(t => TEAM_HEX[t]), theme); for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) assert.ok(apart(a, b) >= .105, `${theme} ${list}`); }
});
test('every 2026 team is drawn in the exact formula1.com colour on black, and all but the near-white ones on white', () => {
  for (const [team, hex] of Object.entries(TEAM_HEX)) { assert.equal(onCard(hex, 'dark'), hex, team); if (!['mercedes', 'haas', 'sauber'].includes(team)) assert.equal(onCard(hex, 'light'), hex, team); }
});
