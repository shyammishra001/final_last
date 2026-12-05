import { TF_LIST } from "../lib/engine";
import type { Bias, IndexAnalysis } from "../lib/types";
import { cn } from "../utils/cn";

export function BiasChip({ b, small }: { b: Bias; small?: boolean }) {
  const c = b === "Bullish" ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" : b === "Bearish" ? "bg-red-500/20 text-red-300 border-red-500/40" : "bg-slate-500/20 text-slate-300 border-slate-500/40";
  return <span className={cn("inline-block rounded-md border font-bold", small ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-sm", c)}>{b}</span>;
}

const f = (n: number | null, d = 2) => (n === null ? "—" : n.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }));

export function MtfTable({ a }: { a: IndexAnalysis }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0d1420] p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black tracking-[0.2em] text-white">MTF TABLE · {a.name.toUpperCase()}</h2>
        <span className="text-xs text-slate-400">Candles: {a.candleSource}</span>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-widest text-slate-500">
              <th className="py-2 pr-3">Timeframe</th>
              <th className="pr-3">Bias</th>
              <th className="pr-3 text-right">Score</th>
              <th className="pr-3 text-right">Close</th>
              <th className="pr-3 text-right">VWAP</th>
              <th className="pr-3 text-right">9 EMA</th>
              <th className="pr-3 text-right">21 EMA</th>
              <th className="pr-3">Range</th>
              <th>Volume</th>
            </tr>
          </thead>
          <tbody>
            {a.tfs.map((t) => (
              <tr key={t.key} className="border-t border-white/5">
                <td className="py-3 pr-3 font-bold text-white">{t.label}</td>
                <td className="pr-3">{t.bars === 0 || t.close === null ? <span className="text-slate-500">no data</span> : <BiasChip b={t.bias} />}</td>
                <td className={cn("pr-3 text-right tabular-nums font-semibold", t.score > 0 ? "text-emerald-300" : t.score < 0 ? "text-red-300" : "text-slate-400")}>{t.score > 0 ? "+" : ""}{t.score.toFixed(1)}</td>
                <td className="pr-3 text-right tabular-nums text-slate-200">{f(t.close)}</td>
                <td className="pr-3 text-right tabular-nums text-slate-300">{f(t.vwap)}</td>
                <td className="pr-3 text-right tabular-nums text-slate-300">{f(t.ema9)}</td>
                <td className="pr-3 text-right tabular-nums text-slate-300">{f(t.ema21)}</td>
                <td className={cn("pr-3", t.range === "Breakout" ? "text-emerald-300" : t.range === "Breakdown" ? "text-red-300" : "text-slate-400")}>{t.range}</td>
                <td className={t.volSpike ? "text-amber-300 font-semibold" : "text-slate-500"}>{t.volSpike ? "Spike" : "Normal"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {a.flow && (
        <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <Stat k="PCR" v={a.flow.pcr !== null ? a.flow.pcr.toFixed(2) : "—"} sub={a.flow.pcrShift !== null ? `shift ${a.flow.pcrShift >= 0 ? "+" : ""}${a.flow.pcrShift.toFixed(3)}` : ""} />
          <Stat k="Call OI change" v={a.flow.callOiChg.toLocaleString("en-IN")} />
          <Stat k="Put OI change" v={a.flow.putOiChg.toLocaleString("en-IN")} />
          <Stat k="Option flow score" v={`${a.flow.score > 0 ? "+" : ""}${a.flow.score}`} sub={a.flow.notes.join(" · ") || "neutral"} />
        </div>
      )}
      <p className="mt-4 text-[11px] text-slate-500">
        Rule: 1 Min + 5 Min + 15 Min + 1 Hour all Bullish = STRONG BUY CALL · all Bearish = STRONG BUY PUT · mixed = CONFLICT - WAIT · all Sideways = NO TRADE. Daily adds/removes confidence only.
      </p>
    </section>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="rounded-lg bg-black/30 border border-white/5 px-3 py-2">
      <div className="text-[10px] uppercase tracking-widest text-slate-500">{k}</div>
      <div className="font-bold text-white tabular-nums">{v}</div>
      {sub && <div className="text-[11px] text-slate-400 truncate">{sub}</div>}
    </div>
  );
}

export function MtfMatrix({ list }: { list: IndexAnalysis[] }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-[#0d1420] p-4 sm:p-6">
      <h2 className="text-sm font-black tracking-[0.2em] text-white">ALL INDICES · MULTI-TIMEFRAME CONFLUENCE</h2>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-widest text-slate-500">
              <th className="py-2 pr-3">Index</th>
              {TF_LIST.map((t) => (
                <th key={t.key} className="pr-3">{t.label}</th>
              ))}
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id} className="border-t border-white/5">
                <td className="py-3 pr-3 font-bold text-white">{a.name}</td>
                {a.ok
                  ? a.tfs.map((t) => (
                      <td key={t.key} className="pr-3">
                        {t.close === null ? <span className="text-slate-600">—</span> : <BiasChip b={t.bias} small />}
                      </td>
                    ))
                  : TF_LIST.map((t) => (
                      <td key={t.key} className="pr-3 text-slate-600">—</td>
                    ))}
                <td>
                  {a.ok ? (
                    <span className={cn("text-xs font-black", a.side === "CALL" ? "text-emerald-300" : a.side === "PUT" ? "text-red-300" : "text-slate-400")}>{a.decision}</span>
                  ) : (
                    <span className="text-xs font-black text-red-300">DATA DISCONNECTED</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
