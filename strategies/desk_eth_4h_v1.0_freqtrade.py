# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: 4h · 🛡️ Nostro Iron · ETH 4h Vol Breakout [מוסמך נוסטרו] (ETHUSDT 4h) · ETHUSDT · 4h
# Version: v1.0 · Strategy family: vol_breakout
# Backtest: return —% · PF — · DD —% · trades —
# OOS: —% · Sharpe —
# Params: {"emaP":15,"atrP":17,"mult":2.7,"erP":17,"erMin":0.4,"atrStop":2.4,"rr":2.8}
# Target platform: Freqtrade
# Generated: 2026-12-15T11:02:33.724Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altadesk_eth_4h --config user_data/config.json
#   freqtrade trade --strategy Altadesk_eth_4h --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altadesk_eth_4h(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '4h'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.029
    minimal_roi = {"0": 2.52, "240": 0.01, "720": 0}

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
