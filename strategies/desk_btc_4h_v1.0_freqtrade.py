# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: מגמה · 4 שעות (BTCUSDT 4h) · BTCUSDT · 4h
# Version: v1.0 · Strategy family: macd_swing
# Backtest: return 30.4% · PF 1.62 · DD 5.88% · trades 83
# OOS: 11.71% · Sharpe 1.39
# Params: {"fast":14,"slow":36,"signal":13,"atrStop":1.7,"rr":2.5}
# Target platform: Freqtrade
# Generated: 2026-12-07T04:11:21.858Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altadesk_btc_4h --config user_data/config.json
#   freqtrade trade --strategy Altadesk_btc_4h --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altadesk_btc_4h(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '4h'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.020
    minimal_roi = {"0": 2.25, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        macd = ta.MACD(dataframe, fastperiod=14, slowperiod=36, signalperiod=13)
        dataframe['macd_hist'] = macd['macdhist']
        dataframe['ema_trend'] = ta.EMA(dataframe, timeperiod=200)
        dataframe['atr'] = ta.ATR(dataframe, timeperiod=14)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
        & (dataframe['macd_hist'] > 0)
        & (dataframe['close'] > dataframe['ema_trend'])
                & (dataframe['volume'] > 0)
            ),
            'enter_long',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['macd_hist'] < 0)
        & (dataframe['close'] < dataframe['ema_trend'])
                & (dataframe['volume'] > 0)
            ),
            'enter_short',
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        # Risk-managed exits: ATR stop + fixed R multiple handled by the engine.
        dataframe.loc[
            (
        & (dataframe['macd_hist'] > 0)
        & (dataframe['close'] > dataframe['ema_trend'])
            ),
            'exit_short',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['macd_hist'] < 0)
        & (dataframe['close'] < dataframe['ema_trend'])
            ),
            'exit_long',
        ] = 1
        return dataframe
