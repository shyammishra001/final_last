import type {
  Bias,
  Candle,
  Chain,
  Decision,
  FlowResult,
  IndexAnalysis,
  IndexCfg,
  Leg,
  Side,
  TFKey,
  TFResult,
  TradePlan,
} from "./types";

export const TF_LIST: { key: TFKey; label: string; interval: "1minute" | "5minute" | "15minute" | "60minute" | "1day" }[] = [
  { key: "1m", label: "1 Min", interval: "1minute" },
  { key: "5m", label: "5 Min", interval: "5minute" },
  { key: "15m", label: "15 Min", interval: "15minute" },
  { key: "1h", label: "1 Hour", interval: "60minute" },
  { key: "1d", label: "Daily", interval: "1day" },
];

export const INDICES: IndexCfg[] = [
  { id: "NIFTY", name: "Nifty 50", exchange: "NSE", match: /^NIFTY 50$/i },
  { id: "BANKNIFTY", name: "Bank Nifty", exchange: "NSE", match: /^NIFTY BANK$/i },
  { id: "SENSEX", name: "Sensex", exchange: "BSE", match: /^(BSE )?SENSEX$/i },
  { id: "BANKEX", name: "Bankex", exchange: "BSE", match: /^(BSE )?BANKEX$/i },
];

/* ───────────── indicators ───────────── */

export function emaSeries(values: number[], n: number): number[] {
  if (!values.length) return [];
  const k = 2 / (n + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) out.push(values[i] * k + out[i - 1] * (1 - k));
  return out;
}

const istDay = (ts: number) => new Date((ts + 19800) * 1000).toISOString().slice(0, 10);

/** Session VWAP for intraday frames, rolling 20-bar VWAP for 1H / Daily. Returns null if no volume is published. */
export function vwapOf(c: Candle[], session: boolean): number | null {
  if (!c.length) return null;
  let sub = c;
  if (session) {
    const day = istDay(c[c.length - 1].ts);
    sub = c.filter((x) => istDay(x.ts) === day);
  } else sub = c.slice(-20);
  let pv = 0;
  let vv = 0;
  for (const x of sub) {
    pv += ((x.h + x.l + x.c) / 3) * x.v;
    vv += x.v;
  }
  return vv > 0 ? pv / vv : null;
}

/* ───────────── option flow (index-wide snapshot) ───────────── */

export function analyzeFlow(chain: Chain, lastCyclePcr: number | null): FlowResult {
  let callOi = 0,
    putOi = 0,
    callPrev = 0,
    putPrev = 0;
  for (const s of Object.values(chain.strikes)) {
    callOi += s.ce?.oi ?? 0;
    callPrev += s.ce?.previous_oi ?? 0;
    putOi += s.pe?.oi ?? 0;
    putPrev += s.pe?.previous_oi ?? 0;
  }
  const callOiChg = callOi - callPrev;
  const putOiChg = putOi - putPrev;
  const pcr = callOi > 0 ? putOi / callOi : null;
  const basePcr = lastCyclePcr ?? (callPrev > 0 ? putPrev / callPrev : null);
  const pcrShift = pcr !== null && basePcr !== null ? pcr - basePcr : null;

  const atm = nearestStrike(chain);
  const ce = chain.strikes[atm]?.ce;
  const pe = chain.strikes[atm]?.pe;
  const pct = (l?: Leg) => (l && l.previous_close_price > 0 ? ((l.last_price - l.previous_close_price) / l.previous_close_price) * 100 : null);
  const cp = pct(ce);
  const pp = pct(pe);
  const premiumDiff = cp !== null && pp !== null ? cp - pp : null;

  let score = 0;
  const notes: string[] = [];
  const denom = Math.abs(callOiChg) + Math.abs(putOiChg);
  if (denom > 0) {
    const x = (putOiChg - callOiChg) / denom;
    if (x >= 0.25) {
      score += 1;
      notes.push("Put OI surge (put writing)");
    } else if (x <= -0.25) {
      score -= 1;
      notes.push("Call OI surge (call writing)");
    }
  }
  if (pcr !== null) {
    if (pcr > 1.15) {
      score += 1;
      notes.push(`PCR ${pcr.toFixed(2)} bullish`);
    } else if (pcr < 0.85) {
      score -= 1;
      notes.push(`PCR ${pcr.toFixed(2)} bearish`);
    }
  }
  if (pcrShift !== null) {
    if (pcrShift >= 0.02) {
      score += 1;
      notes.push("PCR rising");
    } else if (pcrShift <= -0.02) {
      score -= 1;
      notes.push("PCR falling");
    }
  }
  if (premiumDiff !== null) {
    if (premiumDiff >= 6) {
      score += 1;
      notes.push("Call premium momentum");
    } else if (premiumDiff <= -6) {
      score -= 1;
      notes.push("Put premium momentum");
    }
  }
  score = Math.max(-3, Math.min(3, score));
  return { pcr, pcrShift, callOiChg, putOiChg, premiumDiff, score, notes };
}

