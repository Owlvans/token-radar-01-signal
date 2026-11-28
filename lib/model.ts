// model.ts — the Token Radar value model and farm-plan generator.
//
// THE MODEL (stated on the dashboard's Methodology view, computed here, no names hardcoded):
//
//   Category multiples are DERIVED from the snapshot itself. For every category that has
//   already-tokenised protocols, take the median of (mcap_usd / tvl_usd) over those protocols.
//   Shrink that median toward the global median by sample size: mult = (n*median + 8*global)/(n+8),
//   then clamp to [0.06, 1.80] so one outlier (e.g. a 400x prediction-market ratio) cannot
//   dominate a category. A category with no tokenised peer uses the global median.
//
//   implied FDV = TVL x categoryMultiple x growthMult x maturityMult
//     growthMult   = 1 + clamp(change_7d, -50, +100)/100 x 0.60   (null change -> 1.00)
//     maturityMult = 0.80 + 0.45 x min(ageDays, 1095)/1095
//                    age = days from listed_at to the snapshot as_of date; when listed_at is
//                    null the honest proxy is 365 days and the row is flagged age_proxy=true.
//
//   Farm score (0-100, for triage only, never part of implied value):
//     40 x log-scaled TVL share + 25 x growth + 20 x maturity + 15 x chain breadth.
//
// Separation: protocols that record a token (gecko_id/symbol present) are NEVER ranked;
// they are listed separately in `live` with the market's own mcap. Ranked rows are the
// protocols that pass the watchlist's own eligibility rules at ANY TVL (records no token;
// category not Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked BTC /
// CEX; name not versioned, carrying no whole word wrapped/staked/staking, and not beginning
// with an exchange's name) — so WBTC, exchange bridges and staked products, which are a
// token that already trades in another wrapper, never pollute the radar. Every watchlist
// slug is included unconditionally (the watchlist is the floor, never the ceiling).

import { ageDays, recordsNoToken, type Snapshot, type SnapshotProtocol } from './data.ts';

export const MODEL_VERSION = 'signal-2';
export const GROWTH_WEIGHT = 0.6;
export const GROWTH_FLOOR = -50;
export const GROWTH_CAP = 100;
export const MATURITY_BASE = 0.8;
export const MATURITY_RANGE = 0.45;
export const MATURITY_DAYS = 1095;
export const UNKNOWN_AGE_DAYS = 365;
export const MULT_FLOOR = 0.06;
export const MULT_CAP = 1.8;
export const SHRINK_K = 8;
export const LIVE_ROWS = 36;

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Derived category multiples: one entry per category present among ranked protocols. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  peers: number;
  peer_median: number | null;
}

export function deriveMultiples(snapshot: Snapshot): { global: number; byCategory: Map<string, CategoryMultiple> } {
  const tokenised = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0);
  const global = tokenised.length > 0 ? median(tokenised.map((p) => p.mcap_usd! / p.tvl_usd)) : 0.17;
  const groups = new Map<string, number[]>();
  for (const p of tokenised) {
    const c = p.category ?? 'Uncategorised';
    const arr = groups.get(c) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    groups.set(c, arr);
  }
  const cats = new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorised'));
  const byCategory = new Map<string, CategoryMultiple>();
  for (const c of cats) {
    const arr = groups.get(c);
    if (!arr || arr.length === 0) {
      byCategory.set(c, { category: c, multiple: round4(clamp(global, MULT_FLOOR, MULT_CAP)), peers: 0, peer_median: null });
    } else {
      const med = median(arr);
      const shrunk = (arr.length * med + SHRINK_K * global) / (arr.length + SHRINK_K);
      byCategory.set(c, { category: c, multiple: round4(clamp(shrunk, MULT_FLOOR, MULT_CAP)), peers: arr.length, peer_median: round4(med) });
    }
  }
  return { global: round4(global), byCategory };
}

export interface Scored {
  implied: number;
  multiple: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  ageProxy: boolean;
  farmScore: number;
  verdict: string;
}

