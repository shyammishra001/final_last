import { useState } from "react";

export interface Session {
  token: string;
  capital: number;
  riskPct: number;
}

export default function Login({ onUnlock }: { onUnlock: (s: Session) => void }) {
  const [token, setToken] = useState("");
  const [capital, setCapital] = useState("");
  const [risk, setRisk] = useState("1");
  const [err, setErr] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cap = Number(capital);
    const r = Number(risk);
    if (token.trim().length < 10) return setErr("Enter your IND Money access token.");
    if (!(cap >= 1000)) return setErr("Enter your capital (minimum ₹1,000).");
    if (!(r > 0 && r <= 5)) return setErr("Risk per trade must be between 0.1% and 5%.");
    setErr(null);
    onUnlock({ token: token.trim(), capital: cap, riskPct: r });
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center px-4 py-10 bg-[#070b12] overflow-hidden">
      <div className="pointer-events-none absolute inset-0 opacity-40" style={{ backgroundImage: "radial-gradient(circle at 20% 10%, rgba(16,185,129,.18), transparent 40%), radial-gradient(circle at 85% 90%, rgba(59,130,246,.18), transparent 40%)" }} />
      <div className="pointer-events-none absolute inset-0 opacity-[0.06]" style={{ backgroundImage: "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)", backgroundSize: "44px 44px" }} />

      <form onSubmit={submit} className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#0d1420]/90 backdrop-blur p-8 shadow-2xl shadow-black/60">
        <div className="flex items-center gap-2 text-[11px] tracking-[0.25em] text-emerald-400 font-semibold">
          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" /> AUTO MODE
        </div>
        <h1 className="mt-3 text-2xl sm:text-[26px] leading-tight font-black tracking-tight text-white">INDEX AUTO RESEARCH TERMINAL</h1>
        <p className="mt-2 text-sm text-slate-400">Nifty 50 · Bank Nifty · Sensex · Bankex. Every timeframe is analysed automatically — you only enter three things.</p>

        <label className="mt-7 block text-xs font-semibold uppercase tracking-wider text-slate-400">IND Money Access Token</label>
        <input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Paste access token"
          className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/40 px-4 py-3 text-white placeholder-slate-600 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
        />

        <label className="mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400">Your Capital (₹)</label>
        <input
          type="number"
          inputMode="decimal"
          value={capital}
          onChange={(e) => setCapital(e.target.value)}
          placeholder="e.g. 200000"
          className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/40 px-4 py-3 text-white placeholder-slate-600 outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
        />

        <label className="mt-5 block text-xs font-semibold uppercase tracking-wider text-slate-400">Risk Per Trade (%)</label>
        <input
          type="number"
          step="0.1"
          value={risk}
          onChange={(e) => setRisk(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/40 px-4 py-3 text-white outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
        />

        {err && <div className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</div>}

        <button type="submit" className="mt-7 w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[.99] transition px-4 py-4 text-sm font-black tracking-wider text-black">
          UNLOCK &amp; START AUTO ANALYSIS
        </button>

        <p className="mt-5 text-[11px] leading-relaxed text-slate-500">
          Token lives only in this browser tab's memory (session state). It is never written to code, storage or logs, and is wiped on logout. Tokens expire at 07:00 IST daily.
        </p>
      </form>
    </div>
  );
}
