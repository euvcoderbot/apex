// Only default, public views can have a shared first paint. Never reuse a default
// selection for a deep link, Live, or a lap or driver comparison.
export const firstViews = [
  '', 'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability',
  'season', 'season/results', 'season/history', 'drivers', 'drivers/head-to-head', 'drivers/teammates', 'laps', 'telemetry', 'drivers/all', 'drivers/style', 'tracks', 'how-it-works'
];
// The host serves the physical /apex/index.html before the Worker runs.
export const shellPath = '/apex/first/shell/';
export function firstAsset(path) {
  return path ? '/apex/first/' + path + '/' : '/apex/';
}
export function initialDocument(url) {
  if (url.search || !url.pathname.startsWith('/apex/')) return shellPath;
  const path = url.pathname.slice(6).replace(/\/$/, '');
  return firstViews.includes(path) ? firstAsset(path) : shellPath;
}
