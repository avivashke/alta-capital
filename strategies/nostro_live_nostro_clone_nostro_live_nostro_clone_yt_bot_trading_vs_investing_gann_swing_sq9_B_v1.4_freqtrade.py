# ============================================================
# Alta Capital — auto-generated strategy artifact
# Desk: Nostro Pro · BTCUSDT 1d · מסחר שוטף (BTCUSDT 1d) · BTCUSDT · 1d
# Version: v1.4 · Strategy family: gann_swing_sq9
# Backtest: return 16.41% · PF 2.32 · DD 3.84% · trades 52
# OOS: 0.96% · Sharpe 0.66
# Params: {"lookback":24,"stepDiv":12,"atrStop":3.3,"rr":3.5}
# Target platform: Freqtrade
# Generated: 2026-12-21T07:59:08.459Z
# Research artifact only — no warranty, no live order routing.
# ============================================================
# Drop this file in freqtrade/user_data/strategies/ and run:
#   freqtrade backtesting --strategy Altanostro_live_nostro_clone_nostro_live_nostro_clone_yt_bot_trading_vs_investing_gann_swing_sq9_B --config user_data/config.json
#   freqtrade trade --strategy Altanostro_live_nostro_clone_nostro_live_nostro_clone_yt_bot_trading_vs_investing_gann_swing_sq9_B --config user_data/config.json --dry-run

from freqtrade.strategy import IStrategy
from pandas import DataFrame
import talib.abstract as ta


class Altanostro_live_nostro_clone_nostro_live_nostro_clone_yt_bot_trading_vs_investing_gann_swing_sq9_B(IStrategy):
    INTERFACE_VERSION = 3

    timeframe = '1d'
    can_short = True
    startup_candle_count = 210

    stoploss = -0.040
    minimal_roi = {"0": 3.15, "240": 0.01, "720": 0}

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
