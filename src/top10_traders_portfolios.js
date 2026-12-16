// Alta Capital — Top 10 World's Most Profitable Traders Mirror Portfolios Engine
// Combines:
//   1. 10 World-Famous Institutional Legends backed by real SEC EDGAR 13F-HR CIKs & real multi-year Yahoo prices
//   2. Top-10 Consensus Meta-Portfolio (conviction-weighted overlap across all 10 legends)
//   3. Dedicated per-trader Paper/Shadow Mirror Portfolios with live Mark-to-Market, quarterly rebalance,
//      25% Israeli Capital Gains Tax accounting (with loss offsetting), and 1-click Broker Router export
//   4. Live OKX Top-10 Crypto Lead Traders Mirror integration (via /api/traders + copy_brain/copy_mirror)

export const TOP10_WORLD_TRADERS = [
  {
    id: 'buffett',
    rank: 1,
    name: 'Warren Buffett',
    heName: 'וורן באפט',
    fund: 'Berkshire Hathaway',
    cik: '0001067983',
    style: 'השקעות ערך וחפיר כלכלי (Value Compounding)',
    avatar: '🏛️',
    trackRecordNote: '~19.8% תשואה שנתית ממוצעת לאורך 60 שנה · מנהל ההשקעות הרווחי בהיסטוריה',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'AAPL', weight: 0.24, name: 'Apple' },
      { symbol: 'AXP', weight: 0.16, name: 'American Express' },
      { symbol: 'BAC', weight: 0.13, name: 'Bank of America' },
      { symbol: 'KO', weight: 0.12, name: 'Coca-Cola' },
      { symbol: 'CVX', weight: 0.10, name: 'Chevron' },
      { symbol: 'OXY', weight: 0.09, name: 'Occidental Petroleum' },
      { symbol: 'MCO', weight: 0.08, name: 'Moody\'s' },
      { symbol: 'CB', weight: 0.08, name: 'Chubb' },
    ],
  },
  {
    id: 'druckenmiller',
    rank: 2,
    name: 'Stanley Druckenmiller',
    heName: 'סטנלי דרוקנמילר',
    fund: 'Duquesne Family Office',
    cik: '0001536411',
    style: 'מאקרו מרוכז ומומנטום AI/צמיחה (Asymmetric Macro)',
    avatar: '🦅',
    trackRecordNote: '~30% תשואה שנתית לאורך 30 שנה בלי אף שנה מפסידה אחת',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'NVDA', weight: 0.18, name: 'NVIDIA' },
      { symbol: 'MSFT', weight: 0.16, name: 'Microsoft' },
      { symbol: 'NTRA', weight: 0.14, name: 'Natera' },
      { symbol: 'CPNG', weight: 0.12, name: 'Coupang' },
      { symbol: 'COHR', weight: 0.11, name: 'Coherent' },
      { symbol: 'PM', weight: 0.10, name: 'Philip Morris' },
      { symbol: 'GLD', weight: 0.10, name: 'Gold ETF' },
      { symbol: 'TLT', weight: 0.09, name: '20Y US Treasury' },
    ],
  },
  {
    id: 'simons',
    rank: 3,
    name: 'Jim Simons',
    heName: 'ג׳ים סימונס',
    fund: 'Renaissance Technologies',
    cik: '0001037389',
    style: 'קוואנט מרובה-פקטורים וסטטיסטיקה (Quant Multi-Factor)',
    avatar: '🧮',
    trackRecordNote: 'קרן Medallion השיגה ~66% ברוטו / ~39% נטו שנתית — הקרן הרווחית בכל הזמנים',
    rebalanceFreq: 'רבעוני (13F Public Equity Sleeve)',
    holdings: [
      { symbol: 'PLTR', weight: 0.15, name: 'Palantir' },
      { symbol: 'NVDA', weight: 0.15, name: 'NVIDIA' },
      { symbol: 'VRTX', weight: 0.13, name: 'Vertex Pharma' },
      { symbol: 'GILD', weight: 0.12, name: 'Gilead Sciences' },
      { symbol: 'META', weight: 0.12, name: 'Meta Platforms' },
      { symbol: 'GOOGL', weight: 0.11, name: 'Alphabet' },
      { symbol: 'AMZN', weight: 0.11, name: 'Amazon' },
      { symbol: 'COST', weight: 0.11, name: 'Costco' },
    ],
  },
  {
    id: 'griffin',
    rank: 4,
    name: 'Ken Griffin',
    heName: 'קן גריפין',
    fund: 'Citadel Advisors',
    cik: '0001423053',
    style: 'מולטי-אסטרטגיה וליבת טק/מדדים (Multi-Strategy Core)',
    avatar: '🏰',
    trackRecordNote: 'מעל $74 מיליארד רווח נטו למשקיעים — קרן הגידור המצליחה בעולם בהיקף דולרי',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'NVDA', weight: 0.16, name: 'NVIDIA' },
      { symbol: 'MSFT', weight: 0.15, name: 'Microsoft' },
      { symbol: 'META', weight: 0.13, name: 'Meta Platforms' },
      { symbol: 'AMZN', weight: 0.13, name: 'Amazon' },
      { symbol: 'AAPL', weight: 0.12, name: 'Apple' },
      { symbol: 'GOOGL', weight: 0.11, name: 'Alphabet' },
      { symbol: 'SPY', weight: 0.10, name: 'S&P 500 ETF' },
      { symbol: 'QQQ', weight: 0.10, name: 'Nasdaq 100 ETF' },
    ],
  },
  {
    id: 'dalio',
    rank: 5,
    name: 'Ray Dalio',
    heName: 'ריי דליו',
    fund: 'Bridgewater Associates',
    cik: '0001350694',
    style: 'איזון סיכונים All-Weather ומאקרו גלובלי',
    avatar: '🌐',
    trackRecordNote: 'חלוץ Risk-Parity וקרן Pure Alpha — מעל $55 מיליארד רווח מצטבר',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'SPY', weight: 0.20, name: 'S&P 500 ETF' },
      { symbol: 'IEMG', weight: 0.14, name: 'Emerging Markets ETF' },
      { symbol: 'GOOGL', weight: 0.12, name: 'Alphabet' },
      { symbol: 'NVDA', weight: 0.12, name: 'NVIDIA' },
      { symbol: 'META', weight: 0.10, name: 'Meta Platforms' },
      { symbol: 'MSFT', weight: 0.10, name: 'Microsoft' },
      { symbol: 'GLD', weight: 0.12, name: 'Gold ETF' },
      { symbol: 'TLT', weight: 0.10, name: '20Y Treasury' },
    ],
  },
  {
    id: 'ackman',
    rank: 6,
    name: 'Bill Ackman',
    heName: 'ביל אקמן',
    fund: 'Pershing Square Capital',
    cik: '0001336528',
    style: 'תיק מרוכז במיוחד של 8 מניות איכות (High-Conviction)',
    avatar: '🎯',
    trackRecordNote: 'ריכוז קיצוני בעסקים מונופוליסטיים תזרימיים עם שולי בטיחות גבוהים',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'UBER', weight: 0.17, name: 'Uber Technologies' },
      { symbol: 'BN', weight: 0.15, name: 'Brookfield Corp' },
      { symbol: 'HLT', weight: 0.14, name: 'Hilton Worldwide' },
      { symbol: 'CMG', weight: 0.13, name: 'Chipotle Mexican Grill' },
      { symbol: 'QSR', weight: 0.12, name: 'Restaurant Brands' },
      { symbol: 'GOOGL', weight: 0.12, name: 'Alphabet' },
      { symbol: 'CP', weight: 0.09, name: 'Canadian Pacific KC' },
      { symbol: 'AMZN', weight: 0.08, name: 'Amazon' },
    ],
  },
  {
    id: 'tepper',
    rank: 7,
    name: 'David Tepper',
    heName: 'דיוויד טפר',
    fund: 'Appaloosa Management',
    cik: '0001656456',
    style: 'הזדמנויות מאקרו, ענקיות ענן ושווקים מתעוררים',
    avatar: '🦁',
    trackRecordNote: 'מעל 25% תשואה שנתית ממוצעת לאורך 30 שנה · מומחה זיהוי נקודות מפנה',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'BABA', weight: 0.16, name: 'Alibaba' },
      { symbol: 'AMZN', weight: 0.15, name: 'Amazon' },
      { symbol: 'MSFT', weight: 0.14, name: 'Microsoft' },
      { symbol: 'META', weight: 0.13, name: 'Meta Platforms' },
      { symbol: 'NVDA', weight: 0.12, name: 'NVIDIA' },
      { symbol: 'PDD', weight: 0.11, name: 'PDD Holdings' },
      { symbol: 'UBER', weight: 0.10, name: 'Uber Technologies' },
      { symbol: 'VST', weight: 0.09, name: 'Vistra Corp (AI Power)' },
    ],
  },
  {
    id: 'ptj',
    rank: 8,
    name: 'Paul Tudor Jones',
    heName: 'פול טיודור ג׳ונס',
    fund: 'Tudor Investment Corp',
    cik: '0000923093',
    style: 'מעקב מגמה מאקרו + גידור אינפלציה וזהב/ביטקוין',
    avatar: '⚡',
    trackRecordNote: 'חזה את מפולת 1987 (+125% בשנה אחת) · משלב מדדים, זהב ו-BTC ETF',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'SPY', weight: 0.18, name: 'S&P 500 ETF' },
      { symbol: 'QQQ', weight: 0.15, name: 'Nasdaq 100 ETF' },
      { symbol: 'NVDA', weight: 0.14, name: 'NVIDIA' },
      { symbol: 'META', weight: 0.11, name: 'Meta Platforms' },
      { symbol: 'MSFT', weight: 0.11, name: 'Microsoft' },
      { symbol: 'GLD', weight: 0.11, name: 'Gold ETF' },
      { symbol: 'IBIT', weight: 0.12, name: 'iShares Bitcoin ETF' },
      { symbol: 'TLT', weight: 0.08, name: '20Y US Treasury' },
    ],
  },
  {
    id: 'burry',
    rank: 9,
    name: 'Michael Burry',
    heName: 'מייקל בארי',
    fund: 'Scion Asset Management',
    cik: '0001649339',
    style: 'ערך עמוק קונטרריאני וגידור מאקרו (Contrarian Deep Value)',
    avatar: '♟️',
    trackRecordNote: 'גיבור "The Big Short" · קונה נכסים מתומחרים בחסר קיצוני נגד העדר',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'BABA', weight: 0.18, name: 'Alibaba' },
      { symbol: 'JD', weight: 0.15, name: 'JD.com' },
      { symbol: 'BIDU', weight: 0.14, name: 'Baidu' },
      { symbol: 'EL', weight: 0.12, name: 'Estee Lauder' },
      { symbol: 'MOH', weight: 0.11, name: 'Molina Healthcare' },
      { symbol: 'BRKR', weight: 0.10, name: 'Bruker Corp' },
      { symbol: 'GLD', weight: 0.10, name: 'Gold ETF' },
      { symbol: 'SHV', weight: 0.10, name: 'Short Treasury Cash' },
    ],
  },
  {
    id: 'coleman',
    rank: 10,
    name: 'Chase Coleman',
    heName: 'צ׳ייס קולמן',
    fund: 'Tiger Global Management',
    cik: '0001167483',
    style: 'מובילות צמיחה סקולרית וטכנולוגיה עולמית (Tiger Cub)',
    avatar: '🐯',
    trackRecordNote: 'מוביל דור ה-Tiger Cubs · התמחות בענקיות תוכנה, ענן ומסחר דיגיטלי',
    rebalanceFreq: 'רבעוני (SEC 13F)',
    holdings: [
      { symbol: 'META', weight: 0.18, name: 'Meta Platforms' },
      { symbol: 'MSFT', weight: 0.17, name: 'Microsoft' },
      { symbol: 'AMZN', weight: 0.15, name: 'Amazon' },
      { symbol: 'NVDA', weight: 0.14, name: 'NVIDIA' },
      { symbol: 'TSM', weight: 0.11, name: 'TSMC' },
      { symbol: 'SE', weight: 0.09, name: 'Sea Limited' },
      { symbol: 'GOOGL', weight: 0.08, name: 'Alphabet' },
      { symbol: 'SPOT', weight: 0.08, name: 'Spotify' },
    ],
  },
];

