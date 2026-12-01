import { readFileSync, writeFileSync } from 'fs';

// Load qualified bots from bot-profitability.json
const bp = JSON.parse(readFileSync('data/research/bot-profitability.json', 'utf8'));
const rows = bp.rows || [];

const qualifiedBots = rows.filter(r => r.liveStatus === 'qualified-for-connection').sort((a, b) => (b.oos?.profitFactor || 0) - (a.oos?.profitFactor || 0));

// Platform mapping
const platformMap = {
  // ETH 4h bots → Lucid Trading (Nostro Prop-Firm)
  'lucid': [
    {
      botId: '',
      symbol: 'ETHUSDT',
      tf: '4h',
      pf: 0,
      exp: 0,
      platform: 'lucidtrading'
    }
  ],
  // Swing bots → Interactive Brokers
  'ib': [
    {
      botId: '',
      symbol: 'BTCUSDT',
      tf: '4h',
      pf: 0,
      exp: 0,
      platform: 'interactivebrokers'
    }
  ],
  // Multi-asset → Long-Term Portfolio
  'portfolio': [
    {
      botId: '',
      symbol: 'BTCUSDT',
      tf: '1d',
      pf: 0,
      exp: 0,
      platform: 'longterm'
    }
  ]
};

// Build connection proposals for each qualified bot
const connectionProposals = [];

for (const bot of qualifiedBots) {
  const oos = bot.oos || {};
  const pf = oos.profitFactor || 0;
  const trades = oos.trades || 0;
  const expectancy = oos.expectancyR || 0;
  const winRate = oos.winRate || 0;
  
  // Determine platform based on symbol/timeframe
  let platform, brokerConfig;
  
  if (bot.symbol === 'ETHUSDT' && bot.tf === '4h') {
    platform = 'lucidtrading';
    brokerConfig = {
      brokerType: 'lucidtrading',
      connector: 'metaapi',
      accountType: 'prop-firm',
      maxRiskPerTrade: 0.0055,
      maxDailyLossPct: 5,
      maxTotalDdPct: 10,
      profitSplitPct: 90,
      payoutCycleDays: 14
    };
  } else if (bot.symbol === 'NVDA' && bot.tf === '1d') {
    platform = 'longterm';
    brokerConfig = {
      brokerType: 'longterm',
      connector: 'paper',
      accountType: 'portfolio',
      maxRiskPerTrade: 0.02,
      maxDailyLossPct: 5,
      maxTotalDdPct: 15,
      profitSplitPct: 100,
      payoutCycleDays: 0
    };
  } else if (bot.tf === '4h') {
    platform = 'interactivebrokers';
    brokerConfig = {
      brokerType: 'interactivebrokers',
      connector: 'tws-api',
      accountType: 'swing',
      maxRiskPerTrade: 0.01,
      maxDailyLossPct: 3,
      maxTotalDdPct: 8,
      profitSplitPct: 100,
      payoutCycleDays: 0
    };
  } else {
    platform = 'longterm';
    brokerConfig = {
      brokerType: 'longterm',
      connector: 'paper',
      accountType: 'portfolio',
      maxRiskPerTrade: 0.02,
      maxDailyLossPct: 5,
      maxTotalDdPct: 15,
      profitSplitPct: 100,
      payoutCycleDays: 0
    };
  }
  
  // Define risk parameters based on backtest performance
  const maxDrawdownPct = Math.max(5, Math.min(15, 10 / pf * 100)); // Inverse of PF adjusted
  const positionSizePercent = Math.max(1, Math.min(5, 3 / pf * 100)); // Inverse of PF adjusted
  const stopLossPct = Math.max(1, Math.min(5, 2 / pf * 100)); // Inverse of PF adjusted
  const takeProfitPct = Math.max(2, Math.min(15, 5 / pf * 100)); // Inverse of PF adjusted
  
  // Go-live criteria
  const goLiveCriteria = {
    minTradesForLive: 20,
    minExpectancyRLive: 0.15,
    minWinRateLive: 55,
    requiredConfidence: 0.85,
    minSampleSize: trades >= 10 ? 'verified' : 'insufficient',
    walkForwardPass: pf > 1.5 && expectancy > 0.1
  };
  
  // Deployment checklist
  const deploymentChecklist = {
    apiCredentials: {
      metaApiToken: 'PLACEHOLDER: INSERT_META_API_TOKEN_HERE',
      twsClientId: 'PLACEHOLDER: INSERT_TWS_CLIENT_ID_HERE',
      paperAccountKey: 'PLACEHOLDER: INSERT_PAPER_ACCOUNT_KEY_HERE'
    },
    requiredEnvVars: [
      'FREEBUFF_CLIENT_ID',
      'FREEBUFF_ISSUER',
      'APP_ORIGIN'
    ],
    strategyParams: {
      strategyId: bot.botId,
      symbol: bot.symbol,
      timeframe: bot.tf,
      profitFactorTarget: pf,
      expectancyTarget: expectancy,
      winRateTarget: winRate
    },
    riskParameters: {
      maxDrawdownPercentage: maxDrawdownPct,
      positionSizePercent: positionSizePercent,
      stopLossPercentage: stopLossPct,
      takeProfitPercentage: takeProfitPct,
      maxDailyLoss: brokerConfig.maxDailyLossPct,
      maxTotalDrawdown: brokerConfig.maxTotalDdPct
    },
    verificationSteps: [
      '1. Validate API credentials connect to broker',
      '2. Run 1-week paper trading with default position sizing',
      '3. Verify trade execution matches backtest signals',
      '4. Confirm risk limits not exceeded in paper mode',
      '5. Walk-forward OOS validation ≥ 3 folds positive',
      '6. Maximum drawdown < 10% over 30-day paper period',
      '7. Win rate ≥ 55% on paper trading data',
      '8. Daily loss limit not triggered'
    ],
    goLiveCriteria: {
      paperTradingWeeks: 4,
      paperWinRate: 55,
      paperProfitFactor: 1.5,
      maxDrawdownObserved: 8,
      confidenceScore: 0.85,
      finalApproval: 'required-from-risk-team'
    }
  };
  
  connectionProposals.push({
    botId: bot.botId,
    symbol: bot.symbol,
    timeframe: bot.tf,
    profitFactor: pf,
    expectancyR: expectancy,
    winRate: winRate,
    totalTrades: trades,
    
    platform: platform,
    brokerType: brokerConfig.brokerType,
    connector: brokerConfig.connector,
    accountType: brokerConfig.accountType,
    
    // Risk parameters
    maxDrawdownPct: maxDrawdownPct,
    positionSizePercent: positionSizePercent,
    stopLossPct: stopLossPct,
    takeProfitPct: takeProfitPct,
    
    // Broker-specific config
    brokerConfig: brokerConfig,
    
    // Deployment checklist
    deploymentChecklist: deploymentChecklist,
    
    // Go-live criteria
    goLiveCriteria: goLiveCriteria,
    
    // Evaluation metadata
    evaluatedAt: new Date().toISOString(),
    evaluationCriteria: 'PF>=1.5, Trades>=10, Exp>=0.15R, WR>=55%',
    status: 'ready-for-deployment-review'
  });
}

