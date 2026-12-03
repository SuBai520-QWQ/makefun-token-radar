import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import '../dashboard/engine.js';

const { parseSnapshot, buildRadar, validateBoard, ageDays, collectPeers, valueProtocol, farmPlan } = globalThis.RadarEngine;
const snapshotPath = process.env.TOKENRADAR_SNAPSHOT ?? '/input/snapshot.json';
const text = readFileSync(snapshotPath, 'utf8');
const snapshot = parseSnapshot(text);
const clone = x => JSON.parse(JSON.stringify(x));
const candidate = { slug: 'sample', name: 'Sample', category: 'Lending', chains: ['Ethereum'],
  tvl_usd: 100000000, change_7d: 10, mcap_usd: null, listed_at: '2025-11-14', gecko_id: null, symbol: null };

test('sealed universe is partitioned, every watchlist member ranked, and rows satisfy gate invariants', () => {
  const r = buildRadar(snapshot);
  assert.equal(validateBoard(r.rows, snapshot), true);
  assert.equal(r.rows.length, 196);
  assert.equal(r.summary.covered, 40);
  assert.equal(r.rows.length + r.live.length + r.excluded.length, 758);
  assert.equal(new Set([...r.rows, ...r.live, ...r.excluded].map(p => p.slug)).size, 758);
  assert.ok(r.rows.every(p => p.status === 'unrecorded'));
  assert.ok(r.rows.every(p => p.low_value_usd <= p.implied_value_usd && p.implied_value_usd <= p.high_value_usd));
  assert.ok(r.rows.some(p => !p.watchlist && p.tvl_usd < snapshot.floor_usd));
});

test('model is deterministic and independent of input ordering', () => {
  const reversed = { ...snapshot, protocols: [...snapshot.protocols].reverse(), watchlist: [...snapshot.watchlist].reverse() };
  assert.deepEqual(buildRadar(reversed), buildRadar(snapshot));
});

test('TVL, growth and tracking age drive values; names never drive valuation', () => {
  const peers = collectPeers(snapshot.protocols);
  const value = p => valueProtocol(p, snapshot.as_of, peers).implied_value_usd;
  const base = value(candidate);
  assert.equal(value({ ...candidate, name: 'Unrelated name', slug: 'different' }), base);
  assert.ok(Math.abs(value({ ...candidate, tvl_usd: candidate.tvl_usd * 2 }) - 2 * base) <= 1);
  assert.ok(value({ ...candidate, change_7d: 60 }) > base);
  assert.ok(value({ ...candidate, change_7d: -20 }) < base);
  assert.ok(value({ ...candidate, listed_at: '2023-01-01' }) > base);
  assert.ok(value({ ...candidate, listed_at: '2026-11-01' }) < base);
});

test('unreported age/growth are visible neutral assumptions and extreme growth is bounded', () => {
  const peers = collectPeers(snapshot.protocols);
  const model = p => valueProtocol(p, snapshot.as_of, peers);
  assert.equal(ageDays('2026-11-14', '2026-11-13'), 1);
  assert.equal(ageDays('2026-11-14', '2026-11-20'), 0);
  assert.equal(ageDays('2026-11-14', '2026-02-30'), null);
  const missing = model({ ...candidate, listed_at: null, change_7d: null });
  assert.equal(missing.age_days, null);
  assert.equal(missing.model.age_assumed_days, 365);
  assert.equal(missing.model.missing_growth, true);
  assert.equal(missing.model.growth_multiplier, 1);
  assert.equal(model({ ...candidate, change_7d: 10000 }).model.growth_multiplier, 1.5);
  assert.equal(model({ ...candidate, change_7d: -10000 }).model.growth_multiplier, 0.7);
});

test('token peer identities are deduplicated and nonpositive market caps never price peers', () => {
  const peer = { ...candidate, symbol: 'P', gecko_id: 'peer', mcap_usd: 50000000 };
  const peers = collectPeers([peer, { ...peer, slug: 'other-pool', tvl_usd: 90000000 },
    { ...peer, slug: 'negative', symbol: 'N', gecko_id: 'negative', mcap_usd: -1 },
    { ...peer, slug: 'zero', symbol: 'Z', gecko_id: 'zero', mcap_usd: 0 }]);
  assert.equal(peers.peers.length, 1);
  assert.equal(peers.median, 0.5);
  const v = valueProtocol(candidate, snapshot.as_of, peers);
  assert.equal(v.model.peer_count, 1);
  assert.equal(v.model.shrinkage, 1 / 6);
  const fallback = valueProtocol({ ...candidate, category: 'Absent category' }, snapshot.as_of, peers);
  assert.equal(fallback.model.peer_source, 'Global fallback');
  assert.equal(fallback.model.base_multiple, 0.5);
  const empty = valueProtocol(candidate, snapshot.as_of, collectPeers([]));
  assert.equal(empty.model.base_multiple, 0.25);
  assert.ok(empty.low_value_usd < empty.implied_value_usd && empty.high_value_usd > empty.implied_value_usd);
});

