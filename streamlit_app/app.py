"""INDEX AUTO RESEARCH TERMINAL - Streamlit front-end (deploy on Streamlit Community Cloud).
Run locally:  streamlit run streamlit_app/app.py
The IND Money access token is kept ONLY in st.session_state - never in code, secrets or files."""
import time
from datetime import datetime

import streamlit as st

import engine as E

st.set_page_config(page_title="Index Auto Research Terminal", page_icon="📈", layout="wide")
REFRESH = 20

st.markdown("""
<style>
.stApp{background:#070b12;color:#e2e8f0}
.big{font-size:clamp(3.5rem,11vw,8rem);font-weight:900;line-height:1;letter-spacing:-2px;margin:.2rem 0}
.card{border-radius:24px;padding:28px;border:1px solid rgba(255,255,255,.15)}
.call{background:linear-gradient(#064e3b99,#02201a);border-color:#34d39988}.call .big{color:#6ee7b7}
.put{background:linear-gradient(#7f1d1d99,#2a0808);border-color:#f8717188}.put .big{color:#fca5a5}
.wait{background:linear-gradient(#33415588,#0f172a);border-color:#64748b88}.wait .big{color:#cbd5e1}
.dead{background:linear-gradient(#7f1d1d88,#1a0a0d);border:2px solid #ef4444}.dead .big{color:#f87171;font-size:clamp(2.5rem,8vw,5.5rem)}
.kv{background:#0006;border:1px solid #fff2;border-radius:12px;padding:10px 14px;margin:4px 0}
.kv small{color:#94a3b8;letter-spacing:.12em;text-transform:uppercase;font-size:.65rem}.kv b{display:block;font-size:1.35rem}
.top{background:#0a101a;border:1px solid #34d39955;border-radius:12px;padding:10px 16px;color:#6ee7b7;font-weight:800}
.bull{color:#6ee7b7;font-weight:700}.bear{color:#fca5a5;font-weight:700}.side{color:#94a3b8;font-weight:700}
.ev{border-radius:14px;border:2px solid;padding:12px 18px;margin:8px 0;font-weight:600}
</style>""", unsafe_allow_html=True)

ss = st.session_state
for k, v in {"unlocked": False, "token": "", "capital": 0.0, "risk": 1.0, "ctx": None, "pcr": {}, "sig": None,
             "cool": {}, "events": [], "cycles": 0}.items():
    ss.setdefault(k, v)


def logout():
    for k in list(ss.keys()):
        del ss[k]


# ───────────────────────────── opening page ─────────────────────────────
if not ss.unlocked:
    _, mid, _ = st.columns([1, 1.3, 1])
    with mid:
        st.markdown("<div class='card wait' style='margin-top:6vh'><h2 style='margin:0'>INDEX AUTO RESEARCH TERMINAL</h2>"
                    "<p style='color:#94a3b8'>Nifty 50 · Bank Nifty · Sensex · Bankex — all timeframes analysed automatically.</p></div>",
                    unsafe_allow_html=True)
        with st.form("unlock"):
            tok = st.text_input("IND Money Access Token", type="password")
            cap = st.number_input("Your Capital (₹)", min_value=0.0, value=0.0, step=10000.0)
            risk = st.number_input("Risk Per Trade (%)", min_value=0.1, max_value=5.0, value=1.0, step=0.1)
            go = st.form_submit_button("UNLOCK & START AUTO ANALYSIS", use_container_width=True, type="primary")
        if go:
            if len(tok.strip()) < 10 or cap < 1000:
                st.error("Enter a valid access token and capital (min ₹1,000).")
            else:
                ss.update(unlocked=True, token=tok.strip(), capital=cap, risk=risk)
                st.rerun()
        st.caption("Token is stored only in session state and wiped on logout. Tokens expire at 07:00 IST daily.")
    st.stop()


# ───────────────────────────── data cycle ─────────────────────────────
def build_ctx(token):
    ids = E.index_ids(token)
    ctx = {}
    for ix in E.INDICES:
        if ix["id"] not in ids:
            continue
        fut, ex = E.near_future(token, ix["id"]), E.expiries(token, ix["id"])
        for code, src in ((f"{'NFO' if ix['exch'] == 'NSE' else 'BFO'}_{fut['id']}", "Index Future"),
                          (f"{ix['exch']}_{ids[ix['id']]}", "Index")):
            try:
                if E.candles(token, "1day", [code], 10)[code]:
                    ctx[ix["id"]] = {"uid": ids[ix["id"]], "lot": fut["lot"], "exp": ex, "code": code, "src": src}
                    break
            except E.ApiDown:
                continue
    if not ctx:
        raise E.ApiDown("Could not resolve any index instrument / candle source from the API")
    return ctx


