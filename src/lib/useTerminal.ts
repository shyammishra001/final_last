import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchCandles, fetchChain, fetchExpiries, fetchIndexIds, fetchNearFuture, type FutInfo } from "./api";
import { analyzeIndex, failedIndex, INDICES, pickBest, TF_LIST } from "./engine";
import { trackSignal } from "./tracker";
import type { ActiveSignal, Candle, IndexAnalysis, TermEvent, TFKey } from "./types";

export const REFRESH_SECONDS = 20;

interface IndexCtx {
  underlyingId: string;
  fut: FutInfo;
  expiries: string[];
  code: string;
  source: string;
}

export interface TerminalState {
  phase: "booting" | "live" | "disconnected";
  error: string | null;
  analyses: IndexAnalysis[];
  best: IndexAnalysis | null;
  signal: ActiveSignal | null;
  events: TermEvent[];
  lastUpdate: number | null;
  cycles: number;
  nextIn: number;
  busy: boolean;
}

function pickExpiry(expiries: string[], nowMs: number): string | null {
  const ist = new Date(nowMs + 19800000);
  const today = ist.toISOString().slice(0, 10);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const upcoming = expiries.filter((e) => e >= today).sort();
  if (!upcoming.length) return null;
  if (upcoming[0] === today && mins >= 14 * 60 + 30 && upcoming[1]) return upcoming[1];
  return upcoming[0];
}

