// Which of two copies of a published index or calendar is newer, entry by entry. Used to bring this PC's data folder up to date
// (scripts/pull-data.mjs) and to refuse a publish that would put older data back (scripts/publish-data.mjs).
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const savedAt = entry => Date.parse(entry?.saved_at || '') || 0;
const made = document => Date.parse(document?.generated || '') || 0;

/** Keys the live index has that this folder lacks, or has only an older copy of. */
export function behind(live, local) {
  const own = local?.entries || {};
  return Object.entries(live?.entries || {}).filter(([key, entry]) => !own[key] || (!same(entry, own[key]) && (savedAt(entry) || savedAt(own[key])
    ? savedAt(entry) > savedAt(own[key]) : made(live) >= made(local)))).map(([key]) => key);
}
/** The live index with whatever this folder alone has, or has newer. */
export function mergeIndex(live, local) {
  if (!local?.entries) return live;
  const take = new Set(behind(live, local)), entries = {...live.entries}, revisions = {...local.entrySourceRevisions, ...live.entrySourceRevisions};
  for (const [key, entry] of Object.entries(local.entries)) if (!take.has(key)) { entries[key] = entry; if (local.entrySourceRevisions?.[key]) revisions[key] = local.entrySourceRevisions[key]; }
  return {...local, ...live, entries, ...(Object.keys(revisions).length ? {entrySourceRevisions: revisions} : {})};
}
/** A calendar or a year's track profiles: whether the live one holds more or was made later. */
export function yearBehind(live, local) {
  if (!live || same(live, local)) return false; if (!local) return true;
  if (made(live) || made(local)) return made(live) > made(local);
  return Array.isArray(live) && Array.isArray(local) && live.length > local.length;
}
