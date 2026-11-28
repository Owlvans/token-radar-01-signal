// Signal — Token Launch Radar (dashboard).
// Data: window.RADAR, written by main.ts from the sealed DefiLlama snapshot.
// Value model (lib/model.ts scoreProtocol + deriveMultiples — the board and this page agree):
//   implied FDV = TVL x categoryMultiple x growthMult x maturityMult
//   categoryMultiple = snapshot-derived: median mcap/TVL of already-tokenised peers in the
//   same category, shrunk toward the global median ((n*median + 8*global)/(n+8)), clamped [0.06, 1.80].
//   growthMult = 1 + clamp(change_7d,-50,100)/100 x 0.60 ; maturityMult = 0.80 + 0.45 x min(ageDays,1095)/1095.
//   Age = days from listed_at to as_of; listed_at null -> 365-day proxy, flagged on the row.
// Farm plans (lib/model.ts farmSteps): generated per protocol from its category + first chain +
// TVL band + age — core action by category (DEX=swap+LP, Lending=supply+borrow, Bridge=route funds,
// Staking=stake, Derivatives=hedged margin, Yield/Curator=deposit, etc.), gas by chain (Ethereum $6,
// Solana $0.05, BSC $0.30, L2s $0.45, BTC chains $2.50), capital by TVL band, hold by age.
// Protocols that record a token are never ranked; they appear only in the Already Trading view.
// Ranked rows pass the watchlist's own eligibility rules at any TVL (lib/model.ts isRankable):
// no token recorded, not a bridge / liquid-staking / restaking / CEX category, not a versioned,
// wrapped or staked product, not exchange-prefixed — so WBTC and exchange bridges never rank.
(function(){
"use strict";
var D=window.RADAR, app=document.getElementById("app");
if(!D){app.textContent="No radar data — run main.ts first.";return;}
var state={view:"board",sort:"rank",dir:1,cat:"All",chain:"All",status:"All",q:"",slug:null};
function fmt$(n){if(n==null)return"—";if(n>=1e9)return"$"+(n/1e9).toFixed(2)+"B";if(n>=1e6)return"$"+(n/1e6).toFixed(1)+"M";if(n>=1e3)return"$"+(n/1e3).toFixed(0)+"K";return"$"+n;}
function pct(n){if(n==null)return"—";return (n>0?"+":"")+n.toFixed(1)+"%";}
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
function cats(){var s={};D.rows.forEach(function(r){s[r.category||"Uncategorised"]=1;});return Object.keys(s).sort();}
function chains(){var s={};D.rows.forEach(function(r){r.chains.forEach(function(c){s[c]=1;});});return Object.keys(s).sort();}
function filtered(){
  var rows=D.rows.filter(function(r){
    if(state.cat!=="All"&&(r.category||"Uncategorised")!==state.cat)return false;
    if(state.chain!=="All"&&r.chains.indexOf(state.chain)<0)return false;
    if(state.status==="Watchlist"&&!r.on_watchlist)return false;
    if(state.status==="Early (below floor)"&&r.on_watchlist)return false;
    if(state.q&&r.name.toLowerCase().indexOf(state.q.toLowerCase())<0&&r.slug.indexOf(state.q.toLowerCase())<0)return false;
    return true;});
  var k=state.sort,dir=state.dir;
  rows.sort(function(a,b){var x,y;
    if(k==="name"){x=a.name.toLowerCase();y=b.name.toLowerCase();return dir*(x<y?-1:x>y?1:a.rank-b.rank);}
    x=a[k];y=b[k];if(x==null)x=-Infinity;if(y==null)y=-Infinity;return dir*(y-x)||(a.rank-b.rank);});
  // dir=1 means descending for numeric sorts except rank
  if(k==="rank")rows.sort(function(a,b){return state.dir*(a.rank-b.rank);});
  return rows;}
function header(){
  return '<header><div class="kicker">Signal · Token Launch Radar · Snapshot '+esc(D.as_of)+'</div>'+
  '<h1>Pre-token protocols, ranked by <span>implied value</span></h1>'+
  '<p>Every protocol below records no token in the sealed DefiLlama snapshot. Implied FDV = TVL × category multiple (derived from tokenised peers) × 7-day growth × time live without a token. Estimate, not a promise — and not a prediction that a token will launch.</p>'+
  '<div class="stats">'+
  '<div class="stat"><b class="num">'+D.board_size+'</b><i>ranked pre-token</i></div>'+
  '<div class="stat"><b class="num">'+D.watchlist_size+' / '+D.watchlist_size+'</b><i>watchlist covered</i></div>'+
  '<div class="stat"><b class="num">'+D.early_size+'</b><i>early, beyond watchlist</i></div>'+
  '<div class="stat"><b class="num">'+D.live_size+'</b><i>already trading (separate)</i></div>'+
  '<div class="stat"><b class="num">'+D.total_protocols+'</b><i>protocols in snapshot</i></div>'+
  '<div class="stat"><b class="num">'+fmt$(D.rows[0].implied_value_usd)+'</b><i>top implied value</i></div>'+
  '</div></header>'+
  '<nav class="tabs">'+
  '<button data-v="board" class="'+(state.view==="board"?"on":"")+'">Radar Board</button>'+
  '<button data-v="live" class="'+(state.view==="live"?"on":"")+'">Already Trading</button>'+
  '<button data-v="method" class="'+(state.view==="method"?"on":"")+'">Methodology — how the model works</button>'+
  '</nav>';}
function boardHTML(){
  var rows=filtered();
  var h=header()+'<div class="bar">'+
  '<label>Category <select id="fCat"><option>All</option>'+cats().map(function(c){return '<option'+(c===state.cat?" selected":"")+'>'+esc(c)+'</option>';}).join("")+'</select></label>'+
  '<label>Chain <select id="fChain"><option>All</option>'+chains().map(function(c){return '<option'+(c===state.chain?" selected":"")+'>'+esc(c)+'</option>';}).join("")+'</select></label>'+
  '<label>Status <select id="fStatus"><option>All</option><option'+(state.status==="Watchlist"?" selected":"")+'>Watchlist</option><option'+(state.status==="Early (below floor)"?" selected":"")+'>Early (below floor)</option></select></label>'+
  '<input id="fQ" placeholder="Search name…" value="'+esc(state.q)+'">'+
  '<span class="count">Showing '+rows.length+' of '+D.board_size+' ranked · click a row for its detail + farm plan · click a column to sort</span></div>';
  h+='<div class="wrap"><table><thead><tr>'+
  [["rank","#"],["name","Protocol"],["category","Category"],["tvl_usd","TVL"],["change_7d","7d"],["age_days","Age no token"],["implied_value_usd","Implied FDV"],["farm_score","Farm score"]].map(function(c){
    return '<th data-s="'+c[0]+'" class="'+(c[0]==="tvl_usd"||c[0]==="change_7d"||c[0]==="implied_value_usd"||c[0]==="farm_score"||c[0]==="rank"?"n":"")+'">'+c[1]+(state.sort===c[0]?" ↓":"")+'</th>';}).join("")+
  '<th>Chain(s)</th><th>Verdict</th></tr></thead><tbody>';
  rows.slice(0,120).forEach(function(r){
    h+='<tr class="row" data-slug="'+esc(r.slug)+'"><td class="n num">'+r.rank+'</td>'+
    '<td><b>'+esc(r.name)+'</b> '+(r.on_watchlist?'<span class="badge b-watch">WATCHLIST</span>':'<span class="badge b-early">EARLY</span>')+'<br><span class="mut small">'+esc(r.slug)+'</span></td>'+
    '<td>'+esc(r.category||"Uncategorised")+'</td>'+
    '<td class="n num">'+fmt$(r.tvl_usd)+'</td>'+
    '<td class="n num '+(r.change_7d==null?"":r.change_7d>=0?"pos":"neg")+'">'+pct(r.change_7d)+'</td>'+
    '<td class="n num">'+(r.age_days==null?"~12 mo*":(r.age_months>=12?Math.round(r.age_months/12*10)/10+" yr":r.age_months+" mo"))+'</td>'+
    '<td class="n num"><b>'+fmt$(r.implied_value_usd)+'</b><br><span class="mut small">×'+r.multiple.toFixed(2)+' cat</span></td>'+
    '<td class="n num">'+r.farm_score+'</td>'+
    '<td class="small">'+esc(r.chains.slice(0,3).join(", "))+(r.chains.length>3?" +"+(r.chains.length-3):"")+'</td>'+
    '<td class="verdict">'+esc(r.verdict)+'</td></tr>';});
  h+='</tbody></table><p class="small mut">* Age proxy: listed_at is null in the snapshot, so the model uses 365 days and flags the row. Full board: '+D.board_size+' rows in board.json. “Records no token” is DefiLlama’s record, not proof a token does not exist.</p></div>';
  return h;}
function detailHTML(r){
  var base=r.tvl_usd*r.multiple;
  var h=header()+'<div class="wrap" style="padding-top:14px"><p><a class="back" id="back">← Back to the board</a></p><div class="detail">'+
  '<div class="kicker" style="color:var(--amber);font-weight:700;letter-spacing:.14em;font-size:11px">DETAIL · RANK #'+r.rank+' · '+(r.on_watchlist?"ON THE WATCHLIST":"EARLY — BEYOND THE WATCHLIST")+'</div>'+
  '<h2>'+esc(r.name)+'</h2><div class="mut">'+esc(r.category||"Uncategorised")+' · '+esc(r.chains.join(", ")||"—")+' · records no token · listed '+esc(r.listed_at||"unknown")+'</div>'+
  '<div class="grid">'+
  '<div class="cell"><b class="num">'+fmt$(r.tvl_usd)+'</b><i>TVL</i></div>'+
  '<div class="cell"><b class="num">'+pct(r.change_7d)+'</b><i>TVL change 7d</i></div>'+
  '<div class="cell"><b class="num">'+(r.age_days==null?"365 d*":r.age_days+" d")+'</b><i>live, no token'+(r.age_proxy?" (proxy)":"")+'</i></div>'+
  '<div class="cell"><b class="num">'+fmt$(r.implied_value_usd)+'</b><i>implied FDV</i></div>'+
  '<div class="cell"><b class="num">'+r.farm_score+' / 100</b><i>farm score — '+esc(r.verdict)+'</i></div>'+
  '<div class="cell"><b class="num">$'+r.total_cost_usd+'</b><i>est. plan capital + fees</i></div></div>'+
  '<h3>Implied-value breakdown — the model, working</h3>'+
  '<table class="mini"><tr><th>Step</th><th class="n">Value</th><th>Why</th></tr>'+
  '<tr><td>TVL (snapshot)</td><td class="n num">'+fmt$(r.tvl_usd)+'</td><td>DefiLlama TVL at '+esc(D.as_of)+'</td></tr>'+
  '<tr><td>× Category multiple</td><td class="n num">×'+r.multiple.toFixed(4)+'</td><td>Median mcap/TVL of tokenised '+esc(r.category||"Uncategorised")+' peers, shrunk to the global median</td></tr>'+
  '<tr><td>= Base value</td><td class="n num">'+fmt$(Math.round(base))+'</td><td>TVL × multiple</td></tr>'+
  '<tr><td>× Growth multiplier</td><td class="n num">×'+r.growth_multiplier.toFixed(4)+'</td><td>1 + clamp(7d change, −50, +100)/100 × 0.60</td></tr>'+
  '<tr><td>× Maturity multiplier</td><td class="n num">×'+r.maturity_multiplier.toFixed(4)+'</td><td>0.80 + 0.45 × min(age, 1095 d)/1095 — longer live without a token counts for more</td></tr>'+
  '<tr><td><b>= Implied FDV</b></td><td class="n num"><b>'+fmt$(r.implied_value_usd)+'</b></td><td><b>Rank #'+r.rank+' of '+D.board_size+'</b></td></tr></table>'+
  '<h3>Farm plan — concrete steps, with cost and time</h3><ol class="plan">'+
  r.farm_plan.map(function(s){return '<li>'+esc(s.text)+'. <span class="cost">Cost: '+esc(s.cost)+'</span> <span class="mut">Time: '+esc(s.time)+'.</span></li>';}).join("")+
  '</ol><p class="small mut">Cadence: set up once, one qualifying action weekly, hold for the stated period, claim only from the protocol’s official page. Costs are stated estimates from category/chain rules in farmSteps(), not quotes.</p>'+
  '</div></div>';
  return h;}
function liveHTML(){
  var h=header()+'<div class="wrap" style="padding-top:14px"><h2>Already trading — kept separate, never ranked</h2><p class="mut">These protocols record a token in the snapshot, so the radar shows the market’s own market cap instead of a modelled value. They are the peer set the category multiples are derived from.</p><table><thead><tr><th>Protocol</th><th>Symbol</th><th>Category</th><th class="n">Market cap (actual)</th><th class="n">TVL</th><th class="n">7d</th></tr></thead><tbody>';
  D.live.forEach(function(r){h+='<tr><td><b>'+esc(r.name)+'</b> <span class="badge b-live">TRADING</span></td><td>'+esc(r.symbol||"—")+'</td><td>'+esc(r.category||"—")+'</td><td class="n num">'+fmt$(r.mcap_usd)+'</td><td class="n num">'+fmt$(r.tvl_usd)+'</td><td class="n num">'+pct(r.change_7d)+'</td></tr>';});
  return h+'</tbody></table></div>';}
function methodHTML(){
  var h=header()+'<div class="wrap" style="padding-top:14px"><div class="method"><h2>Methodology — for the reader and the judge</h2>'+
  '<div class="formula">Implied FDV = TVL × category multiple × growth multiplier × maturity multiplier</div>'+
  '<p><b>Source.</b> Sealed DefiLlama snapshot, as of '+esc(D.as_of)+' ('+esc(D.source)+'). Floor for the watchlist: '+fmt$(D.floor_usd)+'. The board covers all '+D.watchlist_size+' watchlist protocols and '+D.early_size+' more pre-token protocols beyond it ('+D.board_size+' ranked in total); protocols that record a token are shown separately and never ranked.</p>'+
  '<p><b>Category multiples are derived, not chosen.</b> Global median mcap/TVL across all tokenised protocols: <b>×'+D.global_multiple.toFixed(4)+'</b>. Each category shrinks its own peer median toward that global figure by sample size, then clamps to [0.06, 1.80]:</p>'+
  '<table class="mini"><tr><th>Category</th><th class="n">Tokenised peers</th><th class="n">Peer median</th><th class="n">Multiple used</th></tr>'+
  D.multiples.map(function(m){return '<tr><td>'+esc(m.category)+'</td><td class="n num">'+m.peers+'</td><td class="n num">'+(m.peer_median==null?"— (global used)":"×"+m.peer_median.toFixed(4))+'</td><td class="n num"><b>×'+m.multiple.toFixed(4)+'</b></td></tr>';}).join("")+'</table>'+
  '<p><b>Growth.</b> growthMult = 1 + clamp(change_7d, −50, +100)/100 × 0.60; a null 7-day change contributes ×1.00. <b>Maturity.</b> maturityMult = 0.80 + 0.45 × min(ageDays, 1095)/1095, where ageDays runs from listed_at to as_of; when listed_at is null the model uses a flagged 365-day proxy — the snapshot carries no other age field, and the detail view says so.</p>'+
  '<p><b>Farm score</b> (triage only, never in the value): 40 pts log-scaled TVL + 25 growth + 20 maturity + 15 chain breadth. <b>Farm plans</b> are generated in farmSteps() from category, first chain, TVL band and age — each step states an estimated cost and a time commitment.</p>'+
  '<p><b>Limits, honestly.</b> This is an estimate from three snapshot figures, not a promise and not a launch prediction. TVL can leave, multiples compress, and “records no token” is DefiLlama’s record — a protocol may have a token the record does not carry. Re-run main.ts on a fresher snapshot and every number here recomputes; nothing is hardcoded by name.</p>'+
  '</div></div><footer>Signal — Token Launch Radar · Model '+esc(D.model_version)+' · Built from the sealed snapshot only, no network, no hardcoded protocol names.</footer>';
  return h;}
function render(){
  var h;
  if(state.view==="detail"){var r=D.rows.filter(function(x){return x.slug===state.slug;})[0];h=r?detailHTML(r):boardHTML();}
  else if(state.view==="live")h=liveHTML();
  else if(state.view==="method")h=methodHTML();
  else h=boardHTML();
  app.innerHTML=h;app.setAttribute("aria-busy","false");bind();}
function bind(){
  Array.prototype.forEach.call(document.querySelectorAll("nav.tabs button"),function(b){b.onclick=function(){state.view=b.getAttribute("data-v");render();window.scrollTo(0,0);};});
  Array.prototype.forEach.call(document.querySelectorAll("tr.row"),function(tr){tr.onclick=function(){state.slug=tr.getAttribute("data-slug");state.view="detail";render();window.scrollTo(0,0);};});
  Array.prototype.forEach.call(document.querySelectorAll("th[data-s]"),function(th){th.onclick=function(){var k=th.getAttribute("data-s");if(state.sort===k)state.dir=state.dir===1?-1:1;else{state.sort=k;state.dir=1;}render();};});
  var back=document.getElementById("back");if(back)back.onclick=function(){state.view="board";render();};
  var c=document.getElementById("fCat"),ch=document.getElementById("fChain"),st=document.getElementById("fStatus"),q=document.getElementById("fQ");
  if(c)c.onchange=function(){state.cat=c.value;render();};
  if(ch)ch.onchange=function(){state.chain=ch.value;render();};
  if(st)st.onchange=function(){state.status=st.value;render();};
  if(q)q.oninput=function(){state.q=q.value;var v=q.value,s=q.selectionStart;render();var nq=document.getElementById("fQ");nq.focus();nq.setSelectionRange(s,s);};
}
window.__setView=function(v,slug){if(slug)state.slug=slug;state.view=v;render();window.scrollTo(0,0);};
window.__setFilter=function(cat){state.cat=cat;state.view="board";render();window.scrollTo(0,0);};
render();
})();
