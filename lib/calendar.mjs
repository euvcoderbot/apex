// A season's race weekends as the builders need them, [{round, name, sessions: [name, …]}]: from the published calendar, or, before a new season's own is published,
// from its results or the plan that ships with the site (assets/data/preseason).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const read = file => { try { return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8')); } catch { return null; } };
export function calendar(year, published, ...folders) {
  const own = Array.isArray(published) ? published : published?.events; if (own?.length) return own.filter(e => !e.testing);
  for (const folder of folders) {
    const kept = read(path.join(folder, 'events', year + '.json')); if (Array.isArray(kept) && kept.length) return kept.filter(e => !e.testing);
    const at = read(path.join(folder, 'season/index.json'))?.entries?.[`/api/season?year=${year}`], s = (at && read(path.join(folder, 'season', at.file || at))) || read(path.join(folder, 'preseason', year + '.json'));
    if (s?.rounds?.length) return s.rounds.map(r => ({round: r.round, name: r.name, sessions: (r.sessions || []).map(x => x.name)}));
  }
  return [];
}
