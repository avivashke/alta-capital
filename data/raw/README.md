# data/raw/
Raw market data as received from the source (Binance public klines, later Alpaca / Twelve Data).
JSON snapshots `<SYMBOL>_<tf>.json` + `_manifest.json`, and SQL table `raw_bars` (data/alta.db).
Refresh: `node scripts/layers/ingest_raw.mjs`.
