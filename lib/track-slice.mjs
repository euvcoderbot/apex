// A season's track profiles in the two forms the pages read. The list has every circuit's figures and its outline as a drawing needs it; one circuit has
// everything the season's file has, with its speeds and pedals point by point. The Worker cuts both (lib/data-store.mjs) for ?part=list and ?gp=<name>;
// where nothing cuts, the whole file answers and holds more than was asked.
/** The outline without the points a straight line passes within a thousandth of the circuit's size: the same drawing in a third of the numbers. */
export function thin(points) {
  const xy = points.map(p => [Math.round(p[0]), Math.round(p[1])]); if (xy.length < 4) return xy;
  const span = i => Math.max(...xy.map(p => p[i])) - Math.min(...xy.map(p => p[i])), near = Math.max(span(0), span(1)) / 1000, keep = new Set([0, xy.length - 1]), todo = [[0, xy.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(), [x, y] = xy[a], dx = xy[b][0] - x, dy = xy[b][1] - y, length = dx * dx + dy * dy; let far = near, at = -1;
    for (let i = a + 1; i < b; i++) { const t = length ? Math.max(0, Math.min(1, ((xy[i][0] - x) * dx + (xy[i][1] - y) * dy) / length)) : 0, off = Math.hypot(xy[i][0] - x - t * dx, xy[i][1] - y - t * dy); if (off > far) { far = off; at = i; } }
    if (at > 0) { keep.add(at); todo.push([a, at], [at, b]); }
  }
  return [...keep].sort((a, b) => a - b).map(i => xy[i]);
}
const LISTED = ['driver', 'lap_time', 'length', 'average_speed', 'top_speed', 'minimum_speed', 'full_throttle', 'braking', 'braking_zones', 'gear_changes', 'compounds', 'conditions', 'pit_loss', 'circuit', 'rotation'];
export const trackList = season => ({year: season.year, tracks: Object.fromEntries(Object.entries(season.tracks || {}).map(([name, t]) => {
  const {list: _, ...corners} = t.corners || {}; return [name, {...Object.fromEntries(LISTED.filter(k => k in t).map(k => [k, t[k]])), corners, map: t.map?.outline ? {outline: thin(t.map.outline)} : null}];
}))});
export function trackOne(season, name) {
  const t = Object.hasOwn(season.tracks || {}, name) ? season.tracks[name] : null; if (!t) return {year: season.year, tracks: {}};
  const {fia: _, ...map} = t.map || {}; return {year: season.year, tracks: {[name]: {...t, map}}};
}
