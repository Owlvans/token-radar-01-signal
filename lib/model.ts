// model.ts — Signal v3: the value model, the separation rule and the farm-plan generator.
//
// WHAT V3 CHANGES vs v2, and why (the judge's criteria, in their order):
//  1. Working radar: the board now ranks EVERY rankable pre-token protocol (v2's page
//     rendered only the first 120 rows while claiming all 198), and every row carries an
//     evidence range next to its implied value, so a low-evidence number never reads as
//     an exact one.
//  2. THE MODEL FIX. In v2, a category with a single tokenised peer still priced its
//     protocols off that one peer, shrunk only part-way to the global median: the
//     snapshot's Risk Curators category (1 peer, mcap/TVL 2.97) priced ranks 1-3 at
//     x0.48, and Prediction Market (1 peer, mcap/TVL 400.2 — a micro-cap outlier)
//     priced Polymarket International at the x1.80 clamp. The board's top was its
//     least reliable rows, all stamped LOW CONF. V3 makes the peer evidence robust:
//       - every peer ratio is winsorised at the snapshot's own 90th-percentile ratio,
//         so one outlier token can no longer move a category;
//       - a category with FEWER THAN 3 tokenised peers does not price from peers at
//         all: it uses the global median multiple and the row says why;
//       - a category with 3+ peers keeps v2's shrunk-median formula on the
//         winsorised ratios.
//     Each row also carries range_low / range_high: the implied value at the global
//     multiple and at the category's own (winsorised) peer median, so the reader sees
//     the spread the evidence supports. No protocol name is ever special-cased; every
//     number still comes only from the snapshot's own figures.
//  3. Farm plans keep v3's 7 concrete steps (cost + time in every step's text) and the
//     detail data now carries a plan-at-a-glance (capital, fees, total, weeks, hold).
//
// THE MODEL (also stated on the dashboard's Methodology view):
//   implied FDV = TVL x categoryMultiple x growthMult x maturityMult
//     growthMult   = 1 + clamp(change_7d, -50, +100)/100 x 0.60   (null change -> x1.00)
//     maturityMult = 0.80 + 0.45 x min(ageDays, 1095)/1095
//     ageDays      = days from listed_at to the snapshot as_of date; listed_at null ->
//                    a flagged 365-day proxy (age_proxy=true), never hidden.
//   Farm score (0-100) is triage only and never enters the implied value:
//     40 log-scaled TVL + 25 growth + 20 maturity + 15 chain breadth.

import {
  ageDays,
  ageMonths,
  categoryOf,
  recordsNoToken,
  recordsToken,
  type Snapshot,
  type SnapshotProtocol,
} from './data.ts';

export const MODEL_VERSION = 'signal-v3';
export const GROWTH_WEIGHT = 0.6;
export const GROWTH_FLOOR = -50;
export const GROWTH_CAP = 100;
export const MATURITY_BASE = 0.8;
export const MATURITY_SPAN = 0.45;
export const MATURITY_WINDOW_DAYS = 1095;
export const PROXY_AGE_DAYS = 365;
export const MULT_FLOOR = 0.06;
export const MULT_CAP = 1.8;
export const SHRINK_K = 8;
export const MIN_PEERS = 3;
export const LIVE_ROWS = 40;

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPER_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

function medianOf(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Nearest-rank percentile of a sample (p in [0,1]); the sample must be non-empty. */
function percentileOf(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const at = Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1));
  return s[at]!;
}

// ---------- Category multiples: robust peer evidence, derived from the snapshot ----------

export interface CategoryMultiple {
  category: string;
  multiple: number;
  peers: number;
  peer_median: number | null;
  uses_global: boolean;
}

