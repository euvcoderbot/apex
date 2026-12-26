// One season's part of a published index, with only what the pages read. The whole list of captures is 7 MB and grows with every session;
// a season's part is about a hundredth of it. The Worker cuts it (lib/data-store.mjs); where nothing does, the whole index answers the same.
export const SLICED = ['local-captures', 'prerendered', 'local-telemetry', 'telemetry'];
const READ = /^\/api\/(events|session|performance|performance\/pits|performance\/sprint)\?/, REVISIONS = ['sourceRevision', 'backendRevision', 'measurementRevision'];
// The corner and straight speeds are asked for by long keys of their own; only the pages that show them need that part.
const SPEEDS = /^\/api\/performance\/trace-batch\?/;
const ofYear = (key, year, part) => (key[0] === '/' ? (part === 'speeds' ? SPEEDS : READ).test(key) && new URLSearchParams(key.slice(key.indexOf('?') + 1)).get('year') === year : key.startsWith(year + ':'));
/** An entry without its history, and without revisions the index states for all. */
const lean = (entry, index) => { if (typeof entry === 'string') return entry; const out = {file: entry.file}; for (const k of REVISIONS) if (entry[k] && entry[k] !== index[k]) out[k] = entry[k]; return out; };
export const PARTS = ['', 'speeds'];
/** With gp, of the lists named year:event:session:driver only that event's: a season of lap telemetry is 55 KB of names, a weekend 3. */
export function sliceIndex(index, year, part = '', gp = '') {
  const {entries = {}, entrySourceRevisions, ...head} = index, own = {}, revisions = {};
  for (const [key, entry] of Object.entries(entries)) if (ofYear(key, year, part) && (!gp || key.startsWith(`${year}:${gp}:`))) { own[key] = lean(entry, index); const r = entrySourceRevisions?.[key]; if (r && r !== index.sourceRevision) revisions[key] = r; }
  // Lap telemetry is named year:event:session:driver; which years have any is told with every part, so nothing else is asked about the others.
  const years = [...new Set(Object.keys(entries).filter(key => /^20\d\d:/.test(key)).map(key => Number(key.slice(0, 4))))];
  // Of the rest, only the plain values: the build's own notes on each file stay behind.
  return {...Object.fromEntries(Object.entries(head).filter(([, v]) => v === null || typeof v !== 'object')), ...(years.length ? {years} : {}), entries: own, ...(Object.keys(revisions).length ? {entrySourceRevisions: revisions} : {})};
}