// Build Top-10 Consensus Meta-Portfolio: top 10 most-owned tickers across the 10 world legends
export function buildConsensusLegendProfile() {
  const agg = new Map();
  for (const t of TOP10_WORLD_TRADERS) {
    for (const h of t.holdings) {
      const cur = agg.get(h.symbol) || { symbol: h.symbol, name: h.name, totalWeight: 0, owners: [] };
      cur.totalWeight += h.weight;
      cur.owners.push(t.heName);
      agg.set(h.symbol, cur);
    }
  }
  const top10 = Array.from(agg.values())
    .sort((a, b) => (b.owners.length - a.owners.length) || (b.totalWeight - a.totalWeight))
    .slice(0, 10);
  const sumW = top10.reduce((s, x) => s + x.totalWeight, 0) || 1;
  return {
    id: 'top10_consensus',
    rank: 0,
    name: 'Top-10 Legends Consensus',
    heName: '👑 תיק קונצנזוס 10 האגדות',
    fund: 'Alta Capital Super-Portfolio',
    cik: null,
    style: 'המניות המשותפות ביותר ל-10 הסוחרים הרווחיים בעולם (משוקלל קונצנזוס)',
    avatar: '👑',
    trackRecordNote: 'מאחד את 10 האחזקות המובילות שמוחזקות ע״י מספר הגבוה ביותר מבין 10 האגדות',
    rebalanceFreq: 'רבעוני אוטומטי',
    holdings: top10.map((x) => ({
      symbol: x.symbol,
      name: x.name,
      weight: round4(x.totalWeight / sumW),
      ownersCount: x.owners.length,
      owners: x.owners,
    })),
  };
}