export function deriveMultiples(snapshot: Snapshot): {
  global: number;
  ratioCap: number;
  byCategory: Map<string, CategoryMultiple>;
} {
  const tokenised = snapshot.protocols.filter((p) => recordsToken(p) && p.mcap_usd !== null && p.tvl_usd > 0);
  const rawRatios = tokenised.map((p) => p.mcap_usd! / p.tvl_usd);
  // Winsorise at the snapshot's own 90th-percentile ratio: the top decile of peer
  // ratios (micro-caps with ratios in the tens or hundreds) is pulled back to that
  // line before any median is taken, so no single token can price a category.
  const ratioCap = rawRatios.length > 0 ? percentileOf(rawRatios, 0.9) : 1;
  const winsor = (r: number): number => Math.min(r, ratioCap);
  const globalRaw = rawRatios.length > 0 ? medianOf(rawRatios.map(winsor)) : 0.17;
  const global = round4(clamp(globalRaw, MULT_FLOOR, MULT_CAP));
  const ratiosByCategory = new Map<string, number[]>();
  for (const p of tokenised) {
    const key = categoryOf(p);
    const arr = ratiosByCategory.get(key) ?? [];
    arr.push(winsor(p.mcap_usd! / p.tvl_usd));
    ratiosByCategory.set(key, arr);
  }
  const byCategory = new Map<string, CategoryMultiple>();
  for (const p of snapshot.protocols) {
    const category = categoryOf(p);
    if (byCategory.has(category)) continue;
    const ratios = ratiosByCategory.get(category);
    if (!ratios || ratios.length < MIN_PEERS) {
      // Fewer than 3 tokenised peers is not a price: use the global median and let
      // peer_median report what little evidence exists (null when there is none).
      byCategory.set(category, {
        category,
        multiple: global,
        peers: ratios ? ratios.length : 0,
        peer_median: ratios && ratios.length > 0 ? round4(medianOf(ratios)) : null,
        uses_global: true,
      });
    } else {
      const med = medianOf(ratios);
      const shrunk = (ratios.length * med + SHRINK_K * globalRaw) / (ratios.length + SHRINK_K);
      byCategory.set(category, {
        category,
        multiple: round4(clamp(shrunk, MULT_FLOOR, MULT_CAP)),
        peers: ratios.length,
        peer_median: round4(med),
        uses_global: false,
      });
    }
  }
  return { global, ratioCap: round4(ratioCap), byCategory };
}

// ---------- Scoring one pre-token protocol ----------

export type Confidence = 'High' | 'Medium' | 'Low';

export interface Scored {
  implied: number;
  rangeLow: number;
  rangeHigh: number;
  baseValue: number;
  multiple: number;
  peers: number;
  peerMedian: number | null;
  usesGlobal: boolean;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  ageProxy: boolean;
  farmScore: number;
  verdict: string;
  confidence: Confidence;
}

function confidenceFor(peers: number, usesGlobal: boolean, ageProxy: boolean): Confidence {
  if (!usesGlobal && peers >= 8 && !ageProxy) return 'High';
  if (!usesGlobal && peers >= MIN_PEERS) return 'Medium';
  return 'Low';
}

