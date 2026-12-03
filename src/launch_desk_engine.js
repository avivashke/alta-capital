// Alta Capital — 6-Seat Autonomous Launch Desk Engine (CHIEF · SCAN · VET · SIZE · FILLS · RISK)
// 100% Free Native Architecture (NO paid Grok Bots required; powered by free GeckoTerminal + DexScreener
// + Solana Public RPC + optional local Intel Arc GPU via Ollama for VET narrative second-opinion).
//
// Separation of Powers (strict single-responsibility seats):
//   0. CHIEF  — Supervises seats, checks RISK heartbeat (<10 min), builds verified EOD journal & Israeli Tax ledger. NEVER trades.
//   1. SCAN   — Finds Solana launches (10m-48h), applies zero-cost numeric filters + DexScreener trades filter, ranks top 10.
//               Completely paused while a position is open (One-Position-At-A-Time Lock).
//   2. VET    — Tries to KILL candidates. Hard factual kills first (mint/freeze authority, top wallet >5%, top10 >55%,
//               holders <100, already priced, liquidity/fee-floor). Optional Intel Arc Ollama can ONLY downgrade, NEVER override a kill.
//   3. SIZE   — Fractional Kelly clamped at <=6% of free bank AND <=2% of pool liquidity. Halves size on PASS_PARTIAL.
//               Refuses tiny trades eaten by DEX fees + slippage + 25% Israeli CGT drag.
//   4. FILLS  — Executes exact ticket in Shadow/Paper (or armed Buy-Only DEX wallet), enforces fee floor, writes position lock.
//   5. RISK   — PURE DETERMINISTIC CODE (never an LLM prompt!). Closes full position in <60s when:
//                 (a) volume_h6 / (volume_h24 / 4) < 0.20 (volume death)
//                 (b) liquidity < entry_liquidity * 0.60 (>40% rug pull)
//                 (c) price < entry_price * 0.65 (-35% hard stop)
//                 (d) 3 failed price checks ("a position you can't measure is one you don't hold")
//               Otherwise holds through +50% / +60% so runners pay for all small cuts.

export const LAUNCH_DESK_FILTERS = {
  minAgeMin: 10,
  maxAgeMin: 2880,           // 48 hours
  minLiquidityUsd: 15000,
  minVolume24hUsd: 50000,
  minMcapUsd: 80000,
  maxMcapUsd: 6000000,
  minTrades24h: 200,
  minHolders: 100,
  maxTopWalletPct: 5.0,
  maxTop10Pct: 55.0,
  requireNullAuthorities: true,
  maxDossiersPerCycle: 3,    // Respects GeckoTerminal 10 calls/min desk-wide limit
  maxCandidatesOutput: 10,
  maxChangeH1Pct: 180,       // Reject if move already happened in last hour
  maxChangeH6Pct: 450,
  // SIZE & FILLS guards
  maxBankPct: 0.06,          // Hard 6% bank ceiling
  maxPoolLiqPct: 0.02,       // Never exceed 2% of pool liquidity (avoid becoming exit liquidity)
  feeRate: 0.0045,           // 0.45% venue fee
  minFeeUsd: 0.95,           // $0.95 minimum ticket fee (FOMO/DEX floor)
  solanaPriorityGasUsd: 0.35,// Realistic Solana priority + Jito tip per side
  maxEntryFeePct: 0.045,     // Refuse if single-side fee > 4.5% of ticket (e.g. $20 against $0.95 = 4.75% -> FEE_FLOOR!)
  // RISK deterministic exit thresholds (code only — NEVER editable by LLM)
  volumeRatioMin: 0.20,      // 6h vol / (24h vol / 4) < 0.20 => coin is dying -> instant close
  liquidityKeepMin: 0.60,    // Pool lost >40% liquidity -> instant close
  hardStopRatio: 0.65,       // Price -35% from entry -> instant close
  // Israeli Tax Rules (Capital Gains Tax on crypto in Israel)
  israelCgtRate: 0.25,       // 25% Israeli Capital Gains Tax on net realized profits (with loss-carryforward offsetting)
  // Reason-based temporary blacklist durations (minutes)
  benchMinutes: {
    authority: 7 * 24 * 60,     // 7 days (mint/freeze authority facts don't change)
    top_wallet: 7 * 24 * 60,    // 7 days
    recycled_x: 6 * 60,         // 6 hours
    story_unverified: 6 * 60,   // 6 hours
    post_close: 6 * 60,         // 6 hours cooldown after closing
    top10: 90,                  // 90 minutes (float still distributing)
    holders: 90,                // 90 minutes
    liquidity: 25,              // 25 minutes
    fees: 25,                   // 25 minutes
    already_priced: 25,         // 25 minutes
    scan_numbers: 25,           // 25 minutes
  },
};

export function createInitialDeskState(initialBankUsd = 1000) {
  return {
    mode: 'shadow',            // 'shadow' (safe default) | 'live_buy_only'
    initialBankUsd,
    freeCashUsd: initialBankUsd,
    taxReserveUsd: 0,          // Reserved for 25% Israeli Capital Gains Tax
    realizedTaxableNetUsd: 0,  // Cumulative realized PnL (losses offset gains per Israeli CGT law)
    grossPnlUsd: 0,
    totalFeesAndSlipUsd: 0,
    position: null,            // One-position-at-a-time lock
    candidates: [],
    vetted: [],
    lastTicket: null,
    bench: {},                 // contract -> { until, reason, ticker }
    journal: [],               // Immutable chronological audit log
    heartbeat: Date.now(),
    seatHealth: {
      CHIEF: { ok: true, lastAt: Date.now(), note: 'מפקח פעיל' },
      SCAN: { ok: true, lastAt: null, note: 'ממתין לסבב' },
      VET: { ok: true, lastAt: null, note: 'ממתין למועמדים' },
      SIZE: { ok: true, lastAt: null, note: 'ממתין למאושרים' },
      FILLS: { ok: true, lastAt: null, note: 'מצב צל (Shadow)' },
      RISK: { ok: true, lastAt: Date.now(), note: 'טיימר קוד דטרמיניסטי פעיל' },
    },
    stats: {
      cycles: 0,
      scannedPools: 0,
      vetRejections: 0,
      vetPasses: 0,
      vetPartialPasses: 0,
      tradesClosed: 0,
      winners: 0,
      losers: 0,
    },
  };
}

