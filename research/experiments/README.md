# research/experiments/
Every backtest / walk-forward / OOS run is stored in `experiments_history` (data/alta.db)
and read back as priors (`queryBrainPriors`). Runner: `node scripts/research/experiments.mjs --tag=...`.
Raw fetch caches live in `data/raw` (JSON snapshots) and SQL `raw_bars`; derived features
live in `data/features` (JSON snapshots) and SQL `features`.
