// Captured observations are NOT fresh cache entries. These explicit policies
// permit retaining an audited older calculation with its original provenance.
// An unrecognized future code revision gets no compatibility allowance.
//
// Source chain a0d1a407 → fdfe45ce → 9abfc722 → af3385dd → 2889b56f (audited 2026-12-17): the only change to stored
// session data is c181faaa's optional per-lap "minis" (F1 mini-sector statuses); laps without it show no strip, never
// invented colours. The rest are refactors (lap rules in one module, one cached FastF1 load), a schedule-timezone fix
// and logging. a0d1a407 already accepted ee687c9c and 1493e081 (pedal 104 is decoded when a lap is read), but c181faaa
// listed none, which silently retired every 2026 capture made before 28 November (Singapore, Bahrain, Las Vegas...).
import policies from './snapshot-policy.json' with {type:'json'};
export const SNAPSHOT_POLICIES = policies;
export function snapshotCompatible(family, stored, current) {
  return Boolean(stored && (stored === current || SNAPSHOT_POLICIES[family]?.[current]?.includes(stored)));
}
export function snapshotPolicy(revisions) {
  return Object.fromEntries(Object.entries(revisions).map(([family,current])=>[family,SNAPSHOT_POLICIES[family]?.[current]||[]]));
}
export function tagCaptureRevisions(index) {
  const revisions=Object.fromEntries(['sourceRevision','backendRevision','measurementRevision'].map(k=>[k,index[k]]));
  return Object.fromEntries(Object.entries(index.entries||{}).map(([key,value])=>[key,{...revisions,...value}]));
}