export function addToBench(bench, contract, reasonKey, ticker = '', nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  if (!contract) return;
  const mins = filters.benchMinutes[reasonKey] || 25;
  bench[contract] = {
    contract,
    ticker,
    reason: reasonKey,
    until: nowMs + mins * 60 * 1000,
    minutes: mins,
  };
}

export function isBenched(bench, contract, nowMs = Date.now()) {
  const b = bench?.[contract];
  return !!(b && b.until > nowMs);
}

// Israeli 25% Capital Gains Tax calculation with exact loss-carryforward offsetting (קיזוז הפסדי הון)
export function applyIsraeliTaxAccounting(state, tradePreTaxNetPnlUsd, filters = LAUNCH_DESK_FILTERS) {
  const cgtRate = Number(filters.israelCgtRate ?? 0.25);
  const prevCumulative = Number(state.realizedTaxableNetUsd) || 0;
  const prevTaxDue = Math.max(0, prevCumulative) * cgtRate;

  const nextCumulative = prevCumulative + tradePreTaxNetPnlUsd;
  const nextTaxDue = Math.max(0, nextCumulative) * cgtRate;
  const incrementalTaxUsd = nextTaxDue - prevTaxDue; // Can be negative (tax credit) if a loss offsets earlier gains!

  state.realizedTaxableNetUsd = round2(nextCumulative);
  state.taxReserveUsd = round2(nextTaxDue);
  const afterTaxTradePnlUsd = round2(tradePreTaxNetPnlUsd - incrementalTaxUsd);

  return {
    preTaxPnlUsd: round2(tradePreTaxNetPnlUsd),
    incrementalIsraeliTaxUsd: round2(incrementalTaxUsd),
    totalIsraeliTaxReserveUsd: round2(nextTaxDue),
    afterTaxPnlUsd: afterTaxTradePnlUsd,
    effectiveTaxRatePct: nextCumulative > 0 ? round1((nextTaxDue / nextCumulative) * 100) : 0,
  };
}

// ============================================================================
// SEAT 1: SCAN — Zero-Cost Filter Pass + DexScreener Trades Pass + Velocity Ranking
// ============================================================================

