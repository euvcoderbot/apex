// A race's results without the old model's diagnostics, which no page reads and which are seven tenths of the file: every stint of the old tyre model,
// its alternative pace views and its checks. Part of the form the Worker serves (lib/served.mjs). A page that comes to need one of these takes it off this
// list and raises SERVED there.
const UNREAD = ['tyre_age_stints', 'pace_views', 'degradation', 'race_linear_diagnostic', 'race_model_diagnostics', 'pace_checks', 'traffic_common_cohort', 'traffic_sensitivity', 'pace_diagnostics', 'traffic_quality', 'race_residual_spread', 'traffic_sensitivity_bracket', 'teammate_spread'];
export function lean(result) {
  if (!Array.isArray(result?.teams)) return result;
  return {...result, teams: result.teams.map(team => Object.fromEntries(Object.entries(team).filter(([key]) => !UNREAD.includes(key))))};
}
