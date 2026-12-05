"""Auto multi-timeframe engine + live signal tracker (pure Python, no pandas).
Mirrors the logic of the React build in /src/lib so both front-ends behave identically."""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Optional

import requests

BASE = "https://api.indstocks.com"
IST = timezone(timedelta(hours=5, minutes=30))

INDICES = [
    {"id": "NIFTY", "name": "Nifty 50", "exch": "NSE", "match": ("NIFTY 50",)},
    {"id": "BANKNIFTY", "name": "Bank Nifty", "exch": "NSE", "match": ("NIFTY BANK",)},
    {"id": "SENSEX", "name": "Sensex", "exch": "BSE", "match": ("SENSEX", "BSE SENSEX")},
    {"id": "BANKEX", "name": "Bankex", "exch": "BSE", "match": ("BANKEX", "BSE BANKEX")},
]
TFS = [("1m", "1 Min", "1minute", 4), ("5m", "5 Min", "5minute", 6), ("15m", "15 Min", "15minute", 6),
       ("1h", "1 Hour", "60minute", 14), ("1d", "Daily", "1day", 330)]


class ApiDown(Exception):
    pass


def _get(path: str, params: dict, token: str):
    try:
        r = requests.get(BASE + path, params=params, headers={"Authorization": token}, timeout=15)
    except requests.RequestException as e:  # network
        raise ApiDown(f"Cannot reach api.indstocks.com ({e.__class__.__name__})")
    if r.status_code in (401, 403):
        raise ApiDown("Access token rejected / expired (tokens expire 07:00 IST daily)")
    if not r.ok:
        try:
            j = r.json()
            msg = j.get("debug_info") or j.get("message") or j.get("error")
        except Exception:
            msg = None
        raise ApiDown(msg or f"HTTP {r.status_code}")
    return r


# ───────────────────────────── API wrappers ─────────────────────────────
def index_ids(token):
    rows = [l.split(",") for l in _get("/market/instruments", {"source": "index"}, token).text.splitlines()[1:]]
    out = {}
    for ix in INDICES:
        for r in rows:
            if len(r) >= 3 and r[0].strip() == ix["exch"] and r[1].strip().upper() in ix["match"]:
                out[ix["id"]] = r[2].strip()
                break
    return out


def expiries(token, und):
    return _get("/market/instruments/expiries", {"underlying": und, "segment": "DERIVATIVE"}, token).json()["data"]


def near_future(token, und):
    d = _get("/market/instruments/search", {"underlying": und, "segment": "DERIVATIVE",
                                            "instrument_type": "FUTIDX", "page_size": 20}, token).json()["data"]["instruments"]
    today = datetime.now(IST).strftime("%Y-%m-%d")
    d = sorted([i for i in d if i["expiry"] >= today], key=lambda i: i["expiry"])
    if not d:
        raise ApiDown(f"No index future found for {und}")
    return {"id": str(d[0]["security_id"]), "lot": int(d[0]["lot_size"])}


def option_chain(token, ix, uid, expiry):
    d = _get("/market/option-chain", {"exchange": ix["exch"], "segment": "INDEX", "underlying-scrip": uid,
                                      "expiry": expiry, "strike_count": 8}, token).json()["data"]
    strikes = {float(k): v for k, v in d["strikes"].items()}
    return {"spot": float(d["underlying_ltp"]), "expiry": d.get("expiry", expiry), "strikes": strikes}


def candles(token, interval, codes, days):
    end = int(time.time() * 1000)
    j = _get(f"/market/historical/{interval}", {"scrip-codes": ",".join(codes), "start_time": end - days * 86400000,
                                                "end_time": end}, token).json()
    if not j.get("success"):
        raise ApiDown("Historical data response incomplete")
    out = {}
    for c in codes:
        arr = (j.get("data", {}).get(c) or {}).get("candles") or []
        out[c] = sorted(arr, key=lambda x: x["ts"])
    return out


# ───────────────────────────── indicators ─────────────────────────────
def ema(vals, n):
    k, out = 2 / (n + 1), []
    for i, v in enumerate(vals):
        out.append(v if i == 0 else v * k + out[-1] * (1 - k))
    return out