export function seatScan(rawPools, dexByMint = {}, state, nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  // Hard guard: One position at a time — if position is open, SCAN does not run at all!
  if (state.position) {
    return {
      skipped: true,
      reason: `פוזיציה פתוחה (${state.position.ticker}) — SCAN נעול עד ש-RISK יסגור`,
      candidates: [],
      droppedCounts: {},
    };
  }

  const droppedCounts = { benched: 0, age: 0, liquidity: 0, volume: 0, mcap: 0, trades: 0, honeypot: 0, sellPressure: 0 };
  const survivors = [];

  for (const p of rawPools || []) {
    const contract = p.contract;
    if (!contract) continue;
    if (isBenched(state.bench, contract, nowMs)) {
      droppedCounts.benched++;
      continue;
    }

    const ageMin = Number(p.ageMinutes);
    const liq = Number(p.liquidityUsd) || 0;
    const vol24 = Number(p.volumeH24) || 0;
    const mcap = Number(p.mcapUsd) || 0;

    // Step 2: Zero-cost numeric filters on pool list data
    if (!Number.isFinite(ageMin) || ageMin < filters.minAgeMin || ageMin > filters.maxAgeMin) {
      droppedCounts.age++;
      addToBench(state.bench, contract, 'scan_numbers', p.ticker, nowMs, filters);
      continue;
    }
    if (liq < filters.minLiquidityUsd) {
      droppedCounts.liquidity++;
      addToBench(state.bench, contract, 'liquidity', p.ticker, nowMs, filters);
      continue;
    }
    if (vol24 < filters.minVolume24hUsd) {
      droppedCounts.volume++;
      addToBench(state.bench, contract, 'scan_numbers', p.ticker, nowMs, filters);
      continue;
    }
    if (mcap > 0 && (mcap < filters.minMcapUsd || mcap > filters.maxMcapUsd)) {
      droppedCounts.mcap++;
      addToBench(state.bench, contract, 'scan_numbers', p.ticker, nowMs, filters);
      continue;
    }

    // Step 3: DexScreener trade counts, honeypot & buy/sell pressure
    const dex = dexByMint[contract] || p.dex || null;
    const buysH1 = Number(dex?.buysH1 ?? p.buysH1 ?? 0);
    const sellsH1 = Number(dex?.sellsH1 ?? p.sellsH1 ?? 0);
    const buysH6 = Number(dex?.buysH6 ?? p.buysH6 ?? 0);
    const sellsH6 = Number(dex?.sellsH6 ?? p.sellsH6 ?? 0);
    const tradesH24 = Number(dex?.tradesH24 ?? p.tradesH24 ?? (buysH1 + sellsH1));
    const priceChangeH1 = Number(dex?.priceChangeH1 ?? p.priceChangeH1 ?? 0);
    const priceChangeH6 = Number(dex?.priceChangeH6 ?? p.priceChangeH6 ?? 0);
    const volumeH1 = Number(dex?.volumeH1 ?? p.volumeH1 ?? 0);
    const volumeH6 = Number(dex?.volumeH6 ?? p.volumeH6 ?? 0);

    if (tradesH24 < filters.minTrades24h) {
      droppedCounts.trades++;
      addToBench(state.bench, contract, 'scan_numbers', p.ticker, nowMs, filters);
      continue;
    }
    // Honeypot check: zero sells in last hour despite 20+ buys
    if (sellsH1 === 0 && buysH1 >= 20) {
      droppedCounts.honeypot++;
      addToBench(state.bench, contract, 'authority', p.ticker, nowMs, filters);
      continue;
    }
    // More sells than buys in last two windows
    if (sellsH1 > buysH1 && sellsH6 > buysH6) {
      droppedCounts.sellPressure++;
      addToBench(state.bench, contract, 'scan_numbers', p.ticker, nowMs, filters);
      continue;
    }

    // Ranking score: rate of change & crowd buy-velocity (never raw size)
    const buyRatioH1 = (buysH1 + 1) / (sellsH1 + 1);
    const volVelocity = liq > 0 ? (volumeH1 * 6) / Math.max(1, volumeH6 || vol24 / 4) : 0;
    const crowdPerPctMove = buysH1 / Math.max(5, Math.abs(priceChangeH1) + 5);
    const rankScore = round3(buyRatioH1 * 0.45 + Math.min(4, volVelocity) * 0.35 + Math.min(5, crowdPerPctMove) * 0.20);

    survivors.push({
      ticker: p.ticker || 'UNKNOWN',
      contract,
      poolAddress: p.poolAddress || '',
      priceUsd: Number(dex?.priceUsd || p.priceUsd || 0),
      ageMinutes: round1(ageMin),
      liquidityUsd: round2(liq),
      mcapUsd: round2(mcap || liq * 2.5),
      volumeH1: round2(volumeH1),
      volumeH6: round2(volumeH6),
      volumeH24: round2(vol24),
      tradesH24,
      buysH1,
      sellsH1,
      priceChangeH1: round2(priceChangeH1),
      priceChangeH6: round2(priceChangeH6),
      rankScore,
      rankReason: `Buy/Sell H1 ${buysH1}/${sellsH1} · Vel ${volVelocity.toFixed(2)}x · Crowd ${crowdPerPctMove.toFixed(1)}`,
      writtenAt: nowMs,
    });
  }

  survivors.sort((a, b) => b.rankScore - a.rankScore);
  const top = survivors.slice(0, filters.maxCandidatesOutput).map((c, idx) => ({ ...c, rank: idx + 1 }));

  state.candidates = top;
  state.stats.scannedPools += (rawPools || []).length;
  state.seatHealth.SCAN = { ok: true, lastAt: nowMs, note: `${(rawPools || []).length} בריכות → ${top.length} מועמדים` };

  return { skipped: false, candidates: top, droppedCounts };
}

// ============================================================================
// SEAT 2: VET — Kill Candidates with Hard Facts First (+ Optional Intel Arc Ollama Audit)
// ============================================================================