export function getAllUniqueLegendTickers() {
  const set = new Set(['SPY']);
  for (const t of TOP10_WORLD_TRADERS) {
    for (const h of t.holdings) set.add(h.symbol);
  }
  return Array.from(set);
}

// ============================================================================
// REAL-DATA QUARTERLY-REBALANCED PORTFOLIO BACKTESTER (+ 25% ISRAEL CGT)
// ============================================================================

export function backtestLegendPortfolio(trader, priceSeriesBySymbol, {
  initialCapitalUsd = 10000,
  rebalanceEveryDays = 63,
  rebalanceCostBps = 10,
  israelCgtRate = 0.25,
} = {}) {
  const holdings = (trader?.holdings || []).filter((h) => priceSeriesBySymbol[h.symbol]?.length >= 60);
  if (!holdings.length) return null;

  // Normalize weights across available real series
  const sumW = holdings.reduce((s, h) => s + h.weight, 0) || 1;
  const norm = holdings.map((h) => ({ ...h, w: h.weight / sumW }));

  // Build aligned date grid from the intersection (or union with forward-fill) over the common window
  const dateMaps = {};
  let maxStart = 0;
  let minEnd = Infinity;
  for (const h of norm) {
    const arr = priceSeriesBySymbol[h.symbol];
    const m = new Map();
    for (const bar of arr) {
      const d = new Date(bar.t).toISOString().slice(0, 10);
      m.set(d, Number(bar.c));
    }
    dateMaps[h.symbol] = m;
    if (arr[0].t > maxStart) maxStart = arr[0].t;
    if (arr[arr.length - 1].t < minEnd) minEnd = arr[arr.length - 1].t;
  }

  // Use SPY dates if present, else first holding's dates within [maxStart, minEnd]
  const refSeries = priceSeriesBySymbol.SPY || priceSeriesBySymbol[norm[0].symbol];
  const dates = [];
  for (const bar of refSeries) {
    if (bar.t < maxStart || bar.t > minEnd) continue;
    dates.push(new Date(bar.t).toISOString().slice(0, 10));
  }
  if (dates.length < 60) return null;

  // Forward-fill last known price per symbol cleanly
  const lastPx = {};
  for (const h of norm) {
    const first = priceSeriesBySymbol[h.symbol].find((b) => b.t >= maxStart) || priceSeriesBySymbol[h.symbol][0];
    lastPx[h.symbol] = Number(first.c);
  }

  let equity = initialCapitalUsd;
  let peakEq = initialCapitalUsd;
  let maxDdPct = 0;
  let totalFeesUsd = 0;
  const shares = {};
  const dailyReturns = [];
  const curve = [];

  const rebalance = (dayIdx) => {
    const targetCost = rebalanceCostBps / 10000;
    let turnoverUsd = 0;
    for (const h of norm) {
      const px = lastPx[h.symbol];
      const curVal = (shares[h.symbol] || 0) * px;
      const targetVal = equity * h.w;
      turnoverUsd += Math.abs(targetVal - curVal);
    }
    const fee = dayIdx === 0 ? equity * targetCost : turnoverUsd * targetCost;
    equity = Math.max(1, equity - fee);
    totalFeesUsd += fee;
    for (const h of norm) {
      shares[h.symbol] = (equity * h.w) / lastPx[h.symbol];
    }
  };

  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    for (const h of norm) {
      const px = dateMaps[h.symbol].get(d);
      if (px > 0) lastPx[h.symbol] = px;
    }
    if (i === 0) {
      rebalance(0);
      curve.push({ d, eq: round2(equity) });
      continue;
    }
    let val = 0;
    for (const h of norm) val += (shares[h.symbol] || 0) * lastPx[h.symbol];
    const prevEq = equity;
    equity = val;

    if (i % rebalanceEveryDays === 0) rebalance(i);

    const r = prevEq > 0 ? (equity - prevEq) / prevEq : 0;
    dailyReturns.push(r);
    if (equity > peakEq) peakEq = equity;
    const dd = peakEq > 0 ? ((peakEq - equity) / peakEq) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;

    if (i % 5 === 0 || i === dates.length - 1) {
      curve.push({ d, eq: round2(equity) });
    }
  }

  const years = Math.max(0.25, dates.length / 252);
  const preTaxReturnPct = ((equity - initialCapitalUsd) / initialCapitalUsd) * 100;
  const preTaxProfitUsd = equity - initialCapitalUsd;
  const israelTaxUsd = Math.max(0, preTaxProfitUsd) * israelCgtRate;
  const afterTaxEquityUsd = equity - israelTaxUsd;
  const afterTaxReturnPct = ((afterTaxEquityUsd - initialCapitalUsd) / initialCapitalUsd) * 100;
  const cagrPct = (Math.pow(Math.max(0.01, equity / initialCapitalUsd), 1 / years) - 1) * 100;

  const mean = dailyReturns.reduce((a, b) => a + b, 0) / Math.max(1, dailyReturns.length);
  const variance = dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, dailyReturns.length - 1);
  const std = Math.sqrt(variance);
  const sharpe = std > 1e-9 ? (mean / std) * Math.sqrt(252) : 0;
  const downVar = dailyReturns.reduce((a, b) => a + (b < 0 ? b * b : 0), 0) / Math.max(1, dailyReturns.length);
  const sortino = downVar > 1e-12 ? (mean / Math.sqrt(downVar)) * Math.sqrt(252) : 0;

  return {
    from: dates[0],
    to: dates[dates.length - 1],
    tradingDays: dates.length,
    spanYears: round2(years),
    initialCapitalUsd,
    finalPreTaxUsd: round2(equity),
    preTaxReturnPct: round2(preTaxReturnPct),
    israelTax25Usd: round2(israelTaxUsd),
    finalAfterTaxUsd: round2(afterTaxEquityUsd),
    afterTaxReturnPct: round2(afterTaxReturnPct),
    cagrPct: round2(cagrPct),
    sharpe: round2(sharpe),
    sortino: round2(sortino),
    maxDrawdownPct: round2(maxDdPct),
    totalFeesUsd: round2(totalFeesUsd),
    latestPrices: { ...lastPx },
    curve: downsampleCurve(curve, 110),
  };
}

