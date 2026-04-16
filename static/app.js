// ---------------------------------------------------------------------------
// Bull Beats Bear — frontend
// ---------------------------------------------------------------------------

let currentTicker = null;
let currentFinData = null;

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

document.querySelectorAll(".nav-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.view;
    document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
    document.getElementById(`view-${view}`).classList.add("active");

    if (view === "movers")    loadMovers();
    if (view === "watchlist") loadWatchlist();
    if (view === "radar")     loadRadar();
    if (view === "learn")     renderLearnSection();
    if (view === "news") {
      const activeBtn = document.querySelector(".nsg-btn.active");
      const q = document.getElementById("news-input").value.trim()
                || (activeBtn ? activeBtn.dataset.query : "market moving news stocks economy today");
      loadNews(q);
    }
  });
});

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function fmt(val) {
  if (val == null || isNaN(val)) return "—";
  return val.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function fmtLarge(val) {
  if (val == null || isNaN(val)) return "—";
  if (Math.abs(val) >= 1e12) return (val / 1e12).toFixed(2) + "T";
  if (Math.abs(val) >= 1e9)  return (val / 1e9).toFixed(2) + "B";
  if (Math.abs(val) >= 1e6)  return (val / 1e6).toFixed(2) + "M";
  return val.toLocaleString();
}

function pctClass(val) { return val >= 0 ? "gain" : "loss"; }
function pctStr(val) {
  if (val == null || isNaN(val)) return "—";
  const sign = val >= 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}%`;
}

function changeSpan(change, pct) {
  if (change == null) return "";
  const cls = change >= 0 ? "gain" : "loss";
  const sign = change >= 0 ? "+" : "";
  return `<span class="stock-change ${cls}">${sign}${change.toFixed(2)} (${sign}${(pct || 0).toFixed(2)}%)</span>`;
}

function fmtDate(iso) {
  try { return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); }
  catch { return iso; }
}

function timeAgo(iso) {
  try {
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 60)   return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return fmtDate(iso);
  } catch { return ""; }
}

function sectorBadge(sector) {
  if (!sector) return "";
  const cls = "sector-" + sector.replace(/\s+/g, "");
  return `<span class="sector-badge ${cls}">${sector}</span>`;
}

// ---------------------------------------------------------------------------
// Navigation helpers
// ---------------------------------------------------------------------------

function navTo(view) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
  document.querySelector(`[data-view="${view}"]`).classList.add("active");
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.getElementById(`view-${view}`).classList.add("active");
}

function navToNews() {
  navTo("news");
  const activeBtn = document.querySelector(".nsg-btn.active");
  const q = activeBtn ? activeBtn.dataset.query : "market moving news stocks economy today";
  loadNews(q);
}

function navToRadar() {
  navTo("radar");
  loadRadar();
}

// ---------------------------------------------------------------------------
// Dashboard — load on startup
// ---------------------------------------------------------------------------

async function loadDashboard() {
  loadIndices();
  loadDashMovers();
  loadDashNews();
  loadDashRadarSpotlight();

  // Gainer/Loser toggle
  document.querySelectorAll(".dmt-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".dmt-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      document.querySelectorAll(".dash-mover-panel").forEach(p => p.classList.remove("active"));
      document.getElementById(`dash-mover-panel-${btn.dataset.side}`).classList.add("active");
    });
  });
}

// --- Indices bar ---

async function loadIndices() {
  try {
    const data = await fetchJSON("/api/indices");
    renderIndices(data);
  } catch {
    document.getElementById("indices-bar").innerHTML =
      `<div class="indices-error">Market data unavailable</div>`;
  }
}

function renderIndices(indices) {
  const bar = document.getElementById("indices-bar");
  bar.innerHTML = indices.map(idx => {
    const up    = (idx.change_pct || 0) >= 0;
    const cls   = up ? "gain" : "loss";
    const arrow = up ? "▲" : "▼";
    const sign  = up ? "+" : "";
    // VIX and 10-Yr show raw price differently
    const isYield = idx.symbol === "^TNX";
    const priceStr = isYield
      ? (idx.price != null ? idx.price.toFixed(2) + "%" : "—")
      : (idx.price != null ? idx.price.toLocaleString(undefined, {maximumFractionDigits: 2}) : "—");

    return `
      <div class="index-item">
        <div class="index-name">${idx.name}</div>
        <div class="index-price">${priceStr}</div>
        <div class="index-change ${cls}">
          ${idx.change_pct != null ? `${arrow} ${sign}${idx.change_pct.toFixed(2)}%` : "—"}
        </div>
      </div>`;
  }).join("");

  // Timestamp
  const ts = document.getElementById("dash-last-updated");
  if (ts) ts.textContent = "Updated " + new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
}

// --- Movers card ---

let dashMoversData = null;

async function loadDashMovers() {
  try {
    const data = await fetchJSON("/api/movers");
    dashMoversData = data;
    document.getElementById("dash-movers-loading").style.display = "none";
    document.getElementById("dash-movers-content").style.display = "block";
    renderDashMovers("dash-gainers", data.gainers);
    renderDashMovers("dash-losers",  data.losers);
  } catch {
    document.getElementById("dash-movers-loading").textContent = "Failed to load movers.";
  }
}

function renderDashMovers(elId, items) {
  document.getElementById(elId).innerHTML = (items || []).slice(0, 10).map(item => `
    <div class="dash-mover-row" onclick="lookupStock('${item.symbol}')">
      <div class="dmr-left">
        <span class="dmr-sym">${item.symbol}</span>
        <span class="dmr-name">${item.name || ""}</span>
      </div>
      <div class="dmr-right">
        <span class="dmr-price">$${fmt(item.price)}</span>
        <span class="dmr-pct ${pctClass(item.change_pct)}">${pctStr(item.change_pct)}</span>
      </div>
    </div>`).join("");
}

// --- News card ---

async function loadDashNews() {
  try {
    const data = await fetchJSON("/api/news?q=market+moving+news+stocks+economy+today");
    document.getElementById("dash-news-loading").style.display = "none";
    const el = document.getElementById("dash-news-content");
    const articles = (data.articles || []).slice(0, 8);
    if (!articles.length) {
      el.innerHTML = `<div class="error-msg">${data.error || "No articles found."}</div>`;
      return;
    }
    el.innerHTML = articles.map(a => `
      <div class="dash-news-item">
        <div class="dash-news-source">
          ${a.domain ? `<img class="source-favicon" src="https://www.google.com/s2/favicons?domain=${a.domain}&sz=16" loading="lazy" />` : ""}
          <span class="source-name">${a.source}</span>
          <span class="news-time">${timeAgo(a.published)}</span>
        </div>
        <a class="dash-news-title" href="${a.url}" target="_blank" rel="noopener">${a.title}</a>
      </div>`).join("");
  } catch {
    document.getElementById("dash-news-loading").textContent = "News unavailable.";
  }
}

// --- Radar spotlight card ---

async function loadDashRadarSpotlight() {
  const loading = document.getElementById("dash-radar-loading");
  const grid    = document.getElementById("dash-radar-grid");
  try {
    const data = await fetchJSON("/api/volatility-radar");
    // Only show stocks that have at least one flag
    const flagged = data.filter(s => s.flags && s.flags.length > 0).slice(0, 6);
    loading.style.display = "none";
    grid.style.display    = "grid";
    if (!flagged.length) {
      grid.innerHTML = `<div class="loading" style="grid-column:1/-1">No active signals right now.</div>`;
      return;
    }
    grid.innerHTML = flagged.map(item => {
      const pCls  = item.change_pct >= 0 ? "gain" : "loss";
      const sign  = item.change_pct >= 0 ? "+" : "";
      const flagsHtml = (item.flags || []).map(f => {
        let cls = "radar-flag ";
        if (f.type === "earnings") cls += "earn";
        else if (f.type === "beta") cls += "beta";
        else cls += f.color === "gain" ? "mover-gain" : "mover-loss";
        return `<span class="${cls}">${f.label}</span>`;
      }).join("");
      return `
        <div class="dash-radar-card" onclick="lookupStock('${item.symbol}')">
          <div class="drc-top">
            <div class="drc-sym">${item.symbol}</div>
            <span class="drc-pct ${pCls}">${sign}${(item.change_pct||0).toFixed(2)}%</span>
          </div>
          <div class="drc-name">${item.name || ""}</div>
          <div class="drc-price">$${fmt(item.price)}</div>
          <div class="drc-flags">${flagsHtml}</div>
        </div>`;
    }).join("");
  } catch {
    loading.textContent = "Radar unavailable.";
  }
}

// ---------------------------------------------------------------------------
// Market Movers
// ---------------------------------------------------------------------------

let moversData = null;

async function loadMovers() {
  const loading = document.getElementById("movers-loading");
  const content = document.getElementById("movers-content");
  loading.style.display = "block";
  content.style.display = "none";
  try {
    moversData = await fetchJSON("/api/movers");
    loading.style.display = "none";
    content.style.display = "block";
    showMoverTab("gainers");
  } catch {
    loading.textContent = "Failed to load movers.";
  }
}

let moverSortCol = null;
let moverSortDir = 1; // 1 = asc, -1 = desc

function showMoverTab(tab) {
  document.querySelectorAll(".mover-tab").forEach(b => b.classList.remove("active"));
  document.querySelectorAll(".mover-panel").forEach(p => p.classList.remove("active"));
  document.querySelector(`[data-movertab="${tab}"]`).classList.add("active");
  document.getElementById(`mover-panel-${tab}`).classList.add("active");
  moverSortCol = null;
  if (moversData) renderScreenerTable(`mover-panel-${tab}`, moversData[tab] || [], tab);
}

function renderScreenerTable(elId, items, tab) {
  const el = document.getElementById(elId);
  if (!items.length) { el.innerHTML = `<div class="loading">No data.</div>`; return; }

  const cols = [
    { key: "#",          label: "#",          sort: null },
    { key: "symbol",     label: "Symbol",     sort: "symbol" },
    { key: "name",       label: "Name",       sort: "name" },
    { key: "sector",     label: "Sector",     sort: "sector" },
    { key: "price",      label: "Price",      sort: "price" },
    { key: "change",     label: "Change",     sort: "change" },
    { key: "change_pct", label: "Change %",   sort: "change_pct" },
    { key: "volume",     label: "Volume",     sort: "volume" },
    { key: "market_cap", label: "Mkt Cap",    sort: "market_cap" },
  ];

  // Sort
  let sorted = [...items];
  if (moverSortCol) {
    sorted.sort((a, b) => {
      const av = a[moverSortCol] ?? -Infinity;
      const bv = b[moverSortCol] ?? -Infinity;
      if (typeof av === "string") return moverSortDir * av.localeCompare(bv);
      return moverSortDir * (av - bv);
    });
  }

  el.innerHTML = `
    <div class="screener-wrap">
      <div class="screener-count">${items.length} stocks</div>
      <div class="screener-table-wrap">
        <table class="screener-table">
          <thead>
            <tr>
              ${cols.map(c => `
                <th class="${c.sort ? "sortable" : ""}${moverSortCol === c.sort ? " sorted" : ""}"
                    ${c.sort ? `onclick="sortMoverTable('${c.sort}','${tab}')"` : ""}>
                  ${c.label}${moverSortCol === c.sort ? (moverSortDir === 1 ? " ▲" : " ▼") : ""}
                </th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${sorted.map((item, i) => {
              const pCls = item.change_pct >= 0 ? "gain" : "loss";
              const sign = item.change_pct >= 0 ? "+" : "";
              return `<tr onclick="lookupStock('${item.symbol}')">
                <td class="sc-rank">${i + 1}</td>
                <td class="sc-sym">${item.symbol}</td>
                <td class="sc-name">${item.name}</td>
                <td>${sectorBadge(item.sector)}</td>
                <td class="sc-num">$${fmt(item.price)}</td>
                <td class="sc-num ${pCls}">${sign}${fmt(item.change)}</td>
                <td class="sc-num ${pCls} sc-bold">${sign}${item.change_pct.toFixed(2)}%</td>
                <td class="sc-num">${fmtLarge(item.volume)}</td>
                <td class="sc-num">${fmtLarge(item.market_cap)}</td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>`;
}

function sortMoverTable(col, tab) {
  if (moverSortCol === col) {
    moverSortDir *= -1;
  } else {
    moverSortCol = col;
    moverSortDir = col === "change_pct" || col === "volume" ? -1 : 1;
  }
  renderScreenerTable(`mover-panel-${tab}`, moversData[tab] || [], tab);
}

// Tab click handlers — set up after DOM ready
document.querySelectorAll(".mover-tab").forEach(btn => {
  btn.addEventListener("click", () => showMoverTab(btn.dataset.movertab));
});

// ---------------------------------------------------------------------------
// Stock Lookup
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Stock search autocomplete
// ---------------------------------------------------------------------------

let acIndex = -1;
let acResults = [];
let acDebounce = null;

const stockInput = document.getElementById("stock-input");
const acDropdown = document.getElementById("stock-autocomplete");

stockInput.addEventListener("input", () => {
  clearTimeout(acDebounce);
  const q = stockInput.value.trim();
  if (q.length < 2) { hideAC(); return; }
  acDebounce = setTimeout(() => fetchAC(q), 220);
});

stockInput.addEventListener("keydown", e => {
  if (e.key === "ArrowDown") { e.preventDefault(); moveAC(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); moveAC(-1); }
  else if (e.key === "Enter") {
    if (acIndex >= 0 && acResults[acIndex]) {
      selectAC(acResults[acIndex]);
    } else {
      const val = stockInput.value.trim();
      if (val) { hideAC(); lookupStock(val); }
    }
  } else if (e.key === "Escape") hideAC();
});

document.addEventListener("click", e => {
  if (!e.target.closest(".search-wrap")) hideAC();
});

async function fetchAC(q) {
  try {
    const results = await fetchJSON(`/api/search?q=${encodeURIComponent(q)}`);
    acResults = results;
    acIndex = -1;
    if (!results.length) { hideAC(); return; }
    acDropdown.style.display = "block";
    acDropdown.innerHTML = results.map((r, i) => `
      <div class="autocomplete-item" data-i="${i}" onmousedown="selectAC(acResults[${i}])">
        <span class="ac-sym">${r.symbol}</span>
        <span class="ac-name">${r.name}</span>
        <span class="ac-exch">${r.exchange}</span>
      </div>`).join("");
  } catch { hideAC(); }
}

function moveAC(dir) {
  const items = acDropdown.querySelectorAll(".autocomplete-item");
  if (!items.length) return;
  items[acIndex]?.classList.remove("selected");
  acIndex = Math.max(-1, Math.min(acResults.length - 1, acIndex + dir));
  items[acIndex]?.classList.add("selected");
}

function selectAC(result) {
  stockInput.value = result.symbol;
  hideAC();
  lookupStock(result.symbol);
}

function hideAC() {
  acDropdown.style.display = "none";
  acIndex = -1;
}

document.getElementById("stock-search-btn").addEventListener("click", () => {
  const val = stockInput.value.trim();
  if (val) { hideAC(); lookupStock(val); }
});

async function lookupStock(ticker) {
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.remove("active"));
  document.querySelector('[data-view="stock"]').classList.add("active");
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.getElementById("view-stock").classList.add("active");
  document.getElementById("stock-input").value = ticker.toUpperCase();

  currentTicker = ticker.toUpperCase();
  const el = document.getElementById("stock-result");
  el.innerHTML = `<div class="loading">Loading ${ticker.toUpperCase()}...</div>`;

  try {
    const data = await fetchJSON(`/api/stock/${ticker}`);
    if (data.error) { el.innerHTML = `<div class="error-msg">${data.error}</div>`; return; }
    currentFinData = data;
    renderStockResult(data);
    loadChart(ticker, "3mo");
  } catch(err) {
    el.innerHTML = `<div class="error-msg">Failed to load data for ${ticker}: ${err.message}</div>`;
  }
}

function renderStockResult(data) {
  const q = data.quote;
  const el = document.getElementById("stock-result");

  const stats = [
    ["Open", `$${fmt(q.open)}`],
    ["Day High", `$${fmt(q.high)}`],
    ["Day Low", `$${fmt(q.low)}`],
    ["52W High", `$${fmt(q["52w_high"])}`],
    ["52W Low", `$${fmt(q["52w_low"])}`],
    ["Volume", fmtLarge(q.volume)],
    ["Avg Volume", fmtLarge(q.avg_volume)],
    ["Market Cap", fmtLarge(q.market_cap)],
    ["P/E (TTM)", fmt(q.pe_ratio)],
    ["Fwd P/E", fmt(q.forward_pe)],
    ["EPS (TTM)", fmt(q.eps)],
    ["Beta", fmt(q.beta)],
    ["Div Yield", q.dividend_yield ? `${(q.dividend_yield * 100).toFixed(2)}%` : "—"],
  ];

  el.innerHTML = `
    <div class="stock-header">
      <span class="stock-sym">${q.symbol}</span>
      <span class="stock-name">${q.name}</span>
      ${q.sector ? `<span class="stock-sector">${q.sector} · ${q.industry || ""}</span>` : ""}
    </div>
    <div style="display:flex;align-items:baseline;gap:12px;margin-bottom:20px;flex-wrap:wrap;">
      <span class="stock-price">$${fmt(q.price)}</span>
      ${changeSpan(q.change, q.change_pct)}
      <button class="add-wl-btn" onclick="addToWatchlist('${q.symbol}')">+ Watchlist</button>
    </div>

    <div class="stock-grid">
      ${stats.map(([label, val]) => `
        <div class="stat-box">
          <div class="stat-label">${label}</div>
          <div class="stat-val">${val}</div>
        </div>`).join("")}
    </div>

    ${q.description ? `<div class="stock-desc">${q.description}</div>` : ""}

    <div class="chart-wrap">
      <div class="chart-header">
        <span class="chart-title">Price History</span>
        <div style="display:flex;align-items:center;gap:10px;">
          <span id="zoom-badge" class="zoom-badge" style="display:none">Zoomed &mdash; double-click to reset</span>
          <div class="period-btns">
            ${["1mo","3mo","6mo","1y","2y","5y"].map(p =>
              `<button class="period-btn${p==="3mo"?" active":""}" data-period="${p}">${p}</button>`
            ).join("")}
          </div>
        </div>
      </div>
      <div class="chart-canvas-wrap">
        <canvas id="price-chart" height="260"></canvas>
        <div id="chart-tooltip" class="chart-tooltip"></div>
      </div>
      <div class="chart-hint">Scroll to zoom &nbsp;·&nbsp; Double-click to reset</div>
    </div>

    <div class="fin-tabs">
      <button class="fin-tab active" data-fin="income">Income Statement</button>
      <button class="fin-tab" data-fin="balance">Balance Sheet</button>
      <button class="fin-tab" data-fin="cash">Cash Flow</button>
      <button class="fin-tab" data-fin="earnings">Earnings</button>
      <button class="fin-tab" data-fin="research">Research</button>
    </div>
    <div id="fin-table-container"></div>
  `;

  el.querySelectorAll(".period-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      el.querySelectorAll(".period-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      loadChart(currentTicker, btn.dataset.period);
    });
  });

  el.querySelectorAll(".fin-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      el.querySelectorAll(".fin-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      if (tab.dataset.fin === "research") {
        loadResearchTab(q.symbol);
      } else if (tab.dataset.fin === "earnings") {
        loadEarningsTab(q.symbol);
      } else {
        renderFinTable(tab.dataset.fin);
      }
    });
  });

  renderFinTable("income");
}

function renderFinTable(type) {
  const map = { income: "income_statement", balance: "balance_sheet", cash: "cash_flow" };
  const raw = currentFinData[map[type]];
  const container = document.getElementById("fin-table-container");
  if (!raw || !Object.keys(raw).length) {
    container.innerHTML = `<div class="error-msg">No financial data available.</div>`;
    return;
  }
  const dates = Object.keys(raw).sort().reverse();
  const allRows = new Set();
  dates.forEach(d => Object.keys(raw[d]).forEach(r => allRows.add(r)));

  container.innerHTML = `
    <p class="fin-hint">Click any row label to learn what it means.</p>
    <div class="fin-table-wrap">
      <table class="fin-table">
        <thead>
          <tr>
            <th>Item</th>
            ${dates.map(d => `<th>${d.split(" ")[0]}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${[...allRows].map(row => {
            const hasTip = !!FIN_TERMS[row];
            return `
            <tr>
              <td class="fin-row-label${hasTip ? " has-tip" : ""}" ${hasTip ? `onclick="showTermPopover('${row.replace(/'/g,"\\'")}',this)"` : ""}>${row}${hasTip ? `<span class="tip-icon">?</span>` : ""}</td>
              ${dates.map(d => {
                const val = raw[d][row];
                return `<td>${val != null && !isNaN(val) ? fmtLarge(val) : "—"}</td>`;
              }).join("")}
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

// ---------------------------------------------------------------------------
// Financial term popover
// ---------------------------------------------------------------------------

const FIN_TERMS = {
  "Total Revenue": {
    what: "All money earned from the company's core business activities before any costs are deducted.",
    means: "The 'top line' — the starting point of the income statement. It reflects demand for the company's products or services.",
    impact: "Consistently growing revenue signals a healthy, expanding business and typically supports a rising stock price. A miss vs. analyst estimates — even with rising revenue — can cause a sell-off."
  },
  "Cost Of Revenue": {
    what: "The direct costs tied to producing the goods or services sold — materials, labor, manufacturing.",
    means: "Also called Cost of Goods Sold (COGS). Lower cost of revenue relative to revenue means higher gross margins.",
    impact: "Rising cost of revenue that outpaces revenue growth compresses margins and is a bearish signal. Falling costs (e.g., from efficiency or scale) are bullish."
  },
  "Gross Profit": {
    what: "Revenue minus Cost of Revenue.",
    means: "Shows how much money is left over after direct production costs — before operating expenses like R&D, sales, and admin.",
    impact: "Expanding gross margins suggest pricing power or production efficiency and are bullish. Shrinking margins signal rising input costs or competition, often pressuring the stock."
  },
  "Operating Expense": {
    what: "Costs to run the business that aren't directly tied to production — includes R&D, sales, marketing, and general & administrative costs.",
    means: "Lower operating expenses relative to revenue improve profitability. High opex can be acceptable if it's fueling growth (e.g., R&D at a biotech).",
    impact: "Bloated operating expenses that don't translate to growth are bearish. Disciplined cost control is typically rewarded by the market."
  },
  "Operating Income": {
    what: "Gross Profit minus Operating Expenses. Also called EBIT (Earnings Before Interest and Taxes).",
    means: "Measures the profit from core operations, before accounting for financing costs or taxes. It's the clearest view of operational efficiency.",
    impact: "Operating income growth signals a fundamentally improving business. A decline — especially if revenue is growing — flags a cost problem and can be a major negative catalyst."
  },
  "EBITDA": {
    what: "Earnings Before Interest, Taxes, Depreciation, and Amortization.",
    means: "A proxy for cash operating profit. Strips out non-cash charges (D&A) and capital structure effects to compare operating performance across companies.",
    impact: "Widely used in valuation (EV/EBITDA). Rising EBITDA margins are bullish. Missing EBITDA estimates can tank a stock, especially in capital-intensive industries."
  },
  "EBIT": {
    what: "Earnings Before Interest and Taxes — Operating Income.",
    means: "Measures profitability from operations, ignoring how the company is financed or taxed. Useful for comparing companies with different debt levels.",
    impact: "A declining EBIT even with revenue growth signals cost problems. Used in interest coverage ratio calculations — low EBIT relative to interest expense raises solvency concerns."
  },
  "Net Income": {
    what: "The company's total profit after all expenses, interest, and taxes have been deducted from revenue.",
    means: "The 'bottom line.' What's left for shareholders. Drives EPS and is the basis for dividend payments.",
    impact: "Net income beats or misses vs. analyst estimates are one of the biggest short-term stock movers around earnings. Sustained net income growth supports long-term price appreciation."
  },
  "Diluted EPS": {
    what: "Net income divided by the total number of shares, including all potential shares from options, warrants, and convertibles.",
    means: "The most widely used per-share profitability metric. 'Diluted' accounts for share dilution, giving a conservative picture.",
    impact: "EPS vs. analyst consensus is the single most-watched number at earnings. Even a one-cent beat or miss can move a stock significantly. Declining EPS is bearish."
  },
  "Basic EPS": {
    what: "Net income divided by the weighted average of actual shares outstanding — excluding potential dilution.",
    means: "Less conservative than diluted EPS. The gap between basic and diluted EPS reveals how much dilution exists from employee stock options and convertible securities.",
    impact: "A large spread between basic and diluted EPS signals heavy dilution risk, which is bearish for existing shareholders."
  },
  "Research And Development": {
    what: "Spending on creating new products, technologies, or processes.",
    means: "High R&D can be an investment in future growth (good) or a drain on near-term profits (risky). Context matters — cutting R&D to boost short-term profits can be a red flag.",
    impact: "For tech and pharma, strong R&D pipelines are often rewarded. Unexpected R&D cuts can signal slowing innovation and are sometimes bearish."
  },
  "Selling General And Administration": {
    what: "Overhead costs: executive salaries, marketing, sales force, legal, accounting, and office costs.",
    means: "Also called SG&A. Companies want this to grow slower than revenue (operating leverage). High SG&A as a % of revenue can indicate inefficiency.",
    impact: "Runaway SG&A growth relative to revenue is bearish. Companies that demonstrate SG&A leverage as they scale are rewarded with higher multiples."
  },
  "Interest Expense": {
    what: "The cost of borrowing money — interest paid on loans, bonds, and other debt.",
    means: "Higher debt levels mean higher interest expense, which reduces net income. In a rising rate environment, variable-rate debt can significantly increase this.",
    impact: "Rising interest expense eats into net income. Companies with heavy debt and rising rates face earnings pressure, which is bearish. Low interest expense suggests a healthy balance sheet."
  },
  "Tax Provision": {
    what: "The amount of income taxes the company expects to pay on its pre-tax earnings.",
    means: "The effective tax rate can vary significantly. Tax benefits, credits, or charges can cause net income to diverge significantly from operating performance.",
    impact: "A sudden spike in taxes reduces earnings and can catch the market off guard. Tax windfalls (e.g., from losses carried forward) can be a one-time boost that shouldn't be extrapolated."
  },
  "Pretax Income": {
    what: "Earnings before income taxes are applied — net income plus tax expense.",
    means: "Strips out tax effects to compare companies across different tax jurisdictions. Useful for understanding underlying profitability.",
    impact: "Pretax income growth that doesn't translate to net income growth suggests a rising tax burden. Analysts often focus on pretax income to evaluate true operational performance."
  },
  "Total Assets": {
    what: "Everything a company owns: cash, inventory, equipment, real estate, intellectual property, and more.",
    means: "The left side of the balance sheet. Assets are funded by either debt (liabilities) or equity. Asset growth is healthy if it's funded by earnings or smart capital raises.",
    impact: "Asset-heavy companies trade at lower multiples (Price/Book). Rapid asset growth funded by debt can raise leverage concerns. Asset write-downs (impairments) directly reduce book value and are bearish."
  },
  "Total Liabilities Net Minority Interest": {
    what: "All financial obligations the company owes to creditors, suppliers, and others — minus minority interests.",
    means: "Includes short-term debt, accounts payable, long-term bonds, and other obligations. Rising liabilities relative to assets increase financial risk.",
    impact: "High liabilities relative to assets or equity (high leverage) is a risk factor, especially in recessions or rising rate environments. Debt reduction is generally bullish."
  },
  "Stockholders Equity": {
    what: "The net worth of the company — what shareholders actually own. Total Assets minus Total Liabilities.",
    means: "Also called book value. Represents the theoretical liquidation value. Declining equity can signal sustained losses or aggressive share buybacks.",
    impact: "Price-to-Book (P/B) ratio is derived from this. Negative equity is a serious red flag. Growing equity from retained earnings signals long-term wealth creation."
  },
  "Cash And Cash Equivalents": {
    what: "Money the company has on hand or in liquid short-term investments that can be accessed immediately.",
    means: "The most liquid asset. High cash gives a company flexibility to invest, acquire, return capital, or weather downturns without needing to raise debt.",
    impact: "Companies with large cash reserves trade at a premium ('cash is optionality'). A declining cash balance without clear investment rationale can be concerning."
  },
  "Total Debt": {
    what: "All interest-bearing obligations — both short-term (due within a year) and long-term.",
    means: "Debt levels must be evaluated relative to earnings (Debt/EBITDA) and cash flow. Moderate debt is normal; excessive debt creates financial fragility.",
    impact: "Rising debt in a high-rate environment is bearish. Debt reduction (deleveraging) is a bullish catalyst. Debt/EBITDA above 4-5x is typically considered high risk."
  },
  "Long Term Debt": {
    what: "Debt obligations due more than one year from now — bonds, term loans, and notes payable.",
    means: "Long-term debt funds major investments (factories, acquisitions). The key question is whether the return on investment exceeds the cost of borrowing.",
    impact: "Large long-term debt loads constrain future capital allocation. Bond market stress (rising yields or credit downgrades) can amplify the negative effect on the stock."
  },
  "Retained Earnings": {
    what: "Cumulative profits that have been kept in the business rather than paid out as dividends.",
    means: "Represents the total earnings reinvested in the company since its founding. Growing retained earnings signal sustained profitability.",
    impact: "Consistent retained earnings growth is a long-term bullish signal. Negative retained earnings (an accumulated deficit) often signals a company that hasn't reached profitability."
  },
  "Operating Cash Flow": {
    what: "Cash generated by the company's core business operations — not from financing or investing activities.",
    means: "Often considered more reliable than net income because it's harder to manipulate. A company with strong operating cash flow can self-fund growth.",
    impact: "Operating cash flow consistently above net income is a quality signal (conservative accounting). Negative operating cash flow in a mature company is a serious red flag."
  },
  "Capital Expenditure": {
    what: "Money spent on acquiring or upgrading physical assets — property, plants, equipment, and technology.",
    means: "CapEx maintains or grows a company's productive capacity. High CapEx industries (telecom, energy) naturally require more reinvestment than asset-light businesses (software).",
    impact: "High CapEx reduces free cash flow, which limits buybacks and dividends. Cutting CapEx boosts short-term cash but can hurt long-term competitiveness."
  },
  "Free Cash Flow": {
    what: "Operating Cash Flow minus Capital Expenditures — cash left over after maintaining and growing the asset base.",
    means: "The gold standard of profitability for many investors. Free cash flow is what can be returned to shareholders via dividends or buybacks, or used for acquisitions.",
    impact: "Strong, growing free cash flow is one of the most powerful bullish signals. Companies are often valued on FCF yield (FCF / market cap). FCF misses are significant negative catalysts."
  },
  "Stock Based Compensation": {
    what: "The non-cash expense from granting employees stock options or restricted share units (RSUs).",
    means: "A real cost to shareholders even though no cash leaves the company — it dilutes existing shareholders. Heavy SBC relative to revenue or cash flow is a red flag.",
    impact: "Many investors strip out SBC to calculate 'adjusted' earnings — but this understates true economic cost. Companies with very high SBC dilute shareholders over time, which is bearish."
  },
  "Depreciation And Amortization": {
    what: "The accounting allocation of the cost of tangible assets (depreciation) and intangible assets (amortization) over their useful life.",
    means: "A non-cash expense that reduces reported income. Added back in cash flow analysis (EBITDA) because it doesn't represent actual cash outflow.",
    impact: "Large D&A relative to CapEx may indicate aging assets that will need replacement. Companies with low D&A (asset-light businesses) tend to generate more free cash flow per dollar of earnings."
  },
  "Goodwill": {
    what: "The premium paid over book value when acquiring another company, representing brand value, customer relationships, and synergies.",
    means: "Goodwill sits on the balance sheet until an impairment test determines it's worth less. Large goodwill balances signal acquisitive companies.",
    impact: "Goodwill impairment charges (write-downs) are non-cash but signal management overpaid for an acquisition. These can cause significant stock drops and erode book value."
  },
  "Accounts Receivable": {
    what: "Money owed to the company by customers for goods or services already delivered but not yet paid for.",
    means: "Growing receivables faster than revenue can signal aggressive revenue recognition, collection issues, or customer financial stress.",
    impact: "Rising days sales outstanding (DSO) — receivables growing faster than sales — is a yellow flag. It can precede revenue write-downs and is often scrutinized by short sellers."
  },
  "Inventory": {
    what: "The value of goods the company holds that are ready for sale or in production.",
    means: "Inventory buildup relative to sales may signal slowing demand. Inventory write-downs directly reduce gross profit.",
    impact: "Inventory surges relative to revenue (rising days inventory) are bearish — a sign demand is weakening. Inventory liquidations at discounts hurt gross margins."
  },
};

function showTermPopover(term, el) {
  // Remove any existing popover
  document.querySelectorAll(".term-popover").forEach(p => p.remove());

  const info = FIN_TERMS[term];
  if (!info) return;

  const pop = document.createElement("div");
  pop.className = "term-popover";
  pop.innerHTML = `
    <div class="tp-term">${term}</div>
    <div class="tp-section"><span class="tp-label">What it is</span>${info.what}</div>
    <div class="tp-section"><span class="tp-label">What it means</span>${info.means}</div>
    <div class="tp-section"><span class="tp-label">Price impact</span>${info.impact}</div>
    <button class="tp-close" onclick="this.closest('.term-popover').remove()">✕ Close</button>
  `;
  document.body.appendChild(pop);

  // Position near the clicked element
  const rect = el.getBoundingClientRect();
  const popW = 340;
  const left = Math.min(rect.left, window.innerWidth - popW - 16);
  const top  = rect.bottom + window.scrollY + 6;
  pop.style.left = Math.max(8, left) + "px";
  pop.style.top  = top + "px";

  // Close on outside click
  setTimeout(() => {
    document.addEventListener("click", function handler(e) {
      if (!pop.contains(e.target) && e.target !== el) {
        pop.remove();
        document.removeEventListener("click", handler);
      }
    });
  }, 50);
}

// ---------------------------------------------------------------------------
// Earnings tab
// ---------------------------------------------------------------------------

async function loadEarningsTab(ticker) {
  const container = document.getElementById("fin-table-container");
  container.innerHTML = `<div class="loading">Loading earnings data…</div>`;
  try {
    const data = await fetchJSON(`/api/stock/${ticker}/earnings`);
    if (data.error) { container.innerHTML = `<div class="error-msg">${data.error}</div>`; return; }
    renderEarningsTab(data, ticker);
  } catch {
    container.innerHTML = `<div class="error-msg">Failed to load earnings data.</div>`;
  }
}

function renderEarningsTab(d, ticker) {
  const container = document.getElementById("fin-table-container");

  // ── Upcoming earnings card ──────────────────────────────────────────────
  const hasUpcoming = d.next_date != null;
  const daysTo      = d.days_to_earnings;
  let countdownHtml = "";
  if (daysTo != null) {
    if (daysTo > 0) {
      const urgency = daysTo <= 7 ? "earn-urgent" : daysTo <= 21 ? "earn-soon" : "earn-later";
      countdownHtml = `<span class="earn-countdown ${urgency}">In ${daysTo} day${daysTo !== 1 ? "s" : ""}</span>`;
    } else if (daysTo === 0) {
      countdownHtml = `<span class="earn-countdown earn-urgent">Today</span>`;
    } else {
      countdownHtml = `<span class="earn-countdown earn-past">${Math.abs(daysTo)}d ago</span>`;
    }
  }

  // ── Estimate vs whisper card ────────────────────────────────────────────
  const hasEstimate = d.next_eps_estimate != null;
  const whisper     = d.implied_whisper;
  const whisperDiff = (hasEstimate && whisper)
    ? ((whisper - d.next_eps_estimate) / Math.abs(d.next_eps_estimate) * 100).toFixed(1)
    : null;

  // ── Beat rate bar ────────────────────────────────────────────────────────
  const beatRate   = d.beat_rate  != null ? (d.beat_rate * 100).toFixed(0) : null;
  const avgSurp    = d.avg_surprise_pct;
  const beatCount  = d.beat_count ?? 0;
  const totalCount = d.total_count ?? 0;

  // ── History table ────────────────────────────────────────────────────────
  const history = d.history || [];

  container.innerHTML = `
    <div class="earn-wrap">

      <!-- Row 1: upcoming + estimates -->
      <div class="earn-top-grid">

        <!-- Next earnings -->
        <div class="earn-card">
          <div class="earn-card-label">Next Earnings Report</div>
          ${hasUpcoming ? `
            <div class="earn-date-row">
              <span class="earn-date">${fmtDate(d.next_date)}</span>
              ${countdownHtml}
            </div>` : `<div class="earn-no-date">No upcoming date available</div>`}
          ${daysTo != null && daysTo > 0 ? `
            <div class="earn-progress-wrap">
              <div class="earn-progress-bar" style="width:${Math.min(100, Math.max(2, (1 - daysTo/90)*100)).toFixed(0)}%"></div>
            </div>
            <div class="earn-progress-label">~${daysTo}d remaining in ~90d window</div>` : ""}
        </div>

        <!-- EPS estimates -->
        <div class="earn-card">
          <div class="earn-card-label">EPS Estimates — Next Quarter</div>
          ${hasEstimate ? `
            <div class="earn-est-grid">
              <div class="earn-est-box">
                <div class="earn-est-val">$${fmt(d.next_eps_estimate)}</div>
                <div class="earn-est-lbl">Consensus</div>
              </div>
              ${d.next_eps_low != null ? `
              <div class="earn-est-box">
                <div class="earn-est-val loss">$${fmt(d.next_eps_low)}</div>
                <div class="earn-est-lbl">Low Est.</div>
              </div>` : ""}
              ${d.next_eps_high != null ? `
              <div class="earn-est-box">
                <div class="earn-est-val gain">$${fmt(d.next_eps_high)}</div>
                <div class="earn-est-lbl">High Est.</div>
              </div>` : ""}
              ${whisper != null ? `
              <div class="earn-est-box earn-whisper-box">
                <div class="earn-est-val earn-whisper-val">~$${fmt(whisper)}</div>
                <div class="earn-est-lbl">Street Whisper <span class="earn-whisper-delta">${whisperDiff != null ? (whisperDiff > 0 ? "+" : "") + whisperDiff + "%" : ""}</span></div>
              </div>` : ""}
            </div>
            ${d.next_revenue_estimate != null ? `
              <div class="earn-rev-est">Revenue Estimate: <strong>${fmtLarge(d.next_revenue_estimate)}</strong></div>` : ""}
            <div class="earn-whisper-note">
              ⓘ Street Whisper is derived from ${ticker}'s historical EPS beat pattern (avg ${avgSurp != null ? (avgSurp > 0 ? "+" : "") + avgSurp.toFixed(1) + "%" : "N/A"} per quarter). Not an official estimate.
            </div>` : `<div class="earn-no-date">No estimate available yet.</div>`}
        </div>

        <!-- Beat rate -->
        <div class="earn-card">
          <div class="earn-card-label">Historical Beat Rate</div>
          ${beatRate != null ? `
            <div class="earn-beat-big">${beatCount} <span class="earn-beat-of">of</span> ${totalCount}</div>
            <div class="earn-beat-sub">quarters beat EPS estimates</div>
            <div class="earn-beat-bar-wrap">
              <div class="earn-beat-bar" style="width:${beatRate}%"></div>
            </div>
            <div class="earn-beat-pct">${beatRate}% beat rate</div>
            ${avgSurp != null ? `
              <div class="earn-avg-surp ${avgSurp >= 0 ? "gain" : "loss"}">
                Avg EPS Surprise: ${avgSurp >= 0 ? "+" : ""}${avgSurp.toFixed(2)}%
              </div>` : ""}` : `<div class="earn-no-date">Not enough history.</div>`}
        </div>
      </div>

      <!-- History table -->
      <div class="earn-card earn-history-card">
        <div class="earn-card-label">Quarterly Earnings History</div>
        ${history.length ? `
        <div class="earn-table-wrap">
          <table class="earn-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>EPS Estimate</th>
                <th>Actual EPS</th>
                <th>Surprise</th>
                <th>Surprise %</th>
                ${history.some(h => h.actual_revenue != null) ? "<th>Revenue</th>" : ""}
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              ${history.map(h => {
                const beat = h.beat;
                const surp = h.surprise_pct;
                const surpCls = surp != null ? (surp >= 0 ? "gain" : "loss") : "";
                const surpSign = surp != null && surp >= 0 ? "+" : "";
                const diff = (h.actual_eps != null && h.estimated_eps != null)
                  ? (h.actual_eps - h.estimated_eps) : null;
                const diffSign = diff != null && diff >= 0 ? "+" : "";

                // Visual beat indicator dots
                const dot = beat === true
                  ? `<span class="earn-beat-dot beat" title="Beat">✓</span>`
                  : beat === false
                  ? `<span class="earn-beat-dot miss" title="Miss">✗</span>`
                  : `<span class="earn-beat-dot neutral">—</span>`;

                return `<tr class="${beat === true ? "earn-row-beat" : beat === false ? "earn-row-miss" : ""}">
                  <td>${h.period}</td>
                  <td>${h.estimated_eps != null ? "$" + fmt(h.estimated_eps) : "—"}</td>
                  <td class="${beat === true ? "gain" : beat === false ? "loss" : ""}">${h.actual_eps != null ? "$" + fmt(h.actual_eps) : "—"}</td>
                  <td class="${surpCls}">${diff != null ? diffSign + "$" + Math.abs(diff).toFixed(2) : "—"}</td>
                  <td class="${surpCls} earn-surp-pct">${surp != null ? surpSign + surp.toFixed(2) + "%" : "—"}</td>
                  ${history.some(h2 => h2.actual_revenue != null) ? `<td>${h.actual_revenue != null ? fmtLarge(h.actual_revenue) : "—"}</td>` : ""}
                  <td>${dot}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>` : `<div class="earn-no-date">No earnings history available.</div>`}
      </div>

    </div>
  `;
}

// ---------------------------------------------------------------------------
// Research tab
// ---------------------------------------------------------------------------

async function loadResearchTab(ticker) {
  const container = document.getElementById("fin-table-container");
  container.innerHTML = `<div class="loading">Loading research data...</div>`;
  try {
    const data = await fetchJSON(`/api/stock/${ticker}/research`);
    if (data.error) { container.innerHTML = `<div class="error-msg">${data.error}</div>`; return; }
    renderResearchTab(data, ticker);
  } catch(e) {
    container.innerHTML = `<div class="error-msg">Failed to load research data.</div>`;
  }
}

function renderResearchTab(d, ticker) {
  const container = document.getElementById("fin-table-container");
  const pt = d.price_targets || {};
  const recs = d.recommendations || [];
  const ud = d.upgrades_downgrades || [];
  const ee = d.earnings_estimate || [];
  const re = d.revenue_estimate || [];
  const ih = d.institutional_holders || [];
  const it = d.insider_transactions || [];

  // Analyst consensus bar
  const latest = recs[0] || {};
  const strongBuy = latest.strongBuy || 0;
  const buy = latest.buy || 0;
  const hold = latest.hold || 0;
  const sell = latest.sell || 0;
  const strongSell = latest.strongSell || 0;
  const total = strongBuy + buy + hold + sell + strongSell || 1;
  const bullish = strongBuy + buy;
  const current = pt.current || 0;
  const mean = pt.mean || 0;
  const upside = current && mean ? ((mean - current) / current * 100) : null;

  container.innerHTML = `
    <div class="research-wrap">

      <!-- Analyst Consensus -->
      <div class="research-card">
        <div class="rc-title">Analyst Consensus</div>
        <div class="rc-consensus">
          <div class="rc-rating-bar">
            <div class="rcb-seg strong-buy"  style="width:${(strongBuy/total*100).toFixed(1)}%" title="Strong Buy: ${strongBuy}"></div>
            <div class="rcb-seg buy"          style="width:${(buy/total*100).toFixed(1)}%"       title="Buy: ${buy}"></div>
            <div class="rcb-seg hold"         style="width:${(hold/total*100).toFixed(1)}%"      title="Hold: ${hold}"></div>
            <div class="rcb-seg sell"         style="width:${(sell/total*100).toFixed(1)}%"      title="Sell: ${sell}"></div>
            <div class="rcb-seg strong-sell"  style="width:${(strongSell/total*100).toFixed(1)}%" title="Strong Sell: ${strongSell}"></div>
          </div>
          <div class="rc-rating-labels">
            ${strongBuy ? `<span class="strong-buy-txt">${strongBuy} Strong Buy</span>` : ""}
            ${buy       ? `<span class="buy-txt">${buy} Buy</span>` : ""}
            ${hold      ? `<span class="hold-txt">${hold} Hold</span>` : ""}
            ${sell      ? `<span class="sell-txt">${sell} Sell</span>` : ""}
            ${strongSell? `<span class="strong-sell-txt">${strongSell} Strong Sell</span>` : ""}
          </div>
        </div>
        <div class="rc-targets">
          <div class="rc-target-main">
            <div class="rct-val">$${fmt(mean)}</div>
            <div class="rct-label">Mean Target${upside != null ? ` <span class="${upside >= 0 ? "gain" : "loss"}">(${upside >= 0 ? "+" : ""}${upside.toFixed(1)}% from current)</span>` : ""}</div>
          </div>
          <div class="rc-target-row">
            <div class="rct-box"><div class="rct-box-val loss">$${fmt(pt.low)}</div><div class="rct-box-lbl">Low</div></div>
            <div class="rct-box"><div class="rct-box-val">$${fmt(pt.median)}</div><div class="rct-box-lbl">Median</div></div>
            <div class="rct-box"><div class="rct-box-val gain">$${fmt(pt.high)}</div><div class="rct-box-lbl">High</div></div>
            <div class="rct-box"><div class="rct-box-val">${total}</div><div class="rct-box-lbl">Analysts</div></div>
          </div>
        </div>
      </div>

      <!-- Earnings & Revenue Estimates -->
      <div class="research-grid-2">
        <div class="research-card">
          <div class="rc-title">Earnings Estimates (EPS)</div>
          ${ee.length ? `
          <table class="rc-table">
            <thead><tr><th>Period</th><th>Avg</th><th>Low</th><th>High</th><th>Year Ago</th><th>Growth</th></tr></thead>
            <tbody>
              ${ee.map(r => `<tr>
                <td>${r.period}</td>
                <td>$${fmt(r.avg)}</td>
                <td class="loss">$${fmt(r.low)}</td>
                <td class="gain">$${fmt(r.high)}</td>
                <td>${fmt(r.yearAgoEps)}</td>
                <td class="${(r.growth||0)>=0?'gain':'loss'}">${r.growth != null ? ((r.growth*100).toFixed(1)+"%") : "—"}</td>
              </tr>`).join("")}
            </tbody>
          </table>` : `<div class="rc-empty">No data available.</div>`}
        </div>
        <div class="research-card">
          <div class="rc-title">Revenue Estimates</div>
          ${re.length ? `
          <table class="rc-table">
            <thead><tr><th>Period</th><th>Avg</th><th>Low</th><th>High</th><th>Growth</th></tr></thead>
            <tbody>
              ${re.map(r => `<tr>
                <td>${r.period}</td>
                <td>${fmtLarge(r.avg)}</td>
                <td class="loss">${fmtLarge(r.low)}</td>
                <td class="gain">${fmtLarge(r.high)}</td>
                <td class="${(r.growth||0)>=0?'gain':'loss'}">${r.growth != null ? ((r.growth*100).toFixed(1)+"%") : "—"}</td>
              </tr>`).join("")}
            </tbody>
          </table>` : `<div class="rc-empty">No data available.</div>`}
        </div>
      </div>

      <!-- Analyst Actions -->
      <div class="research-card">
        <div class="rc-title">Recent Analyst Actions</div>
        ${ud.length ? `
        <div class="rc-table-wrap">
          <table class="rc-table">
            <thead><tr><th>Date</th><th>Firm</th><th>Action</th><th>From</th><th>To</th><th>Target</th><th>Prior Target</th></tr></thead>
            <tbody>
              ${ud.map(r => {
                const isBull = /buy|outperform|overweight|upgrade/i.test(r.to);
                const isBear = /sell|underperform|underweight|downgrade/i.test(r.to);
                return `<tr>
                  <td>${r.date}</td>
                  <td>${r.firm}</td>
                  <td><span class="ud-action ${r.action}">${r.action}</span></td>
                  <td class="text-dim">${r.from_ || "—"}</td>
                  <td class="${isBull?"gain":isBear?"loss":""}">${r.to || "—"}</td>
                  <td>${r.target ? "$"+fmt(r.target) : "—"}</td>
                  <td class="text-dim">${r.prior_target ? "$"+fmt(r.prior_target) : "—"}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>` : `<div class="rc-empty">No analyst actions found.</div>`}
      </div>

      <!-- Institutional Holders + Insider Activity -->
      <div class="research-grid-2">
        <div class="research-card">
          <div class="rc-title">Top Institutional Holders</div>
          ${ih.length ? `
          <table class="rc-table">
            <thead><tr><th>Holder</th><th>Shares</th><th>% Held</th><th>Value</th></tr></thead>
            <tbody>
              ${ih.map(r => `<tr>
                <td>${r.holder}</td>
                <td>${fmtLarge(r.shares)}</td>
                <td>${r.pct != null ? (r.pct*100).toFixed(2)+"%" : "—"}</td>
                <td>${fmtLarge(r.value)}</td>
              </tr>`).join("")}
            </tbody>
          </table>` : `<div class="rc-empty">No data available.</div>`}
        </div>
        <div class="research-card">
          <div class="rc-title">Recent Insider Activity</div>
          ${it.length ? `
          <table class="rc-table">
            <thead><tr><th>Insider</th><th>Role</th><th>Action</th><th>Shares</th><th>Value</th><th>Date</th></tr></thead>
            <tbody>
              ${it.map(r => {
                const isBuy  = /purchase|bought|award|grant/i.test(r.transaction);
                const isSell = /sale|sold/i.test(r.transaction);
                const tip = r.text ? ` title="${r.text.replace(/"/g,'&quot;')}"` : "";
                return `<tr>
                  <td>${r.insider}</td>
                  <td class="text-dim">${r.position || "—"}</td>
                  <td class="${isBuy?"gain":isSell?"loss":""}"${tip}>${r.transaction}</td>
                  <td>${fmtLarge(r.shares)}</td>
                  <td>${r.value ? "$"+fmtLarge(r.value) : "—"}</td>
                  <td>${r.date}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>` : `<div class="rc-empty">No insider data available.</div>`}
        </div>
      </div>

    </div>
  `;
}

// ---------------------------------------------------------------------------
// Chart — hover crosshair + scroll zoom + double-click reset
// ---------------------------------------------------------------------------

let currentChartData = null;
let currentZoom = null;       // { start, end } indices into currentChartData, null = full
let chartAbort = null;        // AbortController for event listeners

const CHART_PAD = { top: 16, right: 20, bottom: 32, left: 64 };
const CHART_H = 260;

function getVisibleData() {
  if (!currentChartData) return [];
  if (!currentZoom) return currentChartData;
  return currentChartData.slice(currentZoom.start, currentZoom.end + 1);
}

function getChartScales(data, W) {
  const prices = data.map(d => d.close);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const pad = (max - min) * 0.05 || 1;
  const lo = min - pad, hi = max + pad;
  const chartW = W - CHART_PAD.left - CHART_PAD.right;
  const chartH = CHART_H - CHART_PAD.top - CHART_PAD.bottom;
  const n = data.length;
  const xScale = i => CHART_PAD.left + (n < 2 ? chartW / 2 : (i / (n - 1)) * chartW);
  const yScale = v => CHART_PAD.top + (1 - (v - lo) / (hi - lo)) * chartH;
  return { prices, lo, hi, chartW, chartH, xScale, yScale };
}

async function loadChart(ticker, period) {
  currentZoom = null;
  updateZoomBadge();
  try {
    const data = await fetchJSON(`/api/stock/${ticker}/history?period=${period}`);
    if (data.length) {
      currentChartData = data;
      drawChart(getVisibleData());
      setupChartListeners();
    }
  } catch { /* silent */ }
}

function drawChart(data, hoverIdx = -1) {
  const canvas = document.getElementById("price-chart");
  if (!canvas || !data.length) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.offsetWidth;
  canvas.width = W * dpr;
  canvas.height = CHART_H * dpr;
  ctx.scale(dpr, dpr);

  const { prices, lo, hi, chartW, chartH, xScale, yScale } = getChartScales(data, W);
  const pad = CHART_PAD;
  const isUp = prices[prices.length - 1] >= prices[0];
  const lineColor = isUp ? "#3fb950" : "#f85149";

  ctx.clearRect(0, 0, W, CHART_H);

  // Grid + Y-axis labels
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const y = pad.top + (i / 5) * chartH;
    ctx.strokeStyle = "#30363d";
    ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
    const val = hi - (i / 5) * (hi - lo);
    ctx.fillStyle = "#8b949e"; ctx.font = "11px sans-serif"; ctx.textAlign = "right";
    ctx.fillText("$" + val.toFixed(2), pad.left - 6, y + 4);
  }

  // X-axis date labels
  const step = Math.max(1, Math.floor(data.length / 6));
  ctx.fillStyle = "#8b949e"; ctx.font = "11px sans-serif"; ctx.textAlign = "center";
  for (let i = 0; i < data.length; i += step) {
    ctx.fillText(data[i].date.slice(5), xScale(i), CHART_H - 8);
  }

  // Area gradient fill
  const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + chartH);
  grad.addColorStop(0, isUp ? "rgba(63,185,80,0.22)" : "rgba(248,81,73,0.22)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.beginPath();
  ctx.moveTo(xScale(0), yScale(prices[0]));
  for (let i = 1; i < data.length; i++) ctx.lineTo(xScale(i), yScale(prices[i]));
  ctx.lineTo(xScale(data.length - 1), pad.top + chartH);
  ctx.lineTo(xScale(0), pad.top + chartH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Price line
  ctx.beginPath();
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.moveTo(xScale(0), yScale(prices[0]));
  for (let i = 1; i < data.length; i++) ctx.lineTo(xScale(i), yScale(prices[i]));
  ctx.stroke();

  // Crosshair
  if (hoverIdx >= 0 && hoverIdx < data.length) {
    const cx = xScale(hoverIdx);
    const cy = yScale(prices[hoverIdx]);

    // Vertical dashed line
    ctx.beginPath();
    ctx.strokeStyle = "rgba(139,148,158,0.45)";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.moveTo(cx, pad.top);
    ctx.lineTo(cx, pad.top + chartH);
    ctx.stroke();

    // Horizontal dashed line
    ctx.beginPath();
    ctx.strokeStyle = "rgba(139,148,158,0.25)";
    ctx.moveTo(pad.left, cy);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Price pill on Y-axis
    const pillW = pad.left - 4;
    const pillH = 16;
    ctx.fillStyle = lineColor;
    ctx.beginPath();
    ctx.roundRect(2, cy - pillH / 2, pillW, pillH, 3);
    ctx.fill();
    ctx.fillStyle = "#0d1117";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("$" + prices[hoverIdx].toFixed(2), 2 + pillW / 2, cy + 3.5);

    // Dot
    ctx.beginPath();
    ctx.fillStyle = lineColor;
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = "#0d1117";
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function setupChartListeners() {
  if (chartAbort) chartAbort.abort();
  chartAbort = new AbortController();
  const { signal } = chartAbort;

  const canvas = document.getElementById("price-chart");
  const tooltip = document.getElementById("chart-tooltip");
  if (!canvas || !tooltip) return;

  // --- Hover ---
  canvas.addEventListener("mousemove", e => {
    const data = getVisibleData();
    if (!data.length) return;

    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const W = canvas.offsetWidth;
    const { chartW, xScale } = getChartScales(data, W);
    const pad = CHART_PAD;

    if (mouseX < pad.left || mouseX > W - pad.right) {
      tooltip.style.display = "none";
      drawChart(data);
      return;
    }

    const idx = Math.max(0, Math.min(data.length - 1,
      Math.round((mouseX - pad.left) / chartW * (data.length - 1))
    ));
    drawChart(data, idx);

    const d = data[idx];
    const prev = data[idx - 1];
    const chg = prev ? d.close - prev.close : 0;
    const chgPct = prev ? (chg / prev.close) * 100 : 0;
    const sign = chg >= 0 ? "+" : "";
    const cls = chg >= 0 ? "gain" : "loss";

    tooltip.innerHTML = `
      <div class="ct-date">${d.date}</div>
      <div class="ct-price">$${d.close.toFixed(2)}</div>
      <div class="ct-change ${cls}">${sign}${chg.toFixed(2)} (${sign}${chgPct.toFixed(2)}%)</div>
      <div class="ct-divider"></div>
      <div class="ct-row"><span>Open</span><span>$${d.open.toFixed(2)}</span></div>
      <div class="ct-row"><span>High</span><span style="color:var(--gain)">$${d.high.toFixed(2)}</span></div>
      <div class="ct-row"><span>Low</span><span style="color:var(--loss)">$${d.low.toFixed(2)}</span></div>
      <div class="ct-row"><span>Volume</span><span>${fmtLarge(d.volume)}</span></div>
    `;
    tooltip.style.display = "block";

    const tipW = 150;
    const cx = xScale(idx);
    tooltip.style.left = (cx + 14 + tipW > W ? cx - tipW - 14 : cx + 14) + "px";
    tooltip.style.top = "20px";
  }, { signal });

  canvas.addEventListener("mouseleave", () => {
    tooltip.style.display = "none";
    drawChart(getVisibleData());
  }, { signal });

  // --- Scroll zoom ---
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    if (!currentChartData) return;

    const full = currentChartData;
    const zoom = currentZoom || { start: 0, end: full.length - 1 };
    const range = zoom.end - zoom.start;
    const zoomIn = e.deltaY < 0;
    const delta = Math.max(2, Math.round(range * 0.18));

    const rect = canvas.getBoundingClientRect();
    const posRatio = Math.max(0, Math.min(1,
      (e.clientX - rect.left - CHART_PAD.left) / (canvas.offsetWidth - CHART_PAD.left - CHART_PAD.right)
    ));

    let newStart, newEnd;
    if (zoomIn) {
      newStart = zoom.start + Math.round(delta * posRatio);
      newEnd   = zoom.end   - Math.round(delta * (1 - posRatio));
      if (newEnd - newStart < 5) return;
    } else {
      newStart = Math.max(0,              zoom.start - Math.round(delta * posRatio));
      newEnd   = Math.min(full.length - 1, zoom.end  + Math.round(delta * (1 - posRatio)));
    }

    currentZoom = (newStart === 0 && newEnd === full.length - 1) ? null : { start: newStart, end: newEnd };
    updateZoomBadge();
    tooltip.style.display = "none";
    drawChart(getVisibleData());
  }, { signal, passive: false });

  // --- Double-click to reset zoom ---
  canvas.addEventListener("dblclick", () => {
    currentZoom = null;
    updateZoomBadge();
    tooltip.style.display = "none";
    drawChart(getVisibleData());
  }, { signal });
}

function updateZoomBadge() {
  const badge = document.getElementById("zoom-badge");
  if (badge) badge.style.display = currentZoom ? "inline-block" : "none";
}

// ---------------------------------------------------------------------------
// News
// ---------------------------------------------------------------------------

document.getElementById("news-search-btn").addEventListener("click", () => {
  const q = document.getElementById("news-input").value.trim();
  if (q) {
    document.querySelectorAll(".nsg-btn").forEach(t => t.classList.remove("active"));
    loadNews(q);
  }
});
document.getElementById("news-input").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("news-search-btn").click();
});

// Sector grid button handlers
document.querySelectorAll(".nsg-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nsg-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("news-input").value = "";
    loadNews(btn.dataset.query);
  });
});

async function loadNews(query) {
  const el = document.getElementById("news-results");
  el.innerHTML = `<div class="loading">Searching news for "${query}"...</div>`;
  try {
    const data = await fetchJSON(`/api/news?q=${encodeURIComponent(query)}`);
    if (data.error && !data.articles.length) {
      el.innerHTML = `<div class="error-msg">${data.error}</div>`; return;
    }
    if (!data.articles.length) { el.innerHTML = `<div class="loading">No articles found.</div>`; return; }
    el.innerHTML = `<div class="news-list">
      ${data.articles.map(a => `
        <div class="news-item">
          <div class="news-body">
            <div class="news-source-row">
              ${a.domain ? `<img class="source-favicon" src="https://www.google.com/s2/favicons?domain=${a.domain}&sz=16" loading="lazy" />` : ""}
              <span class="source-name">${a.source}</span>
              <span class="news-time">${timeAgo(a.published)}</span>
            </div>
            <a class="news-title" href="${a.url}" target="_blank" rel="noopener">${a.title}</a>
            ${a.description ? `<div class="news-desc">${a.description}</div>` : ""}
          </div>
          ${a.image ? `<img class="news-thumb" src="${a.image}" loading="lazy" onerror="this.style.display='none'" />` : ""}
        </div>`).join("")}
    </div>`;
  } catch {
    el.innerHTML = `<div class="error-msg">Failed to load news.</div>`;
  }
}

// ---------------------------------------------------------------------------
// Watchlist — stored in localStorage (personal to each browser/user)
// ---------------------------------------------------------------------------

const WL_KEY = "bbb_watchlist";   // localStorage key

function wlLoad() {
  try { return JSON.parse(localStorage.getItem(WL_KEY) || "[]"); }
  catch { return []; }
}

function wlSave(tickers) {
  localStorage.setItem(WL_KEY, JSON.stringify(tickers));
}

function wlAdd(ticker) {
  ticker = ticker.toUpperCase().trim();
  if (!ticker) return false;
  const list = wlLoad();
  if (list.includes(ticker)) return false;
  list.push(ticker);
  wlSave(list);
  return true;
}

function wlRemove(ticker) {
  wlSave(wlLoad().filter(t => t !== ticker.toUpperCase()));
}

// Fetch live prices for an array of tickers from the server
async function fetchQuotes(tickers) {
  if (!tickers.length) return [];
  try {
    return await fetchJSON(`/api/quotes?tickers=${tickers.join(",")}`);
  } catch { return tickers.map(t => ({ symbol: t, name: t, price: null, change: null, change_pct: null })); }
}

async function loadWatchlist() {
  const el = document.getElementById("watchlist-table-wrap");
  const tickers = wlLoad();
  if (!tickers.length) {
    el.innerHTML = `<div class="loading">Your watchlist is empty. Add tickers above.</div>`;
    renderSidebarWatchlist([]);
    return;
  }
  el.innerHTML = `<div class="loading">Loading watchlist…</div>`;
  const items = await fetchQuotes(tickers);
  renderWatchlistTable(items);
  renderSidebarWatchlist(items);
}

function renderWatchlistTable(items) {
  const el = document.getElementById("watchlist-table-wrap");
  if (!items.length) {
    el.innerHTML = `<div class="loading">Your watchlist is empty. Add tickers above.</div>`;
    return;
  }
  el.innerHTML = `
    <div class="wl-table-wrap">
      <table class="wl-table">
        <thead><tr>
          <th>Symbol</th><th>Name</th><th>Price</th><th>Change</th><th>% Change</th><th></th>
        </tr></thead>
        <tbody>
          ${items.map(i => {
            const chg = i.change != null ? i.change.toFixed(2) : "—";
            const pct = i.change_pct != null ? i.change_pct.toFixed(2) : null;
            const cls = (i.change || 0) >= 0 ? "gain" : "loss";
            const sign = (i.change || 0) >= 0 ? "+" : "";
            return `<tr>
              <td class="sym" onclick="lookupStock('${i.symbol}')">${i.symbol}</td>
              <td onclick="lookupStock('${i.symbol}')">${i.name || "—"}</td>
              <td>$${fmt(i.price)}</td>
              <td class="${cls}">${i.change != null ? sign + chg : "—"}</td>
              <td class="${cls}">${pct != null ? sign + pct + "%" : "—"}</td>
              <td><button class="wl-del" onclick="removeFromWatchlist('${i.symbol}')">Remove</button></td>
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
}

function renderSidebarWatchlist(items) {
  const el = document.getElementById("sidebar-watchlist-items");
  if (!items.length) {
    el.innerHTML = `<div style="color:var(--text2);font-size:12px;padding:4px 8px;">Empty</div>`;
    return;
  }
  el.innerHTML = items.map(i => {
    const pct = i.change_pct != null ? i.change_pct.toFixed(2) : null;
    const cls = (i.change_pct || 0) >= 0 ? "gain" : "loss";
    const sign = (i.change_pct || 0) >= 0 ? "+" : "";
    return `<div class="sidebar-wl-item" onclick="lookupStock('${i.symbol}')">
      <span class="sym">${i.symbol}</span>
      <span class="pct" style="color:var(--${cls})">${pct != null ? sign + pct + "%" : "—"}</span>
    </div>`;
  }).join("");
}

async function addToWatchlist(ticker) {
  if (!wlAdd(ticker)) return;            // already in list or blank
  await loadWatchlistSilent();           // refresh sidebar prices
}

async function removeFromWatchlist(ticker) {
  wlRemove(ticker);
  loadWatchlist();
}

async function loadWatchlistSilent() {
  const tickers = wlLoad();
  if (!tickers.length) { renderSidebarWatchlist([]); return; }
  const items = await fetchQuotes(tickers);
  renderSidebarWatchlist(items);
}

document.getElementById("sidebar-add-btn").addEventListener("click", () => {
  const val = document.getElementById("sidebar-add-input").value.trim().toUpperCase();
  if (val) { addToWatchlist(val); document.getElementById("sidebar-add-input").value = ""; }
});
document.getElementById("sidebar-add-input").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("sidebar-add-btn").click();
});

document.getElementById("wl-add-btn").addEventListener("click", () => {
  const val = document.getElementById("wl-add-input").value.trim().toUpperCase();
  if (val) { addToWatchlist(val); document.getElementById("wl-add-input").value = ""; loadWatchlist(); }
});
document.getElementById("wl-add-input").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("wl-add-btn").click();
});

// ---------------------------------------------------------------------------
// Market Radar
// ---------------------------------------------------------------------------

async function loadRadar() {
  const loading = document.getElementById("radar-loading");
  const content = document.getElementById("radar-content");
  loading.style.display = "block";
  content.style.display = "none";
  try {
    const data = await fetchJSON("/api/volatility-radar");
    loading.style.display = "none";
    content.style.display = "block";
    renderRadar(data);
  } catch {
    loading.textContent = "Failed to load radar data.";
  }
}

function renderRadar(items) {
  const grid = document.getElementById("radar-grid");
  if (!items.length) { grid.innerHTML = `<div class="loading">No data available.</div>`; return; }

  grid.innerHTML = items.map(item => {
    const pCls  = item.change_pct >= 0 ? "gain" : "loss";
    const sign  = item.change_pct >= 0 ? "+" : "";
    const flagsHtml = (item.flags || []).map(f => {
      let cls = "radar-flag ";
      if (f.type === "earnings") cls += "earn";
      else if (f.type === "beta") cls += "beta";
      else cls += f.color === "gain" ? "mover-gain" : "mover-loss";
      return `<span class="${cls}">${f.label}</span>`;
    }).join("");

    const hasFlags = item.flags && item.flags.length > 0;
    return `
      <div class="radar-card${hasFlags ? " has-flags" : ""}" onclick="lookupStock('${item.symbol}')">
        <div class="radar-top">
          <div>
            <div class="radar-sym">${item.symbol}</div>
            <div class="radar-name">${item.name || ""}</div>
          </div>
          ${item.sector ? sectorBadge(item.sector) : ""}
        </div>
        <div class="radar-price-row">
          <span class="radar-price">$${fmt(item.price)}</span>
          <span class="radar-pct ${pCls}">${sign}${item.change_pct != null ? item.change_pct.toFixed(2) : "—"}%</span>
        </div>
        <div class="radar-stats">
          ${item.beta != null ? `<span class="radar-stat">β ${item.beta}</span>` : ""}
          ${item.market_cap ? `<span class="radar-stat">${fmtLarge(item.market_cap)}</span>` : ""}
          ${item.next_earnings ? `<span class="radar-stat">📅 ${item.next_earnings}</span>` : ""}
        </div>
        ${flagsHtml ? `<div class="radar-flags">${flagsHtml}</div>` : ""}
      </div>`;
  }).join("");
}

// ---------------------------------------------------------------------------
// Learn
// ---------------------------------------------------------------------------

const LEARN_DATA = {
  metrics: {
    label: "Key Metrics",
    items: [
      {
        term: "Price-to-Earnings (P/E) Ratio",
        tagline: "How much you're paying per dollar of earnings",
        definition: "The P/E ratio divides the stock's current price by its earnings per share (EPS). A P/E of 20 means investors are paying $20 for every $1 of annual earnings.",
        why: "It's the most widely used valuation metric. It tells you whether a stock is \"cheap\" or \"expensive\" relative to its earnings power. Growth stocks typically carry higher P/Es because investors expect future earnings to be much larger.",
        watch: "Compare P/E to the company's historical average, its sector peers, and the S&P 500 average (~20x). A very high P/E means the market expects a lot — any disappointment can cause a sharp drop."
      },
      {
        term: "Earnings Per Share (EPS)",
        tagline: "The company's profit divided by shares outstanding",
        definition: "EPS = Net Income ÷ Shares Outstanding. It tells you how much profit is attributed to each share of stock. Diluted EPS includes all potential shares (options, warrants), while Basic EPS uses only actual shares.",
        why: "EPS is the foundation of most valuation models. It drives the P/E ratio and is the single most-watched number during earnings season. Growing EPS is a core sign of a healthy business.",
        watch: "Analyst consensus EPS estimates are published before earnings. A beat (actual > estimate) often sends shares higher; a miss — even if EPS still grew — often causes a sell-off."
      },
      {
        term: "Market Capitalization",
        tagline: "The total market value of a company",
        definition: "Market Cap = Share Price × Shares Outstanding. It represents what the entire company would cost to buy at the current stock price. Categories: Mega-cap (>$200B), Large-cap ($10–200B), Mid-cap ($2–10B), Small-cap ($300M–2B), Micro-cap (<$300M).",
        why: "Market cap determines a company's index eligibility, institutional appetite, and trading liquidity. Smaller caps tend to be more volatile and have more growth potential — but also more risk.",
        watch: "A rising market cap from earnings growth is healthy. One driven only by multiple expansion (investors paying more per dollar of earnings) is more fragile."
      },
      {
        term: "Dividend Yield",
        tagline: "Annual dividend income as a % of the stock price",
        definition: "Dividend Yield = Annual Dividends Per Share ÷ Stock Price. A stock paying $2/year trading at $40 has a 5% yield. Dividends are regular cash payments to shareholders.",
        why: "Dividend yield is crucial for income investors. It also reflects market confidence — rising yields from price drops can signal distress, while rising yields from dividend increases signal strength.",
        watch: "An unusually high yield (>7–8%) can be a trap — it may signal the market expects a dividend cut. Always check payout ratio (dividends ÷ earnings) to see if the dividend is sustainable."
      },
      {
        term: "Beta",
        tagline: "How volatile a stock is relative to the market",
        definition: "Beta measures a stock's sensitivity to market moves. Beta of 1 = moves with the market. Beta of 1.5 = moves 50% more. Beta of 0.5 = moves half as much. Negative beta = moves opposite to the market.",
        why: "Beta is a key risk gauge. High-beta stocks amplify both gains and losses. Low-beta stocks are more defensive — useful during downturns.",
        watch: "High-beta stocks (>1.5) like TSLA, NVDA, or COIN can return 2x on an up day and lose 2x on a down day. During volatile markets or recessions, low-beta names tend to outperform."
      },
      {
        term: "Price-to-Book (P/B) Ratio",
        tagline: "Stock price vs. the company's accounting value",
        definition: "P/B = Stock Price ÷ Book Value Per Share. Book value is what's left for shareholders if a company paid off all debts today (assets minus liabilities). A P/B of 3 means the stock trades at 3x its accounting value.",
        why: "Historically used for banks and asset-heavy businesses. A low P/B (<1) can signal a bargain — or a fundamentally troubled company. A very high P/B is common in asset-light tech firms where intangibles (brand, IP) aren't fully captured.",
        watch: "P/B is most useful for financial stocks and utilities. For tech and software, focus on Price/Sales or EV/EBITDA instead."
      },
      {
        term: "Free Cash Flow (FCF)",
        tagline: "Real cash generated after keeping the business running",
        definition: "FCF = Operating Cash Flow − Capital Expenditures. It's the cash left over after the company has paid for maintaining and growing its assets — cash that can be used for dividends, buybacks, or acquisitions.",
        why: "Unlike earnings, FCF is hard to manipulate. Many pros consider it the gold standard of financial health. Companies are often valued on FCF yield (FCF ÷ Market Cap).",
        watch: "Positive and growing FCF is a strong bullish signal. Negative FCF in a mature company is a red flag. High FCF yield (>5%) can indicate undervaluation."
      },
      {
        term: "Debt-to-Equity (D/E) Ratio",
        tagline: "How much debt a company uses relative to equity",
        definition: "D/E = Total Debt ÷ Shareholders' Equity. A ratio of 1.0 means the company has $1 of debt for every $1 of equity. Above 2–3x is generally considered elevated.",
        why: "Leverage amplifies both profits and losses. In rising rate environments, high-debt companies face pressure from rising interest costs — squeezing margins and sometimes threatening solvency.",
        watch: "Always pair D/E with interest coverage (EBIT ÷ Interest Expense). A company can carry heavy debt if its earnings far exceed interest payments."
      },
    ]
  },
  markets: {
    label: "Reading the Market",
    items: [
      {
        term: "Bull vs. Bear Market",
        tagline: "The two fundamental market states",
        definition: "A bull market is a sustained rise of 20%+ from a recent low, typically driven by economic growth and optimism. A bear market is a 20%+ decline from a recent high, driven by recession fears, rate hikes, or systemic shocks.",
        why: "Understanding the broader trend is crucial for positioning. Bull markets reward aggression; bear markets reward defense. Most bull markets last longer than bear markets, but bears can be swift and brutal.",
        watch: "Bear markets typically bottom when fear is at its peak and nobody wants to buy. The best long-term buying opportunities often occur during bear markets."
      },
      {
        term: "52-Week High / Low",
        tagline: "The price ceiling and floor over the past year",
        definition: "The 52-week high and low define the trading range for the past year. Many traders watch these levels as psychological price boundaries.",
        why: "Breaking above a 52-week high is often a bullish signal — it means demand is outstripping all prior supply in the past year. Bouncing off a 52-week low can signal support.",
        watch: "When a stock breaks out to a new 52-week high on heavy volume, it can signal the start of a strong uptrend. False breakouts (breaking and quickly reversing) are common — wait for confirmation."
      },
      {
        term: "Moving Averages (MA)",
        tagline: "Smoothed price trend lines over time",
        definition: "A moving average calculates the average closing price over a set period (e.g., 50-day or 200-day MA). Simple (SMA) takes equal weights; Exponential (EMA) weights recent prices more.",
        why: "Moving averages identify trend direction and act as dynamic support/resistance. The 200-day MA is the most-watched long-term trend indicator among institutional traders.",
        watch: "When the 50-day MA crosses above the 200-day MA, it's called a 'Golden Cross' — historically bullish. The opposite (50-day below 200-day) is a 'Death Cross' — historically bearish."
      },
      {
        term: "Support & Resistance",
        tagline: "Price levels where buying or selling tends to intensify",
        definition: "Support is a price level where a stock tends to find buyers (a floor). Resistance is a level where sellers tend to overwhelm buyers (a ceiling). These are based on historical price action.",
        why: "These levels act as psychological anchors for traders. A stock that has bounced off $50 three times has strong support there. If it finally breaks below, that $50 level often becomes resistance.",
        watch: "Volume is key: high-volume breaks through resistance are more likely to sustain. Low-volume breakouts often fail and reverse."
      },
      {
        term: "Volume Analysis",
        tagline: "How many shares traded — confirming price moves",
        definition: "Volume is the number of shares traded in a session. High volume on a price move gives it credibility. Low volume means fewer participants are behind the move.",
        why: "Volume confirms or questions price action. A stock surging 5% on 10x average volume is a very different signal from the same move on below-average volume.",
        watch: "Rising price + rising volume = strong uptrend. Rising price + falling volume = potential reversal ahead. Big volume spikes on down days can signal panic selling — a potential buying opportunity."
      },
      {
        term: "RSI (Relative Strength Index)",
        tagline: "A momentum gauge that flags overbought/oversold conditions",
        definition: "RSI is a 0–100 momentum oscillator. Traditionally, readings above 70 signal 'overbought' (may be due for a pullback) and below 30 signal 'oversold' (may be due for a bounce).",
        why: "RSI helps identify potential turning points. It's most powerful in ranging markets. In strong trends, a stock can stay overbought or oversold for extended periods.",
        watch: "RSI divergence is a powerful signal: stock makes a new high but RSI makes a lower high — this bearish divergence often precedes a pullback. The reverse (bullish divergence) can signal a bottom."
      },
      {
        term: "The VIX (Fear Index)",
        tagline: "The market's expectation of near-term volatility",
        definition: "The VIX measures expected 30-day volatility in the S&P 500 using options pricing. A high VIX means the market expects large swings; a low VIX means calm is expected.",
        why: "The VIX is often called the 'fear gauge.' When the VIX spikes above 30–40, fear is extreme — historically a contrarian buying signal. When VIX is very low (<12), complacency may be building.",
        watch: "VIX spikes above 40 have historically coincided with major market bottoms (COVID crash: 82, Financial Crisis: 89). Extreme fear often marks the best long-term entry points."
      },
      {
        term: "Market Breadth",
        tagline: "How many stocks are participating in a move",
        definition: "Market breadth measures how broad a market move is — e.g., the advance/decline ratio (how many stocks rose vs. fell). Strong breadth means most stocks are moving together.",
        why: "A market index hitting all-time highs on weak breadth (only a few large stocks driving it) is a warning sign. Real bull markets tend to have strong, broad participation.",
        watch: "When a market rallies but the number of stocks making new 52-week highs is shrinking, it signals distribution — insiders and institutions may be selling into strength."
      },
    ]
  },
  fundamentals: {
    label: "Investing Fundamentals",
    items: [
      {
        term: "Value vs. Growth Investing",
        tagline: "Two core philosophies for picking stocks",
        definition: "Value investing (popularized by Warren Buffett) seeks stocks trading below their intrinsic value — cheap P/E, low P/B, strong dividends. Growth investing focuses on companies growing earnings/revenue rapidly, often at high valuations.",
        why: "Value stocks tend to outperform during inflationary or rising-rate environments. Growth stocks tend to dominate in low-rate, expanding economies. Most successful portfolios blend both.",
        watch: "Interest rates matter. Rising rates hurt growth stocks more (future earnings are discounted more heavily). Falling rates tend to benefit high-multiple growth names."
      },
      {
        term: "Fundamental vs. Technical Analysis",
        tagline: "Two ways to evaluate a stock",
        definition: "Fundamental analysis looks at a company's financials, management, and competitive position to estimate intrinsic value. Technical analysis uses price charts, volume, and patterns to forecast future price movement.",
        why: "Fundamentals tell you WHAT to buy; technicals tell you WHEN to buy it. Most professional investors use a combination — identifying strong companies (fundamental) and using charts to time entry (technical).",
        watch: "Fundamentally strong companies can stay undervalued for years. Technical setups can fail when fundamentals deteriorate. Neither works perfectly alone."
      },
      {
        term: "Dollar-Cost Averaging (DCA)",
        tagline: "Investing a fixed amount regularly regardless of price",
        definition: "DCA means investing the same dollar amount at regular intervals (e.g., $500/month into an index fund). You automatically buy more shares when prices are low and fewer when prices are high.",
        why: "DCA removes the emotional pressure of trying to time the market. It's proven to reduce the average cost basis over time and is one of the most effective long-term wealth-building strategies for individual investors.",
        watch: "The key is consistency — continuing to invest during downturns is where DCA pays off most. Stopping when the market drops defeats the purpose."
      },
      {
        term: "Diversification",
        tagline: "Don't put all your eggs in one basket",
        definition: "Diversification means spreading investments across different assets (stocks, bonds, real estate), sectors (tech, healthcare, energy), and geographies to reduce the impact of any single loss.",
        why: "No diversification strategy can eliminate all risk, but it can dramatically reduce 'unsystematic risk' — the risk specific to one company or sector. A single stock can go to zero; a diversified portfolio rarely does.",
        watch: "Diversification has a correlation problem during crises — assets that normally don't move together often correlate (drop together) in a panic. True diversification includes uncorrelated assets like bonds, gold, or cash."
      },
      {
        term: "What Is an ETF?",
        tagline: "A basket of stocks that trades like a single share",
        definition: "An ETF (Exchange-Traded Fund) holds a collection of assets — stocks, bonds, commodities — and trades on an exchange like a stock. Popular examples: SPY (S&P 500), QQQ (Nasdaq 100), XLK (Technology sector).",
        why: "ETFs offer instant diversification, low fees, and easy trading. They're a cornerstone of most long-term investment strategies. Sector ETFs let you bet on themes without picking individual stocks.",
        watch: "Expense ratios matter — a 1% annual fee on a 7% return is a major drag over time. Most broad index ETFs charge 0.03–0.20% annually. Actively managed ETFs charge more."
      },
      {
        term: "Short Selling",
        tagline: "Profiting when a stock goes down",
        definition: "Short selling means borrowing shares, selling them at the current price, and hoping to buy them back cheaper later. The profit is the difference. If the stock rises, the loss is theoretically unlimited.",
        why: "Short sellers perform a valuable market function — they identify overvalued or fraudulent companies and help correct pricing. But it's highly risky: a stock can only fall to zero, but can rise infinitely.",
        watch: "High short interest (% of float sold short) can signal bearish consensus — but it also sets up 'short squeezes': if the stock rises, shorts panic-buy to cover, amplifying the rally. (see: GameStop 2021)"
      },
      {
        term: "Earnings Season",
        tagline: "The four times a year every public company reports results",
        definition: "US public companies report quarterly earnings (Q1: April, Q2: July, Q3: October, Q4: January). During these windows, companies announce revenue, EPS, and often provide forward guidance.",
        why: "Earnings season is the biggest source of stock-specific volatility. A single earnings report can move a stock 10–30%+ in a day. Analyst estimates set the expectations bar.",
        watch: "The 'whisper number' — the unspoken higher expectation beyond the official consensus — often matters more than the consensus. Stocks can beat on EPS but fall if guidance disappoints."
      },
      {
        term: "IPO (Initial Public Offering)",
        tagline: "A private company going public for the first time",
        definition: "An IPO is when a private company sells shares to the public for the first time on a stock exchange. Investment banks set the initial price range; institutional investors get first access before retail.",
        why: "IPOs can offer early access to potentially high-growth companies. But most IPOs underperform the market in their first year as early investors and employees sell their locked-up shares.",
        watch: "The 'lock-up expiration' — usually 90–180 days after IPO — is when insiders can finally sell. This often causes a price drop. Waiting until post-lock-up can be a smarter entry point."
      },
    ]
  },
  strategy: {
    label: "Risk & Strategy",
    items: [
      {
        term: "Risk Tolerance",
        tagline: "How much loss you can stomach — emotionally and financially",
        definition: "Risk tolerance is your ability and willingness to endure portfolio declines. It's determined by your time horizon (longer = more risk capacity), financial situation, and emotional response to losses.",
        why: "The biggest mistake most investors make is taking on more risk than they can handle — then panic-selling at the bottom. Your portfolio should let you sleep at night even if it drops 30%.",
        watch: "The 2% rule: many traders risk no more than 2% of total portfolio on a single trade. This means even 10 consecutive losses only cost 20% of the portfolio."
      },
      {
        term: "Position Sizing",
        tagline: "How much of your portfolio to allocate to one holding",
        definition: "Position sizing determines what % of your portfolio you invest in a single stock or trade. Conservative investors rarely exceed 5% in one stock; concentrated investors may go 10–20%+.",
        why: "Position sizing is arguably more important than stock picking. A 50% loss on a 2% position only hurts 1% of your portfolio. The same loss on a 20% position is devastating.",
        watch: "Conviction should drive sizing, but cap single-position risk. Even Berkshire Hathaway's top holding (Apple) represents ~45% of its portfolio — but Buffett has 60 years of analytical experience."
      },
      {
        term: "Stop-Loss Orders",
        tagline: "An automatic exit to limit downside on a position",
        definition: "A stop-loss is an order to sell a stock if it falls to a specified price. A trailing stop-loss moves up with the stock, locking in gains. They automate discipline and prevent emotional decision-making.",
        why: "The hardest thing in investing is admitting you're wrong. Stop-losses force the discipline. Most professional traders use them — the key is placing them at technically meaningful levels, not arbitrary round numbers.",
        watch: "Place stops below key support levels, not just a fixed percentage. A stop at $49.50 on a $50 stock is likely to get hit by normal noise. A stop below a key support at $46 is more strategic."
      },
      {
        term: "Sector Rotation",
        tagline: "How money flows between sectors across economic cycles",
        definition: "Different sectors outperform at different points in the economic cycle. Early cycle: Financials, Consumer Discretionary, Industrials lead. Late cycle: Energy, Materials, Healthcare defensively win. Recession: Utilities, Healthcare, Consumer Staples.",
        why: "Understanding the economic cycle can significantly improve returns. Rotating into the right sectors at the right time is how many institutional managers generate alpha.",
        watch: "The yield curve (2-year vs 10-year Treasury spread) is a key signal. An inverted yield curve (short rates > long rates) has historically preceded every US recession."
      },
      {
        term: "Buy the Rumor, Sell the News",
        tagline: "Stocks often peak on confirmation of good news",
        definition: "Markets are forward-looking. When speculation about a positive event (earnings beat, FDA approval, contract win) builds, prices often rise before the news. Once confirmed, the stock sometimes drops as traders 'sell into strength.'",
        why: "This pattern repeats constantly — especially around earnings, product launches, and regulatory decisions. Understanding it helps you avoid buying at the peak of anticipation.",
        watch: "If a stock has run up 30% into an earnings release and the results are good-but-not-great, a 'sell the news' reaction is very common. Consider taking partial profits before high-anticipation events."
      },
      {
        term: "Long-Term vs. Short-Term Investing",
        tagline: "Time horizon changes risk, taxes, and strategy",
        definition: "Long-term investing (holding >1 year) benefits from lower capital gains tax rates and allows compounding to work. Short-term trading (days to months) requires more active management and incurs higher taxes.",
        why: "Historically, the S&P 500 has returned ~10% annually over long periods. But on any given day, month, or year, outcomes are much less predictable. Time in the market typically beats timing the market.",
        watch: "In the US, long-term capital gains (held >1 year) are taxed at 0%, 15%, or 20%. Short-term gains are taxed as ordinary income (up to 37%). Tax efficiency alone makes a strong case for patience."
      },
      {
        term: "Inflation's Effect on Stocks",
        tagline: "How rising prices ripple through equity markets",
        definition: "Inflation erodes purchasing power and typically leads to higher interest rates (Fed raises rates to cool inflation). Higher rates increase borrowing costs for companies, reduce consumer spending, and make bonds more attractive vs. stocks.",
        why: "High inflation environments tend to hurt growth and technology stocks most (they derive more value from distant future earnings, which are discounted more heavily at higher rates). Real assets, energy, and commodities often outperform.",
        watch: "Watch the Fed Funds Rate and CPI (Consumer Price Index) closely. When CPI consistently exceeds the Fed's 2% target, expect tighter monetary policy — which historically pressures equity valuations."
      },
      {
        term: "Compounding",
        tagline: "Earning returns on your returns — the most powerful force in investing",
        definition: "Compounding means your investment gains generate their own gains over time. $10,000 at 10% annual return grows to $17,000 in 5 years, $45,000 in 15 years, and $174,000 in 30 years.",
        why: "Einstein reportedly called compound interest the 'eighth wonder of the world.' Starting early dramatically outweighs investing larger amounts later. Time is the single most powerful variable.",
        watch: "Fees compound too — in the wrong direction. A 1% annual fee on a 30-year investment reduces your ending balance by ~26% vs. a 0% fee. This is why low-cost index funds tend to outperform actively managed funds over time."
      },
    ]
  }
};

let activeLearnTab = "metrics";

function renderLearnSection() {
  const learnTabs = document.querySelectorAll(".learn-tab");
  const container = document.getElementById("learn-content");

  learnTabs.forEach(tab => {
    tab.onclick = () => {
      learnTabs.forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      activeLearnTab = tab.dataset.learn;
      renderLearnCards(container);
    };
  });

  renderLearnCards(container);
}

function renderLearnCards(container) {
  const category = LEARN_DATA[activeLearnTab];
  if (!category) { container.innerHTML = ""; return; }

  container.innerHTML = `
    <div class="learn-grid">
      ${category.items.map((item, idx) => `
        <div class="learn-card" id="lc-${activeLearnTab}-${idx}">
          <div class="learn-card-header" onclick="toggleLearnCard('lc-${activeLearnTab}-${idx}')">
            <div>
              <div class="learn-card-title">${item.term}</div>
              <div class="learn-card-tagline">${item.tagline}</div>
            </div>
            <div class="learn-card-chevron">›</div>
          </div>
          <div class="learn-card-body">
            <div class="learn-section-label">What it is</div>
            <div class="learn-card-text">${item.definition}</div>
            <div class="learn-section-label">Why it matters</div>
            <div class="learn-card-text">${item.why}</div>
            <div class="learn-section-label">What to watch for</div>
            <div class="learn-card-text">${item.watch}</div>
          </div>
        </div>`).join("")}
    </div>`;
}

function toggleLearnCard(id) {
  const card = document.getElementById(id);
  if (!card) return;
  const isOpen = card.classList.contains("open");
  card.classList.toggle("open", !isOpen);
}

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function fetchJSON(url, opts = {}) {
  const res = await fetch(url, opts);
  return res.json();
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

loadDashboard();
loadWatchlistSilent();