function nearestStrike(chain: Chain): number {
  const ks = Object.keys(chain.strikes).map(Number);
  return ks.reduce((a, b) => (Math.abs(b - chain.spot) < Math.abs(a - chain.spot) ? b : a), ks[0]);
}

/* ───────────── per-timeframe scoring ───────────── */

export function analyzeTF(key: TFKey, label: string, candles: Candle[] | undefined, flowScore: number): TFResult {
  const empty: TFResult = {
    key,
    label,
    bias: "Sideways",
    score: 0,
    trend: 0,
    momentum: 0,
    flow: flowScore * 0.5,
    close: null,
    vwap: null,
    ema9: null,
    ema21: null,
    range: "n/a",
    volSpike: false,
    bars: candles?.length ?? 0,
  };
  const minBars = key === "1d" || key === "1h" ? 23 : 25;
  if (!candles || candles.length < minBars) return empty;

  const closes = candles.map((c) => c.c);
  const e9 = emaSeries(closes, 9);
  const e21 = emaSeries(closes, 21);
  const n = candles.length;
  const last = candles[n - 1];
  const ema9 = e9[n - 1];
  const ema21 = e21[n - 1];
  const vwap = vwapOf(candles, key === "1m" || key === "5m" || key === "15m");

  // Trend
  let trend = 0;
  if (vwap !== null) trend += last.c > vwap ? 1 : last.c < vwap ? -1 : 0;
  trend += last.c > ema9 ? 1 : last.c < ema9 ? -1 : 0;
  trend += last.c > ema21 ? 1 : last.c < ema21 ? -1 : 0;
  trend += ema9 > ema21 ? 1 : ema9 < ema21 ? -1 : 0;

  // Momentum : range breakout (20 bars before the last two) + volume spike
  const ref = candles.slice(n - 22, n - 2);
  const hi = Math.max(...ref.map((c) => c.h));
  const lo = Math.min(...ref.map((c) => c.l));
  const lastTwo = candles.slice(-2);
  let momentum = 0;
  let range: TFResult["range"] = "In range";
  if (lastTwo.some((c) => c.c > hi)) {
    momentum += 2;
    range = "Breakout";
  } else if (lastTwo.some((c) => c.c < lo)) {
    momentum -= 2;
    range = "Breakdown";
  }
  const avgVol = ref.reduce((a, c) => a + c.v, 0) / ref.length;
  let volSpike = false;
  if (avgVol > 0) {
    for (const c of lastTwo) {
      if (c.v > avgVol * 1.8) {
        volSpike = true;
        momentum += c.c >= c.o ? 1 : -1;
      }
    }
    momentum = Math.max(-3, Math.min(3, momentum));
  }

  const flow = flowScore * 0.5;
  const score = trend + momentum + flow;
  let bias: Bias = "Sideways";
  if (score >= 3 && trend >= 2) bias = "Bullish";
  else if (score <= -3 && trend <= -2) bias = "Bearish";

  return { key, label, bias, score, trend, momentum, flow, close: last.c, vwap, ema9, ema21, range, volSpike, bars: n };
}

/* ───────────── confluence ───────────── */

export function confluence(tfs: TFResult[]): { decision: Decision; side: Side | null; confidence: number; strength: number } {
  const by = Object.fromEntries(tfs.map((t) => [t.key, t])) as Record<TFKey, TFResult>;
  const core = [by["1m"], by["5m"], by["15m"], by["1h"]];
  const bulls = core.filter((t) => t.bias === "Bullish").length;
  const bears = core.filter((t) => t.bias === "Bearish").length;
  const allBias = tfs.filter((t) => t.bias !== "Sideways").length;
  const avgAbs = core.reduce((a, t) => a + Math.abs(t.score), 0) / 4;
  const daily = by["1d"].bias;

  if (bulls === 4 || bears === 4) {
    const side: Side = bulls === 4 ? "CALL" : "PUT";
    const want: Bias = bulls === 4 ? "Bullish" : "Bearish";
    const opp: Bias = bulls === 4 ? "Bearish" : "Bullish";
    let conf = 58 + avgAbs * 4.5;
    if (daily === want) conf += 8;
    if (daily === opp) conf -= 10;
    conf = Math.max(50, Math.min(95, Math.round(conf)));
    return { decision: side === "CALL" ? "STRONG BUY CALL" : "STRONG BUY PUT", side, confidence: conf, strength: conf };
  }
  if (allBias === 0) return { decision: "NO TRADE - WAIT", side: null, confidence: 10, strength: 0 };
  if (bulls > 0 && bears > 0) return { decision: "CONFLICT - WAIT", side: null, confidence: 20 + Math.min(10, avgAbs), strength: 5 };
  const aligned = Math.max(bulls, bears);
  return { decision: "WAIT - BUILDING", side: null, confidence: 25 + aligned * 6, strength: 8 + aligned * 6 };
}