export async function seatVet(candidates, dossiersByMint = {}, state, { nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS, ollamaVetFn = null } = {}) {
  const vetted = [];
  const rejected = [];
  const batch = (candidates || []).slice(0, filters.maxDossiersPerCycle);

  for (const c of batch) {
    const d = dossiersByMint[c.contract] || null;
    const checksRun = [];
    const checksSkipped = [];
    let killReason = null;
    let benchKey = 'scan_numbers';

    if (!d) {
      killReason = 'חסר Dossier מ-GeckoTerminal/RPC — לא מאשרים בעיוורון';
      benchKey = 'liquidity';
    } else {
      // Fact 1: Mint / Freeze Authority MUST be null
      checksRun.push('mint_freeze_authority');
      if (filters.requireNullAuthorities && (d.mintAuthority !== null || d.freezeAuthority !== null)) {
        killReason = `סמכות Mint/Freeze פתוחה (${d.mintAuthority ? 'MINT' : ''}${d.freezeAuthority ? ' FREEZE' : ''}) — סכנת Rug`;
        benchKey = 'authority';
      }

      // Fact 2: Top wallet <= 5% (RPC silent = REJECT!)
      if (!killReason) {
        checksRun.push('top_wallet_rpc');
        if (d.topWalletPct == null || !Number.isFinite(d.topWalletPct)) {
          killReason = 'Solana RPC לא החזיר אחזקת ארנק מוביל — REJECT אוטומטי';
          benchKey = 'top_wallet';
        } else if (d.topWalletPct > filters.maxTopWalletPct) {
          killReason = `ארנק בודד מחזיק ${d.topWalletPct.toFixed(2)}% (> ${filters.maxTopWalletPct}%)`;
          benchKey = 'top_wallet';
        }
      }

      // Fact 3: Top 10 wallets <= 55%
      if (!killReason && d.top10Pct != null) {
        checksRun.push('top_10_distribution');
        if (d.top10Pct > filters.maxTop10Pct) {
          killReason = `10 ארנקים מובילים מחזיקים ${d.top10Pct.toFixed(1)}% (> ${filters.maxTop10Pct}%)`;
          benchKey = 'top10';
        }
      } else if (!killReason) {
        checksSkipped.push('top_10_distribution');
      }

      // Fact 4: Holders >= 100
      if (!killReason && d.holdersCount != null) {
        checksRun.push('holders_count');
        if (d.holdersCount < filters.minHolders) {
          killReason = `מעט מדי מחזיקים (${d.holdersCount} < ${filters.minHolders})`;
          benchKey = 'holders';
        }
      } else if (!killReason) {
        checksSkipped.push('holders_count');
      }

      // Check 5: Already priced in?
      if (!killReason) {
        checksRun.push('already_priced');
        if (c.priceChangeH1 > filters.maxChangeH1Pct || c.priceChangeH6 > filters.maxChangeH6Pct) {
          killReason = `המהלך כבר קרה (+${c.priceChangeH1}% בשעה / +${c.priceChangeH6}% ב-6ש׳) — כניסה מאוחרת`;
          benchKey = 'already_priced';
        }
      }

      // Check 6: Liquidity absorption & fee viability
      if (!killReason) {
        checksRun.push('liquidity_and_fees');
        const planned = Math.min(state.freeCashUsd * filters.maxBankPct, c.liquidityUsd * filters.maxPoolLiqPct);
        const effFee = planned > 0 ? Math.max(filters.feeRate * planned, filters.minFeeUsd) / planned : 1;
        if (planned < 22 || effFee > filters.maxEntryFeePct) {
          killReason = `עמלת רצפה ($${filters.minFeeUsd}) שוחקת ${(effFee * 100).toFixed(1)}% מהכרטיס ($${planned.toFixed(0)})`;
          benchKey = 'fees';
        }
      }
    }

    if (killReason) {
      addToBench(state.bench, c.contract, benchKey, c.ticker, nowMs, filters);
      state.stats.vetRejections++;
      rejected.push({ ticker: c.ticker, contract: c.contract, reason: killReason, benchKey });
      continue;
    }

    // Missing optional data (X/news) => PASS_PARTIAL (never "all good")
    if (!d.twitterHandle) checksSkipped.push('twitter_handle');
    let verdict = checksSkipped.length > 0 ? 'PASS_PARTIAL' : 'PASS';
    let ollamaAudit = null;

    // Optional Intel Arc GPU Ollama Second-Opinion (can ONLY downgrade PASS -> PASS_PARTIAL or REJECT!)
    if (typeof ollamaVetFn === 'function') {
      try {
        const ai = await ollamaVetFn(c, d);
        if (ai?.ok && ai.verdict) {
          ollamaAudit = ai;
          checksRun.push(`intel_arc_ollama(${ai.model || 'local'})`);
          if (ai.verdict === 'REJECT') {
            addToBench(state.bench, c.contract, 'story_unverified', c.ticker, nowMs, filters);
            state.stats.vetRejections++;
            rejected.push({ ticker: c.ticker, contract: c.contract, reason: `Intel Arc Ollama VET: ${ai.reason}`, benchKey: 'story_unverified' });
            continue;
          }
          if (ai.verdict === 'PASS_PARTIAL') verdict = 'PASS_PARTIAL';
        }
      } catch {}
    }

    if (verdict === 'PASS') state.stats.vetPasses++;
    else state.stats.vetPartialPasses++;

    vetted.push({
      ...c,
      verdict,
      checksRun,
      checksSkipped,
      dossier: {
        mintAuthority: d.mintAuthority,
        freezeAuthority: d.freezeAuthority,
        topWalletPct: d.topWalletPct,
        top10Pct: d.top10Pct,
        holdersCount: d.holdersCount,
        twitterHandle: d.twitterHandle || null,
      },
      ollamaAudit,
      why: verdict === 'PASS'
        ? `עבר את כל בדיקות העובדות (TopWallet ${d.topWalletPct?.toFixed(2)}%, Mint/Freeze=null, Liq $${Math.round(c.liquidityUsd).toLocaleString('en-US')})`
        : `PASS_PARTIAL (חסרים: ${checksSkipped.join(', ')}) — SIZE יחתוך גודל כרטיס בחצי`,
    });
  }

  state.vetted = vetted;
  state.seatHealth.VET = { ok: true, lastAt: nowMs, note: `נבדקו ${batch.length} · נהרגו ${rejected.length} · עברו ${vetted.length}` };
  return { vetted, rejected };
}

// ============================================================================
// SEAT 3: SIZE — Fractional Kelly Clamped at 6% Free Bank & 2% Pool Liquidity
// ============================================================================

