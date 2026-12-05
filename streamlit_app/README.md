# Index Auto Research Terminal — Streamlit version

Fully automatic multi-timeframe (1m · 5m · 15m · 1h · Daily) research terminal for Nifty 50, Bank Nifty, Sensex and Bankex
using the official IND Money / INDstocks API (`https://api.indstocks.com`).

## Deploy on Streamlit Cloud
1. Push this repo to GitHub.
2. In Streamlit Community Cloud choose **New app → main file path: `streamlit_app/app.py`**
   (requirements are read from `streamlit_app/requirements.txt`).
3. Open the app, paste your access token + capital + risk % on the opening page. Done.

**No secrets are needed or stored.** The token lives only in `st.session_state` and is wiped on logout.
Tokens expire daily at 07:00 IST — generate a new one at indstocks.com/app/api-trading/access-tokens.

## Data used
* `/market/instruments?source=index` → index ids · `/market/instruments/expiries` · `/market/instruments/search` (index future + lot size)
* `/market/option-chain` → spot, OI, previous OI (PCR / OI surge), premiums, Greeks, bid/ask
* `/market/historical/{interval}` → candles from the near-month index future (has volume ⇒ VWAP + volume spike)

If anything is unavailable the app shows **DATA DISCONNECTED** — it never shows a fake price.

## Logic
Score per timeframe = Trend (price vs VWAP / 9 EMA / 21 EMA, EMA9 vs EMA21) + Momentum (20-bar range breakout / breakdown, volume spike)
+ 0.5 × Option flow (OI surge, PCR level & shift, ATM premium momentum).  ≥ +3 Bullish · ≤ −3 Bearish · else Sideways.

* 1m+5m+15m+1h all Bullish → **STRONG BUY CALL**; all Bearish → **STRONG BUY PUT**
* Bullish and Bearish mixed → **CONFLICT – WAIT** · all Sideways → **NO TRADE – WAIT**
* Strike = best of ATM ±2 by delta (~0.5), volume, OI and bid/ask spread. SL = 20 % of premium; T1/T2/T3 = 1R/2R/3R.
* Qty = (Capital × Risk %) ÷ (Entry − SL), rounded down to lots. Trailing: T1 → SL to entry, T2 → SL to T1.

CONFIRM TRADE only marks the signal as taken for tracking — **no order is ever sent automatically.**

*This is auto research based analysis only, not SEBI registered advice. Auto analysis also can be wrong. Always trade with SL.*
