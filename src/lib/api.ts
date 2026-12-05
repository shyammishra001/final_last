import type { Candle, Chain, IndexCfg, Leg } from "./types";

/**
 * Official INDstocks / IND Money API  (https://api-docs.indstocks.com)
 * The access token is passed in the `Authorization` header and is only ever held in memory.
 */
const BASE = "https://api.indstocks.com";

export class ApiError extends Error {
  kind: "network" | "auth" | "http" | "shape";
  constructor(kind: ApiError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

async function call(path: string, params: Record<string, string | number>, token: string): Promise<{ text: string; json: any }> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}?${qs}`, { headers: { Authorization: token } });
  } catch {
    throw new ApiError("network", "Could not reach api.indstocks.com (network / CORS blocked in this browser)");
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* csv */
  }
  if (res.status === 401 || res.status === 403) throw new ApiError("auth", "Access token rejected / expired (tokens expire 07:00 IST daily)");
  if (!res.ok) {
    const msg = json?.debug_info || json?.message || json?.error || `HTTP ${res.status}`;
    throw new ApiError("http", String(msg));
  }
  return { text, json };
}

export interface IndexIds {
  [id: string]: string;
}

/** /market/instruments?source=index -> CSV  (EXCH, <index name>, SECURITY_ID) read positionally */
export async function fetchIndexIds(token: string, cfgs: IndexCfg[]): Promise<IndexIds> {
  const { text } = await call("/market/instruments", { source: "index" }, token);
  const rows = text.split(/\r?\n/).slice(1).map((r) => r.split(","));
  const out: IndexIds = {};
  for (const cfg of cfgs) {
    const row = rows.find((r) => r.length >= 3 && r[0].trim() === cfg.exchange && cfg.match.test(r[1].trim()));
    if (row) out[cfg.id] = row[2].trim();
  }
  return out;
}

export async function fetchExpiries(token: string, underlying: string): Promise<string[]> {
  const { json } = await call("/market/instruments/expiries", { underlying, segment: "DERIVATIVE" }, token);
  if (!Array.isArray(json?.data)) throw new ApiError("shape", "Unexpected expiries response");
  return json.data as string[];
}

export interface FutInfo {
  security_id: string;
  lot_size: number;
  expiry: string;
}

export async function fetchNearFuture(token: string, underlying: string): Promise<FutInfo> {
  const { json } = await call(
    "/market/instruments/search",
    { underlying, segment: "DERIVATIVE", instrument_type: "FUTIDX", page_size: 20 },
    token,
  );
  const list: any[] = json?.data?.instruments ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const fut = list
    .filter((i) => i.expiry >= today)
    .sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0];
  if (!fut) throw new ApiError("shape", `No index future found for ${underlying}`);
  return { security_id: String(fut.security_id), lot_size: Number(fut.lot_size), expiry: fut.expiry };
}

export async function fetchChain(token: string, cfg: IndexCfg, underlyingId: string, expiry: string): Promise<Chain> {
  const { json } = await call(
    "/market/option-chain",
    { exchange: cfg.exchange, segment: "INDEX", "underlying-scrip": underlyingId, expiry, strike_count: 8 },
    token,
  );
  const d = json?.data;
  if (!d || typeof d.underlying_ltp !== "number" || !d.strikes) throw new ApiError("shape", "Option chain response incomplete");
  const strikes: Chain["strikes"] = {};
  for (const [k, v] of Object.entries<any>(d.strikes)) {
    strikes[Number(k)] = { ce: normLeg(v?.ce), pe: normLeg(v?.pe) };
  }
  return { spot: d.underlying_ltp, expiry: d.expiry ?? expiry, strikes };
}

function normLeg(l: any): Leg | undefined {
  if (!l || typeof l.last_price !== "number") return undefined;
  return {
    security_id: String(l.security_id),
    trading_symbol: String(l.trading_symbol),
    last_price: l.last_price,
    previous_close_price: l.previous_close_price ?? 0,
    oi: l.oi ?? 0,
    previous_oi: l.previous_oi ?? 0,
    volume: l.volume ?? 0,
    top_bid_price: l.top_bid_price ?? 0,
    top_ask_price: l.top_ask_price ?? 0,
    iv: l.iv,
    greeks: l.greeks,
  };
}

export type Interval = "1minute" | "5minute" | "15minute" | "60minute" | "1day";

const WINDOW_DAYS: Record<Interval, number> = {
  "1minute": 4,
  "5minute": 6,
  "15minute": 6,
  "60minute": 14,
  "1day": 330,
};

export async function fetchCandles(token: string, interval: Interval, codes: string[]): Promise<Record<string, Candle[]>> {
  const end = Date.now();
  const start = end - WINDOW_DAYS[interval] * 86400000;
  const { json } = await call(
    `/market/historical/${interval}`,
    { "scrip-codes": codes.join(","), start_time: start, end_time: end },
    token,
  );
  if (!json?.success || !json?.data) throw new ApiError("shape", "Historical response incomplete");
  const out: Record<string, Candle[]> = {};
  for (const code of codes) {
    const arr = json.data[code]?.candles;
    if (Array.isArray(arr)) {
      out[code] = arr
        .filter((c: any) => typeof c.c === "number")
        .map((c: any) => ({ ts: c.ts, o: c.o, h: c.h, l: c.l, c: c.c, v: c.v ?? 0 }))
        .sort((a: Candle, b: Candle) => a.ts - b.ts);
    }
  }
  return out;
}