def _day(ts):
    return datetime.fromtimestamp(ts, IST).strftime("%Y-%m-%d")


def vwap(c, session):
    sub = [x for x in c if _day(x["ts"]) == _day(c[-1]["ts"])] if session else c[-20:]
    vv = sum(x["v"] for x in sub)
    return sum((x["h"] + x["l"] + x["c"]) / 3 * x["v"] for x in sub) / vv if vv > 0 else None


def analyze_flow(chain, last_pcr):
    co = po = cp = pp = 0
    for s in chain["strikes"].values():
        co += (s.get("ce") or {}).get("oi", 0); cp += (s.get("ce") or {}).get("previous_oi", 0)
        po += (s.get("pe") or {}).get("oi", 0); pp += (s.get("pe") or {}).get("previous_oi", 0)
    cchg, pchg = co - cp, po - pp
    pcr = po / co if co else None
    base = last_pcr if last_pcr is not None else (pp / cp if cp else None)
    shift = pcr - base if pcr is not None and base is not None else None
    atm = min(chain["strikes"], key=lambda k: abs(k - chain["spot"]))

    def pct(l):
        return (l["last_price"] - l["previous_close_price"]) / l["previous_close_price"] * 100 if l and l.get("previous_close_price") else None
    a, b = pct(chain["strikes"][atm].get("ce")), pct(chain["strikes"][atm].get("pe"))
    pd_ = a - b if a is not None and b is not None else None
    score, notes = 0, []
    den = abs(cchg) + abs(pchg)
    if den:
        x = (pchg - cchg) / den
        if x >= .25: score += 1; notes.append("Put OI surge")
        elif x <= -.25: score -= 1; notes.append("Call OI surge")
    if pcr is not None:
        if pcr > 1.15: score += 1; notes.append(f"PCR {pcr:.2f} bullish")
        elif pcr < .85: score -= 1; notes.append(f"PCR {pcr:.2f} bearish")
    if shift is not None:
        if shift >= .02: score += 1; notes.append("PCR rising")
        elif shift <= -.02: score -= 1; notes.append("PCR falling")
    if pd_ is not None:
        if pd_ >= 6: score += 1; notes.append("Call premium momentum")
        elif pd_ <= -6: score -= 1; notes.append("Put premium momentum")
    return {"pcr": pcr, "shift": shift, "cchg": cchg, "pchg": pchg, "score": max(-3, min(3, score)), "notes": notes}


def analyze_tf(key, label, c, flow_score):
    res = {"key": key, "label": label, "bias": "Sideways", "score": 0.0, "close": None, "vwap": None,
           "ema9": None, "ema21": None, "range": "n/a", "spike": False}
    if not c or len(c) < (23 if key in ("1h", "1d") else 25):
        return res
    closes = [x["c"] for x in c]
    e9, e21 = ema(closes, 9)[-1], ema(closes, 21)[-1]
    last, n = c[-1], len(c)
    vw = vwap(c, key in ("1m", "5m", "15m"))
    sgn = lambda a, b: 1 if a > b else -1 if a < b else 0
    trend = (sgn(last["c"], vw) if vw else 0) + sgn(last["c"], e9) + sgn(last["c"], e21) + sgn(e9, e21)
    ref = c[n - 22:n - 2]
    hi, lo = max(x["h"] for x in ref), min(x["l"] for x in ref)
    mom, rng = 0, "In range"
    if any(x["c"] > hi for x in c[-2:]): mom, rng = 2, "Breakout"
    elif any(x["c"] < lo for x in c[-2:]): mom, rng = -2, "Breakdown"
    avg = sum(x["v"] for x in ref) / len(ref)
    spike = False
    if avg > 0:
        for x in c[-2:]:
            if x["v"] > avg * 1.8:
                spike = True
                mom += 1 if x["c"] >= x["o"] else -1
        mom = max(-3, min(3, mom))
    score = trend + mom + flow_score * .5
    bias = "Bullish" if score >= 3 and trend >= 2 else "Bearish" if score <= -3 and trend <= -2 else "Sideways"
    res.update(bias=bias, score=score, close=last["c"], vwap=vw, ema9=e9, ema21=e21, range=rng, spike=spike)
    return res


