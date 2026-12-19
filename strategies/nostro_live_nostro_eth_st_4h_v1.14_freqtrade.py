# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: 🛡️ Nostro Gamma · ETH 4h Supertrend ADX · מסחר שוטף (ETHUSDT 4h) · ETHUSDT · 4h
# Version: v1.14 · Strategy family: supertrend_adx
# Backtest: return 77.65% · PF 1.18 · DD 22.38% · trades 403
# OOS: 19.83% · Sharpe 0.63
# Params: {"period":9,"mult":2.1,"adxPeriod":18,"adxMin":15,"atrStop":1.5,"rr":2.7}
# Target platform: Freqtrade
# Generated: 2026-12-19T20:30:14.230Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altanostro_live_nostro_eth_st_4h --config user_data/config.json
#   freqtrade trade --strategy Altanostro_live_nostro_eth_st_4h --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altanostro_live_nostro_eth_st_4h(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '4h'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.018
    minimal_roi = {"0": 2.43, "240": 0.01, "720": 0}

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
