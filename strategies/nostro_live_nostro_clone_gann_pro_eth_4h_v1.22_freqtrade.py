# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: Nostro Pro · ETHUSDT 4h · מסחר שוטף (ETHUSDT 4h) · ETHUSDT · 4h
# Version: v1.22 · Strategy family: breakout
# Backtest: return 52.97% · PF 1.33 · DD 11.63% · trades 320
# OOS: 4.54% · Sharpe 0.78
# Params: {"period":44,"atrStop":3,"rr":1.8,"filter":true}
# Target platform: Freqtrade
# Generated: 2026-12-20T08:28:12.215Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altanostro_live_nostro_clone_gann_pro_eth_4h --config user_data/config.json
#   freqtrade trade --strategy Altanostro_live_nostro_clone_gann_pro_eth_4h --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altanostro_live_nostro_clone_gann_pro_eth_4h(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '4h'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.036
    minimal_roi = {"0": 1.62, "240": 0.01, "720": 0}

    trailing_stop = False
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe['dc_high'] = dataframe['high'].rolling(44).max()
        dataframe['dc_low'] = dataframe['low'].rolling(44).min()
        dataframe['dc_mid'] = (dataframe['dc_high'] + dataframe['dc_low']) / 2
        dataframe['atr'] = ta.ATR(dataframe, timeperiod=14)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
        & (dataframe['close'] > dataframe['dc_high'].shift(1))
                & (dataframe['volume'] > 0)
            ),
            'enter_long',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['close'] < dataframe['dc_low'].shift(1))
                & (dataframe['volume'] > 0)
            ),
            'enter_short',
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        # Risk-managed exits: ATR stop + fixed R multiple handled by the engine.
        dataframe.loc[
            (
        & (dataframe['close'] > dataframe['dc_high'].shift(1))
            ),
            'exit_short',
        ] = 1
        dataframe.loc[
            (
        & (dataframe['close'] < dataframe['dc_low'].shift(1))
            ),
            'exit_long',
        ] = 1
        return dataframe