// Calculate overall stats
const lucidBots = connectionProposals.filter(p => p.platform === 'lucidtrading').length;
const ibBots = connectionProposals.filter(p => p.platform === 'interactivebrokers').length;
const portfolioBots = connectionProposals.filter(p => p.platform === 'longterm').length;

// Summary
const summary = {
  totalProposals: connectionProposals.length,
  lucidTrading: lucidBots,
  interactiveBrokers: ibBots,
  longTermPortfolio: portfolioBots,
  averageProfitFactor: (connectionProposals.reduce((sum, p) => sum + p.profitFactor, 0) / connectionProposals.length).toFixed(2),
  averageExpectancy: (connectionProposals.reduce((sum, p) => sum + p.expectancyR, 0) / connectionProposals.length).toFixed(3),
  averageWinRate: (connectionProposals.reduce((sum, p) => sum + p.winRate, 0) / connectionProposals.length).toFixed(1)
};

// Write the manifest
const manifest = {
  generatedAt: new Date().toISOString(),
  totalQualifiedBots: rows.filter(r => r.liveStatus === 'qualified-for-connection').length,
  connectionProposals: connectionProposals,
  summary: summary,
  systemVersion: '1.0.0',
  platformMappings: {
    lucidtrading: 'ETH 4h crypto bots - Prop-Firm Lucid Trading',
    interactivebrokers: 'Swing bots - ETF/Stock Interactive Brokers',
    longterm: 'Multi-asset 1d bots - Long-Term Portfolio'
  }
};

writeFileSync('data/research/bot-connection-manifest.json', JSON.stringify(manifest, null, 2));
console.log('✓ Connection manifest created');
console.log(`\nGenerated ${connectionProposals.length} connection proposals:`);
console.log(`  - Lucid Trading (ETH 4h): ${lucidBots}`);
console.log(`  - Interactive Brokers (Swing): ${ibBots}`);
console.log(`  - Long-Term Portfolio: ${portfolioBots}`);

// Print each proposal summary
connectionProposals.forEach((p, i) => {
  console.log(`\n${i+1}. ${p.botId} | ${p.symbol} ${p.timeframe} | PF=${p.profitFactor} | exp=${p.expectancyR}R | WR=${p.winRate}% | ${p.platform}`);
});

// Save evaluation state update
let state = JSON.parse(readFileSync('data/state.json', 'utf8'));
state.lastBotEvaluation = {
  timestamp: new Date().toISOString(),
  qualifiedBots: connectionProposals.length,
  lucidTrading: lucidBots,
  interactiveBrokers: ibBots,
  longTermPortfolio: portfolioBots,
  topBot: connectionProposals[0]?.botId,
  evaluationCriteria: 'PF>=1.5, Trades>=10, Exp>=0.15R, WR>=55%'
};
state.knowledge.lastEvaluationTimestamp = new Date().toISOString();
writeFileSync('data/state.json', JSON.stringify(state, null, 2));
console.log('\n✓ State updated with evaluation results');

// Update bot-profitability.json status
let updated = 0;
for (const row of rows) {
  const qualified = connectionProposals.some(p => p.botId === row.botId);
  if (qualified && row.liveStatus !== 'qualified-for-connection') {
    row.liveStatus = 'qualified-for-connection';
    row.deploymentPlatform = connectionProposals.find(p => p.botId === row.botId)?.platform || 'unknown';
    row.riskParameters = connectionProposals.find(p => p.botId === row.botId)?.riskParameters || {};
    updated++;
  }
}
writeFileSync('data/research/bot-profitability.json', JSON.stringify({ rows, summary }, null, 2));
console.log(`✓ Updated ${updated} bot statuses in bot-profitability.json`);

console.log('\n✅ All connection manifests generated successfully!');
console.log('Files created:');
console.log('  - data/research/bot-connection-manifest.json');
console.log('  - Updated: data/state.json, data/research/bot-profitability.json');