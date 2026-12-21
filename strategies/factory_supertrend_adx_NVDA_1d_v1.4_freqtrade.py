# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: 🏭 Supertrend + ADX · NVDA 1d [Evolved G2] (NVDA 1d) · NVDA · 1d
# Version: v1.4 · Strategy family: momentum
# Backtest: return -80.57% · PF 0.32 · DD 80.57% · trades 158
# OOS: -4.47% · Sharpe -1.31
# Params: {"period":8,"threshold":1.1,"atrStop":1.5,"rr":2.4}
# Target platform: Freqtrade
# Generated: 2026-12-21T17:52:08.677Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altafactory_supertrend_adx_NVDA_1d --config user_data/config.json
#   freqtrade trade --strategy Altafactory_supertrend_adx_NVDA_1d --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altafactory_supertrend_adx_NVDA_1d(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '1d'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.018
    minimal_roi = {"0": 2.16, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe['roc'] = ta.ROC(dataframe, timeperiod=8)
        dataframe['atr'] = ta.ATR(dataframe, timeperiod=14)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
        & (dataframe['roc'] > 1.10)
                & (dataframe['volume'] > 0)
            ),
            'enter_long',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['roc'] < -1.10)
                & (dataframe['volume'] > 0)
            ),
            'enter_short',
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        # Risk-managed exits: ATR stop + fixed R multiple handled by the engine.
        dataframe.loc[
            (
        & (dataframe['roc'] > 1.10)
            ),
            'exit_short',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['roc'] < -1.10)
            ),
            'exit_long',
        ] = 1
        return dataframe