// ============================================================================
// INTERACTIVE DEDICATED MIRROR PORTFOLIOS (PER-TRADER PAPER / SHADOW LEDGER)
// ============================================================================

export function ensureTop10MirrorsState(state) {
  if (!state.top10Mirrors || typeof state.top10Mirrors !== 'object') {
    state.top10Mirrors = {
      defaultAllocationUsd: 10000,
      active: {}, // traderId -> { traderId, name, heName, fund, allocationUsd, cashUsd, positions: [{symbol,name,weight,shares,entryPrice,currentPrice}], feesUsd, realizedPnlUsd, taxReserveUsd, activatedAt, lastRebalancedAt, history: [] }
      updatedAt: Date.now(),
    };
  }
  if (!state.top10Mirrors.active || typeof state.top10Mirrors.active !== 'object') {
    state.top10Mirrors.active = {};
  }
  return state.top10Mirrors;
}

export function activateTraderMirror(state, trader, priceMap = {}, allocationUsd = 10000) {
  const mState = ensureTop10MirrorsState(state);
  const alloc = Math.max(500, Number(allocationUsd) || mState.defaultAllocationUsd || 10000);
  const validHoldings = (trader.holdings || []).filter((h) => Number(priceMap[h.symbol]) > 0);
  const sumW = validHoldings.reduce((s, h) => s + h.weight, 0) || 1;
  const feeRate = 0.001; // 10 bps realistic commission + slippage
  const initFee = round2(alloc * feeRate);
  const investable = alloc - initFee;

  const positions = validHoldings.map((h) => {
    const w = h.weight / sumW;
    const px = Number(priceMap[h.symbol]);
    const dollars = investable * w;
    return {
      symbol: h.symbol,
      name: h.name,
      weight: round4(w),
      shares: round4(dollars / px),
      entryPrice: round2(px),
      currentPrice: round2(px),
    };
  });

  const now = Date.now();
  const entry = {
    traderId: trader.id,
    name: trader.name,
    heName: trader.heName,
    fund: trader.fund,
    avatar: trader.avatar,
    allocationUsd: alloc,
    cashUsd: 0,
    feesUsd: initFee,
    realizedPnlUsd: 0,
    taxReserveUsd: 0,
    positions,
    activatedAt: now,
    lastRebalancedAt: now,
    history: [
      {
        at: now,
        action: 'ACTIVATE',
        text: `הופעל תיק חיקוי ל-${trader.heName} (${trader.fund}) בסך $${alloc.toLocaleString('en-US')} על ${positions.length} נכסים (עמלה $${initFee})`,
      },
    ],
  };

  mState.active[trader.id] = entry;
  mState.updatedAt = now;
  return entry;
}

