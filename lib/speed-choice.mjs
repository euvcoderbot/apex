// Which laps' speeds the Cars pages ask for at a qualifying, shared by the page (next/pages/cars.js) and the file made ahead (scripts/build-cars-season.mjs).
import {fastestTeamTelemetrySelections, repeatQualifyingTelemetrySelections, driverPhaseSelections, driverPhaseWindows, speedBatchPath} from '../qualifying-telemetry.js';

/** Two laps per entrant (repeat) and each entrant's fastest (single), as paths; null where there are too few. The drivers, for the driver view. */
export function speedChoice(teams, year, name, subject) {
  const picked = driverPhaseSelections(teams), repeat = repeatQualifyingTelemetrySelections(teams, subject), windows = subject === 'team' ? fastestTeamTelemetrySelections(teams) : driverPhaseWindows(picked);
  return {
    repeat: repeat.length ? speedBatchPath(year, name, repeat) : null, single: windows.length >= 3 ? speedBatchPath(year, name, windows) : null,
    drivers: subject === 'driver' ? (picked || []).map(p => ({team: p.driver, color: p.color, teamName: p.teamName, number: p.number})) : null
  };
}
/** Whether the two-lap answer covers enough of the field to be used. */
export const enough = answer => Object.values(answer?.speed_domain?.cars || {}).filter(c => c.lap_evidence?.laps >= 2).length >= 3;