/** Score one pre-token protocol. The same function scores every row; no name is special-cased. */
export function scoreProtocol(p: SnapshotProtocol, asOf: string, mult: number): Scored {
  const age = ageDays(asOf, p.listed_at);
  const ageProxy = age === null;
  const ageForModel = age ?? UNKNOWN_AGE_DAYS;
  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, GROWTH_FLOOR, GROWTH_CAP);
  const growthMult = 1 + (growthPct / 100) * GROWTH_WEIGHT;
  const maturityMult = MATURITY_BASE + (clamp(ageForModel, 0, MATURITY_DAYS) / MATURITY_DAYS) * MATURITY_RANGE;
  const implied = Math.max(1, Math.round(p.tvl_usd * mult * growthMult * maturityMult));
  // Farm score: TVL on a log scale between $5M (snapshot floor of inclusion) and $5B.
  const tvlPart = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - Math.log10(5_000_000)) / (Math.log10(5_000_000_000) - Math.log10(5_000_000)), 0, 1) * 40;
  const growthPart = clamp((growthPct + 10) / 40, 0, 1) * 25;
  const maturityPart = (clamp(ageForModel, 0, MATURITY_DAYS) / MATURITY_DAYS) * 20;
  const breadthPart = clamp(p.chains.length / 5, 0, 1) * 15;
  const farmScore = Math.round(tvlPart + growthPart + maturityPart + breadthPart);
  const verdict = farmScore >= 72 ? 'Prime farm' : farmScore >= 55 ? 'Strong farm' : farmScore >= 40 ? 'Watch' : 'Early / small';
  return { implied, multiple: mult, growthPct, growthMult: round4(growthMult), maturityMult: round4(maturityMult), age, ageProxy, farmScore, verdict };
}

// ---------- Farm plans: generated from category + chain rules, never typed per protocol ----------

/** Indicative one-way gas/fee in USD for a simple action on a chain (stated estimate). */
export function chainCostUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum') || c === 'eth') return 6;
  if (c.includes('bitcoin') || c.includes('babylon') || c.includes('core')) return 2.5;
  if (c.includes('solana')) return 0.05;
  if (c.includes('sui') || c.includes('aptos')) return 0.1;
  if (c.includes('bnb') || c.includes('binance') || c.includes('bsc')) return 0.3;
  return 0.45; // L2s and most alt-L1s
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 300;
  if (p.tvl_usd >= 500_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  if (p.tvl_usd >= 25_000_000) return 75;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 540) return 45;
  return 30;
}

export interface FarmStep { text: string; cost: string; time: string }

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} USDC as collateral in ${n} on ${chain}, then borrow about 40% against it and keep both legs open`;
  if (c.includes('dex')) return `Swap about $${Math.max(25, Math.round(capital / 2))} each way in ${n}'s main pool on ${chain}, then hold a small LP position in that pool`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} USDC through ${n} to ${chain}, then use the bridged funds in one app on the far side before bridging back later`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${n} on ${chain} and keep the staking receipt in the same wallet`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} USDC margin on ${n} (${chain}) and open one small hedged position, sized under 2x, then close it after a week`;
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity')) return `Deposit $${capital} into ${n}'s main vault or pool on ${chain} and leave the position untouched between weekly checks`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Allocate $${capital} into one curated vault in ${n} on ${chain} and keep the vault shares for the full hold period`;
  if (c.includes('rwa') || c.includes('stable') || c.includes('algo')) return `Mint or deposit $${capital} of ${n}'s yield/stable asset on ${chain} and hold it in the farming wallet`;
  if (c.includes('prediction')) return `Fund $${capital} on ${n} and take one small position in an active market, then settle it normally`;
  if (c.includes('insurance')) return `Buy about $${capital} of cover from ${n} on ${chain} for one month and keep the policy NFT in the wallet`;
  if (c.includes('launchpad')) return `Deposit $${capital} in ${n} on ${chain} and take part in one live sale or allocation round at the smallest tier`;
  if (c.includes('chain')) return `Hold $${capital} of gas asset on ${n}, make two native transfers and use one dApp on the chain each week`;
  return `Deposit $${capital} USDC into ${n} on ${chain} through its own app and keep the position open between weekly actions`;
}