/* ───────────── strike + trade plan ───────────── */

const tick = (x: number) => Math.max(0.05, Math.round(x / 0.05) * 0.05);
const r2 = (x: number) => Math.round(x * 100) / 100;

export function selectLeg(chain: Chain, side: Side): { strike: number; leg: Leg } | null {
  const ks = Object.keys(chain.strikes)
    .map(Number)
    .sort((a, b) => Math.abs(a - chain.spot) - Math.abs(b - chain.spot))
    .slice(0, 5);
  let best: { strike: number; leg: Leg; score: number } | null = null;
  for (const k of ks) {
    const leg = side === "CALL" ? chain.strikes[k].ce : chain.strikes[k].pe;
    if (!leg || leg.last_price < 5 || leg.top_bid_price <= 0 || leg.top_ask_price <= 0) continue;
    const spread = ((leg.top_ask_price - leg.top_bid_price) / leg.top_ask_price) * 100;
    if (spread > 5) continue;
    const delta = Math.abs(leg.greeks?.delta ?? 0.5);
    const score =
      100 * (1 - Math.abs(delta - 0.52) * 2) + 12 * Math.log10(leg.volume + 1) + 6 * Math.log10(leg.oi + 1) - spread * 8;
    if (!best || score > best.score) best = { strike: k, leg, score };
  }
  return best ? { strike: best.strike, leg: best.leg } : null;
}

export function buildPlan(
  side: Side,
  chain: Chain,
  lotSize: number,
  capital: number,
  riskPct: number,
  spot: number,
  candles15: Candle[] | undefined,
): TradePlan | null {
  const pick = selectLeg(chain, side);
  if (!pick) return null;
  const { strike, leg } = pick;
  const ltp = leg.last_price;
  const entry = r2(tick(ltp));
  const entryLow = r2(tick(ltp * 0.98));
  const entryHigh = r2(tick(Math.max(ltp, leg.top_ask_price) * 1.005));
  const sl = r2(tick(entry * 0.8));
  const R = r2(entry - sl);
  const t1 = r2(entry + R);
  const t2 = r2(entry + 2 * R);
  const t3 = r2(entry + 3 * R);

  const riskAmt = (capital * riskPct) / 100;
  const unitsByRisk = riskAmt / R; // (Capital x Risk%) / (Entry - SL)
  let lots = Math.floor(unitsByRisk / lotSize);
  const maxByCapital = Math.floor(capital / (entry * lotSize));
  lots = Math.min(lots, maxByCapital);
  const affordable = lots >= 1;
  const qty = lots * lotSize;
  const capitalNeeded = (affordable ? qty : lotSize) * entry;

  // invalidation: recent 15m swing, translated to spot terms (candles may come from the index future)
  let dist = spot * 0.004;
  if (candles15 && candles15.length > 8) {
    const recent = candles15.slice(-6);
    const lastC = recent[recent.length - 1].c;
    dist = side === "CALL" ? lastC - Math.min(...recent.map((c) => c.l)) : Math.max(...recent.map((c) => c.h)) - lastC;
  }
  dist = Math.max(spot * 0.0015, Math.min(spot * 0.009, dist));
  const invalidationSpot = Math.round((side === "CALL" ? spot - dist : spot + dist) * 100) / 100;

  const spreadPct = ((leg.top_ask_price - leg.top_bid_price) / leg.top_ask_price) * 100;
  return {
    side,
    symbol: leg.trading_symbol,
    strike,
    type: side === "CALL" ? "CE" : "PE",
    expiry: chain.expiry,
    ltp,
    entry,
    entryLow,
    entryHigh,
    sl,
    t1,
    t2,
    t3,
    lotSize,
    lots,
    qty,
    maxLoss: r2(qty * R),
    maxProfit: r2(qty * (t3 - entry)),
    rr: "1 : 2 (T2)  ·  1 : 3 (T3)",
    capitalNeeded: r2(capitalNeeded),
    affordable,
    invalidationSpot,
    validMinutes: 20,
    delta: leg.greeks?.delta,
    oi: leg.oi,
    volume: leg.volume,
    spreadPct: r2(spreadPct),
  };
}

/* ───────────── reasons ───────────── */

