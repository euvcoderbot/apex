// One lap out of a driver's session. A session's laps are one file of about 300 KB, and a page that compares two laps reads two of them; the Worker
// cuts the lap asked for (lib/data-store.mjs): ?lap=14, or ?time=94.035 where only its time is known. Where nothing cuts, the whole file answers the same.
/** The lap of this time: its last reading is within two hundredths of it. [number, lap], or undefined. */
export const lapAt = (pack, time) => Object.entries(pack?.laps || {}).find(([, l]) => Math.abs((l.samples?.at(-1)?.ElapsedSeconds ?? 0) - time) < .02);
/** What a request asks for, as part of a file name: '14' or 't94.035'. Null when it asks for the whole file. */
export function lapAsked(search) {
  const q = new URLSearchParams(search), lap = q.get('lap'), time = q.get('time'); return /^\d{1,3}$/.test(lap || '') ? lap : /^\d{2,3}(\.\d{1,3})?$/.test(time || '') ? 't' + time : null;
}
export function cutLap(pack, asked) { const {laps = {}, local_export: _, ...head} = pack, found = asked[0] === 't' ? lapAt(pack, Number(asked.slice(1))) : laps[asked] && [asked, laps[asked]]; return {...head, laps: found ? {[found[0]]: found[1]} : {}}; }
