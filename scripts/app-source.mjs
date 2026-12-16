// The session-analysis view is split into consecutive classic scripts that
// share one global scope (index.html loads them in this order). Tests that
// inspect or run "the app" read them joined, exactly as the browser sees them.
import {readFileSync} from 'node:fs';
export const SESSION_SCRIPTS = ["chart-kit.js", "lap-rules.js", "session-state.js", "session-loader.js", "session-laps.js", "session-charts.js", "session-capture.js", "session-hover.js", "session-corners.js", "track-pedals.js", "session-map.js", "session-init.js", "session-tyres.js"];
export function appSource() {
  return SESSION_SCRIPTS.map(file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')).join('\n');
}
// chart-kit.js and lap-rules.js define globalThis.ApexChartKit and ApexLapRules, which the session views read. Sandboxes that run slices of them need it first.
import vm from 'node:vm';
export function withLapRules(box) {
  if (!vm.isContext(box)) vm.createContext(box);
  for (const file of ['../chart-kit.js', '../lap-rules.js']) vm.runInContext(readFileSync(new URL(file, import.meta.url), 'utf8'), box);
  return box;
}
