// The corrections to the Cars pages' speeds name published files that exist, and are small.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
const read = name => JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./data/' + name, import.meta.url)))).entries;
test('every correction belongs to one published answer and is a number or a blank', () => {
  const all = Object.values(read('speed-corrections.json.gz')), files = all.map(v => v.file).filter(Boolean); assert.ok(all.length > 500); assert.equal(new Set(files).size, files.length); assert.deepEqual([...new Set(all.map(v => v.year))].sort(), [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
  for (const v of all) for (const f of Object.values(v.add)) for (const [name, by] of Object.entries(f)) { assert.ok(by === null || Number.isFinite(by)); if (by !== null && name.endsWith('median_s')) assert.ok(Math.abs(by) < 1, `${v.year} ${v.gp} ${name} ${by}`); assert.ok(!name.startsWith('cornering.high') && !name.startsWith('straight_mid')); }
});
test('a round made again from its own files names the answer it stands for', () => { for (const v of Object.values(read('mended-speeds.json.gz'))) { assert.match(v.file, /^[0-9a-f]{24}\.json\.gz$/); assert.ok(Object.keys(v.speed_domain.cars).length >= 3); } });
