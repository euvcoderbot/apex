// Only default, public views can have a shared first paint. Never reuse a default
// selection for a deep link, Live, or a lap or driver comparison.
export const firstViews = [
  '', 'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability',
  'season', 'season/results', 'season/history', 'drivers', 'drivers/head-to-head', 'drivers/teammates', 'laps', 'telemetry', 'drivers/all', 'drivers/style', 'tracks', 'how-it-works'
];
export function firstAsset(path) {
  return '/apex/first/' + (path || 'home') + '/';
}
export function initialDocument(url) {
  if (url.search || !url.pathname.startsWith('/apex/')) return '/apex/';
  const path = url.pathname.slice(6).replace(/\/$/, '');
  return firstViews.includes(path) ? firstAsset(path) : '/apex/';
}
