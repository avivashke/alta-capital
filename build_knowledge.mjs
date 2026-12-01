import { readFileSync, writeFileSync } from 'fs';

let state = JSON.parse(readFileSync('data/state.json', 'utf8'));
const botProfitability = JSON.parse(readFileSync('data/research/bot-profitability.json', 'utf8'));
const rows = botProfitability.rows || [];

const learning = {
  strategyPerformance: {},
  lessons: state.knowledge?.lessons || [],
  facts: state.knowledge?.facts || [],
  lastUpdated: new Date().toISOString(),
  totalBotsAnalyzed: rows.length
};

learning.buildPerformanceIndex = function() {
  for (const row of rows) {
    const key = row.strategyId + '|' + row.tf + '|' + row.symbol;
    if (!this.strategyPerformance[key]) {
      this.strategyPerformance[key] = { trades: 0, pfSum: 0, winRate: 0, profitable: 0 };
    }
    const entry = this.strategyPerformance[key];
    entry.trades += (row.oos?.trades || 0);
    entry.pfSum += (row.oos?.profitFactor || 0);
    if (row.oos?.profitFactor && row.oos.profitFactor > 1.0) entry.profitable++;
    entry.winRate = row.oos ? row.oos.winRate / 100 : 0;
  }
  for (const key of Object.keys(this.strategyPerformance)) {
    const entry = this.strategyPerformance[key];
    entry.pfAvg = entry.pfSum / Object.keys(this.strategyPerformance).length;
    entry.successRate = entry.profitable / Object.keys(this.strategyPerformance).length;
  }
}

learning.generateLessons = function() {
  const newLessons = [];
  const successful = rows.filter(r => r.liveStatus === 'active-tuned' && (r.oos?.profitFactor || 0) > 1.5);
  for (const bot of successful.slice(0, 3)) {
    newLessons.push('Successful: ' + bot.botId + ' on ' + bot.symbol + ' ' + bot.tf + ' PF=' + (bot.oos?.profitFactor || 0).toFixed(2));
  }
  const failed = rows.filter(r => r.liveStatus === 'disabled');
  for (const bot of failed.slice(0, 3)) {
    newLessons.push('Disabled: ' + bot.botId + ' on ' + bot.symbol + ' ' + bot.tf + ' PF=' + (bot.oos?.profitFactor || 0).toFixed(2));
  }
  return newLessons;
}

learning.generateFacts = function() {
  const newFacts = [];
  const bestStrategy = rows.reduce((best, current) =>
    (current.oos?.profitFactor || 0) > (best.oos?.profitFactor || 0) ? current : best
  );
  if (bestStrategy.botId) {
    newFacts.push('Best: ' + bestStrategy.botId + ' PF=' + (bestStrategy.oos?.profitFactor || 0).toFixed(2));
  }
  const tfCounts = {};
  for (const row of rows) {
    tfCounts[row.tf] = (tfCounts[row.tf] || 0) + 1;
  }
  const mostCommonTf = Object.entries(tfCounts).sort((a, b) => b[1] - a[1])[0];
  if (mostCommonTf) {
    newFacts.push('Most common TF: ' + mostCommonTf[0] + ' (' + mostCommonTf[1] + ')');
  }
  return newFacts;
}

learning.buildPerformanceIndex();
learning.lessons = learning.generateLessons();
learning.facts = learning.generateFacts();

state.knowledge = learning;
writeFileSync('data/state.json', JSON.stringify(state, null, 2));
console.log('✓ Knowledge learning updated');
console.log('Entries:', Object.keys(learning.strategyPerformance).length);
console.log('Lessons:', learning.lessons.length);
console.log('Facts:', learning.facts.length);