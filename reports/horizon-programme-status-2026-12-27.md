# Horizon Programme — status report (2026-12-27)

Run at 2026-12-27T14:11:46.581Z. Charter: `reports/horizon-programme-charter-2026-12-27.md`. Pre-registration: `reports/horizon-programme-preregistration-2026-12-27.md`. Paper only; promotionAllowed=false.

## Programme series

| Series | Horizon | Gate class | TF | Status | Verdict / progress |
|---|---|---|---|---|---|
| HS1_EmaFastCrossRsi_BTC_1h | short | short_term | 1h | tested | FAIL |
| HS1_EmaFastCrossRsi_ETH_1h | short | short_term | 1h | tested | FAIL |
| HS2_SqueezeBreakout_BTC_1h | short | short_term | 1h | tested | FAIL |
| HS2_SqueezeBreakout_ETH_1h | short | short_term | 1h | tested | FAIL |
| HS3_ConnorsRsi2_BTC_4h | short | short_term | 4h | tested | FAIL |
| HS3_ConnorsRsi2_ETH_4h | short | short_term | 4h | tested | FAIL |
| HS4_DonchianIgnition15m_BTC_15m | short | short_term | 15m | awaiting_data | awaiting data: BTCUSDT 5648/17280 bars |
| HS4_DonchianIgnition15m_ETH_15m | short | short_term | 15m | awaiting_data | awaiting data: ETHUSDT 5648/17280 bars |
| HM1_Rsi2AltSwing_SOL_1d | medium | gann_swing | 1d | tested | FAIL |
| HM1_Rsi2AltSwing_BNB_1d | medium | gann_swing | 1d | tested | PASS |
| HM2_BollingerSnapback_BTC_1d | medium | gann_swing | 1d | tested | FAIL |
| HM2_BollingerSnapback_ETH_1d | medium | gann_swing | 1d | tested | FAIL |
| HL1_WeeklyEmaTrend_POOLED_1w | long | gann_swing | 1w | observing | observation: pooled trades 14/30 |
| HL2_WeeklyDonchianTrend_POOLED_1w | long | gann_swing | 1w | observing | observation: pooled trades 12/30 |

## New verdicts this run

Status-only run — no proof attempted.

## Forward-ledger re-check (accumulating evidence)

| Ledger | Status | Opened | Closed trades | Net P/L | Open position | Last run |
|---|---|---|---:|---:|---|---|
| A2_AUDUSD_BOLL_1d | forward-paper-open | 2026-12-25 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| E1_QQQ_RSI2_1d | forward-paper-open | 2026-12-25 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| E1_SPY_RSI2_1d | forward-paper-open | 2026-12-25 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| R3_MR_QQQ_1d | forward-paper-open | 2026-12-25 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| R3_MR_SPY_1d | forward-paper-open | 2026-12-25 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| cycle_49_type_btcusdt_4h | open | 2026-12-27 | 1/30 | — | no | 2026-12-27T08:37:41.231Z |
| gann_time_cycle_voltarget_5x1d | open | 2026-12-27 | 0/30 | — | no | 2026-12-27T08:37:41.231Z |
| HM1_Rsi2AltSwing_BNB_1d | forward-paper-open | 2026-12-27 | 0/30 | — | no | 2026-12-27T14:11:08.070Z |
| a2-forward-box-a-BOX_A_QQQ_1h | forward-paper-open — 0/30 closed trades, net $0.00 (paper) | — | 0/30 | — | no | 2026-12-27T09:00:07.775Z |

Nostro challenge snapshot: 22 accounts, by status {"running":22} (updated 2026-12-27T14:11:21.788Z).

Registry: 123 entities, by status {"in_forward_proof":38,"failed":72,"analysis_only":4,"candidate":4,"draft":3,"paper_book":2}.

Honesty rule: backtests are historical screening; forward paper ledgers are the proof surface. Nothing here is live.
