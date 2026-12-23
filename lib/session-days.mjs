// The days with a session. The timing service starts by itself on those only (scripts/launch-local.mjs --session-day, which
// Windows runs at sign-in and every quarter of an hour) and closes again when the day is over and no page uses it.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

const HOUR = 3600000, SITE = 'https://f1apexdata.eufrandota14.chatgpt.site/apex/assets/data/events/', JOLPICA = 'https://api.jolpi.ca/ergast/f1/';
const LENGTH = {Race: 3, Sprint: 1.5};
const NAMES = {FirstPractice: 'Practice 1', SecondPractice: 'Practice 2', ThirdPractice: 'Practice 3', SprintQualifying: 'Sprint Qualifying', Sprint: 'Sprint', Qualifying: 'Qualifying'};
const session = (event, name, start, end) => { const from = Date.parse(start); return Number.isFinite(from) ? {event, name, start: from, end: Math.max(Date.parse(end) || 0, from + (LENGTH[name] || 1.5) * HOUR)} : null; };

/** Sessions from the site's own calendar file. */
export const fromSite = events => events.flatMap(e => Object.entries(e.session_dates || {}).map(([name, start]) => session(e.name, name, start, e.session_end_dates?.[name]))).filter(Boolean);
/** Sessions from the Jolpica calendar, which has a new season first. */
export const fromJolpica = data => (data?.MRData?.RaceTable?.Races || []).flatMap(r => [...Object.entries(NAMES).map(([key, name]) => r[key]?.time && session(r.raceName, name, `${r[key].date}T${r[key].time}`)), r.time && session(r.raceName, 'Race', `${r.date}T${r.time}`)]).filter(Boolean);

/** Every known session of the years around now. Both calendars count, so a round moved in one of them is not missed; each is kept on disk for when there is no connection. */
export async function sessions(root, {now = Date.now(), fetcher = fetch} = {}) {
  const year = new Date(now).getFullYear(), years = new Date(now).getMonth() === 11 ? [year, year + 1] : [year], folder = path.join(root, '.apex-cache/calendar'), found = [];
  for (const y of years) for (const [name, url, read] of [['site', `${SITE}${y}.json`, fromSite], ['jolpica', `${JOLPICA}${y}.json?limit=100`, fromJolpica]]) {
    const file = path.join(folder, `${name}-${y}.json`);
    try {
      const r = await fetcher(url, {signal: AbortSignal.timeout(10000)}), list = r.ok ? read(await r.json()) : []; if (!list.length) throw new Error('no sessions');
      found.push(...list); await mkdir(folder, {recursive: true}); await writeFile(file, JSON.stringify(list));
    } catch { found.push(...await readFile(file, 'utf8').then(JSON.parse).catch(() => name === 'site' ? readFile(path.join(root, `assets/data/events/${y}.json`), 'utf8').then(text => fromSite(JSON.parse(text))).catch(() => []) : [])); }
  }
  return found;
}
/** The session that makes this a session day, or null: one that starts or ends today on this PC's clock, starts within three hours, or ended within two. */
export function sessionToday(list, now = Date.now()) {
  const today = new Date(now).toDateString(), on = at => new Date(at).toDateString() === today;
  return list.filter(s => on(s.start) || on(s.end) || (s.start - now < 3 * HOUR && now - s.end < 2 * HOUR)).sort((a, b) => a.start - b.start)[0] || null;
}
/** Whether the service should close: no page has used it for half an hour, and there is no session today. */
export function closer({idle = HOUR / 2, now = Date.now} = {}) {
  let last = now(); return {used() { last = now(); }, due: list => now() - last >= idle && !sessionToday(list, now())};
}
