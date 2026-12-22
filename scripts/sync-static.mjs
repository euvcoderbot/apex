import { cp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import {createHash} from 'node:crypto';
import {buildUiStyles,prepareStyle,UI_STYLES,LOCAL_STYLES} from '../lib/ui-style-build.mjs';
import {copyPublishedAssets} from '../lib/published-assets.mjs';
import {DATA_FOLDERS} from '../lib/data-store.mjs';
import {sourceRevisionBytes} from '../lib/source-revision.mjs';
import {calculationRevisionBytes} from '../lib/calculation-revision.mjs';
import {calculateRetirementRevision} from '../lib/retirement-revision.mjs';
import {snapshotPolicy} from '../lib/snapshot-policy.mjs';

const root = process.cwd();
const calculationFiles=['verified_sources.py','verified-sources.json.gz','telemetry_sources.py','pace_models.py','tyre_history.py','tyre-review.json','lap_rules.py','lap-rules.js','chart-kit.js','performance.py','fia_energy_params.py','retirement_sources.py','performance_tracks.py','car_physics.py','server.py','session_loader.py','openf1_performance.py','openf1-performance.json.gz','race-cornering.js','corner-geometry.js','corner-position.js','qualifying-telemetry.js','speed-domain.js','performance-format.js','performance-identity.js','alignment.js','car-performance.js','session-state.js','session-loader.js','session-laps.js','session-charts.js','session-hover.js','session-corners.js','session-map.js','session-init.js','session-tyres.js','analysis-core.js','lib/data-cache.mjs','lib/race-corner-loader.mjs','lib/qualifying-corner-loader.mjs'];
const revision=createHash('sha256');
for(const file of calculationFiles)revision.update(file).update(calculationRevisionBytes(file,await readFile(resolve(root,file))));
revision.update('api_security.py').update(calculationRevisionBytes('api_security.py',await readFile(resolve(root,'api_security.py'))));
const cacheRevision=revision.digest('hex').slice(0,20);
const sourceRevision=createHash('sha256');
for(const file of ['server.py','session_loader.py','openf1_performance.py','openf1-performance.json.gz','telemetry_sources.py','lap_rules.py','verified_sources.py','verified-sources.json.gz'])sourceRevision.update(file).update(calculationRevisionBytes(file,await readFile(resolve(root,file))));
sourceRevision.update('api_security.py').update(calculationRevisionBytes('api_security.py',await readFile(resolve(root,'api_security.py'))));
const computedSourceRevision=sourceRevision.digest('hex').slice(0,20);
const backend=createHash('sha256'),race=createHash('sha256');
for(const file of ['server.py','session_loader.py','openf1_performance.py','openf1-performance.json.gz','telemetry_sources.py','lap_rules.py','performance.py','fia_energy_params.py','retirement_sources.py','performance_tracks.py','car_physics.py','pace_models.py','tyre_history.py','tyre-review.json','verified_sources.py','verified-sources.json.gz'])backend.update(file).update(calculationRevisionBytes(file,await readFile(resolve(root,file))));
for(const file of ['race-cornering.js','corner-geometry.js','corner-position.js','lap-rules.js','lib/race-corner-loader.mjs','lib/qualifying-corner-loader.mjs'])race.update(file).update(sourceRevisionBytes(file,await readFile(resolve(root,file))));
backend.update('api_security.py').update(calculationRevisionBytes('api_security.py',await readFile(resolve(root,'api_security.py'))));
const computedBackendRevision=backend.digest('hex').slice(0,20),computedMeasurementRevision=race.digest('hex').slice(0,20);
// Exact cache-write-only correction: failed refreshes no longer replace a
// usable result. Measurement inputs and numerical values are unchanged.
// Hoisting the residual median leaves race snapshots identical.
const measurementRevision=computedMeasurementRevision==='57b533a5c2995377cfa1'?'4767ffc5bcf9cfe119a5':computedMeasurementRevision==='a8844f34c906faa5b4a9'?'267fe2622a3941ad629a':computedMeasurementRevision;
// This exact server revision changes API security and permits a disclosed
// fallback to an already validated bundle when refresh fails. Neither change
// alters existing saved session or performance data.
// Preserve the earlier data identities so existing captures remain usable.
// Any subsequent source edit produces a different hash and invalidates normally.
// Audited request guards/budgets do not change valid source observations or
// numerical calculations. Exact hashes only; future edits still invalidate.
// The integrated offline meetings/session-list cache changes retrieval
// availability, not the native lap schema, units or sample processing.
// Retain the exact audited raw identity so native exporters can append safely.
// The server passes the session year into derived telemetry only. Raw packets are unchanged.
const rawRevision = computedSourceRevision==='8c46cd5bd2aecbe04129'?'2889b56fddfde3310811':['58a74edf7681fe405d91','6e8c99430260a385b676','e7075057264f10091bdd'].includes(computedSourceRevision) ? '5b02cc1bb2a6daf808ad' : computedSourceRevision;
// These exact changes affect retirement classifications and lap-evidence
// metadata. Existing numerical snapshots retain their backend identity.
// Repeat-lap requests have distinct keys and retirement has its own gate.
const backendRevision = ({
  '112288f02c1cac1636c7': 'f7216b3d5e4981b881ec',
  'c6598db8232ef9321fa3': 'c18f75bc4ecbc34e05f2',
  '067ba3f6b33a3ab4a396': 'c18f75bc4ecbc34e05f2',
})[computedBackendRevision] ?? computedBackendRevision;
const retirementRevision = calculateRetirementRevision(
  await readFile(resolve(root, 'performance.py')),
  await readFile(resolve(root, 'retirement_sources.py')),
);
await writeFile(resolve(root,'lib/cache-revision.mjs'),`// Generated: source, backend calculations, race measurements and retirement annotations have independent identities.\nexport const CACHE_REVISION = ${JSON.stringify(cacheRevision)};\nexport const SOURCE_REVISION = ${JSON.stringify(rawRevision)};\nexport const BACKEND_REVISION = ${JSON.stringify(backendRevision)};\nexport const RACE_REVISION = ${JSON.stringify(measurementRevision)};\nexport const RETIREMENT_REVISION = ${JSON.stringify(retirementRevision)};\n`);
const destination = resolve(root, "public", "apex");
const staticFiles = [
  "index.html",
  "lap-rules.js",
  "chart-kit.js",
  "session-state.js",
  "session-loader.js",
  "session-laps.js",
  "session-charts.js",
  "session-capture.js",
  "session-hover.js",
  "session-corners.js",
  "session-map.js",
  "track-pedals.js",
  "session-init.js",
  "session-tyres.js",
  "session-overview.js",
  "svg-scale.js",
  "split-resize.js",
  "analysis-core.js",
  "url-state.js",
  "motion.js",
  "skin.js",
  "team-colours.js",
  "team-marks.js",
  "linear-workspace.js",
  "live.js",
  "telemetry-frame.html",
  "telemetry-frame.js",
  "season.js",
  "lap-sheet.js",
  "alignment.js",
  "car-performance.js",
  "race-cornering.js",
  "corner-geometry.js",
  "corner-position.js",
  "qualifying-telemetry.js",
  "speed-domain.js",
  "performance-format.js",
  "performance-identity.js",
  "ui-system.js",
  "ui-catalog.html",
  "dashboard-ui.js",
  "local-compute.js",
  "tyre-review.json",
  "design/tokens.json",
  "design/components.json",
];
// Visual-only releases must refresh browser assets without invalidating raw
// timing/telemetry caches. Include every stylesheet and presentation module.
const browserHash=createHash('sha256').update(cacheRevision);
for(const file of staticFiles)browserHash.update(file).update(await readFile(resolve(root,file)));
for(const [file] of [...UI_STYLES,...LOCAL_STYLES])browserHash.update(file).update(await readFile(resolve(root,file)));
browserHash.update(JSON.stringify(snapshotPolicy({sourceRevision:rawRevision,backendRevision,measurementRevision})));
browserHash.update(await readFile(resolve(root,'lib/ui-style-build.mjs')));
// React views (src/): one esbuild bundle next to the page.
const {build,transform:esbuildTransform}=await import('esbuild');
const transformStyles=async css=>process.env.APEX_NO_MINIFY?css:(await esbuildTransform(css,{loader:'css',minify:true,logLevel:'warning'})).code;
const islands=await build({entryPoints:[resolve(root,'src/islands.tsx')],bundle:true,format:'esm',target:'es2022',
  jsx:'automatic',minify:true,write:false,legalComments:'none',define:{'process.env.NODE_ENV':'"production"'},logLevel:'warning'});
const islandsCode=islands.outputFiles[0].contents;
browserHash.update(islandsCode);
// The site itself (next/): one entry and a chunk per page. Its files are content-hashed, except the entry and stylesheet,
// which carry the release revision.
const site=await build({entryPoints:{next:resolve(root,'next/app.js')},bundle:true,format:'esm',splitting:true,target:'es2022',
  minify:!process.env.APEX_NO_MINIFY,write:false,legalComments:'none',outdir:resolve(root,'.next-site'),chunkNames:'next/[name]-[hash]',metafile:true,logLevel:'warning'});
// The files each page loads, for the head of index.html to ask for at once.
const siteChunks=(()=>{
  const outputs=Object.entries(site.metafile.outputs),short=name=>name.replace(/^.*\.next-site\//,''),of=name=>{const seen=new Set(),walk=n=>{if(seen.has(n))return;seen.add(n);for(const i of site.metafile.outputs[n]?.imports||[])if(i.kind==='import-statement')walk(i.path);};walk(name);return [...seen].map(short).filter(n=>n!=='next.js');};
  const entry=outputs.find(([name])=>short(name)==='next.js')[0],pages=outputs.filter(([,o])=>/next\/pages\/\w+\.js$/.test(o.entryPoint||''));
  return Object.fromEntries([['all',of(entry)],...pages.map(([name,o])=>[o.entryPoint.match(/(\w+)\.js$/)[1],of(name)])]);
})();
const siteStyles=await transformStyles(await readFile(resolve(root,'next/app.css'),'utf8'));
for(const file of site.outputFiles)browserHash.update(file.contents);
browserHash.update(siteStyles).update(await readFile(resolve(root,'next/index.html')));
const browserRevision=browserHash.digest('hex').slice(0,20);

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });

