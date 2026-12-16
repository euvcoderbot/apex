// Builds docs/redesign/ledger.md from an inventory: one line per distinct item, grouped by route, with a status column the
// migration fills in (retained / moved / consolidated → surviving location). Items present on nearly every route form the
// shell section. Existing status lines in the ledger are kept when it is regenerated.
//   node scripts/redesign/ledger.mjs <inventory.json> [docs/redesign/ledger.md]
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
const [input, out = 'docs/redesign/ledger.md'] = process.argv.slice(2);
const inv = JSON.parse(readFileSync(input, 'utf8'));
const route = state => state.startsWith('session') ? 'Session analysis' : state.startsWith('cars') ? 'Car performance'
  : state === 'season-home' ? 'Home' : state.startsWith('live') ? 'Live' : state === 'season-tracks' ? 'Tracks'
  : state.startsWith('season-schedule') ? 'Calendar' : 'Season · ' + state.replace('season-', '');
const key = item => `${item.kind}|${item.label}${item.columns ? '|' + item.columns.join(',') : ''}`;
const states = Object.keys(inv).filter(s => inv[s].items);
const seen = new Map();
for (const state of states) for (const item of inv[state].items) {
  const k = key(item);
  if (!seen.has(k)) seen.set(k, {item, states: new Set(), shown: false});
  const entry = seen.get(k); entry.states.add(state); entry.shown ||= item.shown;
}
const old = existsSync(out) ? Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(l => l.startsWith('| ') && l.includes('`')).map(l => {
  const cells = l.split(' | '); return [cells[1]?.replace(/`/g, '').trim(), cells.slice(-3).join(' | ')];
})) : {};
const groups = new Map();
for (const [k, entry] of seen) {
  const where = entry.states.size >= states.length * .8 ? 'Shell (every route)' : [...new Set([...entry.states].map(route))].sort().join(', ');
  if (!groups.has(where)) groups.set(where, []);
  groups.get(where).push([k, entry]);
}
const esc = t => String(t).replace(/\|/g, '\\|');
let md = `# Hybrid redesign: migration ledger\n\nGenerated from \`${input.split('/').pop()}\` (${states.length} page states, ${seen.size} distinct items) by\n\`scripts/redesign/ledger.mjs\`; the last three columns are the migration record and survive regeneration.\n\nStatus: **retained** (same place), **moved** (new place given), **consolidated** (surviving location and why), **pending**.\nVerification names the check: \`parity\` (scripts/redesign/parity.mjs finds it after), a test, or a screenshot.\n\n`;
for (const [where, rows] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
  md += `## ${where}\n\n| Item | Kind | Detail | New location | Status | Verification |\n|---|---|---|---|---|---|\n`;
  for (const [k, {item, states: s, shown}] of rows.sort((a, b) => a[0].localeCompare(b[0]))) {
    const detail = [item.columns?.length ? `columns: ${item.columns.join(' · ')}` : '', item.rows != null ? `${item.rows} rows` : '', item.options ? `${item.options} options` : '', shown ? '' : 'folded/hidden', where.startsWith('Shell') ? '' : `states: ${[...s].join(', ')}`].filter(Boolean).join('; ');
    md += `| \`${esc(k)}\` | ${item.kind} | ${esc(detail)} | ${old[k] || 'pending | pending | —'} |\n`;
  }
  md += '\n';
}
mkdirSync(dirname(out), {recursive: true});
writeFileSync(out, md);
console.log(`${seen.size} items in ${groups.size} groups → ${out}`);
