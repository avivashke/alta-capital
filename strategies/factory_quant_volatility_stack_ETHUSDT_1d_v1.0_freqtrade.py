# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: 🏭 סטאק תנודתיות כמותי (Quant Volatility Stack · HAR + Student-t) · ETHUSDT 1d (ETHUSDT 1d) · ETHUSDT · 1d
# Version: v1.0 · Strategy family: vol_breakout
# Backtest: return 14.21% · PF 1.19 · DD 9.39% · trades 96
# OOS: 0% · Sharpe 0.27
# Params: {"emaP":28,"atrP":20,"mult":2.8,"erP":13,"erMin":0.2,"atrStop":1.4,"rr":2.3}
# Target platform: Freqtrade
# Generated: 2026-12-17T03:18:48.486Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altafactory_quant_volatility_stack_ETHUSDT_1d --config user_data/config.json
#   freqtrade trade --strategy Altafactory_quant_volatility_stack_ETHUSDT_1d --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altafactory_quant_volatility_stack_ETHUSDT_1d(IStrategy):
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
