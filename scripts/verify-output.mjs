import assert from 'node:assert/strict';
import { readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { resolve, join, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { buildDossier } from '../vendor/makefun-board.ts';
import '../dashboard/engine.js';

const directory = resolve(process.argv[2] ?? 'out');
const snapshot = globalThis.RadarEngine.parseSnapshot(readFileSync(process.env.TOKENRADAR_SNAPSHOT ?? '/input/snapshot.json', 'utf8'));
const boardBytes = readFileSync(join(directory, 'board.json'));
const board = JSON.parse(boardBytes).rows;
globalThis.RadarEngine.validateBoard(board, snapshot);
assert(boardBytes.length <= 8 * 1024 * 1024, 'Board exceeds 8 MiB');
assert(board.length >= 100 && board.length <= 4000, 'Board row count');
assert(board.every(row => typeof row.name === 'string' && row.name.trim()), 'Board names must be nonempty');
const dashboard = [];
function walk(path) {
  for (const name of readdirSync(path)) {
    assert(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name), `Invalid file name: ${name}`);
    const file = join(path, name);
    const stat = lstatSync(file);
    assert(!stat.isSymbolicLink(), `Symlink: ${file}`);
    if (stat.isDirectory()) walk(file);
    else {
      assert(stat.isFile(), `Nonregular file: ${file}`);
      dashboard.push({ file, bytes: readFileSync(file) });
    }
  }
}
walk(join(directory, 'dashboard'));
const total = dashboard.reduce((n, file) => n + file.bytes.length, 0);
assert(dashboard.length <= 400 && total <= 4 * 1024 * 1024, 'Dashboard caps');
for (const extension of ['.html', '.css', '.js']) assert(dashboard.some(file => extname(file.file) === extension), `Missing ${extension}`);
for (const file of dashboard) {
  const source = file.bytes.toString('utf8');
  if (extname(file.file) === '.html') {
    assert(!/\b[\w:-]+\s*=\s*["'][^"']*https?:\/\//i.test(source), `Network HTML attribute in ${file.file}`);
    for (const style of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) assert(!/https?:\/\//i.test(style[1]), 'Network inline CSS');
  }
  if (extname(file.file) === '.css') assert(!/https?:\/\//i.test(source), `Network CSS in ${file.file}`);
  if (/\.m?js$/.test(file.file)) assert(!/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["']https?:\/\//i.test(source), `Network JS import in ${file.file}`);
}

function imageSize(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  assert(bytes[0] === 255 && bytes[1] === 216, 'Not PNG/JPEG');
  let offset = 2;
  while (offset < bytes.length) {
    assert(bytes[offset++] === 255, 'Malformed JPEG marker');
    while (bytes[offset] === 255) offset++;
    const marker = bytes[offset++];
    if (marker === 217 || marker === 218) break;
    const length = bytes.readUInt16BE(offset);
    if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    offset += length;
  }
  throw new Error('JPEG has no frame dimensions');
}
const screenshots = readdirSync(join(directory, 'screenshots')).filter(name => !name.startsWith('.'));
assert(screenshots.length >= 3 && screenshots.length <= 4, 'Require 3–4 screenshots');
const evidence = screenshots.map(name => {
  const bytes = readFileSync(join(directory, 'screenshots', name));
  const { width, height } = imageSize(bytes);
  assert(bytes.length <= 524288, `Screenshot too large: ${name}`);
  assert(Math.min(width, height) >= 800 && Math.max(width, height) <= 1440, `Screenshot dimensions: ${name}`);
  return { name, width, height, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
const expected = buildDossier(directory, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
const actual = readFileSync(join(directory, 'dossier.json'));
assert(actual.equals(Buffer.from(expected)), 'Dossier must match buildDossier byte for byte');
assert(actual.length <= 1.5 * 1024 * 1024, 'Dossier exceeds competition 1.5 MiB cap');
const dossier = JSON.parse(actual);
for (const file of dashboard.filter(file => /\.(?:html|css|js|json|mjs|svg|md|txt)$/.test(file.file))) {
  assert(dossier.text.includes(file.bytes.toString('utf8').trimEnd()), `Dossier truncates ${relative(directory, file.file)}`);
}
const covered = snapshot.watchlist.filter(slug => board.some(row => row.slug === slug)).length;
const report = {
  result: 'pass', kind: 'local-artifact-validation',
  checks: ['dashboard_files', 'board_file', 'sorted_by_value', 'coverage', 'farm_steps', 'screenshots', 'dossier_matches'],
  ranked_rows: board.length, watchlist_coverage: `${covered}/${snapshot.watchlist.length}`,
  dashboard_bytes: total, source_text_bytes: Buffer.byteLength(dossier.text), dossier_bytes: actual.length,
  board_sha256: createHash('sha256').update(boardBytes).digest('hex'),
  dossier_sha256: createHash('sha256').update(actual).digest('hex'), screenshots: evidence
};
const rendered = JSON.stringify(report, null, 2) + '\n';
if (process.argv[3]) writeFileSync(process.argv[3], rendered);
console.log(rendered);