export function seatSize(vettedList, state, nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  if (!vettedList?.length || state.position) {
    state.lastTicket = null;
    return null;
  }
  const best = vettedList[0];
  const freeBank = Math.max(0, Number(state.freeCashUsd) || 0);

  // Fractional Kelly driven by rankScore (clamped hard at 6% ceiling — never a target!)
  const signalStrength = Math.min(1, Math.max(0.35, (Number(best.rankScore) || 1) / 3.0));
  let dollars = freeBank * filters.maxBankPct * signalStrength;
  const ceilings = [];

  if (best.verdict === 'PASS_PARTIAL') {
    dollars *= 0.5;
    ceilings.push('PASS_PARTIAL (×0.5)');
  }

  const bankCap = freeBank * filters.maxBankPct;
  if (dollars > bankCap) {
    dollars = bankCap;
    ceilings.push('6% Bank Cap');
  }

  const liqCap = (Number(best.liquidityUsd) || 0) * filters.maxPoolLiqPct;
  if (dollars > liqCap) {
    dollars = liqCap;
    ceilings.push('2% Pool Liq Cap');
  }

  // Fee floor check before sending to FILLS
  const entryFeeUsd = Math.max(filters.feeRate * dollars, filters.minFeeUsd) + filters.solanaPriorityGasUsd;
  const roundTripFeePct = dollars > 0 ? (entryFeeUsd * 2) / dollars : 1;
  const estSlippagePct = best.liquidityUsd > 0 ? Math.min(0.08, (dollars / best.liquidityUsd) * 1.5 + 0.004) : 0.03;

  if (dollars < 22 || (entryFeeUsd / Math.max(1, dollars)) > filters.maxEntryFeePct) {
    const refused = {
      ticker: best.ticker,
      contract: best.contract,
      dollars: 0,
      percentOfBank: 0,
      exitable: false,
      ceilingApplied: 'FEE_FLOOR',
      why: `סורב (FEE_FLOOR): עלות עסקה הלוך-חזור (${(roundTripFeePct * 100).toFixed(1)}%) + סליפג׳ (${(estSlippagePct * 100).toFixed(1)}%) אוכלת את הפוטנציאל. נדרש הון מינימלי גבוה יותר.`,
    };
    state.lastTicket = refused;
    state.seatHealth.SIZE = { ok: true, lastAt: nowMs, note: 'סירב כרטיס קטן (FEE_FLOOR)' };
    return refused;
  }

  const ticket = {
    ticker: best.ticker,
    contract: best.contract,
    poolAddress: best.poolAddress || '',
    verdict: best.verdict,
    dollars: round2(dollars),
    percentOfBank: freeBank > 0 ? round2((dollars / freeBank) * 100) : 0,
    exitable: dollars <= liqCap,
    ceilingApplied: ceilings.join(' · ') || 'Kelly',
    estEntryFeeUsd: round2(entryFeeUsd),
    estSlippagePct: round3(estSlippagePct * 100),
    priceUsd: best.priceUsd,
    liquidityUsd: best.liquidityUsd,
    why: `הקצאה $${round2(dollars)} (${freeBank > 0 ? round2((dollars / freeBank) * 100) : 0}% מהבנק החופשי · ${best.liquidityUsd > 0 ? round2((dollars / best.liquidityUsd) * 100) : 0}% מהבריכה)`,
    writtenAt: nowMs,
  };
  state.lastTicket = ticket;
  state.seatHealth.SIZE = { ok: true, lastAt: nowMs, note: `כרטיס $${ticket.dollars} (${ticket.percentOfBank}%)` };
  return ticket;
}

// ============================================================================
// SEAT 4: FILLS — Single Market Order + Fee Floor Guard + Position Lock
// ============================================================================

export function seatFills(ticket, state, nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  if (!ticket || !(ticket.dollars > 0) || state.position) return { ok: false, reason: 'NO_TICKET_OR_LOCKED' };

  const effectiveFeePct = Math.max(filters.feeRate * ticket.dollars, filters.minFeeUsd) / ticket.dollars;
  if (effectiveFeePct > filters.maxEntryFeePct) {
    return { ok: false, reason: 'FEE_FLOOR', message: `עמלה אפקטיבית ${(effectiveFeePct * 100).toFixed(2)}% > ${(filters.maxEntryFeePct * 100).toFixed(1)}%` };
  }

  const entryFeeUsd = Math.max(filters.feeRate * ticket.dollars, filters.minFeeUsd) + filters.solanaPriorityGasUsd;
  const slippagePct = ticket.liquidityUsd > 0 ? Math.min(0.08, (ticket.dollars / ticket.liquidityUsd) * 1.5 + 0.004) : 0.015;
  const fillPrice = ticket.priceUsd * (1 + slippagePct);
  const netInvested = Math.max(0, ticket.dollars - entryFeeUsd);

  const pos = {
    ticker: ticket.ticker,
    contract: ticket.contract,
    poolAddress: ticket.poolAddress || '',
    mode: state.mode || 'shadow',
    filledUsd: ticket.dollars,
    netInvestedUsd: round2(netInvested),
    entryPrice: fillPrice,
    rawEntryPrice: ticket.priceUsd,
    entryLiquidityUsd: ticket.liquidityUsd,
    entryFeeUsd: round2(entryFeeUsd),
    entrySlippagePct: round2(slippagePct * 100),
    peakPrice: fillPrice,
    openedAt: nowMs,
  };

  state.position = pos;
  state.freeCashUsd = round2(state.freeCashUsd - ticket.dollars);
  state.journal.unshift({
    at: nowMs,
    seat: 'FILLS',
    action: 'OPEN',
    ticker: pos.ticker,
    contract: pos.contract,
    text: `[${pos.mode.toUpperCase()}] קנייה $${pos.filledUsd} @ $${pos.entryPrice.toPrecision(5)} (עמלה $${pos.entryFeeUsd} · סליפג׳ ${pos.entrySlippagePct}% · נזילות $${Math.round(pos.entryLiquidityUsd).toLocaleString('en-US')})`,
  });
  if (state.journal.length > 120) state.journal.length = 120;
  state.seatHealth.FILLS = { ok: true, lastAt: nowMs, note: `פתוח: ${pos.ticker} ($${pos.filledUsd})` };
  return { ok: true, position: pos };
}

// ============================================================================
// SEAT 5: RISK — PURE DETERMINISTIC CODE EXIT ENGINE (NEVER AN LLM!)
// ============================================================================

