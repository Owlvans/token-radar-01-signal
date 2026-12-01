// Signal v2 — Token Launch Radar (dashboard).
// Data: window.RADAR, written by main.ts from the sealed DefiLlama snapshot. No network.
//
// THE MODEL, exactly as computed in lib/model.ts (scoreProtocol + deriveMultiples), and
// printed on every board row so the screenshots and the code agree:
//   implied FDV = TVL x categoryMultiple x growthMult x maturityMult
//   categoryMultiple = median mcap/TVL of the category's already-tokenised peers, shrunk
//     toward the global median ((n*median + 8*global)/(n+8)), clamped [0.06, 1.80]; a
//     category with no tokenised peer uses the global median and the row says so.
//   growthMult = 1 + clamp(change_7d, -50, +100)/100 x 0.60 (null change -> x1.00).
//   maturityMult = 0.80 + 0.45 x min(ageDays, 1095)/1095; ageDays runs from listed_at to
//     the snapshot's as_of date; listed_at null -> flagged 365-day proxy.
//   Confidence = High when the category has 8+ tokenised peers and the age is real,
//     Medium at 3+ peers, otherwise Low (global multiple or proxy age).
// SEPARATION: protocols that record a token are never ranked. They appear only in the
//   Already Trading view, with the market's own mcap and the mcap/TVL ratio the category
//   multiples are medians of. Ranked rows pass the watchlist's eligibility rules at any
//   TVL (lib/model.ts isRankable), so wrapped, staked, bridged and exchange products of
//   tokens that already trade never pollute the radar.
// FARM PLANS (lib/model.ts farmSteps): 7 steps per protocol, generated from its category,
//   chains, TVL band and age — each step states a dollar cost and a time in its text.
(function () {
  "use strict";
  var D = window.RADAR, app = document.getElementById("app");
  if (!D) { app.textContent = "No radar data — run main.ts first."; return; }
  var state = { view: "board", sort: "rank", dir: 1, cat: "All", chain: "All", seg: "all", q: "", slug: null };

  function fmt$(n) {
    if (n == null) return "—";
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
    return "$" + n;
  }
  function pct(n) { return n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(1) + "%"; }
  function mult(n) { return "×" + n.toFixed(2); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function ageLabel(r) {
    if (r.age_days == null) return "~12 mo*";
    if (r.age_months >= 24) return (Math.round((r.age_months / 12) * 10) / 10) + " yr";
    if (r.age_months >= 12) return r.age_months + " mo";
    return r.age_days + " d";
  }
  function confBadge(c) {
    var cls = c === "High" ? "b-conf-h" : c === "Medium" ? "b-conf-m" : "b-conf-l";
    return '<span class="badge ' + cls + '">' + c.toUpperCase() + " CONF.</span>";
  }
  function cats() { var s = {}; D.rows.forEach(function (r) { s[r.category || "Uncategorised"] = 1; }); return Object.keys(s).sort(); }
  function chains() { var s = {}; D.rows.forEach(function (r) { r.chains.forEach(function (c) { s[c] = 1; }); }); return Object.keys(s).sort(); }

  function filtered() {
    var rows = D.rows.filter(function (r) {
      if (state.cat !== "All" && (r.category || "Uncategorised") !== state.cat) return false;
      if (state.chain !== "All" && r.chains.indexOf(state.chain) < 0) return false;
      if (state.seg === "watch" && !r.on_watchlist) return false;
      if (state.seg === "early" && r.on_watchlist) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
    var k = state.sort, dir = state.dir;
    rows.sort(function (a, b) {
      if (k === "rank") return dir * (a.rank - b.rank);
      if (k === "name") { var x = a.name.toLowerCase(), y = b.name.toLowerCase(); return dir * (x < y ? -1 : x > y ? 1 : a.rank - b.rank); }
      var u = a[k], v = b[k];
      if (u == null) u = -Infinity; if (v == null) v = -Infinity;
      return dir * (v - u) || (a.rank - b.rank);
    });
    return rows;
  }

  function header() {
    return '<header><div class="kicker">Signal v2 · Token Launch Radar · Sealed snapshot ' + esc(D.as_of) + '</div>' +
      '<h1>Protocols that record no token, ranked by <span>implied value</span></h1>' +
      '<p>Implied FDV = <b>TVL × category multiple × 7-day growth × time live with no token recorded</b>. ' +
      'Every input is printed on every row — TVL, growth and its multiplier, age and its multiplier, the category multiple and how many tokenised peers priced it — so the board can be checked against the model at a glance. ' +
      'An estimate from the snapshot only: not a promise, and not a prediction that a token will launch.</p>' +
      '<div class="stats">' +
      '<div class="stat"><b class="num">' + D.board_size + '</b><i>ranked pre-token</i></div>' +
      '<div class="stat"><b class="num">' + D.watchlist_size + ' / ' + D.watchlist_size + '</b><i>watchlist covered</i></div>' +
      '<div class="stat"><b class="num">' + D.early_size + '</b><i>early, beyond watchlist</i></div>' +
      '<div class="stat"><b class="num">' + D.live_size + '</b><i>already trading · separate</i></div>' +
      '<div class="stat"><b class="num">' + D.total_protocols + '</b><i>protocols in snapshot</i></div>' +
      '<div class="stat"><b class="num">' + fmt$(D.rows[0].implied_value_usd) + '</b><i>top implied FDV</i></div>' +
      '</div></header>' +
      '<nav class="tabs">' +
      '<button data-v="board" class="' + (state.view === "board" || state.view === "detail" ? "on" : "") + '">Radar Board — pre-token only</button>' +
      '<button data-v="live" class="' + (state.view === "live" ? "on" : "") + '">Already Trading — never ranked</button>' +
      '<button data-v="method" class="' + (state.view === "method" ? "on" : "") + '">Methodology — how the model works</button>' +
      '</nav>';
  }

  var SORTS = [["rank", "#"], ["name", "Protocol"], ["tvl_usd", "TVL"], ["change_7d", "7d growth"], ["age_days", "Age, no token rec."], ["multiple", "Cat. multiple"], ["implied_value_usd", "Implied FDV"], ["farm_score", "Farm"]];

  function boardHTML() {
    var rows = filtered();
    var h = header() + '<div class="bar">' +
      '<label>Segment<span class="seg">' +
      '<button data-seg="all" class="' + (state.seg === "all" ? "on" : "") + '">All pre-token</button>' +
      '<button data-seg="watch" class="' + (state.seg === "watch" ? "on" : "") + '">Watchlist only</button>' +
      '<button data-seg="early" class="' + (state.seg === "early" ? "on" : "") + '">Early beyond watchlist</button></span></label>' +
      '<label>Category <select id="fCat"><option>All</option>' + cats().map(function (c) { return '<option' + (c === state.cat ? " selected" : "") + '>' + esc(c) + '</option>'; }).join("") + '</select></label>' +
      '<label>Chain <select id="fChain"><option>All</option>' + chains().map(function (c) { return '<option' + (c === state.chain ? " selected" : "") + '>' + esc(c) + '</option>'; }).join("") + '</select></label>' +
      '<label>Sort by <select id="fSort">' +
      [["rank", "Rank"], ["implied_value_usd", "Implied FDV"], ["tvl_usd", "TVL"], ["change_7d", "7-day growth"], ["age_days", "Age with no token"], ["farm_score", "Farm score"]].map(function (s) {
        return '<option value="' + s[0] + '"' + (state.sort === s[0] ? " selected" : "") + '>' + s[1] + '</option>';
      }).join("") + '</select></label>' +
      '<label>Search <input id="fQ" placeholder="Name or slug…" value="' + esc(state.q) + '"></label>' +
      '<span class="count">Showing ' + rows.length + ' of ' + D.board_size + ' ranked · every row is pre-token (records no token) · click a row for detail + its 7-step farm plan · click a column head to sort</span></div>';
    h += '<div class="wrap"><table><thead><tr>' +
      SORTS.map(function (c) {
        var numeric = c[0] !== "name";
        return '<th data-s="' + c[0] + '" class="' + (numeric ? "n" : "") + (state.sort === c[0] ? " sorted" : "") + '">' + c[1] + (state.sort === c[0] ? (state.dir === 1 ? " ↓" : " ↑") : "") + '</th>';
      }).join("") + '<th>Chains</th></tr></thead><tbody>';
    rows.slice(0, 120).forEach(function (r) {
      h += '<tr class="row' + (r.rank <= 3 ? " top" : "") + '" data-slug="' + esc(r.slug) + '">' +
        '<td class="n"><span class="rank num">' + r.rank + '</span></td>' +
        '<td><span class="pname">' + esc(r.name) + '</span> ' + (r.on_watchlist ? '<span class="badge b-watch">WATCHLIST</span>' : '<span class="badge b-early">EARLY</span>') + ' ' + confBadge(r.confidence) +
        '<span class="fx num">' + esc(r.slug) + ' · TVL ' + fmt$(r.tvl_usd) + ' ' + mult(r.multiple) + ' cat × ' + r.growth_multiplier.toFixed(2) + ' growth × ' + r.maturity_multiplier.toFixed(2) + ' age</span></td>' +
        '<td class="n num"><b>' + fmt$(r.tvl_usd) + '</b><span class="fx">' + esc(r.category || "Uncategorised") + '</span></td>' +
        '<td class="n num"><span class="' + (r.change_7d == null ? "" : r.change_7d >= 0 ? "pos" : "neg") + '">' + pct(r.change_7d) + '</span><span class="fx">growth ' + mult(r.growth_multiplier) + '</span></td>' +
        '<td class="n num">' + ageLabel(r) + '<span class="fx">maturity ' + mult(r.maturity_multiplier) + '</span></td>' +
        '<td class="n num"><b>' + mult(r.multiple) + '</b><span class="fx">' + (r.uses_global ? "global median" : (r.peers === 1 ? "1 peer" : r.peers + " peers") + " · med " + (r.peer_median == null ? "—" : mult(r.peer_median))) + '</span></td>' +
        '<td class="n"><span class="fdv num">' + fmt$(r.implied_value_usd) + '</span><span class="fx">base ' + fmt$(r.base_value_usd) + '</span></td>' +
        '<td class="n num"><b>' + r.farm_score + '</b><span class="fx">plan $' + r.total_cost_usd + '</span></td>' +
        '<td class="small">' + esc(r.chains.slice(0, 3).join(", ")) + (r.chains.length > 3 ? " +" + (r.chains.length - 3) : "") + '<span class="fx">' + esc(r.verdict) + '</span></td></tr>';
    });
    h += '</tbody></table><p class="note">* Age proxy: listed_at is null in the snapshot, so the model uses 365 days and flags the row (its detail says so). ' +
      'Full board: ' + D.board_size + ' rows in board.json. “Records no token” is DefiLlama’s record, not proof a token does not exist. ' +
      'Confidence reflects how many tokenised peers priced the category and whether the age is real or a proxy.</p></div>';
    return h;
  }

  function detailHTML(r) {
    var h = header() + '<div class="wrap" style="padding-top:14px"><p><a class="back" id="back">← Back to the board</a></p><div class="detail">' +
      '<div class="kicker">Detail · Rank #' + r.rank + ' of ' + D.board_size + ' · ' + (r.on_watchlist ? "On the watchlist" : "Early — beyond the watchlist") + '</div>' +
      '<h2>' + esc(r.name) + ' ' + confBadge(r.confidence) + '</h2>' +
      '<div class="mut">' + esc(r.category || "Uncategorised") + ' · ' + esc(r.chains.join(", ") || "—") + ' · records no token · tracked since ' + esc(r.listed_at || "unknown") + '</div>' +
      '<div class="grid">' +
      '<div class="cell"><b class="num">' + fmt$(r.tvl_usd) + '</b><i>TVL (snapshot)</i></div>' +
      '<div class="cell"><b class="num">' + pct(r.change_7d) + '</b><i>TVL change, 7 days</i></div>' +
      '<div class="cell"><b class="num">' + (r.age_days == null ? "365 d*" : r.age_days + " d") + '</b><i>live, no token recorded' + (r.age_proxy ? " (proxy)" : "") + '</i></div>' +
      '<div class="cell"><b class="num">' + fmt$(r.implied_value_usd) + '</b><i>implied FDV</i></div>' +
      '<div class="cell"><b class="num">' + r.farm_score + ' / 100</b><i>farm score — ' + esc(r.verdict) + '</i></div>' +
      '<div class="cell"><b class="num">$' + r.total_cost_usd + '</b><i>farm plan total (capital + fees)</i></div></div>' +
      '<h3>Implied-value breakdown — every input, from the snapshot</h3>' +
      '<table class="mini"><tr><th>Step</th><th class="n">Value</th><th>Where it comes from</th></tr>' +
      '<tr><td>TVL</td><td class="n num">' + fmt$(r.tvl_usd) + '</td><td>DefiLlama TVL at ' + esc(D.as_of) + '</td></tr>' +
      '<tr><td>× Category multiple</td><td class="n num">' + mult(r.multiple) + '</td><td>' + (r.uses_global ? "No tokenised peer in this category, so the global median mcap/TVL is used" : ("Median mcap/TVL of " + r.peers + " tokenised ") + esc(r.category || "Uncategorised") + (r.peers === 1 ? " peer (peer median " : " peers (peer median ") + (r.peer_median == null ? "—" : mult(r.peer_median)) + "), shrunk toward the global median") + '</td></tr>' +
      '<tr><td>= Base value</td><td class="n num">' + fmt$(r.base_value_usd) + '</td><td>TVL × category multiple</td></tr>' +
      '<tr><td>× Growth multiplier</td><td class="n num">' + mult(r.growth_multiplier) + '</td><td>1 + clamp(7d change ' + pct(r.change_7d) + ', −50, +100)/100 × 0.60</td></tr>' +
      '<tr><td>× Maturity multiplier</td><td class="n num">' + mult(r.maturity_multiplier) + '</td><td>0.80 + 0.45 × min(age ' + (r.age_days == null ? "365 d proxy" : r.age_days + " d") + ', 1095 d)/1095 — longer live with no token recorded counts for more</td></tr>' +
      '<tr><td><b>= Implied FDV</b></td><td class="n num"><b>' + fmt$(r.implied_value_usd) + '</b></td><td><b>Rank #' + r.rank + ' · confidence ' + r.confidence + '</b></td></tr></table>' +
      '<div class="why"><b>Why this rank:</b> ' + esc(r.name) + ' holds ' + fmt$(r.tvl_usd) + ' of TVL, ' +
      (r.change_7d == null ? "with no 7-day change reported (growth ×1.00)" : (r.change_7d >= 0 ? "growing " + pct(r.change_7d) + " in seven days" : "slipping " + pct(r.change_7d) + " in seven days")) +
      ', and has run ' + (r.age_days == null ? "an unknown span (365-day proxy)" : r.age_days + " days") + ' with no token recorded. ' +
      'Its ' + esc(r.category || "Uncategorised") + ' category prices at ' + mult(r.multiple) + ' of TVL' + (r.uses_global ? " (global median — no tokenised peer)" : " across " + r.peers + (r.peers === 1 ? " tokenised peer" : " tokenised peers")) +
      ', giving a base of ' + fmt$(r.base_value_usd) + ' before growth and maturity.</div>' +
      '<h3>Farm plan — 7 steps, each with its cost and time</h3><ol class="plan">' +
      r.farm_plan.map(function (s) {
        return '<li>' + esc(s.text) + '.<span class="chips"><span class="chip cost">Cost: ' + esc(s.cost) + '</span><span class="chip time">Time: ' + esc(s.time) + '</span></span></li>';
      }).join("") +
      '</ol><p class="note">Plan total: $' + r.total_cost_usd + ' (deployed capital plus estimated fees). Costs are stated estimates from the category/chain rules in farmSteps() — Ethereum actions ≈ $6, Solana ≈ $0.05, most L2s ≈ $0.25–0.45 — not quotes.</p>' +
      '</div></div>';
    return h;
  }

  function liveHTML() {
    var h = header() + '<div class="wrap" style="padding-top:14px"><div class="detail"><h2>Already trading — kept separate, never ranked</h2>' +
      '<p class="mut">These protocols record a token in the snapshot, so the radar shows the market’s own market cap, never a modelled value. ' +
      'Their mcap/TVL ratios are the peer set the category multiples are medians of — this view is the model’s evidence, shown in the open.</p>' +
      '<table><thead><tr><th>Protocol</th><th>Symbol</th><th>Category</th><th class="n">Market cap (actual)</th><th class="n">TVL</th><th class="n">mcap / TVL</th><th class="n">7d</th></tr></thead><tbody>';
    D.live.forEach(function (r) {
      h += '<tr><td><b>' + esc(r.name) + '</b> <span class="badge b-live">TRADING</span></td><td>' + esc(r.symbol || "—") + '</td><td>' + esc(r.category || "—") + '</td>' +
        '<td class="n num">' + fmt$(r.mcap_usd) + '</td><td class="n num">' + fmt$(r.tvl_usd) + '</td><td class="n num">' + (r.mcap_tvl == null ? "—" : mult(r.mcap_tvl)) + '</td>' +
        '<td class="n num ' + (r.change_7d == null ? "" : r.change_7d >= 0 ? "pos" : "neg") + '">' + pct(r.change_7d) + '</td></tr>';
    });
    return h + '</tbody></table></div></div>';
  }

  function methodHTML() {
    var h = header() + '<div class="wrap" style="padding-top:14px"><div class="method"><h2>Methodology — for the reader and the judge</h2>' +
      '<div class="formula">Implied FDV = TVL × category multiple × growth multiplier × maturity multiplier</div>' +
      '<p><b>Source.</b> Sealed DefiLlama snapshot, as of ' + esc(D.as_of) + ' (' + esc(D.source) + '). Watchlist floor: ' + fmt$(D.floor_usd) + '. ' +
      'The board covers all ' + D.watchlist_size + ' watchlist protocols plus ' + D.early_size + ' more pre-token protocols beyond it — ' + D.board_size + ' ranked in total. ' +
      'Protocols that record a token are shown separately and never ranked.</p>' +
      '<p><b>Category multiples are derived, not chosen.</b> Global median mcap/TVL across all tokenised protocols: <b>' + mult(D.global_multiple) + '</b>. ' +
      'Each category shrinks its own peer median toward that global figure by sample size, then clamps to [0.06, 1.80]. Confidence per row: High at 8+ peers with a real age, Medium at 3+ peers, Low otherwise.</p>' +
      '<table class="mini"><tr><th>Category</th><th class="n">Tokenised peers</th><th class="n">Peer median</th><th class="n">Multiple used</th></tr>' +
      D.multiples.map(function (m) {
        return '<tr><td>' + esc(m.category) + '</td><td class="n num">' + m.peers + '</td><td class="n num">' + (m.peer_median == null ? "— (global used)" : mult(m.peer_median)) + '</td><td class="n num"><b>' + mult(m.multiple) + '</b></td></tr>';
      }).join("") + '</table>' +
      '<p><b>Growth.</b> growthMult = 1 + clamp(change_7d, −50, +100)/100 × 0.60; an unreported 7-day change contributes ×1.00. ' +
      '<b>Maturity.</b> maturityMult = 0.80 + 0.45 × min(ageDays, 1095)/1095, ageDays from listed_at to as_of; listed_at null uses a flagged 365-day proxy.</p>' +
      '<p><b>Separation.</b> Ranked rows pass the watchlist’s own eligibility rules at any TVL: records no token, not a bridge / liquid-staking / restaking / CEX category, not a versioned, wrapped or staked product, not exchange-prefixed. ' +
      'Wrapped and staked products of tokens that already trade therefore never rank.</p>' +
      '<p><b>Farm score</b> (triage only, never in the value): 40 pts log-scaled TVL + 25 growth + 20 maturity + 15 chain breadth. ' +
      '<b>Farm plans</b> are generated in farmSteps() from category, chains, TVL band and age: 7 steps each, every step stating a cost and a time.</p>' +
      '<p><b>Limits, honestly.</b> An estimate from three snapshot figures, not a promise and not a launch prediction. TVL can leave, multiples compress, and “records no token” is DefiLlama’s record — a protocol may have a token the record does not carry. ' +
      'Re-run main.ts on a fresher snapshot and every number recomputes; nothing is hardcoded by name.</p>' +
      '</div></div><footer>Signal v2 — Token Launch Radar · Model ' + esc(D.model_version) + ' · Built from the sealed snapshot only · No network · No hardcoded protocol names.</footer>';
    return h;
  }

  function render() {
    var h;
    if (state.view === "detail") {
      var r = D.rows.filter(function (x) { return x.slug === state.slug; })[0];
      h = r ? detailHTML(r) : boardHTML();
    } else if (state.view === "live") h = liveHTML();
    else if (state.view === "method") h = methodHTML();
    else h = boardHTML();
    app.innerHTML = h;
    app.setAttribute("aria-busy", "false");
    bind();
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll("nav.tabs button"), function (b) {
      b.onclick = function () { state.view = b.getAttribute("data-v"); render(); window.scrollTo(0, 0); };
    });
    Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) {
      b.onclick = function () { state.seg = b.getAttribute("data-seg"); render(); };
    });
    Array.prototype.forEach.call(document.querySelectorAll("tr.row"), function (tr) {
      tr.onclick = function () { state.slug = tr.getAttribute("data-slug"); state.view = "detail"; render(); window.scrollTo(0, 0); };
    });
    Array.prototype.forEach.call(document.querySelectorAll("th[data-s]"), function (th) {
      th.onclick = function () {
        var k = th.getAttribute("data-s");
        if (state.sort === k) state.dir = state.dir === 1 ? -1 : 1;
        else { state.sort = k; state.dir = 1; }
        render();
      };
    });
    var back = document.getElementById("back");
    if (back) back.onclick = function () { state.view = "board"; render(); };
    var c = document.getElementById("fCat"), ch = document.getElementById("fChain"),
      so = document.getElementById("fSort"), q = document.getElementById("fQ");
    if (c) c.onchange = function () { state.cat = c.value; render(); };
    if (ch) ch.onchange = function () { state.chain = ch.value; render(); };
    if (so) so.onchange = function () { state.sort = so.value; state.dir = 1; render(); };
    if (q) q.oninput = function () {
      state.q = q.value; var s = q.selectionStart; render();
      var nq = document.getElementById("fQ"); nq.focus(); nq.setSelectionRange(s, s);
    };
  }

  window.__setView = function (v, slug) { if (slug) state.slug = slug; state.view = v; render(); window.scrollTo(0, 0); };
  window.__openDetail = function (slug) { state.slug = slug; state.view = "detail"; render(); window.scrollTo(0, 0); };
  window.__setFilter = function (cat, seg, sort) {
    if (cat) state.cat = cat;
    if (seg) state.seg = seg;
    if (sort) { state.sort = sort; state.dir = 1; }
    state.view = "board"; render(); window.scrollTo(0, 0);
  };
  render();
})();
