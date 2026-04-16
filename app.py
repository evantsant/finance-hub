import os
import json
import time
from datetime import datetime, timedelta, date
from urllib.parse import urlparse
from xml.etree import ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from flask import Flask, render_template, request, jsonify
import yfinance as yf
import requests
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)

WATCHLIST_PATH = os.path.join(os.path.dirname(__file__), "data", "watchlist.json")
FINNHUB_KEY    = os.getenv("FINNHUB_API_KEY", "")

# ---------------------------------------------------------------------------
# SEC EDGAR helpers (no API key required)
# ---------------------------------------------------------------------------

EDGAR_HEADERS = {"User-Agent": "BBB-Finance-Hub contact@bbb-finance.com"}
_cik_cache    = {}   # ticker -> zero-padded CIK string
_edgar_cache  = {}   # key -> {"ts": float, "data": ...}
EDGAR_TTL     = 3600 # 1 hour

INSIDER_TX_CODES = {
    "P": "Purchase",  "S": "Sale",        "A": "Award/Grant",
    "D": "Disposition","F": "Tax Withholding","M": "Option Exercise",
    "G": "Gift",      "X": "Deriv. Exercise","J": "Other",
    "I": "Discretionary",
}

def edgar_cik(ticker):
    t = ticker.upper()
    if t in _cik_cache:
        return _cik_cache[t]
    try:
        r = requests.get("https://www.sec.gov/files/company_tickers.json",
                         headers=EDGAR_HEADERS, timeout=10)
        for _, v in r.json().items():
            if v["ticker"].upper() == t:
                cik = str(v["cik_str"]).zfill(10)
                _cik_cache[t] = cik
                return cik
    except Exception:
        pass
    return None

def _fetch_form4(cik_num, acc, filing_date):
    """Fetch and parse a single Form 4 XML; returns list of transaction dicts."""
    try:
        acc_nd = acc.replace("-", "")
        url = f"https://www.sec.gov/Archives/edgar/data/{cik_num}/{acc_nd}/form4.xml"
        r = requests.get(url, headers=EDGAR_HEADERS, timeout=8)
        if r.status_code != 200:
            return []
        root = ET.fromstring(r.text)
        def t(el, path): return (el.findtext(path) or "").strip()

        ro = root.find("reportingOwner")
        if ro is None:
            return []
        name = t(ro, "reportingOwnerId/rptOwnerName")
        rel  = ro.find("reportingOwnerRelationship")
        role = ""
        if rel is not None:
            role = (t(rel, "officerTitle")
                    or ("Director"   if t(rel,"isDirector")        == "1" else "")
                    or ("10% Owner"  if t(rel,"isTenPercentOwner") == "1" else ""))

        txs = []
        for tx in root.findall(".//nonDerivativeTransaction"):
            code   = t(tx, "transactionCoding/transactionCode")
            shares = t(tx, "transactionAmounts/transactionShares/value")
            price  = t(tx, "transactionAmounts/transactionPricePerShare/value")
            tx_dt  = t(tx, "transactionDate/value") or filing_date
            owned  = t(tx, "postTransactionAmounts/sharesOwnedFollowingTransaction/value")
            try:
                sv = float(shares.replace(",","")) if shares else None
                pv = float(price.replace(",",""))  if price  else None
                ov = float(owned.replace(",",""))  if owned  else None
                val = round(sv * pv, 2) if sv and pv else None
            except Exception:
                sv = pv = ov = val = None
            txs.append({
                "insider":     name,
                "position":    role,
                "transaction": INSIDER_TX_CODES.get(code, code or "—"),
                "code":        code,
                "shares":      sv,
                "price":       pv,
                "value":       val,
                "owned_after": ov,
                "date":        tx_dt,
                "source":      "SEC EDGAR",
            })
        return txs
    except Exception:
        return []

def edgar_insider_transactions(ticker, max_filings=12):
    cik = edgar_cik(ticker)
    if not cik:
        return []
    key = f"insiders_{cik}"
    now = time.time()
    if key in _edgar_cache and now - _edgar_cache[key]["ts"] < EDGAR_TTL:
        return _edgar_cache[key]["data"]
    try:
        r = requests.get(f"https://data.sec.gov/submissions/CIK{cik}.json",
                         headers=EDGAR_HEADERS, timeout=10)
        recent   = r.json().get("filings", {}).get("recent", {})
        forms    = recent.get("form", [])
        dates    = recent.get("filingDate", [])
        acc_nums = recent.get("accessionNumber", [])
        form4s   = [(dates[i], acc_nums[i]) for i, f in enumerate(forms) if f == "4"][:max_filings]
        cik_num  = str(int(cik))

        all_txs = []
        with ThreadPoolExecutor(max_workers=6) as ex:
            futures = {ex.submit(_fetch_form4, cik_num, acc, dt): acc for dt, acc in form4s}
            for fut in as_completed(futures):
                all_txs.extend(fut.result() or [])

        all_txs.sort(key=lambda x: x["date"], reverse=True)
        _edgar_cache[key] = {"ts": now, "data": all_txs}
        return all_txs
    except Exception:
        return []

