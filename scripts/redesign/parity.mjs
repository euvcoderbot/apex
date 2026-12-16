// Fills the ledger's last three columns from a before/after pair of inventories (scripts/redesign/inventory.mjs).
// An item found after the redesign on the same routes is "retained"; on other routes, "moved" (the routes named).
// Items the redesign renamed, moved into another control or consolidated are listed with their reason in
// docs/redesign/decisions.json ({"match": exact key or /regex/, "status", "location", "why"}); whatever is left is
// "UNACCOUNTED" and makes the script exit non-zero, so completion means zero unaccounted items.
//   node scripts/redesign/parity.mjs <before.json> <after.json> [docs/redesign/ledger.md] [docs/redesign/decisions.json]
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
const [beforeFile, afterFile, ledgerFile = 'docs/redesign/ledger.md', decisionsFile = 'docs/redesign/decisions.json'] = process.argv.slice(2);
const before = JSON.parse(readFileSync(beforeFile, 'utf8')), after = JSON.parse(readFileSync(afterFile, 'utf8'));
const key = item => `${item.kind}|${item.label}${item.columns ? '|' + item.columns.join(',') : ''}`;
const route = state => state.startsWith('session') ? 'Session analysis' : state.startsWith('cars') ? 'Car performance'
  : state === 'season-home' ? 'Home' : state.startsWith('live') ? 'Live' : state === 'season-tracks' ? 'Tracks'
  : state.startsWith('season-schedule') ? 'Calendar' : 'Season';
const index = inventory => {
  const map = new Map();
  for (const [state, page] of Object.entries(inventory)) for (const item of page.items || []) {
    const k = key(item);
    if (!map.has(k)) map.set(k, {routes: new Set(), shown: false});
    map.get(k).routes.add(route(state)); map.get(k).shown ||= item.shown;
  }
  return map;
};
const was = index(before), now = index(after);
const decisions = existsSync(decisionsFile) ? JSON.parse(readFileSync(decisionsFile, 'utf8')) : [];
const rule = k => decisions.find(d => d.match.startsWith('/') ? new RegExp(d.match.slice(1, d.match.lastIndexOf('/')), d.match.slice(d.match.lastIndexOf('/') + 1)).test(k) : d.match === k);
const esc = t => String(t).replace(/\|/g, '\\|');
const counts = {};
const unaccounted = [], foldedNow = [];
const lines = readFileSync(ledgerFile, 'utf8').split('\n').map(line => {
  if (!line.startsWith('| `')) return line;
  const k = line.slice(3, line.indexOf('` |')).replace(/\\\|/g, '|');
  const head = line.split(' | ').slice(0, 3).join(' | ');
  const then = was.get(k), found = now.get(k), decided = rule(k);
  let cells;
  if (decided) cells = [decided.location, decided.status, `decision: ${decided.why}`];
  else if (found) {
    const same = then && [...then.routes].every(r => found.routes.has(r));
    // Shown before on its page, only folded after (a pane, a sheet or a menu now holds it): say so, for review.
    const folded = then?.shown && !found.shown;
    if (folded) foldedNow.push(k);
    cells = [[...found.routes].sort().join(', '), same ? 'retained' : 'moved', folded ? 'parity · now behind a view, sheet or menu' : 'parity'];
  } else { cells = ['—', 'UNACCOUNTED', '—']; unaccounted.push(k); }
  counts[cells[1]] = (counts[cells[1]] || 0) + 1;
  return `${head} | ${esc(cells[0])} | ${cells[1]} | ${esc(cells[2])} |`;
});
writeFileSync(ledgerFile, lines.join('\n'));
console.log(JSON.stringify(counts));
if (foldedNow.length) console.log(`shown before, folded after (${foldedNow.length}):\n  ` + foldedNow.join('\n  '));
if (unaccounted.length) { console.log('unaccounted:\n  ' + unaccounted.join('\n  ')); process.exitCode = 1; }
