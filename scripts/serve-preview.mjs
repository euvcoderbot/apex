// The built site on this PC, for looking at before it is deployed: http://127.0.0.1:54150/apex/
// Data is read from the shared folder (assets/data of the Codex checkout, or the folder named as the first argument); what is not there comes from the live site.
// Usage: node scripts/serve-preview.mjs [data folder]     Packed for a double click by scripts/pack-preview.mjs.
import {createServer} from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {exec} from 'node:child_process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {dataRead, serveData} from '../lib/data-store.mjs';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), root = [path.join(here, 'site'), path.join(here, 'dist/client')].find(p => fs.existsSync(path.join(p, 'apex/index.html'))), port = Number(process.env.PORT || 54150);
const shared = [process.argv[2], path.join(os.homedir(), 'Documents/Codex/apex/assets/data')].filter(Boolean).find(p => fs.existsSync(p)), LIVE = 'https://f1apexdata.eufrandota14.chatgpt.site';
if (!root) { console.error('The built site is not here.'); process.exit(1); }
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2'};
const inside = (base, name) => { const file = path.resolve(base, name); return file.startsWith(path.resolve(base) + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : null; }, stream = file => Readable.toWeb(fs.createReadStream(file));
/** The Site's bucket, played by the shared folder, then the live site; what is cut from an index or a lap is kept in memory. */
const cut = new Map(), bucket = {
  async get(key) {
    if (key.startsWith('derived/')) { const had = cut.get(key); return had ? {...had, body: new Response(had.text).body} : null; }
    const name = key.replace(/^data\//, ''), file = shared && inside(shared, name); if (file) { const s = fs.statSync(file); return {body: stream(file), size: s.size, httpEtag: `"${s.size}-${Math.round(s.mtimeMs)}"`}; }
    const r = await fetch(`${LIVE}/apex/assets/data/${name}`).catch(() => null); if (!r?.ok) return null; const body = Buffer.from(await r.arrayBuffer()); return {body, size: body.length, httpEtag: r.headers.get('etag') || undefined};
  },
  async head(key) { const got = await this.get(key); if (!got) return null; await got.body?.cancel?.(); return {httpEtag: got.httpEtag, customMetadata: got.customMetadata}; },
  async put(key, text, {customMetadata} = {}) { cut.set(key, {text, size: text.length, customMetadata}); if (cut.size > 400) cut.delete(cut.keys().next().value); },
};
const ASSETS = {fetch: async request => {
  const name = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, ''), file = inside(root, name) || (shared && name.startsWith('apex/assets/data/') ? inside(shared, name.slice(17)) : null);
  if (file) return new Response(stream(file), {headers: {'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache'}});
  if (name.startsWith('apex/assets/data/testing/')) { const r = await fetch(`${LIVE}/${name}`).catch(() => null); if (r?.ok) return new Response(r.body, {headers: {'Content-Type': 'application/json'}}); }
  return new Response('Not found', {status: 404});
}};
const answer = async request => {
  const url = new URL(request.url), data = dataRead(url.pathname); if (data) return serveData(request, {ASSETS, DATA_CACHE: bucket}, data);
  if (url.pathname === '/') return new Response(null, {status: 302, headers: {Location: '/apex/'}});
  return ASSETS.fetch(url.pathname.startsWith('/apex') && !path.extname(url.pathname) ? new Request(new URL('/apex/index.html', url)) : request);
};
createServer(async (req, res) => {
  try {
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
    const got = await answer(new Request(`http://127.0.0.1:${port}${req.url}`, {method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => k === 'if-none-match'))})), headers = Object.fromEntries(got.headers), type = headers['content-type'] || '';
    if (!got.body || req.method === 'HEAD') return res.writeHead(got.status, headers).end();
    if (/text|json|javascript|svg/.test(type) && !/\.gz$/.test(new URL(req.url, 'http://x').pathname) && /gzip/.test(req.headers['accept-encoding'] || '')) { delete headers['content-length']; res.writeHead(got.status, {...headers, 'content-encoding': 'gzip'}); await pipeline(Readable.fromWeb(got.body), createGzip({level: 4}), res); } else { res.writeHead(got.status, headers); await pipeline(Readable.fromWeb(got.body), res); }
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Already running: http://127.0.0.1:${port}/apex/` : e.message); if (e.code === 'EADDRINUSE' && process.env.OPEN) exec(`start "" http://127.0.0.1:${port}/apex/`); setTimeout(() => process.exit(1), 4000); }).listen(port, '127.0.0.1', () => {
  console.log(`Apex Data is open at http://127.0.0.1:${port}/apex/\nData: ${shared || 'the live site'}\nClose this window to stop it.`); if (process.env.OPEN) exec(`start "" http://127.0.0.1:${port}/apex/`);
});
