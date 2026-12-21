// Keeps compute on this PC on the deployed code: the checkout is fast-forwarded to its upstream branch (the deploy branch it
// tracks) before compute starts, and checked again while it runs. Never destructive: a checkout with local edits, a detached
// HEAD, a branch without an upstream or one that has diverged is left exactly as it is, and the reason is reported.
import {execFile} from 'node:child_process';

// Written by scripts/sync-static.mjs on every start; a difference there is not a local edit.
const GENERATED = new Set(['lib/cache-revision.mjs']);

function git(root, args, timeout = 60000) {
  return new Promise(resolve => execFile('git', args, {cwd: root, timeout, windowsHide: true, encoding: 'utf8'},
    (error, stdout, stderr) => resolve({ok: !error, out: String(stdout || '').trim(), err: String(stderr || error?.message || '').trim()})));
}

// How many commits the upstream branch has that this checkout lacks (after fetching), or why that cannot be told.
export async function upstreamAhead(root) {
  if (!(await git(root, ['rev-parse', '--is-inside-work-tree'])).ok) return {ahead: 0, reason: 'not a git checkout'};
  const branch = await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!branch.ok) return {ahead: 0, reason: 'detached HEAD'};
  const upstream = await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (!upstream.ok) return {ahead: 0, reason: `${branch.out} has no upstream branch`};
  const fetched = await git(root, ['fetch', '--quiet', '--no-tags', upstream.out.split('/')[0]], 120000);
  if (!fetched.ok) return {ahead: 0, reason: `fetch failed (${fetched.err.split('\n')[0]})`};
  const behind = await git(root, ['rev-list', '--count', 'HEAD..@{u}']);
  const extra = await git(root, ['rev-list', '--count', '@{u}..HEAD']);
  if (!behind.ok || !extra.ok) return {ahead: 0, reason: 'could not compare with upstream'};
  if (Number(extra.out) > 0 && Number(behind.out) > 0) return {ahead: 0, reason: `${branch.out} has local commits and has diverged from ${upstream.out}`};
  return {ahead: Number(behind.out) || 0, branch: branch.out, upstream: upstream.out};
}

// Fast-forwards the checkout to its upstream. Returns {updated, from, to} or {updated: false, reason}.
export async function updateCheckout(root) {
  const state = await upstreamAhead(root);
  if (!state.ahead) return {updated: false, reason: state.reason || 'already on the latest deployed code'};
  // Tracked files that differ from the commit, staged or not (untracked files never block a fast-forward of other paths).
  const status = await git(root, ['diff', '--name-only', 'HEAD']);
  if (!status.ok) return {updated: false, reason: 'could not read the checkout status'};
  const changed = status.out ? status.out.split('\n').map(line => line.trim()).filter(Boolean) : [];
  const edits = changed.filter(file => !GENERATED.has(file));
  if (edits.length) return {updated: false, reason: `local changes in ${edits.slice(0, 3).join(', ')}${edits.length > 3 ? ' …' : ''}`};
  // Generated files are rebuilt by sync-static after the update; put them back so the fast-forward can apply.
  if (changed.length) await git(root, ['checkout', '--', ...changed]);
  const from = (await git(root, ['rev-parse', '--short', 'HEAD'])).out;
  const merged = await git(root, ['merge', '--ff-only', '--quiet', '@{u}']);
  if (!merged.ok) return {updated: false, reason: `fast-forward failed (${merged.err.split('\n')[0]})`};
  return {updated: true, from, to: (await git(root, ['rev-parse', '--short', 'HEAD'])).out, commits: state.ahead, upstream: state.upstream};
}