export function useTerminal(token: string, capital: number, riskPct: number) {
  const [state, setState] = useState<TerminalState>({
    phase: "booting",
    error: null,
    analyses: [],
    best: null,
    signal: null,
    events: [],
    lastUpdate: null,
    cycles: 0,
    nextIn: REFRESH_SECONDS,
    busy: true,
  });

  const ctxRef = useRef<Record<string, IndexCtx> | null>(null);
  const pcrRef = useRef<Record<string, number>>({});
  const sigRef = useRef<ActiveSignal | null>(null);
  const cooldownRef = useRef<Record<string, number>>({});
  const evIdRef = useRef(1);
  const inflight = useRef(false);
  const aliveRef = useRef(true);
  const nextAtRef = useRef(Date.now() + REFRESH_SECONDS * 1000);

  const buildContext = useCallback(async () => {
    const ids = await fetchIndexIds(token, INDICES);
    const out: Record<string, IndexCtx> = {};
    await Promise.all(
      INDICES.map(async (cfg) => {
        const underlyingId = ids[cfg.id];
        if (!underlyingId) return;
        const [fut, expiries] = await Promise.all([fetchNearFuture(token, cfg.id), fetchExpiries(token, cfg.id)]);
        // candle source: prefer the near-month index future (publishes volume => VWAP / volume spike), fall back to the index
        const cands = [
          { code: `${cfg.exchange === "NSE" ? "NFO" : "BFO"}_${fut.security_id}`, source: "Index Future" },
          { code: `${cfg.exchange}_${underlyingId}`, source: "Index" },
        ];
        for (const c of cands) {
          try {
            const r = await fetchCandles(token, "1day", [c.code]);
            if (r[c.code]?.length) {
              out[cfg.id] = { underlyingId, fut, expiries, code: c.code, source: c.source };
              break;
            }
          } catch {
            /* try next candidate */
          }
        }
      }),
    );
    if (!Object.keys(out).length) throw new ApiError("shape", "Could not resolve any index instrument / candle source from the API");
    ctxRef.current = out;
  }, [token]);

  const runCycle = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    setState((s) => ({ ...s, busy: true }));
    const now = Date.now();
    try {
      if (!ctxRef.current) await buildContext();
      const ctx = ctxRef.current!;
      const active = INDICES.filter((i) => ctx[i.id]);

      const chainP = active.map((cfg) => {
        const expiry = pickExpiry(ctx[cfg.id].expiries, now);
        if (!expiry) return Promise.reject(new ApiError("shape", "No upcoming expiry"));
        return fetchChain(token, cfg, ctx[cfg.id].underlyingId, expiry);
      });
      const codes = active.map((c) => ctx[c.id].code);
      const candleP = TF_LIST.map((tf) => fetchCandles(token, tf.interval, codes));
      const [chains, candleRes] = await Promise.all([Promise.allSettled(chainP), Promise.allSettled(candleP)]);

      if (chains.every((c) => c.status === "rejected")) {
        throw (chains[0] as PromiseRejectedResult).reason;
      }

      const analyses: IndexAnalysis[] = INDICES.map((cfg) => {
        const i = active.findIndex((a) => a.id === cfg.id);
        if (i < 0) return failedIndex(cfg, "Instrument not found in IND Money index master");
        const ch = chains[i];
        if (ch.status === "rejected") return failedIndex(cfg, (ch.reason as Error).message);
        const code = ctx[cfg.id].code;
        const candles: Partial<Record<TFKey, Candle[]>> = {};
        TF_LIST.forEach((tf, k) => {
          const r = candleRes[k];
          if (r.status === "fulfilled" && r.value[code]) candles[tf.key] = r.value[code];
        });
        if (!candles["1m"] || !candles["5m"] || !candles["15m"] || !candles["1h"]) {
          return failedIndex(cfg, "Candle data unavailable for one or more timeframes");
        }
        const a = analyzeIndex({
          cfg,
          chain: ch.value,
          candles,
          lotSize: ctx[cfg.id].fut.lot_size,
          capital,
          riskPct,
          lastCyclePcr: pcrRef.current[cfg.id] ?? null,
          nowMs: now,
          candleSource: ctx[cfg.id].source,
        });
        if (a.flow?.pcr != null) pcrRef.current[cfg.id] = a.flow.pcr;
        return a;
      });

      const best = pickBest(analyses);
      const res = trackSignal(sigRef.current, analyses, best, now, cooldownRef.current);
      // keep the user's confirm / ignore flag if the signal object is unchanged
      if (res.signal && sigRef.current && res.signal.id === sigRef.current.id) {
        res.signal.confirmed = sigRef.current.confirmed;
        res.signal.ignored = sigRef.current.ignored;
      }
      sigRef.current = res.signal;
      const newEvents: TermEvent[] = res.events.map((e) => ({ ...e, id: evIdRef.current++, ts: now }));

      nextAtRef.current = Date.now() + REFRESH_SECONDS * 1000;
      if (!aliveRef.current) return;
      setState((s) => ({
        ...s,
        phase: "live",
        error: null,
        analyses,
        best,
        signal: res.signal,
        events: [...newEvents.reverse(), ...s.events].slice(0, 40),
        lastUpdate: now,
        cycles: s.cycles + 1,
        busy: false,
      }));
    } catch (e) {
      ctxRef.current = e instanceof ApiError && e.kind === "auth" ? null : ctxRef.current;
      nextAtRef.current = Date.now() + REFRESH_SECONDS * 1000;
      if (!aliveRef.current) return;
      setState((s) => ({
        ...s,
        phase: "disconnected",
        error: e instanceof Error ? e.message : "Unknown error",
        analyses: [],
        best: null,
        busy: false,
      }));
    } finally {
      inflight.current = false;
    }
  }, [token, capital, riskPct, buildContext]);

  useEffect(() => {
    aliveRef.current = true;
    runCycle();
    const tickId = setInterval(() => {
      const left = Math.max(0, Math.ceil((nextAtRef.current - Date.now()) / 1000));
      setState((s) => (s.nextIn === left ? s : { ...s, nextIn: left }));
      if (Date.now() >= nextAtRef.current && !inflight.current) runCycle();
    }, 1000);
    return () => {
      aliveRef.current = false;
      clearInterval(tickId);
    };
  }, [runCycle]);

  const confirmTrade = useCallback(() => {
    if (sigRef.current) {
      sigRef.current = { ...sigRef.current, confirmed: true, ignored: false };
      setState((s) => ({ ...s, signal: sigRef.current }));
    }
  }, []);
  const ignoreTrade = useCallback(() => {
    if (sigRef.current) {
      sigRef.current = { ...sigRef.current, ignored: true, confirmed: false };
      setState((s) => ({ ...s, signal: sigRef.current }));
    }
  }, []);

  return { state, confirmTrade, ignoreTrade, refreshNow: runCycle };
}
