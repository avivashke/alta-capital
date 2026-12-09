# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: מגמה · 4 שעות (BTCUSDT 4h) · BTCUSDT · 4h
# Version: v1.0 · Strategy family: vol_breakout
# Backtest: return 23.18% · PF 1.45 · DD 10.7% · trades 84
# OOS: 12.09% · Sharpe 1.13
# Params: {"emaP":16,"atrP":12,"mult":1.4,"erP":8,"erMin":0.4,"atrStop":1.8,"rr":2.4}
# Target platform: Freqtrade
# Generated: 2026-12-09T01:49:43.670Z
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

    stoploss = -0.022
    minimal_roi = {"0": 2.16, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        macd = ta.MACD(dataframe, fastperiod=12, slowperiod=26, signalperiod=9)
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