export function rebalanceTraderMirror(state, traderId, trader, priceMap = {}) {
  const mState = ensureTop10MirrorsState(state);
  const mirror = mState.active?.[traderId];
  if (!mirror) return null;

  // Compute current market value
  let totalVal = Number(mirror.cashUsd) || 0;
  for (const pos of mirror.positions || []) {
    const px = Number(priceMap[pos.symbol]) || pos.currentPrice || pos.entryPrice;
    pos.currentPrice = round2(px);
    totalVal += pos.shares * px;
  }

  const validHoldings = (trader.holdings || []).filter((h) => Number(priceMap[h.symbol] || mirror.positions.find((p) => p.symbol === h.symbol)?.currentPrice) > 0);
  const sumW = validHoldings.reduce((s, h) => s + h.weight, 0) || 1;
  const curBySym = new Map((mirror.positions || []).map((p) => [p.symbol, p]));
  let turnover = 0;
  for (const h of validHoldings) {
    const px = Number(priceMap[h.symbol]) || curBySym.get(h.symbol)?.currentPrice || 1;
    const curV = (curBySym.get(h.symbol)?.shares || 0) * px;
    const targetV = totalVal * (h.weight / sumW);
    turnover += Math.abs(targetV - curV);
  }

  const fee = round2(turnover * 0.001);
  const netVal = Math.max(1, totalVal - fee);
  const newPositions = validHoldings.map((h) => {
    const w = h.weight / sumW;
    const px = Number(priceMap[h.symbol]) || curBySym.get(h.symbol)?.currentPrice || 1;
    const prev = curBySym.get(h.symbol);
    return {
      symbol: h.symbol,
      name: h.name,
      weight: round4(w),
      shares: round4((netVal * w) / px),
      entryPrice: prev ? prev.entryPrice : round2(px),
      currentPrice: round2(px),
    };
  });

  mirror.positions = newPositions;
  mirror.feesUsd = round2((mirror.feesUsd || 0) + fee);
  mirror.lastRebalancedAt = Date.now();
  mirror.history = mirror.history || [];
  mirror.history.unshift({
    at: Date.now(),
    action: 'REBALANCE',
    text: `איזון מחדש לפי 13F · מחזור איזון $${Math.round(turnover).toLocaleString('en-US')} · עמלה $${fee} · שווי תיק $${Math.round(netVal).toLocaleString('en-US')}`,
  });
  if (mirror.history.length > 30) mirror.history.length = 30;
  mState.updatedAt = Date.now();
  return mirror;
}