def pick_expiry(exps):
    now = datetime.now(E.IST)
    today = now.strftime("%Y-%m-%d")
    up = sorted(e for e in exps if e >= today)
    if up and up[0] == today and now.hour * 60 + now.minute >= 870 and len(up) > 1:
        return up[1]
    return up[0] if up else None


def run_cycle():
    tok, now = ss.token, time.time()
    if ss.ctx is None:
        ss.ctx = build_ctx(tok)
    ctx = ss.ctx
    active = [ix for ix in E.INDICES if ix["id"] in ctx]
    codes = [ctx[i["id"]]["code"] for i in active]
    chains, errs = {}, {}
    for ix in active:
        try:
            chains[ix["id"]] = E.option_chain(tok, ix, ctx[ix["id"]]["uid"], pick_expiry(ctx[ix["id"]]["exp"]))
        except Exception as e:
            errs[ix["id"]] = str(e)
    if not chains:
        raise E.ApiDown(next(iter(errs.values()), "Option chain unavailable"))
    cd = {}
    for k, _, iv, days in E.TFS:
        try:
            cd[k] = E.candles(tok, iv, codes, days)
        except E.ApiDown:
            cd[k] = {}
    out = []
    for ix in E.INDICES:
        c = ctx.get(ix["id"])
        if not c:
            out.append(E.failed(ix, "Instrument not found in IND Money index master")); continue
        if ix["id"] not in chains:
            out.append(E.failed(ix, errs.get(ix["id"], "Option chain unavailable"))); continue
        per = {k: cd[k].get(c["code"]) for k in cd}
        if not all(per.get(k) for k in ("1m", "5m", "15m", "1h")):
            out.append(E.failed(ix, "Candle data unavailable for one or more timeframes")); continue
        a = E.analyze_index(ix, chains[ix["id"]], per, c["lot"], ss.capital, ss.risk, ss.pcr.get(ix["id"]), c["src"])
        if a["flow"]["pcr"] is not None:
            ss.pcr[ix["id"]] = a["flow"]["pcr"]
        out.append(a)
    ok = [a for a in out if a["ok"]]
    best = max(ok, key=lambda a: a["strength"]) if ok else None
    prev = ss.sig
    sig, ev = E.track(prev, out, best, now, ss.cool)
    ss.sig = sig
    for kind, title, detail in ev:
        ss.events.insert(0, {"ts": now, "kind": kind, "title": title, "detail": detail})
    ss.events = ss.events[:40]
    ss.cycles += 1
    return out, best


COLORS = {"NEW": "#38bdf8", "UPDATED": "#fbbf24", "ENTRY": "#38bdf8", "TARGET": "#34d399", "SL": "#ef4444",
          "CANCEL": "#ef4444", "INFO": "#94a3b8"}
bias_cls = {"Bullish": "bull", "Bearish": "bear", "Sideways": "side"}
inr = lambda n: f"₹{n:,.0f}"


