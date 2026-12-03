// One transparent model shared by Node and the offline dashboard, including file:// pages.
(() => {
const modelDefaults = Object.freeze({ valuation_scale: 1, growth_weight: 0.5, maturity_weight: 0.3 });
const DAY = 86400000;
const MAX_VALUE = 100000000000000;
const OMIT_CATEGORIES = new Set(['CEX', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Stablecoin Wrapper']);
const VERSION_OR_WRAPPER = /(?:\bwrapped\b|\bstaked\b|\bstaking\b|\s(?:v\d+(?:\.\d+)?|\d+\.\d+)$)/i;
const EXCHANGE = /^(?:binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const finite = x => typeof x === 'number' && Number.isFinite(x);
const amount = x => Math.round(clamp(x, 1, MAX_VALUE));

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const n = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === s;
}

function ageDays(asOf, listedAt) {
  return validDate(asOf) && validDate(listedAt)
    ? Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(listedAt)) / DAY)) : null;
}

function parseSnapshot(text) {
  const s = JSON.parse(text);
  if (!s || typeof s !== 'object' || !validDate(s.as_of) || typeof s.source !== 'string'
      || !Number.isSafeInteger(s.floor_usd) || s.floor_usd < 1 || !Array.isArray(s.protocols)
      || !Array.isArray(s.watchlist)) throw new Error('Snapshot header is invalid.');
  const seen = new Set();
  for (const p of s.protocols) {
    if (!p || typeof p.slug !== 'string' || !/^[^\s]{1,128}$/.test(p.slug) || seen.has(p.slug)
        || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 250
        || !Number.isSafeInteger(p.tvl_usd) || p.tvl_usd < 0 || !Array.isArray(p.chains)
        || p.chains.some(c => typeof c !== 'string') || !(p.category === null || typeof p.category === 'string')
        || !(p.change_7d === null || finite(p.change_7d)) || !(p.mcap_usd === null || finite(p.mcap_usd))
        || !(p.listed_at === null || validDate(p.listed_at))
        || !['symbol', 'gecko_id'].every(k => p[k] === null || typeof p[k] === 'string')) {
      throw new Error('Invalid or duplicate protocol: ' + String(p?.slug));
    }
    seen.add(p.slug);
  }
  if (new Set(s.watchlist).size !== s.watchlist.length || s.watchlist.some(k => !seen.has(k))) {
    throw new Error('Watchlist contains an unknown or duplicate slug.');
  }
  return s;
}

function tokenRecorded(p) {
  return p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
}

function exclusionReason(p) {
  if (OMIT_CATEGORIES.has(p.category)) return 'Exchange, bridge or derivative-product category';
  if (VERSION_OR_WRAPPER.test(p.name)) return 'Wrapped, staked or versioned product name';
  if (EXCHANGE.test(p.name)) return 'Exchange-branded product';
  return null;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

// One observation per recorded token identity prevents every versioned pool counting as a new peer.
function collectPeers(protocols) {
  const seen = new Set(), peers = [];
  for (const p of [...protocols].sort((a, b) => b.tvl_usd - a.tvl_usd || cmp(a.slug, b.slug))) {
    if (!tokenRecorded(p) || !finite(p.mcap_usd) || p.mcap_usd <= 0 || p.tvl_usd <= 0 || exclusionReason(p)) continue;
    const identity = p.gecko_id ? 'g:' + p.gecko_id : p.symbol ? 's:' + p.symbol.toLowerCase() : 'p:' + p.slug;
    if (seen.has(identity)) continue;
    seen.add(identity);
    peers.push({ slug: p.slug, category: p.category, ratio: p.mcap_usd / p.tvl_usd });
  }
  const ratios = peers.map(p => p.ratio).sort((a, b) => a - b);
  const p10 = quantile(ratios, 0.1) ?? 0.125;
  const p90 = quantile(ratios, 0.9) ?? 0.5;
  for (const p of peers) p.ratio = clamp(p.ratio, p10, p90);
  const global = peers.map(p => p.ratio).sort((a, b) => a - b);
  return { peers, global, median: quantile(global, 0.5) ?? 0.25, p10, p90 };
}

function multiples(category, peers) {
  const local = peers.peers.filter(p => p.category === category).map(p => p.ratio).sort((a, b) => a - b);
  const weight = local.length / (local.length + 5);
  const blend = q => {
    const g = quantile(peers.global, q) ?? (q === 0.25 ? 0.125 : q === 0.75 ? 0.5 : 0.25);
    const c = quantile(local, q) ?? g;
    return clamp(Math.exp(weight * Math.log(c) + (1 - weight) * Math.log(g)), 0.02, 4);
  };
  return { median: blend(0.5), low: blend(0.25), high: blend(0.75), count: local.length,
    local_median: quantile(local, 0.5), weight };
}

function cleanSettings(overrides) {
  const result = { ...modelDefaults };
  const limits = { valuation_scale: [0.25, 2], growth_weight: [0, 1], maturity_weight: [0, 0.6] };
  for (const [key, range] of Object.entries(limits)) {
    if (finite(overrides[key])) result[key] = clamp(overrides[key], ...range);
  }
  return result;
}

function valueProtocol(p, asOf, peers, overrides = {}) {
  const settings = cleanSettings(overrides), m = multiples(p.category, peers);
  const age = ageDays(asOf, p.listed_at), assumedAge = age ?? 365;
  const growth = clamp(p.change_7d ?? 0, -60, 100);
  const g = 1 + settings.growth_weight * growth / 100;
  const a = 1 - settings.maturity_weight + settings.maturity_weight * Math.min(assumedAge, 1095) / 1095;
  const scale = p.tvl_usd * settings.valuation_scale * g * a;
  return {
    age_days: age,
    implied_value_usd: amount(scale * m.median),
    low_value_usd: amount(scale * m.low),
    high_value_usd: amount(scale * m.high),
    model: { base_multiple: m.median, growth_multiplier: g, maturity_multiplier: a,
      peer_count: m.count, peer_source: m.count ? `${p.category ?? 'Unclassified'} + global shrinkage` : 'Global fallback',
      clamped_growth: growth, age_assumed_days: assumedAge, category_median: m.local_median,
      global_median: peers.median, shrinkage: m.weight, low_multiple: m.low, high_multiple: m.high,
      missing_growth: p.change_7d === null, missing_age: age === null }
  };
}

const CHEAP_CHAINS = ['Base', 'Arbitrum', 'Optimism', 'Polygon', 'Solana', 'Avalanche', 'BNB Chain', 'BSC'];
function chooseChain(chains) {
  return CHEAP_CHAINS.find(c => chains.includes(c)) ?? chains[0] ?? null;
}
function gasRange(chain) {
  if (chain === 'Ethereum') return [15, 60];
  if (chain && /bitcoin/i.test(chain)) return [4, 30];
  if (chain === 'Solana') return [0.2, 3];
  return [2, 12];
}

// These are planning assumptions, not observations of a protocol's current UI, minimum or rewards.
function farmPlan(p, age) {
  const chain = chooseChain(p.chains), cat = (p.category ?? '').toLowerCase();
  const capital = p.tvl_usd >= 100000000 ? 100 : 50;
  let action = '', risk = '', mode = 'conditional';
  if (cat === 'dexs') {
    action = `If ${p.name} documents a supported spot pair on ${chain}, swap $${capital} once for an asset you actually need; record the pair, slippage limit and receipt. Do not manufacture volume.`;
    risk = 'Swap slippage, asset volatility and contract loss';
  } else if (cat.includes('lending') && !cat.includes('uncollateralized')) {
    action = `If a public ${p.name} supply market accepts your asset on ${chain}, supply $${capital} without borrowing; choose a market with sufficient withdrawal liquidity and record the receipt.`;
    risk = 'Bad debt, collateral concentration and withdrawal liquidity';
  } else if (cat === 'cdp' || cat === 'collateral markets' || cat === 'collateral management') {
    action = `If ${p.name} offers a documented small vault on ${chain}, inspect its liquidation ratio before depositing $${capital}; avoid recursive borrowing and mint nothing unless the minimum and debt fees fit your budget.`;
    risk = 'Liquidation, debt fees and stable-asset depeg';
  } else if (cat.includes('yield') || cat.includes('curator') || cat.includes('allocator') || cat === 'farm' || cat === 'indexes' || cat === 'liquidity manager') {
    action = `If ${p.name} links a public vault or pool on ${chain}, inspect its underlying venue, withdrawal delay and accepted asset, then deposit $${capital}; record the vault and share receipt.`;
    risk = 'Underlying-vault contracts, lockups and strategy losses';
  } else if (cat === 'staking pool' || cat === 'restaking') {
    action = `If ${p.name} documents native-asset staking on ${chain}, stake $${capital} equivalent only after reading slashing and unbonding rules; save the position identifier and withdrawal procedure.`;
    risk = 'Slashing, unbonding delays and validator concentration';
  } else if (cat === 'derivatives' || cat === 'options' || cat === 'synthetics' || cat === 'prediction market' || cat === 'basis trading') {
    action = `If ${p.name} publishes a public testnet or non-trading deposit program on ${chain}, use that documented path first. Do not open leveraged or event-risk positions merely to seek an unconfirmed reward.`;
    risk = 'Trading losses, liquidation, settlement and regional restrictions';
    mode = 'watch-only';
  } else {
    action = `Research ${p.name}'s official ${p.category ?? 'product'} documentation and access requirements. The snapshot cannot establish a public deposit path; keep this a watch-only idea until asset support, access and exit are verified.`;
    risk = 'Access restrictions, minimum investment and unverified product mechanics';
    mode = 'watch-only';
  }
  if (!chain) {
    mode = 'watch-only';
    action = `Research ${p.name}'s supported network and official product flow before using it. The snapshot names no chain, so no funding or transaction route can be inferred.`;
  }
  const [gasLow, gasHigh] = gasRange(chain);
  const spending = mode === 'conditional';
  const hold = age !== null && age < 180 ? 42 : 28;
  const plan = { capital_usd: spending ? capital : 0, gas_budget_usd: spending ? gasHigh : 0,
    gas_low_usd: spending ? gasLow : 0, gas_high_usd: spending ? gasHigh : 0,
    hold_days: hold, setup_minutes: spending ? 35 : 40, weekly_minutes: 10,
    action, risks: [risk, 'No verified token distribution or eligibility; principal can be lost'],
    eligibility: 'Unverified. Check current official terms; no points or airdrop is inferred from TVL.',
    chain: chain ?? 'Unreported', mode };
  const steps = [
    `Verify ${p.name}'s official documentation, current token record, region, asset support and any published incentive terms on ${chain ?? 'its documented chain'}. If access or minimums cannot be verified, stop. Cost: $0. Time: 15 minutes.`,
    spending
      ? `Use a separate wallet and verify the withdrawal path before funding ${chain}. Cap exposed capital at $${capital}; reserve an assumed $${gasLow}-$${gasHigh} total network budget for setup and exit. Capital is at risk, not a fee. Time: 10 minutes.`
      : `Keep live capital and transaction spending at $0 while access and reward mechanics remain unverified. Read the documented minimum, funding and exit flow; use an official public testnet only if available. Time: 10 minutes.`,
    `${action} ${spending ? `Cost: $${capital} exposed capital plus network fees within the stated estimate.` : 'Cost: $0 live funds; testnet availability is unverified.'} Time: ${spending ? 10 : 15} minutes.`,
    `Review ${p.name} once a week for changes to asset support, withdrawal liquidity and documented terms; save dates and position identifiers. Add transactions only for genuine use, never to fabricate activity. Cost: $0 assumed incremental spending. Time: 10 minutes a week.`,
    `Reassess after ${hold} days; this is a planning review window, not a claimed qualification period. ${spending ? 'Leave only the chosen risk budget exposed and exit early if its risks change.' : 'Remain watch-only unless public access and an acceptable exit are documented.'} Cost: no new capital assumed. Time: 10 minutes.`,
    spending
      ? `At review, withdraw, redeem or reverse the documented position and record realized fees and any loss; allow for lockups, and remove approvals if the chain supports them. Exit gas is included in the estimate, not guaranteed. Time: 10 minutes plus any protocol delay.`
      : `Record whether a public low-risk route has become available; if not, archive this idea without a transaction. Check only official reward notices and keep expected airdrop income at $0. Cost: $0. Time: 5 minutes.`
  ];
  return { plan, farm_steps: steps };
}

function buildRadar(snapshot, overrides = {}) {
  const settings = cleanSettings(overrides), watch = new Set(snapshot.watchlist);
  const peers = collectPeers(snapshot.protocols), rows = [], live = [], excluded = [];
  for (const p of snapshot.protocols) {
    const age = ageDays(snapshot.as_of, p.listed_at), farm = farmPlan(p, age);
    if (tokenRecorded(p) && !watch.has(p.slug)) {
      live.push({ ...p, age_days: age, status: 'recorded', watchlist: false, ...farm });
    } else if (watch.has(p.slug) || !exclusionReason(p)) {
      rows.push({ ...p, status: tokenRecorded(p) ? 'recorded' : 'unrecorded', watchlist: watch.has(p.slug),
        ...valueProtocol(p, snapshot.as_of, peers, settings), ...farm });
    } else {
      excluded.push({ ...p, age_days: age, status: 'excluded', watchlist: false,
        excluded_reason: exclusionReason(p), ...farm });
    }
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || cmp(a.slug, b.slug));
  rows.forEach((p, i) => { p.rank = i + 1; });
  live.sort((a, b) => (b.mcap_usd ?? -1) - (a.mcap_usd ?? -1) || cmp(a.slug, b.slug));
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd || cmp(a.slug, b.slug));
  const methodology = {
    version: 'Peer Lens 1.0',
    formula: 'TVL × peer MCap/TVL multiple × growth factor × tracking-age factor × valuation scale',
    peer_method: 'Positive-cap token peers, one observation per token identity. Ratios winsorized at global P10/P90; category quartiles shrink geometrically to the global quartiles with weight n/(n+5); multiples bounded to 0.02-4. No usable peers: assumed 0.25×, quartiles 0.125×/0.5×.',
    growth_method: 'Growth factor = 1 + growth_weight × clamp(7d TVL change, -60, 100)/100. Missing growth is neutral (0%). Default weight 0.5; no compounding or forecast.',
    maturity_method: 'Tracking-age factor = 1 - maturity_weight + maturity_weight × min(age_days,1095)/1095. Missing age assumes 365 days. Default weight 0.3. listed_at dates tracking, not launch or the start of tokenless operation.',
    range_method: 'Low/base/high use shrunken peer P25/P50/P75 with the same growth and age assumptions. Sensitivity cases, not confidence bounds, probabilities or price targets.',
    limitations: ['No token recorded is metadata, not proof that no token exists or will launch.',
      'Implied value is a conditional market-cap analogue; no token supply, FDV, price, launch probability or farmer allocation is modeled.',
      'TVL is not revenue and may be duplicated across related protocols. Family metadata is absent; extra candidates require entity verification.',
      'Farming actions, fee budgets and review windows are assumptions; current pool support, access, rewards and eligibility are unverified.',
      'A sealed 2026-11-14 snapshot cannot establish current protocol conditions.'],
    global_median: peers.median, peer_count: peers.peers.length,
    winsor_low: peers.p10, winsor_high: peers.p90
  };
  return { as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, rows, live, excluded,
    summary: { universe: snapshot.protocols.length, ranked: rows.length, watchlist: watch.size,
      covered: rows.filter(p => p.watchlist).length, early: rows.filter(p => !p.watchlist).length,
      live: live.length, excluded: excluded.length, tvl_usd: rows.reduce((sum, p) => sum + p.tvl_usd, 0),
      peer_count: peers.peers.length }, methodology, settings };
}

function validateBoard(rows, snapshot) {
  if (rows.length < 100 || rows.length > 4000) throw new Error('Board must contain 100-4000 rows.');
  const known = new Set(snapshot.protocols.map(p => p.slug)), seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const p = rows[i];
    if (!known.has(p.slug) || seen.has(p.slug)) throw new Error('Unknown or duplicate board slug: ' + p.slug);
    seen.add(p.slug);
    if (p.rank !== i + 1 || !Number.isSafeInteger(p.implied_value_usd) || p.implied_value_usd < 1
        || p.implied_value_usd > MAX_VALUE || (i > 0 && rows[i - 1].implied_value_usd < p.implied_value_usd)) {
      throw new Error('Invalid rank or value at ' + p.slug);
    }
    if (!Array.isArray(p.farm_steps) || p.farm_steps.length < 3 || p.farm_steps.length > 12
        || p.farm_steps.some(x => typeof x !== 'string' || x.trim().length < 20 || x.trim().length > 600)) {
      throw new Error('Invalid farming steps at ' + p.slug);
    }
  }
  if (snapshot.watchlist.some(slug => !seen.has(slug))) throw new Error('Board does not cover the watchlist.');
  if (new Set(rows.map(p => p.implied_value_usd)).size < 2) throw new Error('Board values do not distinguish protocols.');
  return true;
}

globalThis.RadarEngine = Object.freeze({ buildRadar, parseSnapshot, validateBoard, modelDefaults,
  ageDays, tokenRecorded, exclusionReason, collectPeers, valueProtocol, farmPlan });
})();