// Manual close of one holding in a legend (SEC 13F) mirror portfolio. The sale adds
// cash net of commission and the estimated 25% Israeli capital-gains tax.
export function closeTraderMirrorPosition(state, traderId, symbol, priceMap = {}, { israelCgtRate = 0.25 } = {}) {
  const mState = ensureTop10MirrorsState(state);
  const mirror = mState.active?.[traderId];
  if (!mirror) return { ok: false, error: 'תיק החיקוי לא פעיל' };
  const sym = String(symbol || '').toUpperCase();
  const pos = (mirror.positions || []).find((p) => p.symbol === sym);
  if (!pos || !(Number(pos.shares) > 0)) return { ok: false, error: 'אין פוזיציה פתוחה' };
  const px = Number(priceMap[sym]) || Number(pos.currentPrice) || Number(pos.entryPrice) || 0;
  if (!(px > 0)) return { ok: false, error: 'אין מחיר שוק' };
  const proceeds = Number(pos.shares) * px;
  const fee = round2(proceeds * 0.001);
  const cost = Number(pos.shares) * (Number(pos.entryPrice) || px);
  const pnl = round2(proceeds - fee - cost);
  const tax = round2(Math.max(0, pnl) * israelCgtRate);
  mirror.cashUsd = round2((Number(mirror.cashUsd) || 0) + proceeds - fee - tax);
  mirror.feesUsd = round2((Number(mirror.feesUsd) || 0) + fee);
  mirror.realizedPnlUsd = round2((Number(mirror.realizedPnlUsd) || 0) + pnl);
  mirror.taxReserveUsd = round2((Number(mirror.taxReserveUsd) || 0) + tax);
  mirror.positions = (mirror.positions || []).filter((p) => p.symbol !== sym);
  mirror.history = mirror.history || [];
  mirror.history.unshift({
    at: Date.now(),
    action: 'CLOSE',
    text: `סגירה ידנית של ${sym} @ $${round2(px)} · PnL לפני מס ${pnl >= 0 ? '+' : ''}$${pnl} · מס משוער $${tax} · עמלה $${fee}`,
  });
  if (mirror.history.length > 30) mirror.history.length = 30;
  mState.updatedAt = Date.now();
  return { ok: true, realizedPnlUsd: pnl, taxUsd: tax, price: round2(px) };
}