@st.fragment(run_every=REFRESH)
def dashboard():
    st.markdown("<div class='top'>🟢 AUTO MODE ON — Script is analysing all timeframes "
                f"<span style='float:right;color:#94a3b8;font-weight:600'>auto-refresh every {REFRESH}s</span></div>",
                unsafe_allow_html=True)
    try:
        analyses, best = run_cycle()
    except Exception as e:
        st.markdown(f"<div class='card dead' style='text-align:center;margin-top:14px'><div>FINAL SIGNAL</div>"
                    f"<div class='big'>DATA DISCONNECTED</div><p>{e}</p>"
                    "<small>No price is shown and no signal is produced without live official data. Retrying automatically.</small></div>",
                    unsafe_allow_html=True)
        return

    if ss.events and time.time() - ss.events[0]["ts"] < 600:
        e = ss.events[0]
        st.markdown(f"<div class='ev' style='border-color:{COLORS[e['kind']]};color:{COLORS[e['kind']]}'>"
                    f"<span style='font-size:1.4rem;font-weight:900'>{e['title']}</span><br>{e['detail']}</div>", unsafe_allow_html=True)
    if any(a["ok"] and a["stale"] for a in analyses):
        st.warning("MARKET CLOSED / STALE DATA — latest 1-minute candle is old. Last values shown, no trade signal generated.")

    sig = ss.sig
    if not sig:
        st.markdown(f"<div class='card wait' style='text-align:center'><div>FINAL SIGNAL</div><div class='big'>WAIT</div>"
                    f"<h3>{best['decision'] if best else 'NO DATA'}</h3><p>{best['reason'] if best else ''}</p></div>", unsafe_allow_html=True)
    else:
        p, call = sig["plan"], sig["side"] == "CALL"
        st.markdown(f"<div class='card {'call' if call else 'put'}'><div>FINAL SIGNAL · <b>{sig['status'].replace('_', ' ')}</b></div>"
                    f"<div class='big'>BUY {sig['side']}</div><h2 style='margin:0'>{sig['name']} · {p['strike']} {p['type']} · Expiry {p['expiry']}</h2>"
                    f"<p style='color:#cbd5e1'>{p['symbol']} — live premium <b>{sig['ltp']:.2f}</b></p></div>", unsafe_allow_html=True)
        kv = [("Entry zone", f"{p['entry_low']:.2f} – {p['entry_high']:.2f}"), ("Stop loss (fixed)", f"{p['sl']:.2f}"),
              ("Target 1 · quick", f"{p['t1']:.2f}"), ("Target 2 · main", f"{p['t2']:.2f}"), ("Target 3 · max", f"{p['t3']:.2f}"),
              ("Trailing SL", f"{sig['trail']:.2f} (T1→Entry, T2→T1)"),
              ("Quantity / lots", f"{p['qty']} ({p['lots']} lots)" if p["affordable"] else "0 lots"),
              ("Confidence", f"{sig['conf']}% {sig['label']}"),
              ("Max loss", inr(p["max_loss"]) if p["affordable"] else "—"), ("Max profit (T3)", inr(p["max_profit"]) if p["affordable"] else "—"),
              ("Risk : reward", "1:2 (T2) · 1:3 (T3)"),
              ("Time validity", datetime.fromtimestamp(sig["valid"], E.IST).strftime("till %I:%M %p IST"))]
        cols = st.columns(4)
        for i, (k, v) in enumerate(kv):
            cols[i % 4].markdown(f"<div class='kv'><small>{k}</small><b>{v}</b></div>", unsafe_allow_html=True)
        if not p["affordable"]:
            st.warning(f"Capital / risk too small for 1 lot (needs about {inr(p['need'])}). Trade blocked.")
        st.info(f"**Reason:** {sig['reason']}")
        st.error(f"**Invalidation:** Agar {sig['name']} spot {p['inval']:,.2f} ko {'neeche' if call else 'upar'} tod de to signal cancel hai.")
        if sig["ignored"]:
            st.caption("Signal ignored — still tracked.")
        elif sig["confirmed"]:
            st.success("TRADE CONFIRMED — tracking live. Place the order yourself in the IND Money app; this terminal sends no orders.")
        else:
            c1, c2 = st.columns(2)
            if c1.button("CONFIRM TRADE", use_container_width=True, type="primary", disabled=not p["affordable"] or sig["status"] in E.TERMINAL):
                sig["confirmed"] = True
            if c2.button("IGNORE", use_container_width=True):
                sig["ignored"] = True

    focus = next((a for a in analyses if sig and a["id"] == sig["id"]), best)
    if focus and focus["ok"]:
        st.subheader(f"MTF TABLE · {focus['name']}")
        rows = "".join(
            f"<tr><td><b>{t['label']}</b></td><td class='{bias_cls[t['bias']]}'>{t['bias']}</td><td>{t['score']:+.1f}</td>"
            f"<td>{t['close'] or '—'}</td><td>{'%.2f' % t['vwap'] if t['vwap'] else '—'}</td><td>{t['range']}</td>"
            f"<td>{'Spike' if t['spike'] else 'Normal'}</td></tr>" for t in focus["tfs"])
        st.markdown("<table style='width:100%'><tr><th align=left>Timeframe<th align=left>Bias<th align=left>Score<th align=left>Close"
                    f"<th align=left>VWAP<th align=left>Range<th align=left>Volume</tr>{rows}</table>", unsafe_allow_html=True)
    st.subheader("ALL INDICES · LIVE PRICE")
    cols = st.columns(4)
    for col, a in zip(cols, analyses):
        if a["ok"]:
            chg = f"{a['chg']:+.2f}%" if a["chg"] is not None else None
            col.metric(a["name"] + (" (last close)" if a["stale"] else ""), f"{a['spot']:,.2f}", chg)
            col.caption(" · ".join(f"{t['label']}: {t['bias']}" for t in a["tfs"]))
            col.markdown(f"**{a['decision']}**")
        else:
            col.error(f"{a['name']}: DATA DISCONNECTED\n\n{a['error']}")
    with st.expander(f"Live tracking log · cycle #{ss.cycles}"):
        for e in ss.events:
            st.write(f"**{e['title']}** — {e['detail']}  \n_{datetime.fromtimestamp(e['ts'], E.IST).strftime('%H:%M:%S')} IST_")


head, out = st.columns([6, 1])
out.button("LOGOUT", on_click=logout, use_container_width=True)
dashboard()
st.caption("**Disclaimer:** This is auto research based analysis only, not SEBI registered advice. "
           "Auto analysis also can be wrong. Always trade with SL.")
