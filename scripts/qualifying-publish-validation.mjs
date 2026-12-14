export function qualifyingCoverageIssue(summary) {
  const expected = new Set(summary.markers?.map(marker => marker.corner) || []);
  if (!expected.size || expected.has(undefined) || expected.size !== summary.markers.length) return 'invalid corner inventory';
  const traces = Object.entries(summary.traces || {});
  if (!traces.length || traces.length !== summary.requested || summary.received !== summary.requested ||
      !Array.isArray(summary.requestErrors) || summary.requestErrors.length) return 'missing driver traces or request errors';
  let incomplete = false;
  for (const [driver, trace] of traces) {
    if (trace.selection?.driver !== driver || !Number.isInteger(trace.selection.lap) ||
        !Number.isFinite(trace.selection.time) || trace.selection.time <= 0 ||
        trace.corner_expected !== expected.size || !Array.isArray(trace.corners) ||
        !Array.isArray(trace.corner_missing)) return 'invalid lap identity or corner coverage for ' + driver;
    const measured = new Set();
    for (const corner of trace.corners) {
      if (!expected.has(corner.corner) || measured.has(corner.corner) ||
          !Number.isFinite(corner.time) || corner.time <= 0) return 'invalid measured corner for ' + driver;
      measured.add(corner.corner);
    }
    const missing = new Set(trace.corner_missing);
    if (missing.size !== trace.corner_missing.length || missing.size + measured.size !== expected.size ||
        [...missing].some(corner => !expected.has(corner) || measured.has(corner))) return 'undisclosed or inconsistent missing corners for ' + driver;
    if (!measured.size) return 'no measured corners for ' + driver;
    incomplete ||= missing.size > 0;
  }
  if (summary.complete !== !incomplete) return 'inconsistent summary completeness';
  return null;
}
