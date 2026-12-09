// Nostro is not an investment account, and an investment account is not nostro.
//
// A daily bot at 0.6% risk with ~15 trades a year cannot reach an 8–10% target in
// a challenge window, and when profit does build, one trade can pass the 50%
// consistency rule. So the two books need different construction:
//
//   · Investment track — the daily portfolio, run in shadow on the same code
//     against IBKR/Alpaca (equities) and Bybit/Binance (crypto) until order-to-fill
//     agreement is stable.
//   · Nostro track — a book built for the challenge target: more trades, a cap on
//     the weight of the best trade, and an explicit time-to-target.
//
// No money goes to a prop firm until this module says the book is viable.

export const NOSTRO_RULES = Object.freeze({
  defaultTargetPct: 10,
  defaultWindowDays: 90,
  perTradeRiskPct: 0.6,       // the strict daily risk the proof already used
  maxBestTradeSharePct: 50,   // FTMO / The5ers consistency rule
  minTradesInWindow: 8,
  maxExpectancyR: 0.6,        // nothing credible above this on a daily book
  challengeFeeUsd: 540,
});

/**
 * Solve the challenge book from the measured edge.
 * `largestTradeR` is the biggest winner in R; the consistency rule is scored on
 * the share that trade takes of total profit.
 */
export function buildChallengeBook({
  targetPct = NOSTRO_RULES.defaultTargetPct,
  windowDays = NOSTRO_RULES.defaultWindowDays,
  riskPerTradePct = NOSTRO_RULES.perTradeRiskPct,
  tradesPerYear = 15,
  expectancyR = 0.21,
  winRate = 0.45,
  payoffRatio = 2,
  largestTradeR = 3,
  maxBestTradeSharePct = NOSTRO_RULES.maxBestTradeSharePct,
  challengeFeeUsd = NOSTRO_RULES.challengeFeeUsd,
  accountSize = 100000,
} = {}) {
  const target = Math.max(0.1, Number(targetPct) || 0);
  const risk = Math.max(0.01, Number(riskPerTradePct) || 0);
  const exp = Number(expectancyR) || 0;
  const perYear = Math.max(1, Number(tradesPerYear) || 1);
  const expectedTrades = +((perYear * Math.max(1, Number(windowDays) || 1)) / 365).toFixed(1);
  const profitPerTradePct = risk * exp;
  const requiredTrades = profitPerTradePct > 0 ? +(target / profitPerTradePct).toFixed(1) : Infinity;
  const timeToTargetDays = Number.isFinite(requiredTrades)
    ? +((requiredTrades / perYear) * 365).toFixed(0)
    : null;

  // Expected total profit in R and the best trade's share of it.
  const n = Math.max(1, Math.ceil(expectedTrades));
  const totalR = n * (Number(winRate) * Number(payoffRatio) - (1 - Number(winRate)));
  const bestSharePct = totalR > 0
    ? +((Number(largestTradeR) / totalR) * 100).toFixed(1)
    : null;

  // How many trades are needed before the best trade is under the cap.
  let tradesForConsistency = null;
  for (let k = 2; k <= 400; k++) {
    const total = k * (Number(winRate) * Number(payoffRatio) - (1 - Number(winRate)));
    if (total > 0 && (Number(largestTradeR) / total) * 100 <= maxBestTradeSharePct) {
      tradesForConsistency = k;
      break;
    }
  }

  const blockers = [];
  if (!(exp > 0)) blockers.push('תוחלת לא חיובית — אין ספר נוסטרו');
  if (!Number.isFinite(requiredTrades) || requiredTrades > 400) blockers.push('יעד לא ניתן להשגה בסיכון הזה');
  if (expectedTrades < NOSTRO_RULES.minTradesInWindow) {
    blockers.push(`מעט מדי עסקאות בחלון (${expectedTrades} מתוך ${NOSTRO_RULES.minTradesInWindow} מינימום)`);
  }
  if (Number.isFinite(requiredTrades) && expectedTrades < requiredTrades) {
    blockers.push(`נדרשות ${requiredTrades} עסקאות ל-${target}% אבל בחלון יש ${expectedTrades}`);
  }
  if (bestSharePct != null && bestSharePct > maxBestTradeSharePct) {
    blockers.push(`עסקה מובילה ${bestSharePct}% מהרווח — מעל תקרת העקביות ${maxBestTradeSharePct}%`);
  }
  if (timeToTargetDays != null && timeToTargetDays > Number(windowDays)) {
    blockers.push(`זמן עד ליעד ${timeToTargetDays} יום ארוך מהחלון ${windowDays}`);
  }
  if (exp > NOSTRO_RULES.maxExpectancyR) blockers.push(`תוחלת ${exp}R אינה אמינה על ספר יומי`);

  const viable = blockers.length === 0;
  const feeToTargetRatio = viable && requiredTrades > 0
    ? +(challengeFeeUsd / (accountSize * target / 100)).toFixed(3)
    : null;

  return {
    targetPct: target,
    windowDays: Number(windowDays),
    riskPerTradePct: risk,
    expectancyR: exp,
    expectedTrades,
    requiredTrades: Number.isFinite(requiredTrades) ? requiredTrades : null,
    requiredExpectancyR: expectedTrades > 0 ? +(target / (expectedTrades * risk)).toFixed(3) : null,
    timeToTargetDays,
    bestTradeSharePct: bestSharePct,
    tradesForConsistency,
    challengeFeeUsd,
    feeToTargetRatio,
    // Expected value of paying a challenge fee: no payout until the target is hit.
    expectedValueUsd: viable ? Math.round((accountSize * target / 100) * 0.8 - challengeFeeUsd) : -challengeFeeUsd,
    verdict: viable ? 'CHALLENGE_VIABLE' : 'NOT_VIABLE',
    label: viable
      ? '🏆 הספר בנוי ליעד האתגר'
      : '⛔ הספר לא מתאים לאתגר נוסטרו — הכסף יישרף על דמי האתגר',
    blockers,
  };
}

