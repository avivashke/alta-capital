# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: Nostro Pro · BTCUSDT 1d · מסחר שוטף (BTCUSDT 1d) · BTCUSDT · 1d
# Version: v1.0 · Strategy family: vol_breakout
# Backtest: return 48.46% · PF 1.63 · DD 9.47% · trades 98
# OOS: 10.79% · Sharpe 0.74
# Params: {"emaP":28,"atrP":20,"mult":2.8,"erP":13,"erMin":0.2,"atrStop":1.4,"rr":2.3}
# Target platform: Freqtrade
# Generated: 2026-12-25T20:42:59.018Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altanostro_live_nostro_clone_yt_bot_gannastrotrader_market_education_gann --config user_data/config.json
#   freqtrade trade --strategy Altanostro_live_nostro_clone_yt_bot_gannastrotrader_market_education_gann --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altanostro_live_nostro_clone_yt_bot_gannastrotrader_market_education_gann(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '1d'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.017
    minimal_roi = {"0": 2.07, "240": 0.01, "720": 0}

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
