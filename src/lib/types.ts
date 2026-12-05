export type Candle = { ts: number; o: number; h: number; l: number; c: number; v: number };

export type TFKey = "1m" | "5m" | "15m" | "1h" | "1d";
export type Bias = "Bullish" | "Bearish" | "Sideways";
export type Side = "CALL" | "PUT";

export interface IndexCfg {
  id: "NIFTY" | "BANKNIFTY" | "SENSEX" | "BANKEX";
  name: string;
  exchange: "NSE" | "BSE";
  /** regexp matched against the index name column of /market/instruments?source=index */
  match: RegExp;
}

export interface Leg {
  security_id: string;
  trading_symbol: string;
  last_price: number;
  previous_close_price: number;
  oi: number;
  previous_oi: number;
  volume: number;
  top_bid_price: number;
  top_ask_price: number;
  iv?: number;
  greeks?: { delta?: number };
}

export interface Chain {
  spot: number;
  expiry: string;
  strikes: Record<number, { ce?: Leg; pe?: Leg }>;
}

export interface FlowResult {
  pcr: number | null;
  pcrShift: number | null;
  callOiChg: number;
  putOiChg: number;
  premiumDiff: number | null;
  score: number;
  notes: string[];
}

export interface TFResult {
  key: TFKey;
  label: string;
  bias: Bias;
  score: number;
  trend: number;
  momentum: number;
  flow: number;
  close: number | null;
  vwap: number | null;
  ema9: number | null;
  ema21: number | null;
  range: "Breakout" | "Breakdown" | "In range" | "n/a";
  volSpike: boolean;
  bars: number;
}

export type Decision =
  | "STRONG BUY CALL"
  | "STRONG BUY PUT"
  | "CONFLICT - WAIT"
  | "NO TRADE - WAIT"
  | "WAIT - BUILDING";

export interface TradePlan {
  side: Side;
  symbol: string;
  strike: number;
  type: "CE" | "PE";
  expiry: string;
  ltp: number;
  entry: number;
  entryLow: number;
  entryHigh: number;
  sl: number;
  t1: number;
  t2: number;
  t3: number;
  lotSize: number;
  lots: number;
  qty: number;
  maxLoss: number;
  maxProfit: number;
  rr: string;
  capitalNeeded: number;
  affordable: boolean;
  invalidationSpot: number;
  validMinutes: number;
  delta?: number;
  oi: number;
  volume: number;
  spreadPct: number;
}

export interface IndexAnalysis {
  id: IndexCfg["id"];
  name: string;
  ok: boolean;
  error?: string;
  spot: number | null;
  changePct: number | null;
  stale: boolean;
  lastCandleTs: number | null;
  tfs: TFResult[];
  flow: FlowResult | null;
  decision: Decision;
  side: Side | null;
  confidence: number;
  confLabel: "High" | "Medium" | "Low";
  strength: number; // aligned strength used for ranking
  reason: string;
  trade: TradePlan | null;
  /** current premium of every leg symbol – used for live tracking */
  legLtp: Record<string, number>;
  candleSource: string;
}

export type SignalStatus =
  | "WAITING_ENTRY"
  | "ENTRY_HIT"
  | "T1_HIT"
  | "T2_HIT"
  | "T3_HIT"
  | "SL_HIT"
  | "CANCELLED"
  | "CLOSED";

export interface ActiveSignal {
  id: string;
  createdAt: number;
  validTill: number;
  indexId: IndexCfg["id"];
  indexName: string;
  side: Side;
  plan: TradePlan;
  confidence: number;
  confLabel: "High" | "Medium" | "Low";
  reason: string;
  status: SignalStatus;
  reachedEntry: boolean;
  trailSL: number;
  lastLtp: number | null;
  confirmed: boolean;
  ignored: boolean;
}

export interface TermEvent {
  id: number;
  ts: number;
  kind: "NEW" | "UPDATED" | "ENTRY" | "TARGET" | "SL" | "CANCEL" | "INFO";
  title: string;
  detail: string;
}
