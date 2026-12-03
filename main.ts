// Standard-library entrypoint. Node 22.18+ runs this erasable TypeScript directly.
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './dashboard/engine.js';
import { buildDossier } from './vendor/makefun-board.ts';

const { buildRadar, parseSnapshot, validateBoard } = (globalThis as any).RadarEngine;

const root = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name: string, fallback: string): string {
  const key = '--' + name;
  const direct = args.find(a => a.startsWith(key + '='));
  if (direct !== undefined) return direct.slice(key.length + 1);
  const at = args.indexOf(key);
  if (at < 0) return fallback;
  if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error('Missing value for ' + key);
  return args[at + 1];
}

// Escape script delimiters too, so arbitrary snapshot names stay data when viewed offline.
function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function copyPlainTree(from: string, to: string): void {
  if (!existsSync(from) || !lstatSync(from).isDirectory()) throw new Error('Missing directory: ' + from);
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from).sort()) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) throw new Error('Nonportable artifact name: ' + name);
    const source = join(from, name), target = join(to, name), st = lstatSync(source);
    if (st.isSymbolicLink()) throw new Error('Artifact links are not allowed: ' + source);
    if (st.isDirectory()) copyPlainTree(source, target);
    else if (st.isFile()) cpSync(source, target);
    else throw new Error('Non-regular artifact: ' + source);
  }
}

try {
  const input = resolve(arg('input', '/input/snapshot.json'));
  const inputFile = existsSync(input) && lstatSync(input).isDirectory() ? join(input, 'snapshot.json') : input;
  const out = resolve(arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output'));
  if (out === root || root.startsWith(out + '/') || out === dirname(inputFile)
      || ['dashboard', 'screenshots', 'vendor'].some(d => out === join(root, d) || out.startsWith(join(root, d) + '/'))) {
    throw new Error('Output must be a dedicated directory, not the repository or input directory.');
  }
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const radar = buildRadar(snapshot);
  validateBoard(radar.rows, snapshot);
  mkdirSync(out, { recursive: true });
  // Remove only our artifact paths; stale screenshots must never leak into a rebuilt dossier.
  for (const name of ['dashboard', 'screenshots', 'dossier.json']) rmSync(join(out, name), { recursive: true, force: true });
  writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: radar.rows }) + '\n');
  writeFileSync(join(out, 'data.js'), 'window.RADAR=' + jsonForScript(radar) + ';\nwindow.SNAPSHOT=' + jsonForScript(snapshot) + ';\n');
  copyPlainTree(join(root, 'dashboard'), join(out, 'dashboard'));
  if (!args.includes('--data-only')) {
    copyPlainTree(join(root, 'screenshots'), join(out, 'screenshots'));
    const shots = readdirSync(join(out, 'screenshots'));
    if (shots.length < 3 || shots.length > 4 || shots.some(n => !/\.(png|jpe?g)$/i.test(n))) {
      throw new Error('screenshots/ must hold 3-4 actual PNG/JPEG browser captures.');
    }
    const dossier = buildDossier(out, { text_max_bytes: 65536,
      screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } });
    if (Buffer.byteLength(dossier) > 1572864) throw new Error('Dossier exceeds the competition 1.5 MiB cap.');
    writeFileSync(join(out, 'dossier.json'), dossier);
  }
  process.stdout.write(`Token Radar: ${radar.rows.length} ranked; ${radar.summary.covered}/${radar.summary.watchlist} watchlist; ${radar.live.length} token records separate. Output: ${out}\n`);
} catch (error) {
  process.stderr.write('Token Radar: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
}
