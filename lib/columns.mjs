// A published answer in columns: a list of alike records says its field names once and then gives each field's values together. Nothing is left out or
// rounded: expand(pack(x)) equals x. Lists of laps and readings come to about half the download and a quarter of the text to read. The Worker packs a
// file the first time it is asked for with ?cols=1 (lib/data-store.mjs) and the page expands it (next/data.js); where nothing packs, the file itself answers.
// A change to the form raises COLS, which gives the packed files new addresses.
export const COLS = 1;
/** Stands for a field one record lacks, and marks a packed list. Neither occurs in published data. */
const NONE = '\u0001', MARK = '\u0002';
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export function pack(value) {
  if (Array.isArray(value)) {
    if (value.length < 3 || !value.every(plain)) return value.map(pack);
    const keys = [...new Set(value.flatMap(Object.keys))];
    return {[MARK]: value.length, ...Object.fromEntries(keys.map(k => { const column = value.map(v => (Object.hasOwn(v, k) ? v[k] : NONE)), first = column[0]; return [k, (first === null || typeof first !== 'object') && column.every(v => v === first) ? [first] : packColumn(column)]; }))};
  }
  return plain(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, pack(v)])) : value;
}
/** Records inside records (a lap's weather) become columns of their own, where every lap has one. */
const packColumn = column => (column.every(plain) ? pack(column) : column.map(pack));
export function expand(value) {
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) if (value[i] !== null && typeof value[i] === 'object') value[i] = expand(value[i]); return value; }
  if (!plain(value)) return value;
  const n = value[MARK]; if (n === undefined) { for (const k in value) if (value[k] !== null && typeof value[k] === 'object') value[k] = expand(value[k]); return value; }
  const out = Array.from({length: n}, () => ({}));
  for (const k in value) { if (k === MARK) continue; const column = expand(value[k]); if (column.length === 1) { for (let i = 0; i < n; i++) if (column[0] !== NONE) out[i][k] = column[0]; } else for (let i = 0; i < n; i++) if (column[i] !== NONE) out[i][k] = column[i]; }
  return out;
}
