// Speeds the car cannot have had. The feed now and then sends one wrong value, or repeats the last one for a moment and then jumps to the right one.
// One rule for every place that reads a lap: the charts, Live, the saved pictures, the corner figures and the driving style.
//
// A jump only says that one of its two ends is wrong. Which one is settled in this order: leaving that end out makes the rest possible; its speed does not go
// with its own revs in that gear, over the rest of the lap; it is the further from where the readings on its own side were heading. A packet sent twice, speed and revs alike to the digit, counts once. What is left out is
// missing from then on, never replaced by a value.
const finite = v => typeof v === 'number' && Number.isFinite(v), middle = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };
/** The most a speed can change, km/h: about 6.5 g of braking and 2 g of acceleration, with room for clocks that are up to a tenth of a second off. */
const can = (a, b) => { const t = b.ElapsedSeconds - a.ElapsedSeconds, v = b.Speed - a.Speed; return t > 1.2 || (v >= 0 ? v <= 70 * (t + .1) + 5 : -v <= 230 * (t + .06) + 5); };

/** The wrong readings of a lap: Map(index in samples → 'spike' or 'frozen'). samples: {ElapsedSeconds, Speed, RPM, Throttle, nGear}. */
export function badReadings(samples) {
  // Archived laps have rows worked out between the car's own readings, which come in whole numbers. Only the car's own can be judged.
  const whole = p => [p.Speed, p.RPM, p.Throttle].every(Number.isInteger), known = samples.map((p, i) => i).filter(i => finite(samples[i].Speed) && finite(samples[i].ElapsedSeconds)), mixed = known.filter(i => !whole(samples[i])).length > known.length * .1;
  const own = known.filter(i => !mixed || whole(samples[i])), at = own.map(i => samples[i]), bad = new Map(); if (at.length < 20) return bad;
  const ratios = new Map(); for (const p of at) if (p.nGear > 0 && p.RPM > 4000 && p.Speed > 40) ratios.set(p.nGear, [...(ratios.get(p.nGear) || []), p.Speed / p.RPM]); for (const [g, v] of ratios) ratios.set(g, v.length >= 6 ? middle(v) : null);
  /** How far a speed is from what its revs say in its gear, as a share. 0 where that cannot be told, as during a shift. */
  const misfit = i => { const p = at[i], r = ratios.get(p.nGear); if (!r || !(p.RPM > 4000) || at[i - 1]?.nGear !== p.nGear || at[i + 1]?.nGear !== p.nGear) return null; return Math.abs(p.Speed / (p.RPM * r) - 1); };
  const left = new Set(), before = i => { while (i >= 0 && left.has(i)) i--; return i; }, after = i => { while (i < at.length && left.has(i)) i++; return i; }, drop = (i, why) => { left.add(i); bad.set(own[i], why); };
  const fits = (a, b) => a < 0 || b >= at.length || can(at[a], at[b]);
  // Speed, revs and pedals all repeated to the digit, whatever the gear says: the feed sent the last packet again. Only while the car was braking or speeding up before it and went on
  // doing so after, and only a repeat over 5 km/h off the line to the next reading. The last moment at top speed and the slowest of a corner repeat too, and are true. On the brake or part throttle nothing stays the same to the digit for .6 s.
  const packets = () => {
    for (let i = after(1); i < at.length; i = after(i + 1)) {
      const f = before(i - 1); if (f < 1) continue; const same = k => k < at.length && at[k].Speed > 30 && at[k].RPM > 0 && ['Speed', 'RPM', 'Throttle'].every(x => at[k][x] === at[f][x]) && Number(at[k].Brake) === Number(at[f].Brake); if (!same(i)) continue; const run = [i]; let n = after(i + 1); while (same(n)) { run.push(n); n = after(n + 1); }
      if (n < at.length && at[n].ElapsedSeconds - at[f].ElapsedSeconds < 2.5) { const into = at[f].Speed - at[before(f - 1)]?.Speed, out = at[n].Speed - at[f].Speed, busy = Number(at[f].Brake) > 0 || (at[f].Throttle > 0 && at[f].Throttle < 95); if ((into * out > 0 && Math.abs(into) >= 3) || (busy && at[run.at(-1)].ElapsedSeconds - at[f].ElapsedSeconds > .6)) for (const k of run) if (Math.abs(out) * (at[k].ElapsedSeconds - at[f].ElapsedSeconds) / (at[n].ElapsedSeconds - at[f].ElapsedSeconds || 1) > 5) drop(k, 'frozen'); } i = run.at(-1);
    }
  };
  packets();
  // The speed alone held to the digit for .45 s with the brake on, or 1.2 s off full throttle: the revs or the pedals still came, the speed did not. A slow corner can keep one speed that
  // long, so only where it leaves it with a jump of over 15 km/h that lasts.
  for (let i = 1; i < at.length; i++) {
    const f = i - 1; if (!(at[i].Speed > 60) || at[i].Speed !== at[f].Speed) continue; let n = i; while (n < at.length && at[n].Speed === at[f].Speed) n++; if (n >= at.length) break;
    const run = at.slice(f, n), brake = run.filter(p => Number(p.Brake) > 0), long = v => (v.length > 1 ? v.at(-1).ElapsedSeconds - v[0].ElapsedSeconds : 0), step = Math.min(...[n, n + 1].map(k => (at[k] ? Math.sign(at[n].Speed - at[f].Speed) * (at[k].Speed - at[f].Speed) : 0)));
    if (step > 15 && (long(brake) >= .45 || long(run.filter(p => p.Throttle < 95 || p.Throttle > 100)) > 1.2)) for (let k = i; k < n; k++) if (!left.has(k)) drop(k, 'frozen'); i = n - 1;
  }
  // The speed alone repeated while the revs in the same gear went on.
  for (let i = 1; i < at.length; i++) if (!left.has(i) && at[i].Speed > 60 && at[i].Speed === at[i - 1].Speed && misfit(i) > .07) { let f = i - 1; while (f > 0 && at[f - 1].Speed === at[i].Speed) f--; const q = ratios.get(at[f].nGear); if (q && at[f].RPM > 4000 && Math.abs(at[f].Speed / (at[f].RPM * q) - 1) < .04) drop(i, 'frozen'); }
  for (let round = 0, found = true; found && round < 3; round++) {
    found = false;
    for (let b = after(1), a = before(b - 1); b < at.length; a = b, b = after(b + 1)) {
      if (a < 0 || can(at[a], at[b])) continue; found = true;
      // The value repeated up to the jump: the repeats go, back to the last one the car can have come from.
      let first = a; while (first > 0 && !left.has(first - 1) && at[first - 1].Speed === at[a].Speed) first--;
      const p = before(a - 1), n = after(b + 1), held = first < a && fits(first, b), noA = held || fits(p, b), noB = fits(a, n), ma = misfit(a), mb = misfit(b); let wrong;
      if (noA !== noB) wrong = noA ? 'a' : 'b';
      else if (ma !== null && mb !== null && Math.max(ma, mb) > .06 && Math.abs(ma - mb) > .03) wrong = ma > mb ? 'a' : 'b';
      // Each end against where the two readings on its own side were heading.
      else { const l = held ? first : p, off = (i, x, y) => (x < 0 || y < 0 || x >= at.length || y >= at.length ? 0 : Math.abs(at[i].Speed - at[x].Speed - (at[x].Speed - at[y].Speed) * (at[i].ElapsedSeconds - at[x].ElapsedSeconds) / (at[x].ElapsedSeconds - at[y].ElapsedSeconds || 1))); wrong = off(a, l, before(l - 1)) > off(b, n, after(n + 1)) ? 'a' : 'b'; }
      if (wrong === 'a' && held) { while (first < a - 1 && fits(first + 1, b) && at[first + 1].RPM !== at[first].RPM) first++; for (let i = first + 1; i <= a; i++) drop(i, 'frozen'); } else drop(wrong === 'a' ? a : b, 'spike');
      b = Math.max(after(0), before(Math.max(0, (wrong === 'a' ? (held ? first : a) : b) - 1)));
    }
  }
  // The speed alone repeated, then a step no car makes in that moment (over 215 km/h a second down, 75 up) though it could have since the first of them: it was catching up.
  for (let i = 1; i < at.length; i++) {
    const f = before(i - 1); if (f < 0 || left.has(i) || !(at[i].Speed > 60) || at[i].Speed !== at[f].Speed) continue; let n = after(i + 1), last = i; while (n < at.length && at[n].Speed === at[f].Speed) { last = n; n = after(n + 1); } if (n >= at.length) break;
    const step = at[n].Speed - at[f].Speed, quick = k => Math.abs(step) / (at[n].ElapsedSeconds - at[k].ElapsedSeconds || 1e-9) > (step < 0 ? 215 : 75); if (Math.abs(step) > 8 && at[n].ElapsedSeconds - at[last].ElapsedSeconds < 1 && !quick(f)) for (let k = last; k > f && quick(k); k = before(k - 1)) drop(k, 'frozen'); i = last;
  }
  // Once a wrong reading after it has gone, a repeat can show for what it is.
  packets();
  // What comes first after a silence and is then repeated was late as well: it goes with its repeats when it is over 8 km/h off the line from the reading before the silence to the next good one.
  for (let i = 1; i < at.length; i++) {
    if (!left.has(i) || left.has(i - 1) || at[i].Speed !== at[i - 1].Speed) continue; const f = i - 1, p = before(f - 1), n = after(i); if (p < 0 || n >= at.length || at[f].ElapsedSeconds - at[p].ElapsedSeconds < .6 || at[n].ElapsedSeconds - at[p].ElapsedSeconds > 3) continue;
    if (Math.abs(at[f].Speed - at[p].Speed - (at[n].Speed - at[p].Speed) * (at[f].ElapsedSeconds - at[p].ElapsedSeconds) / (at[n].ElapsedSeconds - at[p].ElapsedSeconds)) > 8) drop(f, 'frozen');
  }
  // A smaller one no limit catches: off its own revs and off the line between its neighbours, both of which agree with theirs.
  for (let i = 1; i < at.length - 1; i++) { if (left.has(i)) continue; const l = before(i - 1), r = after(i + 1), m = misfit(i); if (l < 0 || r >= at.length || m === null || m < .07 || at[r].ElapsedSeconds - at[l].ElapsedSeconds > 1) continue; const line = at[l].Speed + (at[r].Speed - at[l].Speed) * (at[i].ElapsedSeconds - at[l].ElapsedSeconds) / (at[r].ElapsedSeconds - at[l].ElapsedSeconds), near = [l, r].map(k => { const q = ratios.get(at[k].nGear); return q && at[k].RPM > 4000 ? Math.abs(at[k].Speed / (at[k].RPM * q) - 1) : 1; }); if (Math.abs(at[i].Speed - line) > 12 && Math.max(...near) < .04) drop(i, at[i].Speed === at[l].Speed ? 'frozen' : 'spike'); }
  // The rows worked out from a wrong reading are wrong with it.
  if (mixed) for (const [i, why] of [...bad]) { const k = own.indexOf(i); for (let j = (own[k - 1] ?? -1) + 1; j < (own[k + 1] ?? samples.length); j++) if (j !== i && !bad.has(j) && finite(samples[j].Speed)) bad.set(j, why); }
  return bad;
}
/** Distance is counted from speed, so a wrong speed shifts all that follows. Each reading's distance with the wrong speeds bridged: the same length of array as samples. */
export function mendedDistance(samples, bad) {
  if (!bad.size) return samples.map(p => p.Distance); let shift = 0, was = null, far = -Infinity; const good = samples.map((p, i) => (finite(p.Speed) && !bad.has(i) ? p.Speed : null)), near = (i, way) => { while (i >= 0 && i < samples.length && good[i] === null) i += way; return i; };
  const speed = samples.map((p, i) => { if (!bad.has(i)) return p.Speed; const a = near(i, -1), b = near(i, 1); if (a < 0 || b >= samples.length) return p.Speed; return good[a] + (good[b] - good[a]) * (p.ElapsedSeconds - samples[a].ElapsedSeconds) / (samples[b].ElapsedSeconds - samples[a].ElapsedSeconds || 1); });
  return samples.map((p, i) => { if (was !== null && finite(p.Speed) && finite(samples[was].Speed)) shift += (speed[i] - p.Speed + speed[was] - samples[was].Speed) / 7.2 * Math.max(0, p.ElapsedSeconds - samples[was].ElapsedSeconds); if (finite(p.Speed)) was = i; return finite(p.Distance) ? (far = Math.max(far, p.Distance + shift)) : p.Distance; });
}