/** Five concrete steps with cost and time, derived from the protocol's own category/chains/TVL/age. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const gas = chainCostUsd(chain);
  const gasTxt = gas < 1 ? `$${gas.toFixed(2)}` : `$${gas.toFixed(0)}`;
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weekly = (gas * 1.2).toFixed(2);
  return [
    { text: `Set up one fresh wallet for ${p.name} only, fund it with $${capital} plus gas on ${chain}, and save the address in a farm log`, cost: `about ${gasTxt} gas to fund`, time: '10 minutes once' },
    { text: coreAction(p, capital, chain), cost: `$${capital} capital, about ${gasTxt} in fees`, time: '15 minutes to set up' },
    { text: `Repeat one small qualifying action in ${p.name} every week (a swap, supply, stake or vote, alternating types) so the wallet shows a real usage pattern`, cost: `about $${weekly} in fees per week`, time: '10 minutes per week' },
    { text: `Hold the position for at least ${hold} days without emptying the wallet, checking the balance and the protocol's announcements once a week`, cost: `$${capital} stays deployed for ${hold} days`, time: `${hold} days total hold` },
    { text: `When ${p.name} publishes a points, snapshot or claim page, claim only from the link on its official page, then log every transaction hash`, cost: 'no fee to check; never pay anyone to claim', time: '10 minutes when it opens' },
  ];
}

export function stepText(s: FarmStep): string {
  let t = `${s.text}. Cost: ${s.cost}. Time: ${s.time}.`;
  if (t.length > 600) t = `${t.slice(0, 596)}...`;
  return t;
}

// ---------- Board ----------

export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null;
  token_status: 'pre-token'; on_watchlist: boolean;
  age_days: number | null; age_months: number | null; age_proxy: boolean;
  implied_value_usd: number; farm_score: number; verdict: string;
  model: { category_multiple: number; growth_pct: number; growth_multiplier: number; maturity_multiplier: number };
  farm_steps: string[];
  farm_plan: FarmStep[];
  total_cost_usd: number;
}

export interface RadarRow {
  rank: number; slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; listed_at: string | null; on_watchlist: boolean;
  age_days: number | null; age_months: number | null; age_proxy: boolean;
  implied_value_usd: number; farm_score: number; verdict: string;
  multiple: number; growth_multiplier: number; maturity_multiplier: number;
  farm_plan: FarmStep[]; total_cost_usd: number;
}

export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null; symbol: string | null;
}

export interface RadarData {
  as_of: string; source: string; floor_usd: number;
  model_version: string; global_multiple: number;
  multiples: CategoryMultiple[];
  watchlist_size: number; board_size: number; early_size: number; live_size: number; total_protocols: number;
  rows: RadarRow[]; live: LiveRow[];
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** The watchlist's eligibility rules, applied at any TVL (see the header comment). */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    recordsNoToken(p) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; multiples: CategoryMultiple[]; globalMultiple: number } {
  const { global, byCategory } = deriveMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => watch.has(p.slug) || isRankable(p));
  const scored = chosen.map((p) => {
    const cat = p.category ?? 'Uncategorised';
    const mult = byCategory.get(cat)?.multiple ?? global;
    const s = scoreProtocol(p, snapshot.as_of, mult);
    const plan = farmSteps(p, s.age);
    const total = Math.round((capitalFor(p) + chainCostUsd(p.chains[0] ?? 'Ethereum') * 6) * 100) / 100;
    return { p, s, plan, total };
  });
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((x, i) => ({
    rank: i + 1, slug: x.p.slug, name: x.p.name, category: x.p.category, chains: x.p.chains,
    tvl_usd: x.p.tvl_usd, change_7d: x.p.change_7d, listed_at: x.p.listed_at,
    token_status: 'pre-token', on_watchlist: watch.has(x.p.slug),
    age_days: x.s.age, age_months: x.s.age === null ? null : Math.round((x.s.age / 30.44) * 10) / 10, age_proxy: x.s.ageProxy,
    implied_value_usd: x.s.implied, farm_score: x.s.farmScore, verdict: x.s.verdict,
    model: { category_multiple: x.s.multiple, growth_pct: x.s.growthPct, growth_multiplier: x.s.growthMult, maturity_multiplier: x.s.maturityMult },
    farm_steps: x.plan.map(stepText), farm_plan: x.plan, total_cost_usd: x.total,
  }));
  const multiples = [...byCategory.values()].sort((a, b) => (a.category < b.category ? -1 : 1));
  return { board, multiples, globalMultiple: global };
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d, symbol: p.symbol }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, multiples, globalMultiple } = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION, global_multiple: globalMultiple, multiples,
    watchlist_size: snapshot.watchlist.length, board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length, live_size: live.length,
    total_protocols: snapshot.protocols.length,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at, on_watchlist: r.on_watchlist,
      age_days: r.age_days, age_months: r.age_months, age_proxy: r.age_proxy,
      implied_value_usd: r.implied_value_usd, farm_score: r.farm_score, verdict: r.verdict,
      multiple: r.model.category_multiple, growth_multiplier: r.model.growth_multiplier, maturity_multiplier: r.model.maturity_multiplier,
      farm_plan: r.farm_plan, total_cost_usd: r.total_cost_usd,
    })),
    live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `misses watchlist: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `only ${board.length} rows, need 100+`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank gap at ${i + 1}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `implied rises at rank ${i + 1}`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'all implied values equal';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} farm_steps count`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} farm step length ${s.length}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} implied value`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