// The source stylesheets are inputs to the single compiled styles.css below; no page loads them, so they are not shipped.
for (const file of staticFiles.filter(file => !file.endsWith('.css'))) {
  await mkdir(dirname(resolve(destination, file)), { recursive: true });
  await cp(resolve(root, file), resolve(destination, file));
}
await writeFile(resolve(destination,'react-islands.js'),islandsCode);
// Version the actual browser assets independently of raw-data cache identity.
// A release must not reuse an old module solely because its URL stayed fixed.
for(const file of [...staticFiles.filter(file=>file.endsWith('.js')),'react-islands.js']){
  const source=await readFile(resolve(destination,file),'utf8');
  await writeFile(resolve(destination,file),source.replace(/((?:from\s+|import\s+)['"]\.\/[^'"?]+\.js)(?:\?[^'"]*)?(['"])/g,`$1?v=${browserRevision}$2`));
}
for(const filename of ['index.html','ui-catalog.html','telemetry-frame.html']){
  const page=await readFile(resolve(destination,filename),'utf8');
  await writeFile(resolve(destination,filename),page.replace(/((?:src|href)="[^"/:?]+\.(?:js|css))(?:\?[^" ]*)?("[^>]*>)/g,`$1?v=${browserRevision}$2`));
}
// The previous site stays available, unchanged, at /apex/classic/. Its files keep their places beside the new site's; only
// its page moves, its own addresses gain /classic/, and a small link leads back to the main site.
{
  const versioned=await readFile(resolve(destination,'index.html'),'utf8');
  const back='<a href="/apex/" title="New site" aria-label="New site" style="position:fixed;z-index:9999;right:14px;bottom:14px;display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#111;color:#fff;box-shadow:0 0 0 1px #ffffff2e,0 6px 18px #0006"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3l3.500 3.500L10 10M13.500 6.500h-7a4 4 0 0 0 0 7.500H9"/></svg></a>';
  const classic=versioned.replace(/<link rel="canonical"[^>]*>/,'<link rel="canonical" href="https://f1apexdata.eufrandota14.chatgpt.site/apex/">')
    .replace('content="index, follow"','content="noindex"').replace('</body>',back+'</body>');
  if(!classic.includes(back))throw new Error('The classic page has no </body> to place its link before');
  await mkdir(resolve(destination,'classic'),{recursive:true});
  await writeFile(resolve(destination,'classic/index.html'),classic);
  const address=await readFile(resolve(destination,'url-state.js'),'utf8'),moved=address.replace("? '/apex/' : location.pathname","? '/apex/classic/' : location.pathname");
  if(moved===address)throw new Error('url-state.js no longer states its root path the expected way');
  await writeFile(resolve(destination,'url-state.js'),moved);
  await writeFile(resolve(destination,'index.html'),(await readFile(resolve(root,'next/index.html'),'utf8')).replace('{/*chunks*/}',()=>JSON.stringify(siteChunks)).replace(/((?:src|href)="[^"/:?]+\.(?:js|css))("[^>]*>)/g,`$1?v=${browserRevision}$2`));
  await writeFile(resolve(destination,'next.css'),siteStyles);
  for(const file of site.outputFiles){const name=file.path.slice(resolve(root,'.next-site').length+1);await mkdir(dirname(resolve(destination,name)),{recursive:true});await writeFile(resolve(destination,name),file.contents);}
}
// One compiled sheet: explicit ownership replaces accidental specificity wars.
const ui=await buildUiStyles(file=>readFile(resolve(root,file),'utf8'));
await writeFile(resolve(destination,'styles.css'),ui.css);
// Local-only sheets (the Live view): same preparation and layer, shipped as their own file.
for(const [file,layer] of LOCAL_STYLES){
  const prepared=prepareStyle(await readFile(resolve(root,file),'utf8'),file);
  await writeFile(resolve(destination,file),`@layer ${layer} {
${prepared.css}
}
`);
}
// APEX_DATA=r2: the hosted build ships no data; the Site serves it from R2, where scripts/publish-data.mjs puts it
// (lib/data-store.mjs). Track profiles keep a bundled history that R2 can update.
// Without R2 mode the regular snapshot data is bundled for local previews and tests.
await copyPublishedAssets(resolve(root,"assets"),resolve(destination,"assets"),{remoteFolders:process.env.APEX_DATA==='r2'?DATA_FOLDERS.filter(folder=>folder!=='track-profiles'):[]});
// Shipped scripts and the stylesheet are minified (about a fifth less to download). Top-level names of the classic
// scripts are kept: they share one global scope and the page's inline handlers call them by name.
// APEX_NO_MINIFY=1 keeps them readable for debugging.
if (!process.env.APEX_NO_MINIFY) {
  const {transform} = await import('esbuild');
  const shipped = [...staticFiles.filter(file => file.endsWith('.js') && !file.includes('/')), 'styles.css', ...LOCAL_STYLES.map(([file]) => file)];
  for (const file of shipped) {
    const path = resolve(destination, file);
    const source = await readFile(path, 'utf8');
    const out = await transform(source, {loader: file.endsWith('.css') ? 'css' : 'js', minify: true, legalComments: 'none', logLevel: 'warning'});
    await writeFile(path, out.code);
  }
}

const apiOrigin = String(
  process.env.APEX_API_ORIGIN || "",
).replace(/\/$/, "");
if (apiOrigin && !/^https:\/\//i.test(apiOrigin)) {
  throw new Error("APEX_API_ORIGIN must be an HTTPS origin");
}
await writeFile(
  resolve(destination, "config.js"),
  `window.APEX_API_ORIGIN = ${JSON.stringify(apiOrigin)};\nwindow.APEX_SNAPSHOT_MODE = true;\nwindow.APEX_DATA_VERSION = ${JSON.stringify(cacheRevision)};\nwindow.APEX_SOURCE_VERSION = ${JSON.stringify(rawRevision)};\nwindow.APEX_BACKEND_VERSION = ${JSON.stringify(backendRevision)};\nwindow.APEX_MEASUREMENT_VERSION = ${JSON.stringify(measurementRevision)};\nwindow.APEX_SNAPSHOT_COMPATIBILITY = ${JSON.stringify(snapshotPolicy({sourceRevision:rawRevision,backendRevision,measurementRevision}))};\n`,
  "utf8",
);