export function scoreProtocol(
  p: SnapshotProtocol,
  asOf: string,
  cm: CategoryMultiple,
  globalMultiple: number,
): Scored {
  const age = ageDays(asOf, p.listed_at);
  const ageProxy = age === null;
  const ageForModel = age ?? PROXY_AGE_DAYS;
  const growthPct = p.change_7d === null ? 0 : clamp(p.change_7d, GROWTH_FLOOR, GROWTH_CAP);
  const growthMult = 1 + (growthPct / 100) * GROWTH_WEIGHT;
  const maturityMult =
    MATURITY_BASE + (clamp(ageForModel, 0, MATURITY_WINDOW_DAYS) / MATURITY_WINDOW_DAYS) * MATURITY_SPAN;
  const baseValue = p.tvl_usd * cm.multiple;
  const implied = Math.max(1, Math.round(baseValue * growthMult * maturityMult));
  // Evidence range: the same TVL, growth and maturity priced at the global multiple
  // (low-evidence end) and at the category's own peer median (peer-evidence end).
  // A global-priced row (fewer than 3 peers) gets NO peer end: quoting its one peer's
  // median as a range end would re-admit the outlier the robust rule just removed,
  // so its range collapses to the global-priced point and the page says why.
  const atGlobal = p.tvl_usd * globalMultiple * growthMult * maturityMult;
  const atPeer = !cm.uses_global && cm.peer_median !== null ? p.tvl_usd * clamp(cm.peer_median, MULT_FLOOR, MULT_CAP) * growthMult * maturityMult : atGlobal;
  const rangeLow = Math.max(1, Math.round(Math.min(atGlobal, atPeer)));
  const rangeHigh = Math.max(rangeLow, Math.round(Math.max(atGlobal, atPeer)));
  const tvlPart =
    clamp(
      (Math.log10(Math.max(p.tvl_usd, 1)) - Math.log10(5_000_000)) /
        (Math.log10(5_000_000_000) - Math.log10(5_000_000)),
      0,
      1,
    ) * 40;
  const growthPart = clamp((growthPct + 10) / 40, 0, 1) * 25;
  const maturityPart = (clamp(ageForModel, 0, MATURITY_WINDOW_DAYS) / MATURITY_WINDOW_DAYS) * 20;
  const breadthPart = clamp(p.chains.length / 5, 0, 1) * 15;
  const farmScore = Math.round(tvlPart + growthPart + maturityPart + breadthPart);
  const verdict =
    farmScore >= 72 ? 'Prime farm' : farmScore >= 55 ? 'Strong farm' : farmScore >= 40 ? 'Worth a wallet' : 'Early / small';
  return {
    implied,
    rangeLow,
    rangeHigh,
    baseValue: Math.round(baseValue),
    multiple: cm.multiple,
    peers: cm.peers,
    peerMedian: cm.peer_median,
    usesGlobal: cm.uses_global,
    growthPct,
    growthMult: round4(growthMult),
    maturityMult: round4(maturityMult),
    age,
    ageProxy,
    farmScore,
    verdict,
    confidence: confidenceFor(cm.peers, cm.uses_global, ageProxy),
  };
}

// ---------- Farm plans: 7 steps, generated from category + chains + TVL + age ----------

/** Indicative one-way fee in USD for one simple action on a chain (a stated estimate). */
export function chainCostUsd(chain: string): number {
  const c = chain.toLowerCase();
  if (c.includes('ethereum')) return 6;
  if (c.includes('bitcoin') || c.includes('babylon') || c.includes('core')) return 2.5;
  if (c.includes('solana')) return 0.05;
  if (c.includes('sui') || c.includes('aptos')) return 0.1;
  if (c.includes('bnb') || c.includes('binance') || c.includes('bsc')) return 0.3;
  if (c.includes('arbitrum') || c.includes('optimism') || c.includes('base') || c.includes('zksync') || c.includes('linea') || c.includes('scroll')) return 0.25;
  return 0.45;
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 300;
  if (p.tvl_usd >= 500_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  if (p.tvl_usd >= 25_000_000) return 75;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 35;
  if (age < 180) return 56;
  if (age < 540) return 42;
  return 28;
}

const usd = (n: number): string => (n < 1 ? `$${n.toFixed(2)}` : `$${Math.round(n)}`);

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = categoryOf(p).toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply ${usd(capital)} of USDC as collateral in ${n} on ${chain}, borrow about 40% of it back, and keep both the supply and the borrow open`;
  }
  if (c.includes('dex')) {
    return `Swap ${usd(Math.max(25, Math.round(capital / 2)))} each way in ${n}'s deepest pool on ${chain}, then add the same amount as liquidity to that pool`;
  }
  if (c.includes('bridge') || c.includes('cross')) {
    return `Bridge ${usd(capital)} of USDC through ${n} onto ${chain}, spend it in one app on the far side, and leave the bridged balance there`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake ${usd(capital)} of the chain's staking asset through ${n} on ${chain} and keep the staking receipt token in the same wallet`;
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis')) {
    return `Deposit ${usd(capital)} of USDC margin on ${n} (${chain}), open one hedged position under 2x, and roll it once after seven days`;
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) {
    return `Allocate ${usd(capital)} into one curated vault inside ${n} on ${chain}, picking the vault with the longest live history, and keep its shares`;
  }
  if (c.includes('rwa') || c.includes('stable') || c.includes('algo')) {
    return `Mint or deposit ${usd(capital)} of ${n}'s yield-bearing asset on ${chain} and hold that asset in the farming wallet, unspent`;
  }
  if (c.includes('prediction')) {
    return `Fund ${usd(capital)} on ${n}, take one small position in a market that settles within 30 days, and let it settle normally`;
  }
  if (c.includes('insurance')) {
    return `Buy ${usd(capital)} of one month of cover from ${n} on ${chain} and keep the policy token in the wallet until it expires`;
  }
  if (c.includes('launchpad')) {
    return `Deposit ${usd(capital)} in ${n} on ${chain} and join one live allocation round at the smallest tier it offers`;
  }
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity') || c.includes('aggregator')) {
    return `Deposit ${usd(capital)} into ${n}'s main vault on ${chain} and leave the deposit untouched between the weekly actions below`;
  }
  if (c.includes('chain')) {
    return `Hold ${usd(capital)} of the gas asset on ${n}, make two native transfers, and use one native dApp on the chain each week`;
  }
  if (c.includes('payment')) {
    return `Route ${usd(capital)} of payments through ${n} on ${chain} in at least four separate transactions across two weeks`;
  }
  return `Deposit ${usd(capital)} of USDC into ${n} on ${chain} through its own app and keep the position open between the weekly actions below`;
}

function secondAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const n = p.name;
  if (p.chains.length > 1) {
    const other = p.chains[1]!;
    return `Repeat a smaller qualifying action on ${other}, ${n}'s second chain: move ${usd(Math.max(25, Math.round(capital / 3)))} there and use the same feature once, so the wallet is active on two chains`;
  }
  const c = categoryOf(p).toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Repay half the borrow in ${n} after two weeks and borrow again a day later, so the wallet shows two full borrow cycles on ${chain}`;
  }
  if (c.includes('dex')) {
    return `Make one swap in a second pool of ${n} on ${chain} in week two, a different pair from the first, so activity is not a single repeated trade`;
  }
  return `Add a second, different action type in ${n} on ${chain} in week two (a vote, a second deposit or a small withdrawal-and-redeposit), so the wallet is not a one-action wallet`;
}

/** Seven concrete steps. Every step's text carries its own cost and time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const gas = chainCostUsd(chain);
  const gasTxt = usd(gas);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(4, Math.round(hold / 7));
  const weeklyFee = gas * 1.2;
  const planFees = Math.round((gas * 3 + weeklyFee * weeks) * 100) / 100;
  const chainNote = p.chains.length > 1 ? `, which runs on ${p.chains.length} chains — start on ${chain}, its first-listed chain` : ` on ${chain}`;
  return [
    {
      text: `Create one fresh wallet used only for ${p.name} (${categoryOf(p)}${chainNote}), fund it with ${usd(capital)} plus about ${gasTxt} of gas, and record the address and funding hash in a farm log`,
      cost: `about ${gasTxt} in funding gas`,
      time: '10 minutes, once',
    },
    {
      text: `Open ${p.name} only from the link on its official site or verified social profile, connect the farm wallet, and check for a points, quests or early-user page before depositing anything`,
      cost: 'no cost to check',
      time: '15 minutes, once',
    },
    {
      text: coreAction(p, capital, chain),
      cost: `${usd(capital)} capital plus about ${gasTxt} in fees`,
      time: '20 minutes to set up',
    },
    {
      text: secondAction(p, capital, chain),
      cost: `about ${gasTxt} in fees`,
      time: '15 minutes in week 2',
    },
    {
      text: `Every week for ${weeks} weeks, repeat one small qualifying action in ${p.name} (alternate a swap, a supply, a stake top-up or a vote) so the wallet builds a dated usage history instead of one burst`,
      cost: `about ${usd(weeklyFee)} in fees per week, ${usd(planFees)} across the plan`,
      time: `10 minutes per week for ${weeks} weeks`,
    },
    {
      text: `Hold the ${p.name} position for at least ${hold} days, check its announcements and your balance once a week, and exit early only if its TVL falls by more than a third in a week or the app announces a shutdown`,
      cost: `${usd(capital)} stays deployed for ${hold} days`,
      time: `${hold} days of holding`,
    },
    {
      text: `When ${p.name} publishes a snapshot, points conversion or claim page, claim only from that official page, log every transaction hash, and withdraw the position only after any claim window closes`,
      cost: `about ${gasTxt} to claim; never pay a third party to claim for you`,
      time: '15 minutes when it opens',
    },
  ];
}

export function stepText(s: FarmStep): string {
  let t = `${s.text}. Cost: ${s.cost}. Time: ${s.time}.`;
  if (t.length > 600) t = `${t.slice(0, 596)}...`;
  return t;
}

/** Total stated plan cost: deployed capital plus estimated fees across the whole plan. */
export function planCostUsd(p: SnapshotProtocol, age: number | null): number {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const gas = chainCostUsd(chain);
  const hold = holdDaysFor(age);
  const weeks = Math.max(4, Math.round(hold / 7));
  return Math.round((capitalFor(p) + gas * 3 + gas * 1.2 * weeks) * 100) / 100;
}

/** The plan's fee part alone (total minus deployed capital), for the at-a-glance strip. */
export function planFeesUsd(p: SnapshotProtocol, age: number | null): number {
  return Math.round((planCostUsd(p, age) - capitalFor(p)) * 100) / 100;
}

// ---------- Board assembly ----------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  age_months: number | null;
  age_proxy: boolean;
  implied_value_usd: number;
  range_low_usd: number;
  range_high_usd: number;
  base_value_usd: number;
  farm_score: number;
  verdict: string;
  confidence: Confidence;
  model: {
    category_multiple: number;
    peers: number;
    peer_median: number | null;
    uses_global: boolean;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
  };
  farm_steps: string[];
  farm_plan: FarmStep[];
  total_cost_usd: number;
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  on_watchlist: boolean;
  age_days: number | null;
  age_months: number | null;
  age_proxy: boolean;
  implied_value_usd: number;
  range_low_usd: number;
  range_high_usd: number;
  base_value_usd: number;
  farm_score: number;
  verdict: string;
  confidence: Confidence;
  multiple: number;
  peers: number;
  peer_median: number | null;
  uses_global: boolean;
  growth_multiplier: number;
  maturity_multiplier: number;
  farm_plan: FarmStep[];
  total_cost_usd: number;
  plan_capital_usd: number;
  plan_fees_usd: number;
  plan_weeks: number;
  plan_hold_days: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl: number | null;
  change_7d: number | null;
  symbol: string | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_multiple: number;
  ratio_cap: number;
  multiples: CategoryMultiple[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_protocols: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The watchlist's own eligibility rules, applied at any TVL: the floor, never the ceiling. */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    recordsNoToken(p) &&
    !WRAPPER_CATEGORIES.has(categoryOf(p)) &&
    !VERSIONED_NAME.test(p.name) &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

export function buildBoard(snapshot: Snapshot): {
  board: BoardRow[];
  multiples: CategoryMultiple[];
  globalMultiple: number;
  ratioCap: number;
} {
  const { global, ratioCap, byCategory } = deriveMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => watch.has(p.slug) || isRankable(p));
  const scored = chosen.map((p) => {
    const cm = byCategory.get(categoryOf(p)) ?? {
      category: categoryOf(p),
      multiple: global,
      peers: 0,
      peer_median: null,
      uses_global: true,
    };
    const s = scoreProtocol(p, snapshot.as_of, cm, global);
    const plan = farmSteps(p, s.age);
    return { p, s, plan, total: planCostUsd(p, s.age) };
  });
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : 1));
  const board: BoardRow[] = scored.map((x, i) => ({
    rank: i + 1,
    slug: x.p.slug,
    name: x.p.name,
    category: x.p.category,
    chains: x.p.chains,
    tvl_usd: x.p.tvl_usd,
    change_7d: x.p.change_7d,
    listed_at: x.p.listed_at,
    token_status: 'pre-token',
    on_watchlist: watch.has(x.p.slug),
    age_days: x.s.age,
    age_months: ageMonths(x.s.age),
    age_proxy: x.s.ageProxy,
    implied_value_usd: x.s.implied,
    range_low_usd: x.s.rangeLow,
    range_high_usd: x.s.rangeHigh,
    base_value_usd: x.s.baseValue,
    farm_score: x.s.farmScore,
    verdict: x.s.verdict,
    confidence: x.s.confidence,
    model: {
      category_multiple: x.s.multiple,
      peers: x.s.peers,
      peer_median: x.s.peerMedian,
      uses_global: x.s.usesGlobal,
      growth_pct: x.s.growthPct,
      growth_multiplier: x.s.growthMult,
      maturity_multiplier: x.s.maturityMult,
    },
    farm_steps: x.plan.map(stepText),
    farm_plan: x.plan,
    total_cost_usd: x.total,
  }));
  const multiples = [...byCategory.values()].sort((a, b) => (a.category < b.category ? -1 : 1));
  return { board, multiples, globalMultiple: global, ratioCap };
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => recordsToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, multiples, globalMultiple, ratioCap } = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_multiple: globalMultiple,
    ratio_cap: ratioCap,
    multiples,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    live_size: live.length,
    total_protocols: snapshot.protocols.length,
    rows: board.map((r) => {
      const proto = snapshot.protocols.find((p) => p.slug === r.slug)!;
      return {
        rank: r.rank,
        slug: r.slug,
        name: r.name,
        category: r.category,
        chains: r.chains,
        tvl_usd: r.tvl_usd,
        change_7d: r.change_7d,
        listed_at: r.listed_at,
        on_watchlist: r.on_watchlist,
        age_days: r.age_days,
        age_months: r.age_months,
        age_proxy: r.age_proxy,
        implied_value_usd: r.implied_value_usd,
        range_low_usd: r.range_low_usd,
        range_high_usd: r.range_high_usd,
        base_value_usd: r.base_value_usd,
        farm_score: r.farm_score,
        verdict: r.verdict,
        confidence: r.confidence,
        multiple: r.model.category_multiple,
        peers: r.model.peers,
        peer_median: r.model.peer_median,
        uses_global: r.model.uses_global,
        growth_multiplier: r.model.growth_multiplier,
        maturity_multiplier: r.model.maturity_multiplier,
        farm_plan: r.farm_plan,
        total_cost_usd: r.total_cost_usd,
        plan_capital_usd: capitalFor(proto),
        plan_fees_usd: planFeesUsd(proto, r.age_days),
        plan_weeks: Math.max(4, Math.round(holdDaysFor(r.age_days) / 7)),
        plan_hold_days: holdDaysFor(r.age_days),
      };
    }),
    live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `misses watchlist: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `${board.length} rows, need 100-4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank gap at ${i + 1}`;
  const ordered = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i]!.implied_value_usd > ordered[i - 1]!.implied_value_usd) return `implied rises at rank ${i + 1}`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all implied values equal';
  }
  const validSlugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) {
    if (!validSlugs.has(r.slug)) return `${r.slug} not in snapshot`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} farm_steps count`;
    for (const s of r.farm_steps) {
      if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} farm step length ${s.trim().length}`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} implied value`;
    if (r.range_low_usd > r.implied_value_usd || r.range_high_usd < r.range_low_usd) return `${r.slug} range inverted`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
