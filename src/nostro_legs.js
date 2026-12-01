// Canonical identity of every Nostro alpha-squad leg: the asset and timeframe a
// promoted live desk must trade. Kept in its own tiny module so identity
// validation (src/identity.js) can use it without pulling the proof engine.

export const NOSTRO_ALPHA_SQUAD_LEGS = [
  {
    botId: 'nostro_turbo_gann_nvda',
    label: 'Gann Sq9 Velocity (NVDA 1h)',
    symbol: 'NVDA',
    tf: '1h',
    strategyId: 'gann_swing_sq9',
    params: { lookback: 50, stepDiv: 9, atrStop: 1.3, rr: 3.3 },
  },
  {
    botId: 'nostro_turbo_vol_nvda1h',
    label: 'NVDA Vol Breakout (NVDA 1h)',
    symbol: 'NVDA',
    tf: '1h',
    strategyId: 'vol_breakout',
    params: { emaP: 26, atrP: 18, mult: 1.9, erP: 12, erMin: 0.5, atrStop: 2.3, rr: 3.3 },
  },
  {
    botId: 'nostro_iron_vol_eth4h',
    label: 'ETH 4h Vol Breakout (ETHUSDT 4h)',
    symbol: 'ETHUSDT',
    tf: '4h',
    strategyId: 'vol_breakout',
    params: { emaP: 27, atrP: 15, mult: 2, erP: 14, erMin: 0.4, atrStop: 2.4, rr: 2.9 },
  },
  {
    botId: 'nostro_iron_gann_btc4h',
    label: 'BTC 4h Gann Sq9 (BTCUSDT 4h)',
    symbol: 'BTCUSDT',
    tf: '4h',
    strategyId: 'gann_swing_sq9',
    params: { lookback: 37, stepDiv: 15, atrStop: 2, rr: 2.4 },
  },
];
