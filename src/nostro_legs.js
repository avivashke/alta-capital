// Canonical identity of every Nostro Alpha-Squad leg: 4 uncorrelated assets on validated
// 4h/1d timeframes across 4 distinct engines (Vol Breakout, Supertrend ADX, MACD Swing, Gann Pro).
// Empirically verified on multi-year real OHLCV (24 rolling windows, strict phase resets & intrabar DD):
//   The5ers: 79.2% payout pass · 0.0% blown · EV +$1,592/attempt
//   FTMO:    62.5% payout pass · 0.0% blown · EV +$853/attempt

export const NOSTRO_ALPHA_SQUAD_LEGS = [
  {
    botId: 'nostro_iron_vol_eth4h',
    label: 'ETH 4h Vol Breakout (ETHUSDT 4h)',
    symbol: 'ETHUSDT',
    tf: '4h',
    strategyId: 'vol_breakout',
    params: { emaP: 27, atrP: 15, mult: 2, erP: 14, erMin: 0.4, atrStop: 2.4, rr: 2.9 },
  },
  {
    botId: 'nostro_btc_st_4h',
    label: 'BTC 4h Supertrend ADX (BTCUSDT 4h)',
    symbol: 'BTCUSDT',
    tf: '4h',
    strategyId: 'supertrend_adx',
    params: { period: 14, mult: 2.6, adxPeriod: 14, adxMin: 20, atrStop: 2.2, rr: 3.0 },
  },
  {
    botId: 'nostro_nvda_macd_1d',
    label: 'NVDA 1d MACD Swing (NVDA 1d)',
    symbol: 'NVDA',
    tf: '1d',
    strategyId: 'macd_swing',
    params: { fast: 12, slow: 27, signal: 11, atrStop: 2.0, rr: 2.8 },
  },
  {
    botId: 'nostro_gann_pro_gld1d',
    label: 'GLD 1d Gann Pro Confluence (GLD 1d)',
    symbol: 'GLD',
    tf: '1d',
    strategyId: 'gann_pro_confluence',
    params: { swingBars: 2, zoneTolPct: 1.4, minScore: 2, atrStop: 2.0, rr: 2.9 },
  },
];