# ---------------------------------------------------------------------------
# Finnhub helpers (optional — needs FINNHUB_API_KEY in .env)
# ---------------------------------------------------------------------------

def finnhub(endpoint, params=None):
    if not FINNHUB_KEY:
        return None
    try:
        p = {**(params or {}), "token": FINNHUB_KEY}
        r = requests.get(f"https://finnhub.io/api/v1{endpoint}", params=p, timeout=10)
        return r.json() if r.status_code == 200 else None
    except Exception:
        return None
NEWS_API_KEY = os.getenv("NEWS_API_KEY", "")

# ---------------------------------------------------------------------------
# Ticker metadata — name + sector for movers display
# ---------------------------------------------------------------------------
TICKER_META = {
    "AAPL": ("Apple", "Technology"),       "MSFT": ("Microsoft", "Technology"),
    "NVDA": ("NVIDIA", "Technology"),      "GOOGL": ("Alphabet", "Technology"),
    "AMZN": ("Amazon", "Consumer"),        "META": ("Meta Platforms", "Technology"),
    "TSLA": ("Tesla", "Consumer"),         "BRK-B": ("Berkshire Hathaway", "Financial"),
    "JPM": ("JPMorgan Chase", "Financial"),"V": ("Visa", "Financial"),
    "UNH": ("UnitedHealth", "Healthcare"), "XOM": ("ExxonMobil", "Energy"),
    "JNJ": ("J&J", "Healthcare"),          "WMT": ("Walmart", "Consumer"),
    "MA": ("Mastercard", "Financial"),     "LLY": ("Eli Lilly", "Healthcare"),
    "CVX": ("Chevron", "Energy"),          "HD": ("Home Depot", "Consumer"),
    "ABBV": ("AbbVie", "Healthcare"),      "MRK": ("Merck", "Healthcare"),
    "PG": ("Procter & Gamble", "Consumer"),"AVGO": ("Broadcom", "Technology"),
    "COST": ("Costco", "Consumer"),        "KO": ("Coca-Cola", "Consumer"),
    "PEP": ("PepsiCo", "Consumer"),        "ADBE": ("Adobe", "Technology"),
    "CSCO": ("Cisco", "Technology"),       "TMO": ("Thermo Fisher", "Healthcare"),
    "MCD": ("McDonald's", "Consumer"),     "ABT": ("Abbott Labs", "Healthcare"),
    "CRM": ("Salesforce", "Technology"),   "ACN": ("Accenture", "Technology"),
    "BAC": ("Bank of America", "Financial"),"NKE": ("Nike", "Consumer"),
    "NFLX": ("Netflix", "Communication"),  "DIS": ("Disney", "Communication"),
    "ORCL": ("Oracle", "Technology"),      "INTC": ("Intel", "Technology"),
    "AMD": ("AMD", "Technology"),          "QCOM": ("Qualcomm", "Technology"),
    "TXN": ("Texas Instruments", "Technology"), "AMGN": ("Amgen", "Healthcare"),
    "GE": ("GE Aerospace", "Industrials"), "CAT": ("Caterpillar", "Industrials"),
    "BA": ("Boeing", "Industrials"),       "GS": ("Goldman Sachs", "Financial"),
    "MS": ("Morgan Stanley", "Financial"), "HON": ("Honeywell", "Industrials"),
    "IBM": ("IBM", "Technology"),          "LOW": ("Lowe's", "Consumer"),
    "SBUX": ("Starbucks", "Consumer"),     "INTU": ("Intuit", "Technology"),
    "AMAT": ("Applied Materials", "Technology"), "LRCX": ("Lam Research", "Technology"),
    "NOW": ("ServiceNow", "Technology"),   "PANW": ("Palo Alto Networks", "Technology"),
    "SNOW": ("Snowflake", "Technology"),   "UBER": ("Uber", "Technology"),
    "LYFT": ("Lyft", "Technology"),        "PLTR": ("Palantir", "Technology"),
    "SQ": ("Block", "Financial"),          "PYPL": ("PayPal", "Financial"),
    "SHOP": ("Shopify", "Technology"),     "ROKU": ("Roku", "Communication"),
    "COIN": ("Coinbase", "Financial"),     "HOOD": ("Robinhood", "Financial"),
    "RBLX": ("Roblox", "Communication"),   "SOFI": ("SoFi", "Financial"),
    "RIVN": ("Rivian", "Consumer"),        "LCID": ("Lucid Group", "Consumer"),
}