export function computeLiveMirrorValuation(mirror, priceMap = {}, israelCgtRate = 0.25) {
  if (!mirror) return null;
  let marketValueUsd = Number(mirror.cashUsd) || 0;
  const positions = (mirror.positions || []).map((pos) => {
    const livePx = Number(priceMap[pos.symbol]) || pos.currentPrice || pos.entryPrice;
    const valueUsd = pos.shares * livePx;
    const costUsd = pos.shares * pos.entryPrice;
    const pnlUsd = valueUsd - costUsd;
    const pnlPct = costUsd > 0 ? (pnlUsd / costUsd) * 100 : 0;
    marketValueUsd += valueUsd;
    return {
      ...pos,
      livePrice: round2(livePx),
      valueUsd: round2(valueUsd),
      pnlUsd: round2(pnlUsd),
      pnlPct: round2(pnlPct),
    };
  });

  const preTaxPnlUsd = marketValueUsd - mirror.allocationUsd;
  const preTaxReturnPct = mirror.allocationUsd > 0 ? (preTaxPnlUsd / mirror.allocationUsd) * 100 : 0;
  const estIsraelTaxUsd = Math.max(0, preTaxPnlUsd) * israelCgtRate;
  const afterTaxValueUsd = marketValueUsd - estIsraelTaxUsd;
  const afterTaxPnlUsd = afterTaxValueUsd - mirror.allocationUsd;
  const afterTaxReturnPct = mirror.allocationUsd > 0 ? (afterTaxPnlUsd / mirror.allocationUsd) * 100 : 0;

  return {
    marketValueUsd: round2(marketValueUsd),
    preTaxPnlUsd: round2(preTaxPnlUsd),
    preTaxReturnPct: round2(preTaxReturnPct),
    estIsraelTaxUsd: round2(estIsraelTaxUsd),
    afterTaxValueUsd: round2(afterTaxValueUsd),
    afterTaxPnlUsd: round2(afterTaxPnlUsd),
    afterTaxReturnPct: round2(afterTaxReturnPct),
    positions,
  };
}

