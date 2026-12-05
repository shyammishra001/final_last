import type { ActiveSignal, IndexAnalysis } from "../lib/types";
import { cn } from "../utils/cn";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const ist = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });

const STATUS_TEXT: Record<ActiveSignal["status"], { t: string; c: string }> = {
  WAITING_ENTRY: { t: "WAITING FOR ENTRY ZONE", c: "bg-white/10 text-slate-200" },
  ENTRY_HIT: { t: "ENTRY HIT", c: "bg-sky-400 text-black" },
  T1_HIT: { t: "TARGET 1 HIT · SL → ENTRY", c: "bg-emerald-300 text-black" },
  T2_HIT: { t: "TARGET 2 HIT · SL → TARGET 1", c: "bg-emerald-300 text-black" },
  T3_HIT: { t: "TARGET 3 HIT · BOOK PROFIT", c: "bg-emerald-300 text-black" },
  SL_HIT: { t: "SL HIT - EXIT NOW", c: "bg-red-500 text-white" },
  CANCELLED: { t: "SIGNAL CANCELLED", c: "bg-red-500 text-white" },
  CLOSED: { t: "SIGNAL CLOSED", c: "bg-white/10 text-slate-200" },
};

function Field({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: string; tone?: "red" | "green" }) {
  return (
    <div className="rounded-xl bg-black/30 border border-white/10 px-4 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">{label}</div>
      <div className={cn("mt-1 text-xl font-extrabold tabular-nums", tone === "red" && "text-red-300", tone === "green" && "text-emerald-300", !tone && "text-white")}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
}

export default function SignalCard({
  signal,
  best,
  onConfirm,
  onIgnore,
}: {
  signal: ActiveSignal | null;
  best: IndexAnalysis | null;
  onConfirm: () => void;
  onIgnore: () => void;
}) {
  /* ───────── WAIT card ───────── */
  if (!signal) {
    return (
      <section className="rounded-3xl border border-slate-500/30 bg-gradient-to-b from-slate-700/40 to-slate-900/60 p-6 sm:p-10 text-center">
        <div className="text-xs font-bold tracking-[0.3em] text-slate-300">FINAL SIGNAL</div>
        <div className="mt-3 text-7xl sm:text-9xl font-black tracking-tight text-slate-300 leading-none">WAIT</div>
        <div className="mt-4 inline-block rounded-full bg-white/10 px-4 py-1.5 text-sm font-bold tracking-wider text-slate-200">{best ? best.decision : "NO DATA"}</div>
        {best && (
          <div className="mt-5 text-sm text-slate-400">
            Closest index right now: <b className="text-slate-200">{best.name}</b> · confidence {best.confidence}% ({best.confLabel})
          </div>
        )}
        <p className="mx-auto mt-4 max-w-2xl text-base text-slate-300">{best?.reason ?? "Waiting for the first full analysis cycle."}</p>
        <p className="mt-3 text-xs text-slate-500">Script keeps re-analysing every 20 seconds. No trade is forced.</p>
      </section>
    );
  }

  const p = signal.plan;
  const call = signal.side === "CALL";
  const tone = call
    ? "border-emerald-400/50 from-emerald-600/30 to-emerald-950/60"
    : "border-red-400/50 from-red-600/30 to-red-950/60";
  const bigColor = call ? "text-emerald-300" : "text-red-300";
  const st = STATUS_TEXT[signal.status];
  const dead = ["SL_HIT", "CANCELLED", "CLOSED", "T3_HIT"].includes(signal.status);
  const live = signal.lastLtp;
  const pnlPct = live !== null && signal.reachedEntry ? ((live - p.entry) / p.entry) * 100 : null;

  return (
    <section className={cn("rounded-3xl border bg-gradient-to-b p-5 sm:p-8", tone)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-bold tracking-[0.3em] text-slate-200">FINAL SIGNAL</div>
        <span className={cn("rounded-full px-4 py-1.5 text-xs font-black tracking-wider", st.c)}>{st.t}</span>
      </div>

      <div className="mt-2 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
        <div>
          <div className={cn("text-6xl sm:text-8xl lg:text-9xl font-black leading-none tracking-tight", bigColor)}>BUY {signal.side}</div>
          <div className="mt-3 text-2xl sm:text-3xl font-extrabold text-white">
            {signal.indexName} · {p.strike} {p.type}
          </div>
          <div className="mt-1 text-sm text-slate-300">
            Expiry {new Date(p.expiry + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} · <span className="font-mono">{p.symbol}</span>
          </div>
        </div>
        <div className="text-left lg:text-right">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-300">Live premium</div>
          <div className="text-4xl sm:text-5xl font-black tabular-nums text-white">{live !== null ? live.toFixed(2) : "—"}</div>
          {pnlPct !== null && <div className={cn("text-sm font-bold", pnlPct >= 0 ? "text-emerald-300" : "text-red-300")}>{pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(1)}% from entry</div>}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Field label="Entry zone" value={`${p.entryLow.toFixed(2)} – ${p.entryHigh.toFixed(2)}`} sub={`Ideal entry ${p.entry.toFixed(2)}`} />
        <Field label="Stop loss (fixed)" value={p.sl.toFixed(2)} sub="Premium SL" tone="red" />
        <Field label="Target 1 · quick" value={p.t1.toFixed(2)} tone="green" />
        <Field label="Target 2 · main" value={p.t2.toFixed(2)} tone="green" />
        <Field label="Target 3 · max" value={p.t3.toFixed(2)} tone="green" />
        <Field label="Trailing SL" value={signal.trailSL.toFixed(2)} sub="After T1 → Entry · After T2 → T1" />
        <Field label="Quantity / lots" value={p.affordable ? `${p.qty} (${p.lots} lot${p.lots > 1 ? "s" : ""})` : "0 lots"} sub={`Lot size ${p.lotSize}`} />
        <Field label="Confidence" value={`${signal.confidence}%`} sub={`${signal.confLabel} confidence`} />
        <Field label="Max loss" value={p.affordable ? inr(p.maxLoss) : "—"} tone="red" />
        <Field label="Max profit (T3)" value={p.affordable ? inr(p.maxProfit) : "—"} tone="green" />
        <Field label="Risk : reward" value="1 : 2 / 1 : 3" sub="T2 / T3" />
        <Field label="Time validity" value={`till ${ist(signal.validTill)}`} sub={`≈ ${p.validMinutes} min · IST`} />
      </div>

      {!p.affordable && (
        <div className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Capital / risk budget too small for even 1 lot ({p.lotSize} qty × ₹{(p.entry - p.sl).toFixed(2)} risk, needs about {inr(p.capitalNeeded)}). Trade is blocked — raise capital or risk % after logout.
        </div>
      )}

      <div className="mt-5 grid md:grid-cols-2 gap-3">
        <div className="rounded-xl bg-black/30 border border-white/10 p-4">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Reason (simple language)</div>
          <p className="mt-1.5 text-sm text-slate-100 leading-relaxed">{signal.reason}</p>
        </div>
        <div className="rounded-xl bg-black/30 border border-white/10 p-4">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Invalidation</div>
          <p className="mt-1.5 text-sm text-slate-100 leading-relaxed">
            Agar {signal.indexName} spot <b className="text-white">{p.invalidationSpot.toLocaleString("en-IN")}</b> ko {call ? "neeche" : "upar"} tod de to signal cancel hai.
          </p>
          <p className="mt-2 text-[11px] text-slate-400">
            Strike picked automatically · Δ {p.delta?.toFixed(2) ?? "–"} · OI {p.oi.toLocaleString("en-IN")} · Vol {p.volume.toLocaleString("en-IN")} · spread {p.spreadPct}%
          </p>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        {signal.ignored ? (
          <div className="col-span-2 rounded-xl border border-white/15 bg-black/30 py-4 text-center text-sm font-bold text-slate-300">
            SIGNAL IGNORED — still tracked, you will be told when it changes.
          </div>
        ) : signal.confirmed ? (
          <div className="col-span-2 rounded-xl border border-emerald-400/40 bg-emerald-400/10 py-4 text-center text-sm font-bold text-emerald-200">
            TRADE CONFIRMED — tracking entry, SL &amp; targets live. Place the order yourself in the IND Money app; this terminal sends no orders.
          </div>
        ) : (
          <>
            <button
              onClick={onConfirm}
              disabled={dead || !p.affordable}
              className="rounded-xl bg-white py-4 text-base font-black tracking-wider text-black hover:bg-slate-200 disabled:opacity-30 disabled:cursor-not-allowed transition"
            >
              CONFIRM TRADE
            </button>
            <button onClick={onIgnore} className="rounded-xl border border-white/25 py-4 text-base font-black tracking-wider text-white hover:bg-white/10 transition">
              IGNORE
            </button>
          </>
        )}
      </div>
      <div className="mt-2 text-center text-[11px] text-slate-400">No order is ever placed automatically. Signal issued {ist(signal.createdAt)} IST.</div>
    </section>
  );
}
