import { useEffect, useMemo, useState } from "react";
import { REFRESH_SECONDS, useTerminal } from "../lib/useTerminal";
import type { Session } from "./Login";
import SignalCard from "./SignalCard";
import { MtfMatrix, MtfTable } from "./Mtf";
import { cn } from "../utils/cn";
import type { TermEvent } from "../lib/types";

const tIST = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });

const EV_STYLE: Record<TermEvent["kind"], string> = {
  NEW: "border-sky-400/60 bg-sky-500/15 text-sky-100",
  UPDATED: "border-amber-400/60 bg-amber-500/15 text-amber-100",
  ENTRY: "border-sky-400/60 bg-sky-500/15 text-sky-100",
  TARGET: "border-emerald-400/60 bg-emerald-500/15 text-emerald-100",
  SL: "border-red-400/70 bg-red-500/25 text-red-100",
  CANCEL: "border-red-400/70 bg-red-500/20 text-red-100",
  INFO: "border-white/20 bg-white/5 text-slate-200",
};

export default function Dashboard({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const { state, confirmTrade, ignoreTrade, refreshNow } = useTerminal(session.token, session.capital, session.riskPct);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const latest = state.events[0];
  const showBanner = latest && now - latest.ts < 10 * 60 * 1000;
  const focus = useMemo(() => {
    if (state.signal) return state.analyses.find((a) => a.id === state.signal!.indexId) ?? state.best;
    return state.best;
  }, [state]);
  const anyStale = state.analyses.some((a) => a.ok && a.stale);

  return (
    <div className="min-h-screen bg-[#070b12] text-slate-200">
      {/* top bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0a101a]/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-ping" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-400" />
            </span>
            <span className="text-sm sm:text-base font-black tracking-wide text-emerald-300">AUTO MODE ON</span>
            <span className="hidden sm:inline text-sm text-slate-400">— Script is analysing all timeframes</span>
          </div>
          <div className="ml-auto flex items-center gap-3 text-xs">
            <span className="hidden md:inline text-slate-400">
              Capital ₹{session.capital.toLocaleString("en-IN")} · Risk {session.riskPct}%
            </span>
            <button onClick={() => refreshNow()} className="rounded-md border border-white/15 px-3 py-1.5 font-semibold tabular-nums hover:bg-white/10">
              {state.busy ? "Analysing…" : `Refresh in ${state.nextIn}s`}
            </button>
            <button onClick={onLogout} className="rounded-md bg-red-500/90 px-3 py-1.5 font-bold text-white hover:bg-red-500">
              LOGOUT
            </button>
          </div>
        </div>
        <div className="h-0.5 bg-white/5">
          <div className="h-full bg-emerald-400/70 transition-all duration-1000 ease-linear" style={{ width: `${((REFRESH_SECONDS - state.nextIn) / REFRESH_SECONDS) * 100}%` }} />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 space-y-6">
        {/* event banner */}
        {showBanner && state.phase !== "disconnected" && (
          <div className={cn("rounded-2xl border-2 px-5 py-4", EV_STYLE[latest.kind])}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-xl sm:text-2xl font-black tracking-wide">{latest.title}</div>
              <div className="text-xs opacity-70">{tIST(latest.ts)} IST</div>
            </div>
            <div className="mt-1 text-sm sm:text-base opacity-95">{latest.detail}</div>
          </div>
        )}

        {state.phase === "booting" && (
          <div className="rounded-3xl border border-white/10 bg-[#0d1420] p-12 text-center">
            <div className="mx-auto h-10 w-10 rounded-full border-4 border-emerald-400 border-t-transparent animate-spin" />
            <div className="mt-4 text-lg font-bold text-white">Connecting to IND Money API…</div>
            <div className="mt-1 text-sm text-slate-400">Fetching index list, expiries, option chains and 5 timeframes of candles.</div>
          </div>
        )}

        {state.phase === "disconnected" && (
          <section className="rounded-3xl border-2 border-red-500/60 bg-gradient-to-b from-red-900/40 to-[#1a0a0d] p-8 sm:p-12 text-center">
            <div className="text-xs font-bold tracking-[0.3em] text-red-300">FINAL SIGNAL</div>
            <div className="mt-3 text-5xl sm:text-8xl font-black leading-none text-red-400">DATA DISCONNECTED</div>
            <p className="mx-auto mt-5 max-w-2xl text-base text-red-100">{state.error}</p>
            <p className="mx-auto mt-4 max-w-2xl text-sm text-slate-400">
              No price is shown and no signal is produced without live official data. The terminal retries automatically every {REFRESH_SECONDS} seconds. Check that the token is valid (expires 07:00 IST daily) and that your network can reach api.indstocks.com. If the browser blocks the request (CORS), run the bundled Streamlit version, which calls the API from the server.
            </p>
            <button onClick={() => refreshNow()} className="mt-6 rounded-xl bg-white px-6 py-3 text-sm font-black text-black hover:bg-slate-200">RETRY NOW</button>
          </section>
        )}

        {state.phase === "live" && (
          <>
            {anyStale && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
                MARKET CLOSED / STALE DATA — the latest 1-minute candle is old. Prices shown are the last available values and no trade signal is generated.
              </div>
            )}

            <SignalCard signal={state.signal} best={state.best} onConfirm={confirmTrade} onIgnore={ignoreTrade} />

            {focus && focus.ok && <MtfTable a={focus} />}
            <MtfMatrix list={state.analyses} />

            {/* live prices */}
            <section>
              <h2 className="mb-3 text-sm font-black tracking-[0.2em] text-white">ALL INDICES · LIVE PRICE</h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {state.analyses.map((a) => (
                  <div key={a.id} className={cn("rounded-2xl border p-4", a.ok ? "border-white/10 bg-[#0d1420]" : "border-red-500/40 bg-red-500/10")}>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-white">{a.name}</span>
                      {a.ok && a.stale && <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">LAST CLOSE</span>}
                    </div>
                    {a.ok && a.spot !== null ? (
                      <>
                        <div className="mt-2 text-2xl sm:text-3xl font-black tabular-nums text-white">{a.spot.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                        <div className={cn("text-sm font-bold tabular-nums", (a.changePct ?? 0) >= 0 ? "text-emerald-300" : "text-red-300")}>
                          {a.changePct === null ? "—" : `${a.changePct >= 0 ? "▲" : "▼"} ${Math.abs(a.changePct).toFixed(2)}%`}
                        </div>
                        <div className={cn("mt-2 text-[11px] font-bold", a.side === "CALL" ? "text-emerald-300" : a.side === "PUT" ? "text-red-300" : "text-slate-400")}>{a.decision}</div>
                      </>
                    ) : (
                      <>
                        <div className="mt-2 text-xl font-black text-red-300">DATA DISCONNECTED</div>
                        <div className="mt-1 text-[11px] text-red-200/80 line-clamp-2">{a.error}</div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* event log */}
            <section className="rounded-2xl border border-white/10 bg-[#0d1420] p-4 sm:p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black tracking-[0.2em] text-white">LIVE TRACKING LOG</h2>
                <span className="text-xs text-slate-500">
                  Cycle #{state.cycles} · updated {state.lastUpdate ? tIST(state.lastUpdate) : "—"} IST
                </span>
              </div>
              {state.events.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No events yet. Signal updates, ENTRY HIT, TARGET HIT and SL HIT alerts will appear here.</p>
              ) : (
                <ul className="mt-3 space-y-2 max-h-72 overflow-y-auto">
                  {state.events.map((e) => (
                    <li key={e.id} className={cn("rounded-lg border px-3 py-2 text-sm", EV_STYLE[e.kind])}>
                      <span className="font-black">{e.title}</span> <span className="opacity-60 text-xs">· {tIST(e.ts)}</span>
                      <div className="opacity-90">{e.detail}</div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        <footer className="rounded-xl border border-white/10 bg-black/30 px-5 py-4 text-center text-xs sm:text-sm leading-relaxed text-slate-400">
          <b className="text-slate-200">Disclaimer:</b> This is auto research based analysis only, not SEBI registered advice. Auto analysis also can be wrong. Always trade with SL.
        </footer>
      </main>
    </div>
  );
}
