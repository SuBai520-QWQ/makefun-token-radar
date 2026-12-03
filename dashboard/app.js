/* One sealed snapshot, one shared engine. Every number and farm step comes from it. */
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = (n) => typeof n === 'number' && n > 0 ? new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',notation:'compact',maximumFractionDigits:2}).format(n) : 'Not reported';
  const fullMoney = (n) => typeof n === 'number' && n > 0 ? new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',maximumFractionDigits:0}).format(n) : 'Not reported';
  const pct = (n) => typeof n === 'number' && Number.isFinite(n) ? `${n > 0 ? '+' : ''}${n.toFixed(1)}%` : 'Not reported';
  const fixed = (n, digits=3) => typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : 'Unknown';
  const changeClass = (n) => n == null ? 'neutral' : n >= 0 ? 'positive' : 'negative';
  const dateLabel = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  if (!window.RADAR || !window.SNAPSHOT || !globalThis.RadarEngine) {
    $('#main').innerHTML = '<div class="error-panel"><h1>Snapshot data is missing.</h1><p>Run the entry with its sealed snapshot, then open the generated dashboard/index.html. The generated data.js must stay beside the dashboard folder.</p></div>';
    return;
  }
  const snapshot = window.SNAPSHOT;
  let radar = window.RADAR;
  const defaults = {universe:'unrecorded',scope:'all',search:'',chain:'',category:'',floor:0,sort:'rank',direction:1,page:1};
  const state = {...defaults};
  const pageSize = 15;
  let lastProtocol = null;
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0,2).map((s)=>s[0]).join('').toUpperCase();
  const icon = row => `<span class="protocol-icon" aria-hidden="true">${escape(initials(row.name))}</span>`;
  const gas = (plan) => plan ? `$${plan.gas_low_usd ?? plan.gas_budget_usd}–${plan.gas_high_usd ?? plan.gas_budget_usd}` : 'Unestimated';
  const values = () => state.universe === 'recorded' ? radar.live : state.universe === 'excluded' ? radar.excluded : radar.rows;
  function populateFilters() {
    const protocols = [...radar.rows, ...radar.live, ...radar.excluded];
    $('#chain-filter').innerHTML = '<option value="">All chains</option>' + [...new Set(protocols.flatMap((r)=>r.chains))].sort().map((x)=>`<option>${escape(x)}</option>`).join('');
    $('#category-filter').innerHTML = '<option value="">All categories</option>' + [...new Set(protocols.map((r)=>r.category).filter(Boolean))].sort().map((x)=>`<option>${escape(x)}</option>`).join('');
  }
  function boardHash() {
    const p = new URLSearchParams();
    if (state.universe !== 'unrecorded') p.set('universe',state.universe);
    if (state.scope !== 'all') p.set('scope',state.scope);
    if (state.search) p.set('search',state.search);
    if (state.chain) p.set('chain',state.chain);
    if (state.category) p.set('category',state.category);
    if (state.floor) p.set('floor',String(state.floor));
    if (state.sort !== 'rank') p.set('sort',state.sort);
    if (state.direction !== 1) p.set('direction',String(state.direction));
    if (state.page !== 1) p.set('page',String(state.page));
    return p.size ? `#${p}` : '#board';
  }
  function persistFilters() { history.replaceState(null,'',boardHash()); }
  function resetFilters() {
    Object.assign(state,{scope:'all',search:'',chain:'',category:'',floor:0,page:1});
    renderBoard(); persistFilters();
  }
  function filteredRows() {
    const needle = state.search.trim().toLocaleLowerCase();
    const rows = values().filter((r)=> {
      if (state.universe === 'unrecorded' && state.scope === 'watchlist' && !r.watchlist) return false;
      if (state.universe === 'unrecorded' && state.scope === 'early' && (r.watchlist || r.tvl_usd >= radar.floor_usd)) return false;
      return (!needle || `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLocaleLowerCase().includes(needle)) && (!state.chain || r.chains.includes(state.chain)) && (!state.category || r.category === state.category) && r.tvl_usd >= state.floor;
    });
    const key = state.sort === 'implied_value_usd' && state.universe !== 'unrecorded' ? 'mcap_usd' : state.sort;
    return rows.sort((a,b)=> {
      const av = a[key]; const bv = b[key];
      if (av == null && bv != null) return 1;
      if (bv == null && av != null) return -1;
      const d = typeof av === 'string' ? av.localeCompare(bv) : (av ?? 0) - (bv ?? 0);
      return d * state.direction || a.slug.localeCompare(b.slug);
    });
  }
  function drawDistribution() {
    const rows = radar.rows;
    const xs = rows.map((r)=>Math.log10(Math.max(1,r.tvl_usd)));
    const ys = rows.map((r)=>Math.log10(Math.max(1,r.implied_value_usd)));
    const minX = Math.floor(Math.min(...xs)); const maxX = Math.ceil(Math.max(...xs));
    const minY = Math.floor(Math.min(...ys)); const maxY = Math.ceil(Math.max(...ys));
    const x = (v) => 47 + (Math.log10(Math.max(1,v)) - minX) / Math.max(1,maxX-minX) * 405;
    const y = (v) => 128 - (Math.log10(Math.max(1,v)) - minY) / Math.max(1,maxY-minY) * 104;
    const lines = [];
    for (let i=minX;i<=maxX;i++) lines.push(`<line class="chart-grid" x1="${x(10**i)}" x2="${x(10**i)}" y1="24" y2="128"/><text class="chart-label" x="${x(10**i)}" y="143" text-anchor="middle">${money(10**i)}</text>`);
    for (let i=minY;i<=maxY;i++) lines.push(`<line class="chart-grid" x1="47" x2="452" y1="${y(10**i)}" y2="${y(10**i)}"/><text class="chart-label" x="39" y="${y(10**i)+3}" text-anchor="end">${money(10**i)}</text>`);
    const points = [...rows].reverse().map((r)=>`<circle class="chart-point ${r.watchlist ? 'watch' : ''}" cx="${x(r.tvl_usd).toFixed(2)}" cy="${y(r.implied_value_usd).toFixed(2)}" r="${r.watchlist ? 3.1 : 2.2}"><title>${escape(r.name)}: ${money(r.tvl_usd)} TVL, ${money(r.implied_value_usd)} implied value</title></circle>`).join('');
    $('#distribution-chart').innerHTML = `<svg viewBox="0 0 470 162" role="img" aria-label="Scatterplot of ${rows.length} ranked protocols: TVL on the horizontal logarithmic axis and implied token value on the vertical logarithmic axis. Blue dots are watchlist members."><text class="chart-label" x="47" y="12">Implied token value</text>${lines.join('')}${points}<text class="chart-label" x="452" y="159" text-anchor="end">Protocol TVL</text></svg>`;
  }
  function farmMeta(row) {
    if (!row.plan) return '';
    if (row.plan.mode === 'watch-only') return 'Watch only · verify access before funding';
    return `$${row.plan.capital_usd} capital · ${gas(row.plan)} gas budget · ${row.plan.hold_days}d review`;
  }
  function renderRow(r) {
    const ranked = state.universe === 'unrecorded';
    const value = ranked ? r.implied_value_usd : r.mcap_usd;
    const action = r.plan?.action || r.excluded_reason || 'Verify product access and documentation before funding.';
    return `<tr data-slug="${escape(r.slug)}"><td class="rank-cell">${ranked ? r.rank : '—'}</td><td class="identity-cell"><div class="row-identity">${icon(r)}<div><button class="protocol-name" data-protocol="${escape(r.slug)}">${escape(r.name)}</button><span class="protocol-sub">${escape(r.category ?? 'Category unreported')}<br>${escape(r.chains[0] ?? 'Chain unreported')}${r.chains.length > 1 ? ` +${r.chains.length-1}` : ''}${ranked && r.watchlist ? ' · Watchlist' : ''}</span></div></div></td><td class="numeric value-cell"><span class="value">${money(value)}</span>${ranked ? `<span class="range">${money(r.low_value_usd)}–${money(r.high_value_usd)}</span>` : '<span class="range">Recorded market cap</span>'}</td><td class="numeric tvl-cell">${money(r.tvl_usd)}</td><td class="numeric growth-cell ${changeClass(r.change_7d)}">${pct(r.change_7d)}</td><td class="farm-cell"><span class="farm-action">${escape(action)}</span><span class="farm-meta">${escape(farmMeta(r))}</span></td><td class="open-cell"><button class="open-button" data-protocol="${escape(r.slug)}" aria-label="Open ${escape(r.name)} research">›</button></td></tr>`;
  }
  function renderBoard() {
    document.body.dataset.universe = state.universe;
    $('#sidebar-date').textContent = dateLabel(radar.as_of);
    const changed = Object.keys(radar.settings).some(k => radar.settings[k] !== window.RADAR.settings[k]);
    $('#snapshot-label').textContent = `Sealed snapshot · ${dateLabel(radar.as_of)}${changed ? ' · Custom scenario' : ''}`;
    $('#coverage').innerHTML = `<span><strong>${radar.summary.covered}/${radar.summary.watchlist}</strong> watchlist covered</span><span><strong>${radar.rows.length}</strong> ranked candidates</span><span><strong>${radar.summary.early}</strong> beyond watchlist</span>`;
    $('#candidate-count').textContent = radar.rows.length;
    $('#live-count').textContent = radar.live.length;
    $('#excluded-count').textContent = radar.excluded.length;
    $('#source-line').textContent = radar.source;
    $('#search').value = state.search; $('#chain-filter').value = state.chain; $('#category-filter').value = state.category; $('#tvl-filter').value = String(state.floor);
    document.querySelectorAll('[data-universe]').forEach((b)=>{ const on=b.dataset.universe===state.universe; b.classList.toggle('selected',on); b.setAttribute('aria-pressed',String(on)); });
    document.querySelectorAll('[data-scope]').forEach((b)=>{ const on=b.dataset.scope===state.scope; b.classList.toggle('selected',on); b.setAttribute('aria-pressed',String(on)); });
    $('.scope-tabs').hidden = state.universe !== 'unrecorded';
    const labels = {rank:'Rank',name:'Protocol',implied_value_usd:state.universe==='unrecorded'?'Implied value':'Market cap',tvl_usd:'TVL',change_7d:'7d TVL'};
    document.querySelectorAll('[data-sort]').forEach((button) => {
      const active = button.dataset.sort === state.sort;
      button.innerHTML = `${labels[button.dataset.sort]} <span aria-hidden="true">${active ? state.direction===1 ? '↑' : '↓' : '↕'}</span>`;
      button.disabled = button.dataset.sort==='rank' && state.universe!=='unrecorded';
      button.parentElement.setAttribute('aria-sort',active ? state.direction===1 ? 'ascending' : 'descending' : 'none');
    });
    const rows = filteredRows(); const pages = Math.max(1,Math.ceil(rows.length/pageSize)); state.page = Math.min(state.page,pages);
    const start = (state.page-1)*pageSize;
    $('#protocol-rows').innerHTML = rows.slice(start,start+pageSize).map(renderRow).join('');
    $('#empty-state').hidden = rows.length > 0;
    $('#result-count').textContent = `${rows.length} of ${values().length} protocols`;
    $('#page-summary').textContent = rows.length ? `Showing ${start+1}–${Math.min(start+pageSize,rows.length)} of ${rows.length} · ranks belong to the full model` : 'No matching protocols';
    $('#page-number').textContent = `${state.page} / ${pages}`;
    $('#previous-page').disabled = state.page===1; $('#next-page').disabled=state.page===pages;
    drawDistribution();
  }
  const fact = (label,value) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`;
  function renderDetail(slug) {
    const r = [...radar.rows, ...radar.live, ...radar.excluded].find(row => row.slug === slug);
    const back = '<button class="back-button" data-back>‹ Back to launch board</button>';
    if (!r) {
      $('#detail-view').innerHTML = `${back}<h1 id="detail-title" tabindex="-1">Protocol not found.</h1>`;
      return;
    }
    const ranked = r.status === 'unrecorded';
    const model = r.model || {}, plan = r.plan;
    const panel = (title, body) => `<section class="panel"><h2>${escape(title)}</h2>${body}</section>`;
    const metric = (label, value, note, style = '') => `
      <div><dt>${label}</dt><dd class="${style}">${escape(value)}</dd><small>${escape(note)}</small></div>`;
    const peers = snapshot.protocols.filter(p => p.category === r.category && p.mcap_usd > 0 && (p.symbol || p.gecko_id))
      .sort((a, b) => b.tvl_usd - a.tvl_usd).slice(0, 4);
    const peerContext = peers.length ? `
      <p class="lede">Snapshot examples; raw ratios before the model’s winsorization and shrinkage.</p>
      <table class="peer-list"><thead><tr><th>Protocol</th><th class="numeric">MCap / TVL</th></tr></thead>
      <tbody>${peers.map(p => `<tr><td>${escape(p.name)}</td><td class="numeric">${fixed(p.mcap_usd / p.tvl_usd, 2)}×</td></tr>`).join('')}</tbody></table>`
      : '<p class="detail-note">No positive-cap peer in this category; the model uses its global fallback.</p>';
    const valuation = ranked ? panel('How this value is built', `
      <p class="lede">Sealed observations × disclosed assumptions.</p>
      <div class="scenario-range"><div class="scenario-labels">
        <span>Low sensitivity<strong>${money(r.low_value_usd)}</strong></span>
        <span>Base case<strong>${money(r.implied_value_usd)}</strong></span>
        <span>High sensitivity<strong>${money(r.high_value_usd)}</strong></span>
      </div><div class="range-line"></div><p>Sensitivity cases, not confidence bounds or forecasts.</p></div>
      <div class="equation">${money(r.tvl_usd)} TVL × ${fixed(model.base_multiple)} peer multiple<br>
        × ${fixed(model.growth_multiplier)} growth × ${fixed(model.maturity_multiplier)} maturity
        ${radar.settings.valuation_scale !== 1 ? `× ${fixed(radar.settings.valuation_scale, 2)} scale` : ''}<br>
        <strong>= ${fullMoney(r.implied_value_usd)} implied token value</strong>
      </div>
      <dl class="factor-list">
        ${fact('Peer basis', model.peer_source)}
        ${fact('Category peers', model.peer_count)}
        ${fact('Growth after clamping', `${fixed(model.clamped_growth, 1)}%`)}
        ${fact('Tracking age', r.age_days == null ? `Unknown; assumes ${model.age_assumed_days} days` : `${r.age_days} days`)}
        ${fact('Listed since', r.listed_at ?? 'Unreported')}
      </dl>
      <p class="detail-note">${escape(radar.methodology.peer_method)}</p>
      <button class="text-button" data-nav="method">Inspect and change the assumptions</button>`) + panel('Recorded category peers', peerContext)
      : panel(r.status === 'recorded' ? 'A recorded token, kept separate' : 'Why this record is set aside', `
        <p>${escape(r.excluded_reason || 'A token identifier or market-cap record is present; no hypothetical launch value is assigned.')}</p>
        <dl class="factor-list">
          ${fact('Symbol', r.symbol ?? 'Unreported')}
          ${fact('CoinGecko ID', r.gecko_id ?? 'Unreported')}
          ${fact('Market cap', fullMoney(r.mcap_usd))}
        </dl><p class="detail-note">Missing or nonpositive market cap is unreported, not zero.</p>`);
    const farming = panel(plan.mode === 'watch-only' ? 'Research before funding' : 'A conditional farm plan', `
      <p class="lede">Verify current access, supported assets and an acceptable exit before funding.</p>
      <div class="plan-budget">
        <div><span>Capital at risk</span><strong>${plan.mode === 'watch-only' ? '$0 until verified' : `$${plan.capital_usd} illustrative`}</strong></div>
        <div><span>Gas spent, estimated</span><strong>${gas(plan)} total budget</strong></div>
        <div><span>Time commitment</span><strong>${plan.setup_minutes}m + ${plan.weekly_minutes}m / week</strong></div>
      </div>
      <p class="eligibility">${escape(plan.eligibility)}</p>
      <ol class="farm-steps">${r.farm_steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>`);
    $('#detail-view').innerHTML = `${back}
      <div class="detail-heading"><div>
        <div class="detail-identity">${icon(r)}<div>
          <h1 id="detail-title" tabindex="-1">${escape(r.name)}</h1>
          <p>${escape(r.category ?? 'Unreported category')} · ${escape(plan.chain)} · ${ranked ? `Rank #${r.rank} of ${radar.rows.length}` : 'Outside launch ranking'}</p>
        </div></div>
        <div class="detail-meta">
          <span class="badge">${ranked ? 'No token recorded' : r.status === 'recorded' ? 'Token recorded' : 'Set aside'}</span>
          ${r.watchlist ? '<span class="badge">$50M+ watchlist</span>' : ''}
          <span class="badge amber">Eligibility unverified</span>
        </div>
      </div><span class="badge">Snapshot ${dateLabel(radar.as_of)}</span></div>
      <dl class="detail-metrics">
        ${metric(ranked ? 'Implied token value' : 'Recorded market cap', money(ranked ? r.implied_value_usd : r.mcap_usd), 'No launch probability modeled', 'primary-metric')}
        ${metric('Total value locked', money(r.tvl_usd), 'Snapshot observation')}
        ${metric('7-day TVL change', pct(r.change_7d), 'No trend history inferred', changeClass(r.change_7d))}
        ${metric('Time tracked', r.age_days == null ? 'Unknown' : `${r.age_days}d`, `Since ${r.listed_at ?? 'unreported listing'}`)}
      </dl>
      <div class="detail-columns"><div>${farming}
        ${panel('What could invalidate the plan', `<ul class="risks">${plan.risks.map(risk => `<li>${escape(risk)}</li>`).join('')}</ul><p class="detail-note">Budgets are estimates. Fees are spent; capital may be lost.</p>`)}
      </div><div>${valuation}</div></div>
      <p class="detail-source">${escape(r.slug)} · Chains: ${escape(r.chains.join(', ') || 'Unreported')}<br>${escape(radar.source)}</p>`;
  }
  function renderMethod(message = '') {
    const m = radar.methodology, s = radar.settings;
    const explanations = [
      ['Peer multiple', m.peer_method], ['Bounded growth', m.growth_method],
      ['Tracking age', m.maturity_method], ['Sensitivity range', m.range_method]
    ];
    const controls = [
      ['Overall valuation scale', 'scale', 'valuation_scale', .5, 1.5, '×'],
      ['Growth weight', 'growth', 'growth_weight', 0, 1, ''],
      ['Maturity weight', 'maturity', 'maturity_weight', 0, .6, '']
    ];
    const changed = Object.keys(s).some(key => s[key] !== window.RADAR.settings[key]);
    $('#method-view').innerHTML = `
      <button class="back-button" data-back>‹ Back to launch board</button>
      <div class="method-heading"><h1 id="method-title" tabindex="-1">A value you can take apart.</h1>
        <p>Snapshot observations supply TVL, growth, tracking dates and token peers. The entry supplies the assumptions.</p>
      </div>
      <div class="method-columns"><div>
        <section class="panel method-copy"><h2>The model</h2>
          <p class="lede">${escape(m.version)} · ${m.peer_count} positive-cap peers</p>
          <code>${escape(m.formula)}</code>
          ${explanations.map(([title, body]) => `<h3>${title}</h3><p>${escape(body)}</p>`).join('')}
        </section>
        <section class="panel"><h2>Limits of the observation</h2>
          <ul class="method-limitations">${m.limitations.map(x => `<li>${escape(x)}</li>`).join('')}</ul>
        </section>
      </div><aside>
        <section class="panel method-controls"><h2>Change the assumptions</h2>
          <p class="lede">Recompute every candidate. Ranks always belong to the full model.</p>
          <form id="model-form">
            ${controls.map(([label, id, key, min, max, suffix]) => `
              <label><span>${label}<output id="${id}-output">${s[key].toFixed(2)}${suffix}</output></span>
                <input id="model-${id}" type="range" min="${min}" max="${max}" step="0.05" value="${s[key]}">
              </label>`).join('')}
            <button class="primary" type="submit" data-testid="model-apply">Recalculate all candidates</button>
            <button type="button" class="text-button" id="reset-model">Restore submitted model</button>
          </form>
          <p class="model-state" role="status">${escape(message || (changed ? 'Custom scenario; board.json retains submitted defaults.' : 'Showing the submitted model.'))}</p>
        </section>
        <section class="panel"><h2>Reading the universe</h2><dl class="factor-list">
          ${fact('Snapshot records', radar.summary.universe)}
          ${fact('Ranked candidates', radar.rows.length)}
          ${fact('Watchlist covered', `${radar.summary.covered} / ${radar.summary.watchlist}`)}
          ${fact('Token recorded', radar.live.length)}
          ${fact('Set aside', radar.excluded.length)}
        </dl><p class="detail-note">Watchlist coverage is the floor. Earlier candidates broaden the search.</p></section>
      </aside></div>`;
    for (const [, id, , , , suffix] of controls) {
      $(`#model-${id}`).addEventListener('input', () => {
        $(`#${id}-output`).textContent = Number($(`#model-${id}`).value).toFixed(2) + suffix;
      });
    }
    $('#model-form').addEventListener('submit', event => {
      event.preventDefault();
      const settings = Object.fromEntries(controls.map(([, id, key]) => [key, Number($(`#model-${id}`).value)]));
      radar = RadarEngine.buildRadar(snapshot, settings);
      renderBoard();
      renderMethod('All candidates recalculated. Open the board to inspect new values.');
    });
    $('#reset-model').addEventListener('click', () => {
      radar = window.RADAR;
      renderBoard();
      renderMethod('Submitted model restored.');
    });
  }
  function showView(view) {
    for (const id of ['board','detail','method']) $(`#${id}-view`).hidden = id!==view;
    $('#nav-board').classList.toggle('active',view!=='method'); $('#nav-method').classList.toggle('active',view==='method');
    $('#breadcrumb').textContent = view==='detail' ? 'Protocol research' : view==='method' ? 'Model & assumptions' : 'Launch board';
  }
  function route(focus=false) {
    const hash=location.hash.slice(1); const params=new URLSearchParams(hash);
    if (params.has('protocol')) { lastProtocol=params.get('protocol');renderDetail(lastProtocol);showView('detail');if(focus)$('#detail-title')?.focus(); }
    else if (hash==='method') {renderMethod();showView('method');if(focus)$('#method-title')?.focus();}
    else {
      Object.assign(state, defaults);
      if (params.has('universe') && ['recorded','excluded','unrecorded'].includes(params.get('universe'))) state.universe=params.get('universe');
      if (params.has('scope') && ['all','early','watchlist'].includes(params.get('scope'))) state.scope=params.get('scope');
      for (const key of ['search','chain','category']) if(params.has(key))state[key]=params.get(key);
      if(params.has('floor') && Number.isFinite(Number(params.get('floor'))))state.floor=Math.max(0,Number(params.get('floor')));
      if (['rank','name','implied_value_usd','tvl_usd','change_7d'].includes(params.get('sort'))) state.sort=params.get('sort');
      if (params.get('direction')==='-1') state.direction=-1;
      if (Number.isInteger(Number(params.get('page'))) && Number(params.get('page'))>0) state.page=Number(params.get('page'));
      renderBoard();showView('board');if(focus && lastProtocol){const b=[...document.querySelectorAll('[data-protocol]')].find((el)=>el.dataset.protocol===lastProtocol);b?.focus();}
    }
    window.scrollTo(0,0);
  }
  document.addEventListener('click',(e)=> {
    const button=e.target.closest('button');if(!button)return;
    if(button.dataset.protocol){location.hash=`protocol=${encodeURIComponent(button.dataset.protocol)}`;return;}
    if(button.dataset.nav){location.hash=button.dataset.nav==='method'?'method':boardHash();return;}
    if(button.hasAttribute('data-back')){location.hash=boardHash();return;}
    if(button.dataset.universe){state.universe=button.dataset.universe;state.page=1;state.sort=state.universe==='unrecorded'?'rank':'tvl_usd';state.direction=state.universe==='unrecorded'?1:-1;renderBoard();persistFilters();return;}
    if(button.dataset.scope){state.scope=button.dataset.scope;state.page=1;renderBoard();persistFilters();return;}
    if(button.dataset.sort){if(state.sort===button.dataset.sort)state.direction*=-1;else{state.sort=button.dataset.sort;state.direction=state.sort==='rank'||state.sort==='name'?1:-1;}state.page=1;renderBoard();persistFilters();return;}
  });
  $('#search').addEventListener('input',()=>{state.search=$('#search').value;state.page=1;renderBoard();persistFilters();});
  for (const [selector,key] of [['#chain-filter','chain'],['#category-filter','category'],['#tvl-filter','floor']]) $(selector).addEventListener('change',()=>{state[key]=key==='floor'?Number($(selector).value):$(selector).value;state.page=1;renderBoard();persistFilters();});
  $('#reset-filters').addEventListener('click',resetFilters);$('#empty-reset').addEventListener('click',resetFilters);
  $('#previous-page').addEventListener('click',()=>{state.page--;renderBoard();persistFilters();$('#protocol-table').scrollIntoView({block:'start'});});
  $('#next-page').addEventListener('click',()=>{state.page++;renderBoard();persistFilters();$('#protocol-table').scrollIntoView({block:'start'});});
  $('.skip').addEventListener('click',(event)=>{event.preventDefault();$('#main').focus();});
  document.addEventListener('keydown',(e)=>{if(e.key==='Escape'&&!$('#detail-view').hidden)location.hash=boardHash();});
  window.addEventListener('hashchange',()=>route(true));
  populateFilters();route();
})();