test('scenario controls recalculate the same engine and preserve ranking invariants', () => {
  const base = buildRadar(snapshot), scaled = buildRadar(snapshot, { valuation_scale: 2 });
  assert.deepEqual(scaled.rows.map(p => p.slug), base.rows.map(p => p.slug));
  for (let i = 0; i < base.rows.length; i++) assert.ok(Math.abs(scaled.rows[i].implied_value_usd - 2 * base.rows[i].implied_value_usd) <= 1);
  assert.equal(validateBoard(scaled.rows, snapshot), true);
  assert.equal(buildRadar(snapshot, { valuation_scale: Infinity }).settings.valuation_scale, 1);
  assert.equal(buildRadar(snapshot, { growth_weight: 900 }).settings.growth_weight, 1);
});

test('farm plans distinguish capital, fees and access; unknown/restricted products stay watch-only', () => {
  const lending = farmPlan(candidate, 365);
  assert.equal(lending.plan.capital_usd, 100);
  assert.equal(lending.plan.gas_budget_usd, 60);
  assert.equal(lending.plan.chain, 'Ethereum');
  assert.match(lending.plan.action, /without borrowing/);
  const cheaper = farmPlan({ ...candidate, chains: ['Ethereum', 'Base'] }, 365);
  assert.equal(cheaper.plan.chain, 'Base');
  assert.ok(cheaper.plan.gas_budget_usd < lending.plan.gas_budget_usd);
  for (const category of ['RWA', 'Unknown product', 'Derivatives', null]) {
    const p = farmPlan({ ...candidate, category }, null).plan;
    assert.equal(p.mode, 'watch-only');
    assert.equal(p.capital_usd + p.gas_budget_usd, 0);
  }
  const unknownChain = farmPlan({ ...candidate, chains: [] }, null);
  assert.equal(unknownChain.plan.mode, 'watch-only');
  assert.match(unknownChain.plan.action, /snapshot names no chain/);
  assert.ok(!unknownChain.farm_steps.some(s => s.includes('on null')));
  for (const row of buildRadar(snapshot).rows) {
    assert.ok(row.farm_steps.every(s => s.length >= 20 && s.length <= 600));
    assert.match(row.plan.eligibility, /Unverified/);
  }
});

test('snapshot validation accepts real negative cap sentinels and rejects impossible dates/duplicates', () => {
  assert.ok(snapshot.protocols.some(p => p.mcap_usd === -1));
  const dup = clone(snapshot); dup.protocols.push(dup.protocols[0]);
  assert.throws(() => parseSnapshot(JSON.stringify(dup)), /duplicate protocol/);
  const bad = clone(snapshot); bad.protocols[0].listed_at = '2026-02-30';
  assert.throws(() => parseSnapshot(JSON.stringify(bad)), /Invalid/);
  const missing = clone(snapshot); missing.watchlist.push('not-in-snapshot');
  assert.throws(() => parseSnapshot(JSON.stringify(missing)), /Watchlist/);
});

test('entrypoint builds portable offline data and escapes script delimiters without changing names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-model-'));
  try {
    const altered = clone(snapshot), label = '</script><script>unsafe()</script>\u2028';
    altered.protocols.find(p => altered.watchlist.includes(p.slug)).name = label;
    const input = join(dir, 'snapshot.json'), output = join(dir, 'out');
    writeFileSync(input, JSON.stringify(altered));
    const result = spawnSync(process.execPath, ['main.ts', '--input', input, '--output', output, '--data-only'],
      { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const data = readFileSync(join(output, 'data.js'), 'utf8');
    assert.ok(!data.includes('</script>'));
    const sandbox = { window: {} };
    runInNewContext(data, sandbox);
    assert.ok(sandbox.window.RADAR.rows.some(p => p.name === label));
    assert.equal(sandbox.window.SNAPSHOT.protocols.length, 758);
    assert.equal(JSON.parse(readFileSync(join(output, 'board.json'), 'utf8')).rows.length, 196);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