function reasonText(decision: Decision, tfs: TFResult[], flow: FlowResult | null, side: Side | null, stale: boolean): string {
  if (stale) return "Market band hai ya data purana hai (latest 1-min candle fresh nahi). Isliye koi signal nahi - WAIT.";
  const word = (b: Bias) => (b === "Bullish" ? "Buy" : b === "Bearish" ? "Sell" : "Sideways");
  const list = tfs.map((t) => `${t.label}: ${word(t.bias)}`).join(" · ");
  const fl = flow && flow.notes.length ? ` Option flow: ${flow.notes.join(", ")}.` : "";
  if (decision === "STRONG BUY CALL")
    return `Sabhi timeframe (1 Min, 5 Min, 15 Min, 1 Hour) me Buy ban raha hai - price VWAP, 9 EMA aur 21 EMA ke upar hai, isliye ye CALL signal hai.${fl}`;
  if (decision === "STRONG BUY PUT")
    return `Sabhi timeframe (1 Min, 5 Min, 15 Min, 1 Hour) me Sell ban raha hai - price VWAP, 9 EMA aur 21 EMA ke neeche hai, isliye ye PUT signal hai.${fl}`;
  if (decision === "CONFLICT - WAIT") return `Timeframes aapas me alag direction dikha rahe hain (${list}). Chhota aur bada timeframe match nahi kar raha, isliye WAIT.`;
  if (decision === "NO TRADE - WAIT") return "Sabhi timeframe sideways hain - market ke paas clear direction nahi hai. NO TRADE.";
  return `Direction ban rahi hai (${list}) lekin 1 Min + 5 Min + 15 Min + 1 Hour abhi poore ${side ?? ""} align nahi hue. Confluence ka wait.`;
}

/* ───────────── one index, end-to-end ───────────── */

export interface AnalyzeInput {
  cfg: IndexCfg;
  chain: Chain;
  candles: Partial<Record<TFKey, Candle[]>>;
  lotSize: number;
  capital: number;
  riskPct: number;
  lastCyclePcr: number | null;
  nowMs: number;
  candleSource: string;
}

export function analyzeIndex(inp: AnalyzeInput): IndexAnalysis {
  const { cfg, chain, candles, lotSize, capital, riskPct, lastCyclePcr, nowMs, candleSource } = inp;
  const flow = analyzeFlow(chain, lastCyclePcr);
  const tfs = TF_LIST.map((t) => analyzeTF(t.key, t.label, candles[t.key], flow.score));

  const lastTs = candles["1m"]?.length ? candles["1m"]![candles["1m"]!.length - 1].ts : null;
  const stale = lastTs === null || nowMs / 1000 - lastTs > 6 * 60;

  // change % from daily candles
  let changePct: number | null = null;
  const d = candles["1d"];
  if (d && d.length >= 2) {
    const lastD = d[d.length - 1];
    const prevD = d[d.length - 2];
    if (prevD.c > 0) changePct = ((lastD.c - prevD.c) / prevD.c) * 100;
  }

  let c = confluence(tfs);
  if (stale) c = { decision: "NO TRADE - WAIT", side: null, confidence: 5, strength: 0 };

  let trade: TradePlan | null = null;
  if (c.side) trade = buildPlan(c.side, chain, lotSize, capital, riskPct, chain.spot, candles["15m"]);
  if (c.side && !trade) {
    // strong confluence but no liquid strike -> do not force a trade
    c = { decision: "WAIT - BUILDING", side: null, confidence: 30, strength: 20 };
  }

  const legLtp: Record<string, number> = {};
  for (const s of Object.values(chain.strikes)) {
    if (s.ce) legLtp[s.ce.trading_symbol] = s.ce.last_price;
    if (s.pe) legLtp[s.pe.trading_symbol] = s.pe.last_price;
  }

  return {
    id: cfg.id,
    name: cfg.name,
    ok: true,
    spot: chain.spot,
    changePct,
    stale,
    lastCandleTs: lastTs,
    tfs,
    flow,
    decision: c.decision,
    side: c.side,
    confidence: Math.round(c.confidence),
    confLabel: c.confidence >= 70 ? "High" : c.confidence >= 45 ? "Medium" : "Low",
    strength: c.strength,
    reason: reasonText(c.decision, tfs, flow, c.side, stale),
    trade,
    legLtp,
    candleSource,
  };
}

export function failedIndex(cfg: IndexCfg, error: string): IndexAnalysis {
  return {
    id: cfg.id,
    name: cfg.name,
    ok: false,
    error,
    spot: null,
    changePct: null,
    stale: true,
    lastCandleTs: null,
    tfs: [],
    flow: null,
    decision: "NO TRADE - WAIT",
    side: null,
    confidence: 0,
    confLabel: "Low",
    strength: 0,
    reason: error,
    trade: null,
    legLtp: {},
    candleSource: "-",
  };
}

export function pickBest(list: IndexAnalysis[]): IndexAnalysis | null {
  const ok = list.filter((a) => a.ok);
  if (!ok.length) return null;
  return [...ok].sort((a, b) => b.strength - a.strength)[0];
}