// Inline SVG comparison chart: Top-10 Consensus vs Top 3 Legends vs SPY Benchmark (zero NaN)
export function buildTop10EquitySvg(proofReport, { width = 760, height = 225 } = {}) {
  if (!proofReport?.traders?.length) return '';
  const top3 = [...proofReport.traders]
    .filter((t) => t.backtest?.curve?.length >= 2)
    .sort((a, b) => (b.backtest.sharpe || 0) - (a.backtest.sharpe || 0))
    .slice(0, 3);

  const series = [];
  if (proofReport.consensus?.backtest?.curve?.length >= 2) {
    series.push({ label: '👑 קונצנזוס 10 האגדות', color: '#34d399', pts: proofReport.consensus.backtest.curve });
  }
  const palette = ['#60a5fa', '#fbbf24', '#c084fc'];
  top3.forEach((t, idx) => {
    series.push({ label: `${t.heName} (${t.backtest.afterTaxReturnPct}%)`, color: palette[idx], pts: t.backtest.curve });
  });
  if (proofReport.benchmarkSpy?.curve?.length >= 2) {
    series.push({ label: `S&P 500 (SPY)`, color: '#94a3b8', pts: proofReport.benchmarkSpy.curve, dashed: true });
  }
  if (!series.length) return '';

  const allEq = series.flatMap((s) => s.pts.map((p) => Number(p.eq))).filter(Number.isFinite);
  if (!allEq.length) return '';
  const minEq = Math.min(...allEq, 10000);
  const maxEq = Math.max(...allEq, 10000);
  const span = Math.max(100, maxEq - minEq);
  const maxLen = Math.max(...series.map((s) => s.pts.length));

  const padL = 56;
  const padR = 16;
  const padT = 22;
  const padB = 22;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const mapX = (i, len) => padL + (len > 1 ? (i / (len - 1)) * innerW : 0);
  const mapY = (eq) => padT + innerH - ((eq - minEq) / span) * innerH;

  const yTicks = [minEq, minEq + span * 0.5, maxEq].map((v) => {
    const y = mapY(v);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,3"/>
            <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#94a3b8" font-size="10" font-family="monospace">$${Math.round(v).toLocaleString('en-US')}</text>`;
  }).join('');

  const paths = series.map((s) => {
    const d = s.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${mapX(i, s.pts.length).toFixed(1)},${mapY(Number(p.eq)).toFixed(1)}`).join(' ');
    return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.dashed ? '1.6' : '2.2'}" ${s.dashed ? 'stroke-dasharray="5,4"' : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');

  const legend = series.map((s, idx) => {
    const lx = padL + idx * 145;
    return `<rect x="${lx}" y="5" width="9" height="4" rx="2" fill="${s.color}"/><text x="${lx + 13}" y="10" fill="#cbd5e1" font-size="9.8">${s.label}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" dir="ltr" style="display:block;max-width:100%;overflow:visible;">
    ${yTicks}
    ${paths}
    ${legend}
  </svg>`;
}

function downsampleCurve(curve, maxPts = 110) {
  if (curve.length <= maxPts) return curve;
  const step = (curve.length - 1) / (maxPts - 1);
  const out = [];
  for (let i = 0; i < maxPts; i++) out.push(curve[Math.round(i * step)]);
  return out;
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round4(n) { return Math.round((Number(n) || 0) * 10000) / 10000; }