def confluence(tfs):
    by = {t["key"]: t for t in tfs}
    core = [by[k] for k in ("1m", "5m", "15m", "1h")]
    bulls = sum(t["bias"] == "Bullish" for t in core)
    bears = sum(t["bias"] == "Bearish" for t in core)
    avg = sum(abs(t["score"]) for t in core) / 4
    daily = by["1d"]["bias"]
    if bulls == 4 or bears == 4:
        side = "CALL" if bulls == 4 else "PUT"
        want, opp = ("Bullish", "Bearish") if side == "CALL" else ("Bearish", "Bullish")
        conf = 58 + avg * 4.5 + (8 if daily == want else -10 if daily == opp else 0)
        conf = max(50, min(95, round(conf)))
        return f"STRONG BUY {side}", side, conf, conf
    if all(t["bias"] == "Sideways" for t in tfs):
        return "NO TRADE - WAIT", None, 10, 0
    if bulls and bears:
        return "CONFLICT - WAIT", None, 20, 5
    al = max(bulls, bears)
    return "WAIT - BUILDING", None, 25 + al * 6, 8 + al * 6


def _tick(x):
    return max(0.05, round(round(x / .05) * .05, 2))


def build_plan(side, chain, lot, capital, risk_pct, spot, c15):
    ks = sorted(chain["strikes"], key=lambda k: abs(k - chain["spot"]))[:5]
    best = None
    for k in ks:
        leg = chain["strikes"][k].get("ce" if side == "CALL" else "pe")
        if not leg or leg["last_price"] < 5 or leg["top_bid_price"] <= 0 or leg["top_ask_price"] <= 0:
            continue
        spread = (leg["top_ask_price"] - leg["top_bid_price"]) / leg["top_ask_price"] * 100
        if spread > 5:
            continue
        d = abs((leg.get("greeks") or {}).get("delta") or .5)
        sc = 100 * (1 - abs(d - .52) * 2) + 12 * math.log10(leg["volume"] + 1) + 6 * math.log10(leg["oi"] + 1) - spread * 8
        if not best or sc > best[0]:
            best = (sc, k, leg, spread)
    if not best:
        return None
    _, k, leg, spread = best
    ltp = leg["last_price"]
    entry = _tick(ltp)
    sl = _tick(entry * .8)
    R = round(entry - sl, 2)
    lots = min(int((capital * risk_pct / 100 / R) // lot), int(capital // (entry * lot)))  # (Capital x Risk%) / (Entry - SL)
    dist = spot * .004
    if c15 and len(c15) > 8:
        r = c15[-6:]
        dist = r[-1]["c"] - min(x["l"] for x in r) if side == "CALL" else max(x["h"] for x in r) - r[-1]["c"]
    dist = max(spot * .0015, min(spot * .009, dist))
    return {"side": side, "symbol": leg["trading_symbol"], "strike": int(k), "type": "CE" if side == "CALL" else "PE",
            "expiry": chain["expiry"], "ltp": ltp, "entry": entry, "entry_low": _tick(ltp * .98),
            "entry_high": _tick(max(ltp, leg["top_ask_price"]) * 1.005), "sl": sl, "t1": round(entry + R, 2),
            "t2": round(entry + 2 * R, 2), "t3": round(entry + 3 * R, 2), "lot": lot, "lots": lots, "qty": lots * lot,
            "max_loss": round(lots * lot * R, 2), "max_profit": round(lots * lot * 3 * R, 2), "affordable": lots >= 1,
            "need": round(max(lots, 1) * lot * entry, 2), "inval": round(spot - dist if side == "CALL" else spot + dist, 2),
            "valid_min": 20, "delta": (leg.get("greeks") or {}).get("delta"), "oi": leg["oi"], "vol": leg["volume"],
            "spread": round(spread, 2)}


def reason(decision, tfs, flow, stale):
    if stale:
        return "Market band hai ya data purana hai. Isliye koi signal nahi - WAIT."
    fl = f" Option flow: {', '.join(flow['notes'])}." if flow["notes"] else ""
    if decision == "STRONG BUY CALL":
        return "Sabhi timeframe (1 Min, 5 Min, 15 Min, 1 Hour) me Buy ban raha hai - price VWAP, 9 EMA, 21 EMA ke upar hai, isliye ye CALL signal hai." + fl
    if decision == "STRONG BUY PUT":
        return "Sabhi timeframe (1 Min, 5 Min, 15 Min, 1 Hour) me Sell ban raha hai - price VWAP, 9 EMA, 21 EMA ke neeche hai, isliye ye PUT signal hai." + fl
    if decision == "CONFLICT - WAIT":
        return "Timeframes alag direction dikha rahe hain. Chhota aur bada timeframe match nahi kar raha, isliye WAIT."
    if decision == "NO TRADE - WAIT":
        return "Sabhi timeframe sideways hain - clear direction nahi hai. NO TRADE."
    return "Direction ban rahi hai lekin 1 Min + 5 Min + 15 Min + 1 Hour abhi poore align nahi hue. Confluence ka wait."


def analyze_index(ix, chain, cd, lot, capital, risk_pct, last_pcr, source):
    flow = analyze_flow(chain, last_pcr)
    tfs = [analyze_tf(k, lab, cd.get(k), flow["score"]) for k, lab, _, _ in TFS]
    c1 = cd.get("1m") or []
    stale = not c1 or time.time() - c1[-1]["ts"] > 360
    decision, side, conf, strength = confluence(tfs)
    if stale:
        decision, side, conf, strength = "NO TRADE - WAIT", None, 5, 0
    trade = build_plan(side, chain, lot, capital, risk_pct, chain["spot"], cd.get("15m")) if side else None
    if side and not trade:
        decision, side, conf, strength = "WAIT - BUILDING", None, 30, 20
    d = cd.get("1d") or []
    chg = (d[-1]["c"] - d[-2]["c"]) / d[-2]["c"] * 100 if len(d) >= 2 and d[-2]["c"] else None
    ltp = {}
    for s in chain["strikes"].values():
        for leg in (s.get("ce"), s.get("pe")):
            if leg:
                ltp[leg["trading_symbol"]] = leg["last_price"]
    return {"id": ix["id"], "name": ix["name"], "ok": True, "spot": chain["spot"], "chg": chg, "stale": stale,
            "tfs": tfs, "flow": flow, "decision": decision, "side": side, "conf": conf,
            "label": "High" if conf >= 70 else "Medium" if conf >= 45 else "Low", "strength": strength,
            "reason": reason(decision, tfs, flow, stale), "trade": trade, "ltp": ltp, "source": source}


def failed(ix, err):
    return {"id": ix["id"], "name": ix["name"], "ok": False, "error": err, "strength": -1, "side": None,
            "decision": "NO TRADE - WAIT", "tfs": [], "trade": None, "ltp": {}}


# ───────────────────────────── live tracker ─────────────────────────────
TERMINAL = {"SL_HIT", "T3_HIT", "CANCELLED", "CLOSED"}
COOL = 15 * 60


def _lbl(s):
    p = s["plan"]
    return f"{s['name']} {p['strike']} {p['type']} ({p['expiry']})"


def _new(a, now):
    p = a["trade"]
    return {"name": a["name"], "id": a["id"], "side": p["side"], "plan": p, "conf": a["conf"], "label": a["label"],
            "reason": a["reason"], "status": "WAITING_ENTRY", "entered": False, "trail": p["sl"], "ltp": p["ltp"],
            "created": now, "valid": now + p["valid_min"] * 60, "confirmed": False, "ignored": False}


def track(prev, analyses, best, now, cool):
    ev = []
    sig = dict(prev) if prev else None
    if sig and sig["status"] not in TERMINAL:
        a = next((x for x in analyses if x["id"] == sig["id"] and x["ok"]), None)
        ltp = a["ltp"].get(sig["plan"]["symbol"]) if a else None
        p = sig["plan"]
        key = f"{sig['id']}-{sig['side']}"
        if ltp is not None:
            sig["ltp"] = ltp
            if not sig["entered"]:
                if ltp <= p["sl"]:
                    sig["status"] = "CANCELLED"; cool[key] = now + COOL
                    ev.append(("CANCEL", "SIGNAL CANCELLED", f"{_lbl(sig)} premium fell to SL before entry."))
                elif p["entry_low"] <= ltp <= p["entry_high"]:
                    sig["entered"], sig["status"] = True, "ENTRY_HIT"
                    ev.append(("ENTRY", "ENTRY HIT", f"{_lbl(sig)} premium {ltp:.2f} inside entry zone."))
            else:
                if ltp <= sig["trail"]:
                    sig["status"] = "SL_HIT"; cool[key] = now + COOL
                    ev.append(("SL", "SL HIT - EXIT NOW", f"{_lbl(sig)} premium {ltp:.2f} touched SL {sig['trail']:.2f}."))
                elif ltp >= p["t3"]:
                    sig["status"], sig["trail"] = "T3_HIT", p["t2"]; cool[key] = now + COOL
                    ev.append(("TARGET", "TARGET 3 HIT", f"{_lbl(sig)} reached {p['t3']}. Book profit."))
                elif ltp >= p["t2"] and sig["status"] != "T2_HIT":
                    sig["status"], sig["trail"] = "T2_HIT", p["t1"]
                    ev.append(("TARGET", "TARGET 2 HIT", f"{_lbl(sig)} reached {p['t2']}. SL moved to Target 1."))
                elif ltp >= p["t1"] and sig["status"] == "ENTRY_HIT":
                    sig["status"], sig["trail"] = "T1_HIT", p["entry"]
                    ev.append(("TARGET", "TARGET 1 HIT", f"{_lbl(sig)} reached {p['t1']}. SL moved to Entry."))
        if sig["status"] not in TERMINAL and a:
            broke = a["spot"] <= p["inval"] if sig["side"] == "CALL" else a["spot"] >= p["inval"]
            if broke:
                sig["status"] = "CANCELLED"; cool[key] = now + COOL
                ev.append(("CANCEL", "INVALIDATED - EXIT NOW" if sig["entered"] else "SIGNAL CANCELLED",
                           f"{sig['name']} spot broke invalidation level {p['inval']}."))
        if sig["status"] not in TERMINAL and not sig["entered"] and now > sig["valid"]:
            sig["status"] = "CLOSED"
            ev.append(("INFO", "SIGNAL EXPIRED", f"{_lbl(sig)} entry not triggered within time validity."))

    bkey = f"{best['id']}-{best['side']}" if best and best.get("trade") else None
    ckey = f"{sig['id']}-{sig['side']}" if sig else None
    want = best if best and best.get("trade") and cool.get(bkey, 0) <= now else None

    if sig and sig["status"] not in TERMINAL:
        if bkey == ckey:
            if not sig["entered"]:
                sig["valid"] = max(sig["valid"], now + 300)
            return sig, ev
        old, was_in = _lbl(sig), sig["entered"]
        ex = " - exit the open position" if was_in else ""
        if want:
            ns = _new(want, now)
            ev.append(("UPDATED", "SIGNAL UPDATED", f"Old signal closed{ex} ({old}). New signal: BUY {ns['side']} {_lbl(ns)}."))
            return ns, ev
        ev.append(("UPDATED", "SIGNAL UPDATED", f"Old signal closed{ex} ({old}). New signal: WAIT."))
        return None, ev
    if want:
        ns = _new(want, now)
        ev.append(("NEW", "NEW SIGNAL", f"BUY {ns['side']} - {_lbl(ns)} ({ns['conf']}% {ns['label']})."))
        return ns, ev
    if sig and sig["status"] in TERMINAL and bkey == ckey:
        return sig, ev
    return None, ev
