// A copy of the built site to look at on a PC without deploying: node scripts/pack-preview.mjs <empty folder>, after npm run build. Testing laps stay out (150 MB); they come from the shared folder or the live site.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.resolve(process.argv[2] || ''); if (!process.argv[2]) throw Error('Name a folder to write to'); fs.mkdirSync(out, {recursive: true});
fs.cpSync(path.join(root, 'dist/client/apex'), path.join(out, 'site/apex'), {recursive: true, filter: f => !/[\\/]assets[\\/]data[\\/]testing([\\/]|$)/.test(f)});
fs.mkdirSync(path.join(out, 'scripts'), {recursive: true}); fs.copyFileSync(path.join(root, 'scripts/serve-preview.mjs'), path.join(out, 'scripts/serve-preview.mjs'));
const want = ['data-store.mjs'], had = new Set(); fs.mkdirSync(path.join(out, 'lib'), {recursive: true}); while (want.length) { const f = want.pop(); if (had.has(f)) continue; had.add(f); const text = fs.readFileSync(path.join(root, 'lib', f), 'utf8'); fs.writeFileSync(path.join(out, 'lib', f), text); for (const m of text.matchAll(/from '\.\/([\w-]+\.mjs)'/g)) want.push(m[1]); }
fs.writeFileSync(path.join(out, 'Open Apex.cmd'), '@echo off\r\ntitle Apex Data preview\r\ncd /d "%~dp0"\r\nset OPEN=1\r\nset NODE=node\r\nwhere node >nul 2>nul\r\nif errorlevel 1 set NODE="C:\\Program Files\\nodejs\\node.exe"\r\n%NODE% scripts\\serve-preview.mjs %*\r\nif errorlevel 1 pause\r\n');
console.log('Written to ' + out);
