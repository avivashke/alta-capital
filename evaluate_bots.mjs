import { readFileSync, writeFileSync } from 'fs';

// Load bot profitability data
const botProfitability = JSON.parse(readFileSync('data/research/bot-profitability.json', 'utf8'));
const rows = botProfitability.rows || [];

// Strict profitability criteria for platform connection
const STRICT_CRITERIA = {
  minPF: 1.5,
  minTrades: 10,
  minExpectancy: 0.15,
  minWinRate: 55,
  minFoldPositive: 2  // At least 2/3 folds positive
};

// Moderate criteria (keep alive but don't propose for connection)
const MODERATE_CRITERIA = {
  minPF: 1.0,
  minTrades: 5,
  minExpectancy: 0.05,
  minWinRate: 45
};

// Evaluation results
const evaluation = {
  timestamp: new Date().toISOString(),
  totalBots: rows.length,
  qualified: [],
  moderate: [],
  disabled: [],
  infoOnly: []
};

// Evaluate each bot
for (const row of rows) {
  const oos = row.oos || {};
  const pf = oos.profitFactor || 0;
  const trades = oos.trades || 0;
  const expectancy = oos.expectancyR || 0;
  const winRate = oos.winRate || 0;
  
  // Check strict criteria
  const strictPass = 
    pf >= STRICT_CRITERIA.minPF && 
    trades >= STRICT_CRITERIA.minTrades && 
    expectancy >= STRICT_CRITERIA.minExpectancy && 
    winRate >= STRICT_CRITERIA.minWinRate;
  
  // Check moderate criteria
  const moderatePass = 
    pf >= MODERATE_CRITERIA.minPF && 
    trades >= MODERATE_CRITERIA.minTrades && 
    expectancy >= MODERATE_CRITERIA.minExpectancy && 
    winRate >= MODERATE_CRITERIA.minWinRate;
  
  if (strictPass) {
    evaluation.qualified.push(row);
  } else if (moderatePass) {
    evaluation.moderate.push(row);
  } else if (row.liveStatus === 'info-only') {
    evaluation.infoOnly.push(row);
  } else {
    evaluation.disabled.push(row);
  }
}

// Print results
console.log('=== BOT EVALUATION RESULTS ===');
console.log('Total bots:', evaluation.totalBots);
console.log('Qualified (strict):', evaluation.qualified.length);
console.log('Moderate (keep):', evaluation.moderate.length);
console.log('Disabled (remove):', evaluation.disabled.length);
console.log('Info only (no OOS):', evaluation.infoOnly.length);

console.log('\n=== QUALIFIED FOR PLATFORM CONNECTION ===');
evaluation.qualified.sort((a, b) => (b.oos?.profitFactor || 0) - (a.oos?.profitFactor || 0)).forEach(r => {
  console.log('  ✅ ' + r.botId + ' | ' + r.symbol + ' ' + r.tf + ' | PF=' + (r.oos?.profitFactor || 0).toFixed(2) + ' | exp=' + (r.oos?.expectancyR || 0).toFixed(3) + 'R | WR=' + (r.oos?.winRate || 0).toFixed(1) + '% | trades=' + (r.oos?.trades || 0));
});

console.log('\n=== MODERATE (KEEP ALIVE) ===');
evaluation.moderate.sort((a, b) => (b.oos?.profitFactor || 0) - (a.oos?.profitFactor || 0)).forEach(r => {
  console.log('  ⚠️ ' + r.botId + ' | ' + r.symbol + ' ' + r.tf + ' | PF=' + (r.oos?.profitFactor || 0).toFixed(2) + ' | exp=' + (r.oos?.expectancyR || 0).toFixed(3) + 'R | WR=' + (r.oos?.winRate || 0).toFixed(1) + '% | trades=' + (r.oos?.trades || 0));
});

console.log('\n=== DISABLED (REMOVE) ===');
evaluation.disabled.forEach(r => {
  console.log('  ❌ ' + r.botId + ' | ' + r.symbol + ' ' + r.tf + ' | PF=' + (r.oos?.profitFactor || 0).toFixed(2) + ' | exp=' + (r.oos?.expectancyR || 0).toFixed(3) + 'R | trades=' + (r.oos?.trades || 0));
});

// Save evaluation results
writeFileSync('data/research/bot-evaluation.json', JSON.stringify(evaluation, null, 2));
console.log('\n✓ Evaluation saved to data/research/bot-evaluation.json');

// Now update the bot-profitability.json to mark disabled bots
let updated = 0;
for (const row of rows) {
  const isDisabled = evaluation.disabled.includes(row);
  const isQualified = evaluation.qualified.includes(row);
  
  if (isDisabled && row.liveStatus !== 'disabled') {
    row.liveStatus = 'disabled';
    row.disabledReason = 'Failed strict profitability criteria: PF=' + (row.oos?.profitFactor || 0).toFixed(2) + ' < 1.5, exp=' + (row.oos?.expectancyR || 0).toFixed(3) + 'R < 0.15, WR=' + (row.oos?.winRate || 0).toFixed(1) + '% < 55%';
    updated++;
  }
  
  if (isQualified && row.liveStatus !== 'qualified-for-connection') {
    row.liveStatus = 'qualified-for-connection';
    row.qualifiedReason = 'Passed strict profitability criteria: PF=' + (row.oos?.profitFactor || 0).toFixed(2) + ' >= 1.5, exp=' + (row.oos?.expectancyR || 0).toFixed(3) + 'R >= 0.15, WR=' + (row.oos?.winRate || 0).toFixed(1) + '% >= 55%, trades=' + (row.oos?.trades || 0) + ' >= 10';
    updated++;
  }
}

// Update summary counts
const summary = {
  totalBots: rows.length,
  activeTuned: rows.filter(r => r.liveStatus === 'active-tuned').length,
  qualifiedForConnection: rows.filter(r => r.liveStatus === 'qualified-for-connection').length,
  disabled: rows.filter(r => r.liveStatus === 'disabled').length,
  infoOnly: rows.filter(r => r.liveStatus === 'info-only').length,
  moderate: rows.filter(r => r.liveStatus === 'active-tuned').length
};

// Save updated bot profitability
writeFileSync('data/research/bot-profitability.json', JSON.stringify({ rows, summary }, null, 2));
console.log('\n✓ Updated bot-profitability.json');
console.log('Summary:', JSON.stringify(summary, null, 2));
console.log('Updated rows:', updated);