export function seatRiskEvaluateCode(position, livePair, nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  if (!position) return { shouldClose: false, reason: null, telemetry: null };

  // Rule 0: No data after retries => close immediately
  if (!livePair || !(Number(livePair.priceUsd) > 0)) {
    return {
      shouldClose: true,
      rule: 'NO_DATA',
      reason: 'אין נתוני שוק אחרי 3 ניסיונות — פוזיציה שאי אפשר למדוד לא מחזיקים',
      telemetry: { volRatio: 0, liqRatio: 0, priceRatio: 0 },
    };
  }

  const vol24 = Number(livePair.volumeH24) || 0;
  const vol6 = Number(livePair.volumeH6) || 0;
  const avg6h = vol24 / 4;
  const volRatio = avg6h > 0 ? vol6 / avg6h : 0;
  const liq = Number(livePair.liquidityUsd) || 0;
  const liqRatio = position.entryLiquidityUsd > 0 ? liq / position.entryLiquidityUsd : 1;
  const price = Number(livePair.priceUsd);
  const priceRatio = position.entryPrice > 0 ? price / position.entryPrice : 1;
  const unrealizedPct = (priceRatio - 1) * 100;

  const telemetry = {
    volRatio: round3(volRatio),
    liqRatio: round3(liqRatio),
    priceRatio: round3(priceRatio),
    unrealizedPct: round2(unrealizedPct),
    priceUsd: price,
    liquidityUsd: round2(liq),
    volumeH6: round2(vol6),
    avg6h: round2(avg6h),
  };

  // Rule 1 (Primary): Volume Death — 6h vol < 20% of 6h average
  if (avg6h > 0 && volRatio < filters.volumeRatioMin) {
    return {
      shouldClose: true,
      rule: 'VOLUME_DEATH',
      reason: `מוות מחזור: יחס 6ש׳ ${volRatio.toFixed(2)} < ${filters.volumeRatioMin} (vol6h $${Math.round(vol6).toLocaleString('en-US')} מול ממוצע $${Math.round(avg6h).toLocaleString('en-US')})`,
      telemetry,
    };
  }

  // Rule 2 (Backstop): Liquidity Pull > 40%
  if (position.entryLiquidityUsd > 0 && liq < position.entryLiquidityUsd * filters.liquidityKeepMin) {
    return {
      shouldClose: true,
      rule: 'LIQUIDITY_PULL',
      reason: `משיכת נזילות (Rug): $${Math.round(liq).toLocaleString('en-US')} מול כניסה $${Math.round(position.entryLiquidityUsd).toLocaleString('en-US')} (${Math.round(liqRatio * 100)}%)`,
      telemetry,
    };
  }

  // Rule 3 (Backstop): Hard Stop -35%
  if (price < position.entryPrice * filters.hardStopRatio) {
    return {
      shouldClose: true,
      rule: 'HARD_STOP_35',
      reason: `Hard Stop -35%: מחיר $${price.toPrecision(5)} מול כניסה $${position.entryPrice.toPrecision(5)} (${unrealizedPct.toFixed(1)}%)`,
      telemetry,
    };
  }

  return { shouldClose: false, rule: 'HOLD', reason: null, telemetry };
}

export function seatRiskClosePosition(state, livePair, decision, nowMs = Date.now(), filters = LAUNCH_DESK_FILTERS) {
  const pos = state.position;
  if (!pos) return null;

  const exitRawPrice = Number(livePair?.priceUsd) || pos.entryPrice * filters.hardStopRatio;
  const exitLiq = Number(livePair?.liquidityUsd) || pos.entryLiquidityUsd;
  const exitSlipPct = exitLiq > 0 ? Math.min(0.10, (pos.filledUsd / exitLiq) * 1.5 + 0.005) : 0.02;
  const exitPrice = exitRawPrice * (1 - exitSlipPct);

  const grossValueOut = pos.netInvestedUsd * (exitPrice / Math.max(1e-12, pos.entryPrice));
  const exitFeeUsd = Math.max(filters.feeRate * grossValueOut, filters.minFeeUsd) + filters.solanaPriorityGasUsd;
  const netProceedsUsd = Math.max(0, grossValueOut - exitFeeUsd);

  const grossPnlUsd = round2(pos.filledUsd * (exitRawPrice / Math.max(1e-12, pos.rawEntryPrice) - 1));
  const preTaxNetPnlUsd = round2(netProceedsUsd - pos.filledUsd);
  const totalFrictionUsd = round2(Math.max(0, grossPnlUsd - preTaxNetPnlUsd));

  // Apply 25% Israeli Capital Gains Tax with loss-carryforward offsetting
  const tax = applyIsraeliTaxAccounting(state, preTaxNetPnlUsd, filters);

  state.freeCashUsd = round2(state.freeCashUsd + netProceedsUsd - tax.incrementalIsraeliTaxUsd);
  state.grossPnlUsd = round2((state.grossPnlUsd || 0) + grossPnlUsd);
  state.totalFeesAndSlipUsd = round2((state.totalFeesAndSlipUsd || 0) + totalFrictionUsd);
  state.stats.tradesClosed++;
  if (preTaxNetPnlUsd >= 0) state.stats.winners++;
  else state.stats.losers++;

  const heldMin = Math.max(1, Math.round((nowMs - pos.openedAt) / 60000));
  addToBench(state.bench, pos.contract, 'post_close', pos.ticker, nowMs, filters);
  state.position = null;
  state.heartbeat = nowMs;

  const record = {
    at: nowMs,
    seat: 'RISK',
    action: 'CLOSE',
    ticker: pos.ticker,
    contract: pos.contract,
    rule: decision.rule,
    reason: decision.reason,
    heldMin,
    filledUsd: pos.filledUsd,
    grossPnlUsd,
    preTaxNetPnlUsd,
    israeliTaxUsd: tax.incrementalIsraeliTaxUsd,
    afterTaxPnlUsd: tax.afterTaxPnlUsd,
    returnPct: round2((preTaxNetPnlUsd / pos.filledUsd) * 100),
    text: `סגירה (${decision.rule}) · ${pos.ticker} אחרי ${heldMin} דק׳ · לפני מס: ${preTaxNetPnlUsd >= 0 ? '+' : ''}$${preTaxNetPnlUsd} (${round1((preTaxNetPnlUsd / pos.filledUsd) * 100)}%) · אחרי מס ישראל 25%: ${tax.afterTaxPnlUsd >= 0 ? '+' : ''}$${tax.afterTaxPnlUsd} · ${decision.reason}`,
  };
  state.journal.unshift(record);
  if (state.journal.length > 120) state.journal.length = 120;
  state.seatHealth.RISK = { ok: true, lastAt: nowMs, note: `נסגר ${pos.ticker} (${decision.rule})` };
  return record;
}

