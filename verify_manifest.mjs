import { readFileSync } from 'fs';

const manifest = JSON.parse(readFileSync('data/research/bot-connection-manifest.json', 'utf8'));
const rows = JSON.parse(readFileSync('data/research/bot-profitability.json', 'utf8')).rows || [];

console.log('=== VERIFYING 10 CONNECTION PROPOSALS ===\n');

const proposals = manifest.connectionProposals;
const requiredFields = ['botId', 'symbol', 'timeframe', 'platform', 'brokerType', 'connector', 'accountType', 
  'maxDrawdownPct', 'positionSizePercent', 'stopLossPct', 'takeProfitPct',
  'deploymentChecklist', 'goLiveCriteria', 'brokerConfig'];

let allValid = true;
proposals.forEach((p, i) => {
  const missing = requiredFields.filter(f => !p[f]);
  if (missing.length > 0) {
    console.log('Proposal ' + (i+1) + ' (' + p.botId + '): missing ' + missing.join(', '));
    allValid = false;
  } else {
    console.log('Proposal ' + (i+1) + ' (' + p.botId + ') | ' + p.symbol + ' ' + p.timeframe + ' | ' + p.platform);
  }
});

const platforms = [...new Set(proposals.map(p => p.platform))];
console.log('\nPlatforms: ' + platforms.join(', '));

console.log('Deployment checklists present in all:', proposals.every(p => p.deploymentChecklist && p.deploymentChecklist.verificationSteps));

const qualifiedIds = proposals.map(p => p.botId);
const statuses = rows.filter(r => qualifiedIds.includes(r.botId) && r.liveStatus === 'qualified-for-connection');
console.log('\nQualified bot statuses in profitability JSON: ' + statuses.length + ' bots with liveStatus=qualified-for-connection');

console.log('\n=== SUMMARY ===');
console.log('Total proposals: ' + proposals.length);
console.log('Average profit factor: ' + manifest.summary.averageProfitFactor);
console.log('Average expectancy: ' + manifest.summary.averageExpectancy + 'R');
console.log('Average win rate: ' + manifest.summary.averageWinRate + '%');
console.log('All proposals valid:', allValid);

// Check go-live criteria details
console.log('\nGo-live criteria sample (proposal 1):');
try { console.log(JSON.stringify(proposals[0].goLiveCriteria, null, 2)); } catch(e) { console.log('Error:', e.message); }

// Check risk params
console.log('\nRisk params sample (proposal 1):');
try { console.log(JSON.stringify({ maxDrawdownPct: proposals[0].maxDrawdownPct, positionSizePercent: proposals[0].positionSizePercent, stopLossPct: proposals[0].stopLossPct, takeProfitPct: proposals[0].takeProfitPct }, null, 2)); } catch(e) { console.log('Error:', e.message); }

// Deployment checklist sample
console.log('\nDeployment checklist sample (proposal 1):');
try { console.log(JSON.stringify(proposals[0].deploymentChecklist, null, 2)); } catch(e) { console.log('Error:', e.message); }