// One code per point on the sampled outline. Unknown readings and long gaps
// are uncoloured. The brake feed can report a flag over 100 under throttle.
import '../track-pedals.js';
const {pedalCode} = globalThis.ApexPedals;

export function trackPedals(samples, outline) {
  let lastDistance = -Infinity;
  const indices = [];
  for (const [i, point] of samples.entries()) {
    if (Number.isFinite(point.X) && Number.isFinite(point.Y) && point.Distance - lastDistance >= 6) {
      indices.push(i);
      lastDistance = point.Distance;
    }
  }
  if (outline.length !== indices.length || indices.some((i, k) =>
    Math.round(samples[i].X) !== outline[k][0] || Math.round(samples[i].Y) !== outline[k][1])) return null;
  const codes = indices.map(i => pedalCode(samples, i)).join('');
  return /[fbpc]/.test(codes) ? codes : null;
}