// ============================================================================
// SEAT 0: CHIEF — Supervision, Heartbeat Watchdog & Verified Israeli Tax Report
// ============================================================================

export function seatChiefReport(state, nowMs = Date.now()) {
  const hbAgeMin = state.heartbeat ? round1((nowMs - state.heartbeat) / 60000) : 999;
  const riskDead = hbAgeMin > 10;
  const openPosValue = state.position ? Number(state.position.filledUsd) || 0 : 0;
  const totalNetEquityAfterTax = round2((Number(state.freeCashUsd) || 0) + openPosValue);
  const netAfterTaxPnlUsd = round2(totalNetEquityAfterTax - (Number(state.initialBankUsd) || 1000));
  const netAfterTaxPct = state.initialBankUsd > 0 ? round2((netAfterTaxPnlUsd / state.initialBankUsd) * 100) : 0;
  const trades = state.stats?.tradesClosed || 0;
  const winRatePct = trades > 0 ? round1(((state.stats.winners || 0) / trades) * 100) : 0;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    heartbeatAgeMin: hbAgeMin,
    riskWatchdogOk: !riskDead,
    alert: riskDead ? '⚠️ risk.py Heartbeat ישן מ-10 דקות! RISK חייב לנטר ידנית — עצור כניסות חדשות!' : null,
    initialBankUsd: state.initialBankUsd,
    freeCashUsd: state.freeCashUsd,
    taxReserveIsrael25Usd: state.taxReserveUsd,
    realizedTaxableNetUsd: state.realizedTaxableNetUsd,
    netAfterTaxEquityUsd: totalNetEquityAfterTax,
    netAfterTaxPnlUsd,
    netAfterTaxPct,
    grossPnlUsd: state.grossPnlUsd || 0,
    totalFeesAndSlipUsd: state.totalFeesAndSlipUsd || 0,
    tradesClosed: trades,
    winRatePct,
    activeBenchCount: Object.values(state.bench || {}).filter((b) => b.until > nowMs).length,
  };
}

// ============================================================================
// REAL-DATA HISTORICAL LAUNCH REPLAY (REAL GECKOTERMINAL 5m OHLCV LAUNCHES)
// Compares Naive Hold vs 6-Seat Desk vs 2x Cost Stress AFTER Israeli 25% Tax!
// ============================================================================

