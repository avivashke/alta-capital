# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: מניות · Apple (יומי) (AAPL 1d) · AAPL · 1d
# Version: v1.0 · Strategy family: rsi_reversion
# Backtest: return -19.95% · PF 0 · DD 20.05% · trades 6
# OOS: -1.51% · Sharpe -0.47
# Params: {"period":16,"oversold":27,"overbought":69,"atrStop":1.2,"rr":2.6}
# Target platform: Freqtrade
# Generated: 2026-12-17T21:07:17.113Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altadesk_aapl --config user_data/config.json
#   freqtrade trade --strategy Altadesk_aapl --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altadesk_aapl(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '1d'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.014
    minimal_roi = {"0": 2.34, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe['rsi'] = ta.RSI(dataframe, timeperiod=16)
        dataframe['atr'] = ta.ATR(dataframe, timeperiod=14)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
        & (dataframe['rsi'] <= 27)
        & (dataframe['rsi'].shift(1) > 27)
                & (dataframe['volume'] > 0)
            ),
            'enter_long',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['rsi'] >= 69)
        & (dataframe['rsi'].shift(1) < 69)
                & (dataframe['volume'] > 0)
            ),
            'enter_short',
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        # Risk-managed exits: ATR stop + fixed R multiple handled by the engine.
        dataframe.loc[
            (
        & (dataframe['rsi'] <= 27)
        & (dataframe['rsi'].shift(1) > 27)
            ),
            'exit_short',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['rsi'] >= 69)
        & (dataframe['rsi'].shift(1) < 69)
            ),
            'exit_long',
        ] = 1
        return dataframe
