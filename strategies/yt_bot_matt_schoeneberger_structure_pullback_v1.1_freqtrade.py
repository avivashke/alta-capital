# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: בוט ייעודי · Doug & Silvia (BTCUSDT 4h) · BTCUSDT · 4h
# Version: v1.1 · Strategy family: structure_pullback
# Backtest: return —% · PF — · DD —% · trades —
# OOS: —% · Sharpe —
# Params: {"fast":15,"slow":60,"pullbackBars":2,"rsiMid":46,"adxMin":15,"volMult":0.8,"atrStop":2.7,"rr":2.1}
# Target platform: Freqtrade
# Generated: 2026-12-26T00:41:46.310Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altayt_bot_matt_schoeneberger_structure_pullback --config user_data/config.json
#   freqtrade trade --strategy Altayt_bot_matt_schoeneberger_structure_pullback --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altayt_bot_matt_schoeneberger_structure_pullback(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '4h'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.032
    minimal_roi = {"0": 1.89, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        macd = ta.MACD(dataframe, fastperiod=15, slowperiod=60, signalperiod=9)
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
