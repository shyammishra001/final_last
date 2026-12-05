import type { ActiveSignal, IndexAnalysis, TermEvent } from "./types";

const TERMINAL = new Set(["SL_HIT", "T3_HIT", "CANCELLED", "CLOSED"]);
export const isTerminal = (s: ActiveSignal) => TERMINAL.has(s.status);
const COOLDOWN_MS = 15 * 60 * 1000;

type Ev = Omit<TermEvent, "id" | "ts">;

export interface TrackResult {
  signal: ActiveSignal | null;
  events: Ev[];
}

function fromAnalysis(a: IndexAnalysis, now: number): ActiveSignal {
  const p = a.trade!;
  return {
    id: `${a.id}-${p.side}-${now}`,
    createdAt: now,
    validTill: now + p.validMinutes * 60000,
    indexId: a.id,
    indexName: a.name,
    side: p.side,
    plan: p,
    confidence: a.confidence,
    confLabel: a.confLabel,
    reason: a.reason,
    status: "WAITING_ENTRY",
    reachedEntry: false,
    trailSL: p.sl,
    lastLtp: p.ltp,
    confirmed: false,
    ignored: false,
  };
}

const label = (s: ActiveSignal) => `${s.indexName} ${s.plan.strike} ${s.plan.type} (${s.plan.expiry})`;

/**
 * Re-evaluates the live signal on every 20s cycle.
 * `cooldown` is mutated: key -> epoch ms until which the same index+side may not be re-issued.
 */