def extract_domain(url):
    try:
        return urlparse(url).netloc.replace("www.", "")
    except Exception:
        return ""

def sanitize(obj):
    """Recursively replace NaN/Inf floats with None so JSON stays valid."""
    import math
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    if isinstance(obj, dict):
        return {k: sanitize(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize(v) for v in obj]
    return obj

# ---------------------------------------------------------------------------
# Watchlist helpers
# ---------------------------------------------------------------------------

def load_watchlist():
    if os.path.exists(WATCHLIST_PATH):
        with open(WATCHLIST_PATH) as f:
            return json.load(f)
    return []

def save_watchlist(tickers):
    with open(WATCHLIST_PATH, "w") as f:
        json.dump(tickers, f)

# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    return render_template("index.html")

# --- Ticker search (company name → symbol) ---

@app.route("/api/search")
def search_tickers():
    q = request.args.get("q", "").strip()
    if not q:
        return jsonify([])
    try:
        results = yf.Search(q, max_results=7).quotes
        out = [
            {
                "symbol": r["symbol"],
                "name": r.get("longname") or r.get("shortname", r["symbol"]),
                "exchange": r.get("exchDisp", ""),
                "type": r.get("typeDisp", ""),
            }
            for r in results
            if r.get("quoteType") == "EQUITY" and "." not in r["symbol"]
        ][:6]
        return jsonify(out)
    except Exception as e:
        return jsonify([])

# --- Stock quote + financials ---

@app.route("/api/stock/<ticker>")
def get_stock(ticker):
    try:
        t = yf.Ticker(ticker.upper())
        info = t.info

        # Key quote fields
        quote = {
            "symbol": ticker.upper(),
            "name": info.get("longName", ticker.upper()),
            "price": info.get("currentPrice") or info.get("regularMarketPrice"),
            "change": info.get("regularMarketChange"),
            "change_pct": info.get("regularMarketChangePercent"),
            "open": info.get("regularMarketOpen"),
            "high": info.get("regularMarketDayHigh"),
            "low": info.get("regularMarketDayLow"),
            "volume": info.get("regularMarketVolume"),
            "avg_volume": info.get("averageVolume"),
            "market_cap": info.get("marketCap"),
            "pe_ratio": info.get("trailingPE"),
            "forward_pe": info.get("forwardPE"),
            "eps": info.get("trailingEps"),
            "beta": info.get("beta"),
            "52w_high": info.get("fiftyTwoWeekHigh"),
            "52w_low": info.get("fiftyTwoWeekLow"),
            "dividend_yield": info.get("dividendYield"),
            "sector": info.get("sector"),
            "industry": info.get("industry"),
            "description": info.get("longBusinessSummary"),
        }

        # Income statement (annual)
        try:
            income = t.financials
            if income is not None and not income.empty:
                income_data = income.iloc[:, :4].to_dict()
                # Convert Timestamp keys to strings
                income_data = {
                    str(k): {str(row): val for row, val in v.items()}
                    for k, v in income_data.items()
                }
            else:
                income_data = {}
        except Exception:
            income_data = {}

        # Balance sheet
        try:
            balance = t.balance_sheet
            if balance is not None and not balance.empty:
                balance_data = balance.iloc[:, :4].to_dict()
                balance_data = {
                    str(k): {str(row): val for row, val in v.items()}
                    for k, v in balance_data.items()
                }
            else:
                balance_data = {}
        except Exception:
            balance_data = {}

        # Cash flow
        try:
            cash = t.cashflow
            if cash is not None and not cash.empty:
                cash_data = cash.iloc[:, :4].to_dict()
                cash_data = {
                    str(k): {str(row): val for row, val in v.items()}
                    for k, v in cash_data.items()
                }
            else:
                cash_data = {}
        except Exception:
            cash_data = {}

        return jsonify(sanitize({
            "quote": quote,
            "income_statement": income_data,
            "balance_sheet": balance_data,
            "cash_flow": cash_data,
        }))
    except Exception as e:
        return jsonify({"error": str(e)}), 400

# --- Earnings: history + upcoming + whisper estimate ---

@app.route("/api/stock/<ticker>/earnings")
def get_earnings(ticker):
    import math
    try:
        t = yf.Ticker(ticker.upper())
        out = {"next_date": None, "next_eps_estimate": None,
               "next_revenue_estimate": None, "history": [],
               "beat_rate": None, "avg_surprise_pct": None, "implied_whisper": None}

        # ── Next earnings date + consensus estimates ──────────────────────────
        try:
            cal = t.calendar
            if isinstance(cal, dict):
                # yfinance >= 0.2 returns a plain dict with these exact keys:
                # "Earnings Date", "Earnings Average", "Earnings High",
                # "Earnings Low", "Revenue Average", "Revenue High", "Revenue Low"
                ed = cal.get("Earnings Date", [])
                if ed:
                    raw_d = list(ed)[0] if hasattr(ed, "__iter__") and not isinstance(ed, str) else ed
                    out["next_date"] = str(raw_d)[:10]
                out["next_eps_estimate"]     = cal.get("Earnings Average") or cal.get("EPS Estimate")
                out["next_revenue_estimate"] = cal.get("Revenue Average")  or cal.get("Revenue Estimate")
                out["next_eps_low"]          = cal.get("Earnings Low")     or cal.get("EPS Low")
                out["next_eps_high"]         = cal.get("Earnings High")    or cal.get("EPS High")
            elif hasattr(cal, "empty") and not cal.empty:
                cal_d = cal.to_dict()
                for field_key, target in (
                    ("Earnings Date",    "next_date"),
                    ("Earnings Average", "next_eps_estimate"),
                    ("Revenue Average",  "next_revenue_estimate"),
                    ("Earnings Low",     "next_eps_low"),
                    ("Earnings High",    "next_eps_high"),
                ):
                    if field_key in cal_d:
                        vals = [v for v in cal_d[field_key].values() if v is not None]
                        if vals:
                            out[target] = str(vals[0])[:10] if target == "next_date" else float(vals[0])
        except Exception:
            pass

        # Days until next earnings
        if out["next_date"]:
            try:
                earn_dt = datetime.strptime(out["next_date"][:10], "%Y-%m-%d").date()
                out["days_to_earnings"] = (earn_dt - date.today()).days
            except Exception:
                out["days_to_earnings"] = None

        # ── Historical earnings (EPS actual vs estimate) ──────────────────────
        try:
            eh = t.earnings_history
            if eh is not None and not eh.empty:
                # Index is named "quarter"; columns: epsActual, epsEstimate,
                # epsDifference, surprisePercent (stored as a fraction, e.g. 0.0169 = 1.69%)
                eh = eh.reset_index()   # moves "quarter" index into a column
                history = []
                for _, row in eh.head(8).iterrows():
                    # Date column may be "quarter" or "Earnings Date" depending on version
                    period_raw = row.get("quarter") or row.get("Earnings Date") or row.get("index", "")
                    actual   = row.get("epsActual")    or row.get("Reported EPS")
                    estimate = row.get("epsEstimate")  or row.get("EPS Estimate")
                    surp_frac = row.get("surprisePercent") or row.get("Surprise(%)")
                    try:
                        actual    = float(actual)    if actual    is not None else None
                        estimate  = float(estimate)  if estimate  is not None else None
                        # yfinance stores surprisePercent as a fraction (0.0169 → 1.69%)
                        surp_pct  = round(float(surp_frac) * 100, 2) if surp_frac is not None else None
                    except Exception:
                        actual = estimate = surp_pct = None

                    beat = None
                    if actual is not None and estimate is not None:
                        beat = actual > estimate

                    if surp_pct is None and actual is not None and estimate is not None and estimate != 0:
                        surp_pct = round((actual - estimate) / abs(estimate) * 100, 2)

                    history.append({
                        "period":        str(period_raw)[:10],
                        "actual_eps":    round(actual,   2) if actual   is not None else None,
                        "estimated_eps": round(estimate, 2) if estimate is not None else None,
                        "surprise_pct":  surp_pct,
                        "beat":          beat,
                    })
                out["history"] = history

                # Beat rate + average surprise
                valid = [h for h in history if h["beat"] is not None]
                if valid:
                    beats = sum(1 for h in valid if h["beat"])
                    out["beat_rate"]   = round(beats / len(valid), 3)
                    out["beat_count"]  = beats
                    out["total_count"] = len(valid)
                    surprises = [h["surprise_pct"] for h in history if h.get("surprise_pct") is not None]
                    if surprises:
                        avg_surp = sum(surprises) / len(surprises)
                        out["avg_surprise_pct"] = round(avg_surp, 2)
                        # Implied whisper = consensus × (1 + avg historical beat %)
                        if out.get("next_eps_estimate") is not None and avg_surp > 0:
                            base = float(out["next_eps_estimate"])
                            if base > 0:
                                out["implied_whisper"] = round(base * (1 + avg_surp / 100), 2)
                            elif base < 0:
                                out["implied_whisper"] = round(base * (1 - avg_surp / 100), 2)
        except Exception:
            out["history"] = []

        # ── Augment history with quarterly revenue ───────────────────────────
        try:
            qfin = t.quarterly_financials
            if qfin is not None and not qfin.empty and "Total Revenue" in qfin.index:
                rev_series = qfin.loc["Total Revenue"]
                rev_by_qtr = {str(dt)[:10]: v for dt, v in rev_series.items()
                              if v is not None and not (isinstance(v, float) and math.isnan(v))}
                for h in out["history"]:
                    # Match on YYYY-MM (month-level)
                    h_ym = h["period"][:7]
                    for qdt, rev in rev_by_qtr.items():
                        if qdt[:7] == h_ym:
                            h["actual_revenue"] = float(rev)
                            break
        except Exception:
            pass

        return jsonify(sanitize(out))
    except Exception as e:
        return jsonify({"error": str(e)}), 400


# --- Research: analyst data, estimates, holders, insiders ---

@app.route("/api/stock/<ticker>/research")
def get_research(ticker):
    try:
        t = yf.Ticker(ticker.upper())
        out = {}

        # Price targets
        try:
            pt = t.analyst_price_targets or {}
            out["price_targets"] = {
                "current": pt.get("current"),
                "low":     pt.get("low"),
                "mean":    pt.get("mean"),
                "median":  pt.get("median"),
                "high":    pt.get("high"),
            }
        except Exception:
            out["price_targets"] = {}

        # Recommendations summary (last 4 months)
        try:
            rs = t.recommendations_summary
            if rs is not None and not rs.empty:
                out["recommendations"] = rs.head(4).to_dict("records")
            else:
                out["recommendations"] = []
        except Exception:
            out["recommendations"] = []

        # Upgrades / downgrades (most recent 20)
        try:
            ud = t.upgrades_downgrades
            if ud is not None and not ud.empty:
                ud = ud.reset_index().head(20)
                out["upgrades_downgrades"] = [
                    {
                        "date":    str(r["GradeDate"])[:10],
                        "firm":    r.get("Firm", ""),
                        "to":      r.get("ToGrade", ""),
                        "from_":   r.get("FromGrade", ""),
                        "action":  r.get("Action", ""),
                        "target":  r.get("currentPriceTarget"),
                        "prior_target": r.get("priorPriceTarget"),
                    }
                    for _, r in ud.iterrows()
                ]
            else:
                out["upgrades_downgrades"] = []
        except Exception:
            out["upgrades_downgrades"] = []

        # Earnings estimates
        try:
            ee = t.earnings_estimate
            if ee is not None and not ee.empty:
                ee = ee.reset_index()
                out["earnings_estimate"] = ee.to_dict("records")
            else:
                out["earnings_estimate"] = []
        except Exception:
            out["earnings_estimate"] = []

        # Revenue estimates
        try:
            re = t.revenue_estimate
            if re is not None and not re.empty:
                re = re.reset_index()
                out["revenue_estimate"] = re.to_dict("records")
            else:
                out["revenue_estimate"] = []
        except Exception:
            out["revenue_estimate"] = []

        # Institutional holders (top 15)
        try:
            ih = t.institutional_holders
            if ih is not None and not ih.empty:
                out["institutional_holders"] = [
                    {
                        "holder":  r.get("Holder", ""),
                        "shares":  r.get("Shares"),
                        "pct":     r.get("pctHeld"),
                        "value":   r.get("Value"),
                        "date":    str(r.get("Date Reported", ""))[:10],
                        "change":  r.get("pctChange"),
                    }
                    for _, r in ih.head(15).iterrows()
                ]
            else:
                out["institutional_holders"] = []
        except Exception:
            out["institutional_holders"] = []

        # Insider transactions — SEC EDGAR (primary, authoritative)
        sec_txs = edgar_insider_transactions(ticker.upper())
        out["insider_transactions"] = sec_txs if sec_txs else []

        # Finnhub cross-reference (analyst data + earnings)
        out["finnhub_available"] = bool(FINNHUB_KEY)
        if FINNHUB_KEY:
            # Recommendation trends (cross-reference)
            try:
                fh_rec = finnhub("/stock/recommendation", {"symbol": ticker.upper()})
                if fh_rec:
                    out["fh_recommendations"] = fh_rec[:4]
            except Exception:
                out["fh_recommendations"] = []

            # Price target (cross-reference)
            try:
                fh_pt = finnhub("/stock/price-target", {"symbol": ticker.upper()})
                if fh_pt:
                    out["fh_price_target"] = {
                        "mean":   fh_pt.get("targetMean"),
                        "high":   fh_pt.get("targetHigh"),
                        "low":    fh_pt.get("targetLow"),
                        "median": fh_pt.get("targetMedian"),
                        "count":  fh_pt.get("numberOfAnalysts"),
                        "source": "Finnhub",
                    }
            except Exception:
                out["fh_price_target"] = {}

            # Earnings surprises (historical EPS actual vs estimate)
            try:
                fh_earn = finnhub("/stock/earnings", {"symbol": ticker.upper()})
                if fh_earn:
                    out["earnings_surprises"] = [
                        {
                            "period":    e.get("period"),
                            "actual":    e.get("actual"),
                            "estimate":  e.get("estimate"),
                            "surprise":  e.get("surprise"),
                            "surprise_pct": e.get("surprisePercent"),
                        }
                        for e in fh_earn[:8]
                    ]
            except Exception:
                out["earnings_surprises"] = []

            # Next earnings date
            try:
                today_str = date.today().isoformat()
                fh_cal = finnhub("/calendar/earnings", {
                    "symbol": ticker.upper(),
                    "from": today_str,
                    "to": (date.today() + timedelta(days=90)).isoformat(),
                })
                earnings_cal = (fh_cal or {}).get("earningsCalendar", [])
                out["next_earnings"] = earnings_cal[0] if earnings_cal else None
            except Exception:
                out["next_earnings"] = None

        return jsonify(sanitize(out))
    except Exception as e:
        return jsonify({"error": str(e)}), 400

# --- Historical price chart data ---

@app.route("/api/stock/<ticker>/history")
def get_history(ticker):
    period = request.args.get("period", "3mo")
    try:
        t = yf.Ticker(ticker.upper())
        hist = t.history(period=period)
        data = [
            {
                "date": str(idx.date()),
                "open": round(row["Open"], 2),
                "high": round(row["High"], 2),
                "low": round(row["Low"], 2),
                "close": round(row["Close"], 2),
                "volume": int(row["Volume"]),
            }
            for idx, row in hist.iterrows()
        ]
        return jsonify(data)
    except Exception as e:
        return jsonify({"error": str(e)}), 400

# --- Market movers ---

_movers_cache = {}
MOVERS_TTL = 300  # 5 minutes

def _fetch_screener_all(screener):
    """Paginate through all results for a screener, cached for 5 min."""
    now = time.time()
    if screener in _movers_cache and now - _movers_cache[screener]["ts"] < MOVERS_TTL:
        return _movers_cache[screener]["data"]

    all_quotes = []
    offset = 0
    while True:
        result = yf.screen(screener, size=100, offset=offset)
        quotes = result.get("quotes", [])
        total  = result.get("total", 0)
        all_quotes.extend(quotes)
        offset += len(quotes)
        if offset >= total or not quotes:
            break

    _movers_cache[screener] = {"ts": now, "data": all_quotes}
    return all_quotes

def _parse_quotes(quotes):
    out = []
    for q in quotes:
        try:
            out.append({
                "symbol":     q.get("symbol", ""),
                "name":       q.get("shortName") or q.get("longName", ""),
                "sector":     q.get("sector", ""),
                "price":      round(float(q.get("regularMarketPrice") or 0), 2),
                "change":     round(float(q.get("regularMarketChange") or 0), 2),
                "change_pct": round(float(q.get("regularMarketChangePercent") or 0), 2),
                "volume":     int(q.get("regularMarketVolume") or 0),
                "market_cap": q.get("marketCap"),
            })
        except Exception:
            continue
    return out

@app.route("/api/movers")
def get_movers():
    try:
        gainers = _parse_quotes(_fetch_screener_all("day_gainers"))
        losers  = _parse_quotes(_fetch_screener_all("day_losers"))
        volume  = _parse_quotes(_fetch_screener_all("most_actives"))
        return jsonify(sanitize({"gainers": gainers, "losers": losers, "volume": volume}))
    except Exception as e:
        return jsonify({"error": str(e), "gainers": [], "losers": [], "volume": []}), 500

# ---------------------------------------------------------------------------
# Volatility Radar
# ---------------------------------------------------------------------------

RADAR_TICKERS = [
    "NVDA", "TSLA", "AMD", "META", "COIN", "PLTR", "SMCI",
    "MSTR", "GME", "HOOD", "RIVN", "LCID", "SOFI",
    "SHOP", "SNOW", "CRWD", "PANW", "ARM", "RDDT",
    "ABNB", "DASH", "RBLX", "LYFT", "UBER", "SQ",
    "PYPL", "NFLX", "ROKU", "SNAP", "MU", "INTC", "QCOM",
]

_radar_cache = {}
RADAR_TTL    = 900   # 15 minutes

def _fetch_radar_ticker(sym):
    """Fetch live stats for a single radar ticker; returns dict or None."""
    try:
        t    = yf.Ticker(sym)
        info = t.info

        price      = info.get("currentPrice") or info.get("regularMarketPrice")
        change_pct = float(info.get("regularMarketChangePercent") or 0)
        beta       = info.get("beta")
        market_cap = info.get("marketCap")

        # Try to get next earnings date
        next_earn_date = None
        try:
            cal = t.calendar
            if cal is not None:
                if isinstance(cal, dict):
                    ed = cal.get("Earnings Date")
                    if ed:
                        val = ed[0] if hasattr(ed, "__getitem__") else ed
                        next_earn_date = str(val)[:10]
                elif hasattr(cal, "to_dict") and not cal.empty:
                    for col in cal.columns:
                        vals = cal[col].dropna().tolist()
                        if vals:
                            next_earn_date = str(vals[0])[:10]
                            break
        except Exception:
            pass

        # Build signal flags
        flags = []
        if beta and float(beta) > 1.8:
            flags.append({"type": "beta",  "label": f"Beta {float(beta):.1f}", "color": "warn"})
        if abs(change_pct) > 3:
            direction = "▲" if change_pct > 0 else "▼"
            color     = "gain" if change_pct > 0 else "loss"
            flags.append({"type": "mover", "label": f"{direction} {abs(change_pct):.1f}% today", "color": color})
        if next_earn_date:
            try:
                earn_dt  = datetime.strptime(next_earn_date[:10], "%Y-%m-%d").date()
                days_to  = (earn_dt - date.today()).days
                if 0 <= days_to <= 21:
                    flags.append({"type": "earnings", "label": f"Earnings in {days_to}d", "color": "accent"})
            except Exception:
                pass

        return {
            "symbol":       sym,
            "name":         info.get("shortName") or info.get("longName", sym),
            "price":        round(float(price), 2) if price else None,
            "change_pct":   round(change_pct, 2),
            "beta":         round(float(beta), 2) if beta else None,
            "next_earnings": next_earn_date,
            "market_cap":   market_cap,
            "sector":       info.get("sector", ""),
            "flags":        flags,
        }
    except Exception:
        return None


@app.route("/api/volatility-radar")
def get_volatility_radar():
    now = time.time()
    if "radar" in _radar_cache and now - _radar_cache["radar"]["ts"] < RADAR_TTL:
        return jsonify(sanitize(_radar_cache["radar"]["data"]))

    results = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        futures = {ex.submit(_fetch_radar_ticker, sym): sym for sym in RADAR_TICKERS}
        for fut in as_completed(futures):
            r = fut.result()
            if r is not None:
                results.append(r)

    # Most-flagged first, then by absolute % move
    results.sort(key=lambda x: (-len(x.get("flags", [])), -abs(x.get("change_pct", 0))))
    _radar_cache["radar"] = {"ts": now, "data": results}
    return jsonify(sanitize(results))


# --- Market indices ---

_indices_cache = {}
INDICES_TTL    = 60   # 1-minute refresh for live prices

@app.route("/api/indices")
def get_indices():
    now = time.time()
    if "data" in _indices_cache and now - _indices_cache.get("ts", 0) < INDICES_TTL:
        return jsonify(_indices_cache["data"])

    INDEX_MAP = [
        ("^GSPC",  "S&P 500"),
        ("^IXIC",  "Nasdaq"),
        ("^DJI",   "Dow Jones"),
        ("^RUT",   "Russell 2000"),
        ("^VIX",   "VIX"),
        ("^TNX",   "10-Yr Yield"),
    ]
    results = []
    for sym, name in INDEX_MAP:
        try:
            fi = yf.Ticker(sym).fast_info
            price = getattr(fi, "last_price", None) or getattr(fi, "regular_market_price", None)
            prev  = getattr(fi, "previous_close", None)
            if price and prev:
                change     = price - prev
                change_pct = (change / prev) * 100
            else:
                change = change_pct = None
            results.append({
                "symbol":     sym,
                "name":       name,
                "price":      round(float(price), 2)      if price      else None,
                "change":     round(float(change), 2)     if change     else None,
                "change_pct": round(float(change_pct), 2) if change_pct else None,
            })
        except Exception:
            results.append({"symbol": sym, "name": name, "price": None, "change": None, "change_pct": None})

    _indices_cache["data"] = results
    _indices_cache["ts"]   = now
    return jsonify(sanitize(results))

# --- News feed ---

@app.route("/api/news")
def get_news():
    query = request.args.get("q", "stock market")
    if not NEWS_API_KEY:
        return jsonify({"error": "NEWS_API_KEY not set in .env file", "articles": []})
    try:
        url = "https://newsapi.org/v2/everything"
        params = {
            "q": query,
            "language": "en",
            "sortBy": "publishedAt",
            "pageSize": 20,
            "apiKey": NEWS_API_KEY,
        }
        resp = requests.get(url, params=params, timeout=10)
        data = resp.json()
        articles = [
            {
                "title": a["title"],
                "source": a["source"]["name"],
                "url": a["url"],
                "domain": extract_domain(a["url"]),
                "published": a["publishedAt"],
                "description": a.get("description", ""),
                "image": a.get("urlToImage") or "",
            }
            for a in data.get("articles", [])
            if a.get("title") and "[Removed]" not in a.get("title", "")
        ]
        return jsonify({"articles": articles})
    except Exception as e:
        return jsonify({"error": str(e), "articles": []})

# --- Batch quote lookup (used by localStorage watchlist) ---

@app.route("/api/quotes")
def get_quotes():
    raw = request.args.get("tickers", "")
    tickers = [t.strip().upper() for t in raw.split(",") if t.strip()][:30]
    results = []
    for sym in tickers:
        try:
            info = yf.Ticker(sym).info
            results.append({
                "symbol":     sym,
                "name":       info.get("longName") or info.get("shortName", sym),
                "price":      info.get("currentPrice") or info.get("regularMarketPrice"),
                "change":     info.get("regularMarketChange"),
                "change_pct": info.get("regularMarketChangePercent"),
            })
        except Exception:
            results.append({"symbol": sym, "name": sym, "price": None,
                            "change": None, "change_pct": None})
    return jsonify(sanitize(results))


# --- Watchlist endpoints ---

@app.route("/api/watchlist", methods=["GET"])
def get_watchlist():
    tickers = load_watchlist()
    if not tickers:
        return jsonify([])
    quotes = []
    for sym in tickers:
        try:
            t = yf.Ticker(sym)
            info = t.info
            quotes.append({
                "symbol": sym,
                "name": info.get("longName", sym),
                "price": info.get("currentPrice") or info.get("regularMarketPrice"),
                "change": info.get("regularMarketChange"),
                "change_pct": info.get("regularMarketChangePercent"),
            })
        except Exception:
            quotes.append({"symbol": sym, "name": sym, "price": None, "change": None, "change_pct": None})
    return jsonify(quotes)

@app.route("/api/watchlist", methods=["POST"])
def add_to_watchlist():
    data = request.get_json()
    ticker = data.get("ticker", "").upper().strip()
    if not ticker:
        return jsonify({"error": "No ticker provided"}), 400
    tickers = load_watchlist()
    if ticker not in tickers:
        tickers.append(ticker)
        save_watchlist(tickers)
    return jsonify({"watchlist": tickers})

@app.route("/api/watchlist/<ticker>", methods=["DELETE"])
def remove_from_watchlist(ticker):
    tickers = load_watchlist()
    tickers = [t for t in tickers if t != ticker.upper()]
    save_watchlist(tickers)
    return jsonify({"watchlist": tickers})

# ---------------------------------------------------------------------------

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5050))
    debug = os.environ.get("FLASK_ENV") != "production"
    app.run(host="0.0.0.0", port=port, debug=debug)
