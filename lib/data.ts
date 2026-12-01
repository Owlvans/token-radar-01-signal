// data.ts — snapshot loading, typing and date helpers for Signal v2.
//
// The sealed snapshot (kit input/README.md) carries exactly ten fields per protocol:
//   slug, name, category, chains, tvl_usd, change_7d, mcap_usd, listed_at, gecko_id, symbol.
// Wording discipline (from the bounty rules): a protocol whose gecko_id and symbol are both
// null "records no token" in DefiLlama's record. That is a statement about the record, never
// proof that no token exists, and every string this entry prints keeps that wording.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const DAY_MS = 86_400_000;
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

function dayStartMs(isoDay: string): number {
  return Date.parse(`${isoDay}T00:00:00Z`);
}

/**
 * Whole days a protocol has been tracked by the snapshot's as_of date.
 * Returns null when listed_at is missing or either date is unparseable, so the caller can
 * flag the row instead of silently inventing an age.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null || !DATE_SHAPE.test(listedAt) || !DATE_SHAPE.test(asOf)) return null;
  const from = dayStartMs(listedAt);
  const to = dayStartMs(asOf);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.max(0, Math.floor((to - from) / DAY_MS));
}

/** Age in months with one decimal, for display; null stays null. */
export function ageMonths(days: number | null): number | null {
  if (days === null) return null;
  return Math.round((days / 30.4375) * 10) / 10;
}

/** True when the snapshot records no token for this protocol (gecko_id and symbol both null). */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** True when the snapshot records a token that already trades for this protocol. */
export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** The category label used everywhere a row is grouped or filtered. */
export function categoryOf(p: SnapshotProtocol): string {
  return p.category ?? 'Uncategorised';
}

function cleanProtocol(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    throw new SnapshotError(`protocol ${i} is not an object`);
  }
  const p = v as Record<string, unknown>;
  if (typeof p.slug !== 'string' || p.slug.length === 0) throw new SnapshotError(`protocol ${i} has no slug`);
  if (typeof p.name !== 'string' || p.name.length === 0) throw new SnapshotError(`protocol ${i} has no name`);
  if (typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
    throw new SnapshotError(`protocol ${i} has no numeric TVL`);
  }
  const chains = Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [];
  return {
    slug: p.slug,
    name: p.name,
    category: typeof p.category === 'string' && p.category.length > 0 ? p.category : null,
    chains,
    tvl_usd: p.tvl_usd,
    change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
    mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
    listed_at: typeof p.listed_at === 'string' && DATE_SHAPE.test(p.listed_at) ? p.listed_at : null,
    gecko_id: typeof p.gecko_id === 'string' && p.gecko_id.length > 0 ? p.gecko_id : null,
    symbol: typeof p.symbol === 'string' && p.symbol.length > 0 ? p.symbol : null,
  };
}

/** Parse and validate the sealed snapshot text; refuse anything that is not its shape. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !DATE_SHAPE.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string' || o.source.length === 0) {
    throw new SnapshotError('snapshot.json has no source');
  }
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no positive whole-dollar floor_usd');
  }
  if (!Array.isArray(o.protocols) || o.protocols.length === 0) {
    throw new SnapshotError('snapshot.json has no protocols array');
  }
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map(cleanProtocol);
  const seen = new Set<string>();
  for (const p of protocols) {
    if (seen.has(p.slug)) throw new SnapshotError(`snapshot.json repeats slug ${p.slug}`);
    seen.add(p.slug);
  }
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}