export function trackSignal(
  prev: ActiveSignal | null,
  analyses: IndexAnalysis[],
  best: IndexAnalysis | null,
  now: number,
  cooldown: Record<string, number>,
): TrackResult {
  const events: Ev[] = [];
  let sig: ActiveSignal | null = prev ? { ...prev } : null;

  // 1 ── progress the current signal using live premium + spot
  if (sig && !isTerminal(sig)) {
    const a = analyses.find((x) => x.id === sig!.indexId);
    const ltp = a?.ok ? a.legLtp[sig.plan.symbol] : undefined;
    const spot = a?.ok ? a.spot : null;
    if (ltp !== undefined) sig.lastLtp = ltp;

    if (ltp !== undefined) {
      if (!sig.reachedEntry) {
        if (ltp <= sig.plan.sl) {
          sig.status = "CANCELLED";
          cooldown[`${sig.indexId}-${sig.side}`] = now + COOLDOWN_MS;
          events.push({ kind: "CANCEL", title: "SIGNAL CANCELLED", detail: `${label(sig)} premium fell to SL before entry - do not enter.` });
        } else if (ltp >= sig.plan.entryLow && ltp <= sig.plan.entryHigh) {
          sig.reachedEntry = true;
          sig.status = "ENTRY_HIT";
          events.push({ kind: "ENTRY", title: "ENTRY HIT", detail: `${label(sig)} premium ${ltp.toFixed(2)} is inside entry zone ${sig.plan.entryLow}-${sig.plan.entryHigh}.` });
        }
      } else {
        if (ltp <= sig.trailSL) {
          const trailed = sig.trailSL > sig.plan.sl;
          sig.status = "SL_HIT";
          events.push({
            kind: "SL",
            title: trailed ? "TRAILING SL HIT - EXIT NOW" : "SL HIT - EXIT NOW",
            detail: `${label(sig)} premium ${ltp.toFixed(2)} touched SL ${sig.trailSL.toFixed(2)}.`,
          });
          cooldown[`${sig.indexId}-${sig.side}`] = now + COOLDOWN_MS;
        } else if (ltp >= sig.plan.t3 && sig.status !== "T3_HIT") {
          sig.status = "T3_HIT";
          sig.trailSL = sig.plan.t2;
          cooldown[`${sig.indexId}-${sig.side}`] = now + COOLDOWN_MS;
          events.push({ kind: "TARGET", title: "TARGET 3 HIT - MAX TARGET", detail: `${label(sig)} reached ${sig.plan.t3}. Book full profit.` });
        } else if (ltp >= sig.plan.t2 && sig.status !== "T2_HIT" && sig.status !== "T3_HIT") {
          sig.status = "T2_HIT";
          sig.trailSL = sig.plan.t1;
          events.push({ kind: "TARGET", title: "TARGET 2 HIT", detail: `${label(sig)} reached ${sig.plan.t2}. Trailing SL moved to Target 1 (${sig.plan.t1}).` });
        } else if (ltp >= sig.plan.t1 && sig.status === "ENTRY_HIT") {
          sig.status = "T1_HIT";
          sig.trailSL = sig.plan.entry;
          events.push({ kind: "TARGET", title: "TARGET 1 HIT", detail: `${label(sig)} reached ${sig.plan.t1}. Trailing SL moved to Entry (${sig.plan.entry}).` });
        }
      }
    }

    // invalidation by spot
    if (!isTerminal(sig) && spot !== null) {
      const broken = sig.side === "CALL" ? spot <= sig.plan.invalidationSpot : spot >= sig.plan.invalidationSpot;
      if (broken) {
        sig.status = "CANCELLED";
        cooldown[`${sig.indexId}-${sig.side}`] = now + COOLDOWN_MS;
        events.push({
          kind: "CANCEL",
          title: sig.reachedEntry ? "INVALIDATED - EXIT NOW" : "SIGNAL CANCELLED",
          detail: `${sig.indexName} spot ${spot.toFixed(2)} broke invalidation level ${sig.plan.invalidationSpot}.`,
        });
      }
    }

    // time validity (only for trades not yet entered)
    if (!isTerminal(sig) && !sig.reachedEntry && now > sig.validTill) {
      sig.status = "CLOSED";
      events.push({ kind: "INFO", title: "SIGNAL EXPIRED", detail: `${label(sig)} entry was not triggered inside its time validity.` });
    }
  }

  // 2 ── does the engine still agree?
  const bestKey = best && best.trade ? `${best.id}-${best.side}` : null;
  const curKey = sig ? `${sig.indexId}-${sig.side}` : null;
  const wantNew = best && best.trade && best.side && !(cooldown[bestKey!] > now) ? best : null;

  if (sig && !isTerminal(sig)) {
    if (bestKey === curKey) {
      if (!sig.reachedEntry) sig.validTill = Math.max(sig.validTill, now + 5 * 60000);
      return { signal: sig, events };
    }
    // signal changed
    const old = label(sig);
    const wasIn = sig.reachedEntry;
    sig.status = "CLOSED";
    if (wantNew) {
      const ns = fromAnalysis(wantNew, now);
      events.push({
        kind: "UPDATED",
        title: "SIGNAL UPDATED",
        detail: `Old signal closed${wasIn ? " - exit the open position" : ""} (${old}). New signal: BUY ${ns.side} ${label(ns)}.`,
      });
      return { signal: ns, events };
    }
    events.push({
      kind: "UPDATED",
      title: "SIGNAL UPDATED",
      detail: `Old signal closed${wasIn ? " - exit the open position" : ""} (${old}). New signal: WAIT - confluence is gone.`,
    });
    return { signal: null, events };
  }

  // 3 ── no live signal (none, or previous reached a terminal state)
  if (wantNew) {
    const ns = fromAnalysis(wantNew, now);
    events.push({ kind: "NEW", title: "NEW SIGNAL", detail: `BUY ${ns.side} - ${label(ns)} (${ns.confidence}% ${ns.confLabel} confidence).` });
    return { signal: ns, events };
  }
  // keep a terminal signal on screen only while the engine still points the same way; otherwise clear
  if (sig && isTerminal(sig) && bestKey === curKey) return { signal: sig, events };
  return { signal: null, events };
}