/**
 * The investment route: the daily book runs in shadow on the same code against a
 * real broker API until order-to-fill agreement is stable, then it may take
 * capital. Returns the ordered checklist and what is still missing.
 */
export function buildInvestmentTrack({
  legs = [],
  shadowDaysRequired = 20,
  shadowDaysDone = 0,
  fillAgreementPct = 0,
  brokers = { equities: 'interactivebrokers', crypto: 'bybit' },
} = {}) {
  const dailyLegs = (legs || []).filter((l) => ['1d', '1w'].includes(l.tf || '1d'));
  const gates = [
    {
      id: 'daily-only',
      label: 'התיק היומי בלבד (1d/1w)',
      done: dailyLegs.length > 0 && dailyLegs.length === (legs || []).length,
      detail: `${dailyLegs.length} רגליים יומיות מתוך ${(legs || []).length}`,
    },
    {
      id: 'shadow-days',
      label: `צל על אותו קוד מול API אמיתי (${shadowDaysRequired} ימים)`,
      done: Number(shadowDaysDone) >= Number(shadowDaysRequired),
      detail: `${shadowDaysDone}/${shadowDaysRequired} ימי צל`,
    },
    {
      id: 'fill-agreement',
      label: 'התאמת פקודה למילוי יציבה (≥95%)',
      done: Number(fillAgreementPct) >= 95,
      detail: `${fillAgreementPct}% התאמה`,
    },
    {
      id: 'brokers',
      label: 'ברוקר מניות וקריפטו מוגדרים בנפרד',
      done: !!brokers.equities && !!brokers.crypto && brokers.equities !== brokers.crypto,
      detail: `${brokers.equities} · ${brokers.crypto}`,
    },
  ];
  const open = gates.filter((g) => !g.done);
  return {
    track: 'investment',
    gates,
    ready: open.length === 0,
    open: open.map((g) => g.id),
    label: open.length === 0
      ? '✅ התיק היומי מוכן להון השקעות'
      : `🧪 צל בלבד — חסר: ${open.map((g) => g.label).join(' · ')}`,
    note: 'נוסטרו מנוהל בספר נפרד; חשבון השקעות לא נוגע בספר האתגר.',
  };
}

/** Which nostro legs are truly qualified as a standalone account (usually none). */
export function standaloneNostroLegs(audits = []) {
  const qualified = (audits || []).filter((a) => a?.nostro?.verdict === 'QUALIFIED_NOSTRO');
  return {
    count: qualified.length,
    ids: qualified.map((a) => a.botId || a.id),
    verdict: qualified.length ? 'QUALIFIED_NOSTRO' : 'NO_STANDALONE_NOSTRO',
    note: qualified.length
      ? 'קיימות רגליים שעברו אתגר כחשבון בודד'
      : 'אף בוט לא כשיר לנוסטרו כחשבון בודד — נוסטרו רק כספר אתגר שנבנה ליעד',
  };
}