export function replayRealSolanaLaunches(poolRecords, { initialBankUsd = 1000, costMultiplier = 1.0, mode = 'six_seat_desk' } = {}) {
  const filters = {
    ...LAUNCH_DESK_FILTERS,
    feeRate: LAUNCH_DESK_FILTERS.feeRate * costMultiplier,
    minFeeUsd: LAUNCH_DESK_FILTERS.minFeeUsd * costMultiplier,
    solanaPriorityGasUsd: LAUNCH_DESK_FILTERS.solanaPriorityGasUsd * costMultiplier,
  };

  const state = createInitialDeskState(initialBankUsd);
  const trades = [];
  let peakEq = initialBankUsd;
  let maxDdPct = 0;

  for (const rec of poolRecords || []) {
    const bars = rec.bars5m || [];
    if (bars.length < 18) continue;

    // Entry bar: after initial launch stabilization (bar index 4 = ~20 min post-pool start, matching 10m+ filter)
    const entryIdx = Math.min(4, Math.floor(bars.length / 4));
    const entryBar = bars[entryIdx];
    const entryPrice = Number(entryBar.o);
    if (!(entryPrice > 0)) continue;

    // In 6-seat desk mode, enforce SCAN + VET filters strictly!
    if (mode === 'six_seat_desk') {
      if (rec.vetKilled) continue;
      if ((rec.liquidityUsd || 0) < filters.minLiquidityUsd) continue;
      if ((rec.volumeH24 || 0) < filters.minVolume24hUsd) continue;
      if ((rec.tradesH24 || 0) < filters.minTrades24h) continue;
    }

    const freeBank = state.freeCashUsd;
    const stakeFrac = mode === 'naive_hold' ? 0.12 : (rec.verdict === 'PASS_PARTIAL' ? 0.03 : 0.06);
    const liqCap = Math.max(30, (rec.liquidityUsd || 15000) * filters.maxPoolLiqPct);
    const dollars = Math.min(freeBank * stakeFrac, liqCap);
    if (dollars < 22) continue;

    const entryFee = Math.max(filters.feeRate * dollars, filters.minFeeUsd) + filters.solanaPriorityGasUsd;
    const slipPct = Math.min(0.08, (dollars / Math.max(5000, rec.liquidityUsd || 15000)) * 1.5 * costMultiplier + 0.004 * costMultiplier);
    const execEntryPrice = entryPrice * (1 + slipPct);
    const netIn = Math.max(0, dollars - entryFee);

    // Walk forward bar-by-bar on REAL 5-minute OHLCV candles
    let exitIdx = bars.length - 1;
    let exitPriceRaw = Number(bars[exitIdx].c);
    let exitRule = 'WINDOW_END';

    if (mode === 'six_seat_desk') {
      // Faithfully mirrors `risk.py` polling every 5 minutes (bar.c) + Hold Rules ("Hold through +50%, mark at +60% and let it run")
      let peakClose = execEntryPrice;
      for (let i = entryIdx + 1; i < bars.length; i++) {
        const b = bars[i];
        const px = Number(b.c);
        if (px > peakClose) peakClose = px;

        // 1. Hard Stop -35% on 5-minute polling check (`risk.py` runs every 300s)
        if (px <= execEntryPrice * filters.hardStopRatio) {
          exitIdx = i;
          exitPriceRaw = px;
          exitRule = 'HARD_STOP_35';
          break;
        }

        // 2. Volume Death rule (`vol_h6 / (vol_h24 / 4) < 0.20`) once >= 12 bars (~1h) held
        //    Hold Rule: never panic-cut a live runner while price is still climbing strongly above +50% unless volume truly dies!
        if (i >= entryIdx + 12) {
          let recentVol = 0;
          for (let k = i - 5; k <= i; k++) recentVol += Number(bars[k].v) || 0;
          let baseVol = 0;
          const baseStart = Math.max(0, i - 47);
          const baseLen = i - baseStart + 1;
          for (let k = baseStart; k <= i; k++) baseVol += Number(bars[k].v) || 0;
          const avg6Vol = baseLen > 0 ? (baseVol / baseLen) * 6 : 0;
          const vRatio = avg6Vol > 0 ? recentVol / avg6Vol : 0;
          if (vRatio < filters.volumeRatioMin) {
            exitIdx = i;
            exitPriceRaw = px;
            exitRule = 'VOLUME_DEATH';
            break;
          }
        }
      }
    }

    const exitSlip = slipPct;
    const execExitPrice = Math.max(0, exitPriceRaw * (1 - exitSlip));
    const grossOut = netIn * (execExitPrice / Math.max(1e-12, execEntryPrice));
    const exitFee = Math.max(filters.feeRate * grossOut, filters.minFeeUsd) + filters.solanaPriorityGasUsd;
    const netOut = Math.max(0, grossOut - exitFee);

    const grossPnlUsd = round2(dollars * (exitPriceRaw / entryPrice - 1));
    const preTaxNetPnlUsd = round2(netOut - dollars);
    const tax = applyIsraeliTaxAccounting(state, preTaxNetPnlUsd, filters);

    state.freeCashUsd = round2(state.freeCashUsd - dollars + netOut - tax.incrementalIsraeliTaxUsd);
    state.grossPnlUsd = round2(state.grossPnlUsd + grossPnlUsd);
    state.totalFeesAndSlipUsd = round2(state.totalFeesAndSlipUsd + Math.max(0, grossPnlUsd - preTaxNetPnlUsd));

    if (state.freeCashUsd > peakEq) peakEq = state.freeCashUsd;
    const dd = peakEq > 0 ? ((peakEq - state.freeCashUsd) / peakEq) * 100 : 0;
    if (dd > maxDdPct) maxDdPct = dd;

    trades.push({
      ticker: rec.ticker,
      contract: rec.contract,
      dollars: round2(dollars),
      exitRule,
      barsHeld: exitIdx - entryIdx,
      grossPnlUsd,
      preTaxNetPnlUsd,
      israeliTaxUsd: tax.incrementalIsraeliTaxUsd,
      afterTaxPnlUsd: tax.afterTaxPnlUsd,
      returnPct: round2((preTaxNetPnlUsd / dollars) * 100),
    });
  }

  const wins = trades.filter((t) => t.preTaxNetPnlUsd > 0);
  const losses = trades.filter((t) => t.preTaxNetPnlUsd <= 0);
  const sumWin = wins.reduce((s, t) => s + t.preTaxNetPnlUsd, 0);
  const sumLoss = losses.reduce((s, t) => s + Math.abs(t.preTaxNetPnlUsd), 0);
  const avgWinPct = wins.length ? wins.reduce((s, t) => s + t.returnPct, 0) / wins.length : 0;
  const avgLossPct = losses.length ? losses.reduce((s, t) => s + Math.abs(t.returnPct), 0) / losses.length : 0;
  const pf = sumLoss > 0 ? Math.min(9.99, sumWin / sumLoss) : (sumWin > 0 ? 9.99 : 0);
  const preTaxTotalPnlUsd = round2(trades.reduce((s, t) => s + t.preTaxNetPnlUsd, 0));
  const afterTaxTotalPnlUsd = round2(state.freeCashUsd - initialBankUsd);

  return {
    mode,
    costMultiplier,
    initialBankUsd,
    tradesCount: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length ? round1((wins.length / trades.length) * 100) : 0,
    avgWinPct: round1(avgWinPct),
    avgLossPct: round1(avgLossPct),
    asymmetryRatio: avgLossPct > 0 ? round2(avgWinPct / avgLossPct) : 0,
    profitFactor: round2(pf),
    grossPnlUsd: round2(state.grossPnlUsd),
    totalFeesAndSlipUsd: round2(state.totalFeesAndSlipUsd),
    preTaxNetPnlUsd: preTaxTotalPnlUsd,
    israeliTax25Usd: round2(state.taxReserveUsd),
    afterTaxNetPnlUsd: afterTaxTotalPnlUsd,
    afterTaxReturnPct: round2((afterTaxTotalPnlUsd / initialBankUsd) * 100),
    finalAfterTaxEquityUsd: round2(state.freeCashUsd),
    maxDrawdownPct: round2(maxDdPct),
    sampleTrades: trades.slice(0, 12),
  };
}

function round1(n) { return Math.round((Number(n) || 0) * 10) / 10; }
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function round3(n) { return Math.round((Number(n) || 0) * 1000) / 1000; }
