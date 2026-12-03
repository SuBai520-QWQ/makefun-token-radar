// Verify the sandbox entry needs only Node and produces identical complete outputs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const scratch = mkdtempSync(join(tmpdir(), 'radar-reproduce-'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function manifest(directory, at = directory) {
  return readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const path = join(at, entry.name);
    return entry.isDirectory() ? manifest(directory, path) : [{ file: relative(directory, path), sha256: sha256(readFileSync(path)) }];
  });
}
try {
  const snapshotPath = process.env.TOKENRADAR_SNAPSHOT ?? '/input/snapshot.json';
  for (const name of ['main.ts', 'package.json', 'dashboard', 'vendor', 'screenshots']) {
    cpSync(name, join(scratch, name), { recursive: true });
  }
  mkdirSync(join(scratch, 'input'), { recursive: true });
  cpSync(snapshotPath, join(scratch, 'input', 'snapshot.json'));
  assert(!existsSync(join(scratch, 'node_modules')));
  for (const output of ['first', 'second']) {
    const run = spawnSync(process.execPath, ['main.ts', '--input', 'input/snapshot.json', '--output', output],
      { cwd: scratch, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  }
  const files = manifest(join(scratch, 'first'));
  assert.deepEqual(files, manifest(join(scratch, 'second')), 'Runs differ');
  assert.deepEqual(files, manifest('out'), 'Isolated execution differs from the local build');
  const report = { result: 'pass', runtime: process.version, isolated_runs: 2,
    installed_runtime_dependencies: 0, file_count: files.length, manifest_sha256: sha256(JSON.stringify(files)), files };
  writeFileSync('docs/reproducibility.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ...report, files: undefined }, null, 2));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
