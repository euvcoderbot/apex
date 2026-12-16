// Pedal state of one telemetry sample, as the Tracks page's pedal map has always classified it:
// f full throttle (98 % or more), p partial throttle, b braking (brake on, throttle under 30 %), c coasting
// (no throttle, no brake) and ? unknown (a long gap, a held source interval or an out-of-range reading).
// One definition for lib/track-pedals.mjs (published track profiles) and the Session map's Inputs view.
(root => {
  function pedalCode(samples, i) {
    const p = samples[i];
    const gap = Math.max(i ? p.ElapsedSeconds - samples[i - 1].ElapsedSeconds : 0,
      i + 1 < samples.length ? samples[i + 1].ElapsedSeconds - p.ElapsedSeconds : 0);
    const throttle = p.Throttle, brake = typeof p.Brake === 'boolean' ? Number(p.Brake) : p.Brake;
    if (gap > .6 || p.SourceIntervalSeconds > .6 || !Number.isFinite(throttle) ||
        throttle < 0 || throttle > 100 || !Number.isFinite(brake) || brake < 0 || brake > 100) return '?';
    if (brake > 0 && throttle < 30) return 'b';
    if (throttle >= 98) return 'f';
    if (throttle > 0) return 'p';
    return 'c';
  }
  const PEDAL_KEY = {f: 'Full throttle', p: 'Partial throttle', b: 'Braking', c: 'Coasting', '?': 'Missing telemetry'};
  root.ApexPedals = Object.freeze({pedalCode, PEDAL_KEY});
})(globalThis);
