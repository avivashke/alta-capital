# First Gann historical proof — 1d deep history (2026-12-21)

Status: completed. Engine gann-proof-1.0.0. Runtime 1519.9s. Read-only DB run. No bot, desk or promotion.

## Protocol (pre-registered before results)

- Pre-registration: `reports/gann-proof-1d-preregistration-2026-12-21.json` (SHA-256 claim hash per rule and asset).
- Data: `data/alta.db` `candles_cache`, tf=1d, assets: ^GSPC, SPY, AAPL, GE, XOM, USDJPY=X, GC=F, BTCUSDT.
- Pivots: lookback 12, confirmation 12 bars.
- Walk-forward: 5 anchored folds, test tail from minTrainShare 0.4.
- Controls: shifted target dates (outside rule tolerance) and random anchor pivots (same count), 150 trials each, seed 20261221.
- Pass: samples >= 30, lift >= 1.15 vs BOTH controls, worst p <= 0.05, positive fold share >= 0.6, AND BH FDR q <= 0.05 across ALL tests
- Costs: 20 bps round trip on fade-trade returns of price rules. Information only, not part of the pass rule.

## Headline

- Claims: 136. Tests run: 136. Valid: 136. Errors: 0.
- Engine pass (before FDR): 0. Pass after BH FDR q <= 0.05: 0. Failed / null: 136.

## Per-rule summary (across assets)

| Rule | Family | Pass / tests | Pooled hit | Avg lift vs shifted | Avg lift vs anchors | Min p | Min q | Avg net % (cost) |
|---|---|---|---|---|---|---|---|---|
| cycle_30_type | time | 0/8 | 0.0903 | 0.897 | 0.98 | 0.03311 | 1 | n/a |
| cycle_45_type | time | 0/8 | 0.0883 | 0.868 | 0.944 | 0.64901 | 1 | n/a |
| cycle_49_type | time | 0/8 | 0.0947 | 0.935 | 0.957 | 0.60927 | 1 | n/a |
| cycle_60_type | time | 0/8 | 0.0908 | 0.895 | 0.986 | 0.27152 | 1 | n/a |
| cycle_90_type | time | 0/8 | 0.0891 | 0.887 | 0.977 | 0.27815 | 1 | n/a |
| cycle_120_type | time | 0/8 | 0.0885 | 0.88 | 0.978 | 0.4106 | 1 | n/a |
| cycle_144_type | time | 0/8 | 0.0865 | 0.86 | 0.937 | 0.90728 | 1 | n/a |
| cycle_180_type | time | 0/8 | 0.0895 | 0.892 | 0.987 | 0.56954 | 1 | n/a |
| cycle_225_type | time | 0/8 | 0.0874 | 0.878 | 0.952 | 0.45033 | 1 | n/a |
| cycle_270_type | time | 0/8 | 0.0898 | 0.883 | 0.974 | 0.80795 | 1 | n/a |
| cycle_360_type | time | 0/8 | 0.0875 | 0.863 | 0.953 | 0.92715 | 1 | n/a |
| sq9_45 | price | 0/8 | 0.3333 | 1 | 0.989 | 1 | 1 | -0.2447 |
| sq9_90 | price | 0/8 | 0.3524 | 1 | 1.046 | 1 | 1 | -0.2533 |
| sq9_180 | price | 0/8 | 0.3504 | 1 | 1.056 | 1 | 1 | -0.3643 |
| sq9_360 | price | 0/8 | 0.3452 | 0.875 | 0.852 | 1 | 1 | -0.1949 |
| jenkins_sqrt_45 | jenkinsSqrt | 0/8 | 0.3549 | 1 | 1.037 | 1 | 1 | -0.1848 |
| jenkins_sqrt_90 | jenkinsSqrt | 0/8 | 0.3333 | 1 | 0.989 | 1 | 1 | -0.2447 |

## Tests that passed engine + BH FDR

None. Every test failed at least one pre-registered gate.

## All tests

| Asset | Rule | Samples | Hit rate | Shifted mean | Anchor mean | Lift shift | Lift anchor | p | q | Pos. folds | Engine pass | Failure reasons (first) | Avg net % |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ^GSPC | cycle_30_type | 10945 | 0.0776 | 0.0913 | 0.0828 | 0.85 | 0.937 | 1 | 1 | 0 | false | lift vs shifted dates 0.85 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| ^GSPC | cycle_45_type | 11070 | 0.0774 | 0.0925 | 0.0832 | 0.837 | 0.93 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| ^GSPC | cycle_49_type | 11091 | 0.0831 | 0.0912 | 0.0886 | 0.912 | 0.938 | 0.8543 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| ^GSPC | cycle_60_type | 11142 | 0.0802 | 0.0914 | 0.0834 | 0.878 | 0.962 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.96 < 1.15 | n/a |
| ^GSPC | cycle_90_type | 11261 | 0.0784 | 0.0919 | 0.0829 | 0.853 | 0.946 | 1 | 1 | 0 | false | lift vs shifted dates 0.85 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| ^GSPC | cycle_120_type | 11312 | 0.0783 | 0.091 | 0.0826 | 0.861 | 0.948 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| ^GSPC | cycle_144_type | 11375 | 0.0759 | 0.0906 | 0.0833 | 0.837 | 0.911 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| ^GSPC | cycle_180_type | 11284 | 0.0811 | 0.092 | 0.0831 | 0.881 | 0.976 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| ^GSPC | cycle_225_type | 10791 | 0.0787 | 0.0918 | 0.0829 | 0.857 | 0.949 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| ^GSPC | cycle_270_type | 10033 | 0.0808 | 0.094 | 0.0832 | 0.86 | 0.972 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| ^GSPC | cycle_360_type | 8116 | 0.078 | 0.0906 | 0.0829 | 0.861 | 0.941 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| ^GSPC | sq9_45 | 285 | 0.2982 | 0.2982 | 0.3942 | 1 | 0.757 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.76 < 1.15 | -0.3364 |
| ^GSPC | sq9_90 | 268 | 0.3507 | 0.3507 | 0.3805 | 1 | 0.922 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.92 < 1.15 | -0.4768 |
| ^GSPC | sq9_180 | 242 | 0.3306 | 0.3306 | 0.3356 | 1 | 0.985 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.99 < 1.15 | -0.2471 |
| ^GSPC | sq9_360 | 180 | 0.3333 | 0.3333 | 0.3551 | 1 | 0.939 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | -0.3727 |
| ^GSPC | jenkins_sqrt_45 | 286 | 0.3322 | 0.3322 | 0.3917 | 1 | 0.848 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.85 < 1.15 | -0.0889 |
| ^GSPC | jenkins_sqrt_90 | 285 | 0.2982 | 0.2982 | 0.3942 | 1 | 0.757 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.76 < 1.15 | -0.3364 |
| SPY | cycle_30_type | 9104 | 0.0727 | 0.0911 | 0.0795 | 0.798 | 0.915 | 1 | 1 | 0 | false | lift vs shifted dates 0.80 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| SPY | cycle_45_type | 9162 | 0.0736 | 0.0929 | 0.0797 | 0.792 | 0.923 | 1 | 1 | 0 | false | lift vs shifted dates 0.79 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| SPY | cycle_49_type | 9167 | 0.0819 | 0.0907 | 0.0855 | 0.903 | 0.958 | 0.92053 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.96 < 1.15 | n/a |
| SPY | cycle_60_type | 9183 | 0.074 | 0.0915 | 0.0796 | 0.809 | 0.93 | 1 | 1 | 0 | false | lift vs shifted dates 0.81 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| SPY | cycle_90_type | 9315 | 0.0768 | 0.0925 | 0.0791 | 0.83 | 0.97 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| SPY | cycle_120_type | 9371 | 0.0737 | 0.0908 | 0.0793 | 0.812 | 0.93 | 1 | 1 | 0 | false | lift vs shifted dates 0.81 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| SPY | cycle_144_type | 9326 | 0.0748 | 0.0898 | 0.0795 | 0.833 | 0.941 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| SPY | cycle_180_type | 8995 | 0.0782 | 0.0925 | 0.0794 | 0.845 | 0.984 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| SPY | cycle_225_type | 8334 | 0.0772 | 0.0948 | 0.0792 | 0.814 | 0.974 | 1 | 1 | 0 | false | lift vs shifted dates 0.81 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| SPY | cycle_270_type | 7499 | 0.0793 | 0.0927 | 0.0797 | 0.856 | 0.996 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| SPY | cycle_360_type | 5684 | 0.0753 | 0.0903 | 0.0795 | 0.834 | 0.947 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| SPY | sq9_45 | 238 | 0.3529 | 0.3529 | 0.3486 | 1 | 1.012 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | -0.2185 |
| SPY | sq9_90 | 219 | 0.3059 | 0.3059 | 0.3508 | 1 | 0.872 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.87 < 1.15 | -0.1977 |
| SPY | sq9_180 | 143 | 0.3776 | 0.3776 | 0.3688 | 1 | 1.024 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.02 < 1.15 | 0.3896 |
| SPY | sq9_360 | 44 | 0.2273 | 0.2273 | 0.3287 | 1 | 0.691 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.69 < 1.15 | -1.9094 |
| SPY | jenkins_sqrt_45 | 249 | 0.4016 | 0.4016 | 0.3812 | 1 | 1.054 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | -0.4469 |
| SPY | jenkins_sqrt_90 | 238 | 0.3529 | 0.3529 | 0.3486 | 1 | 1.012 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | -0.2185 |
| AAPL | cycle_30_type | 14241 | 0.0865 | 0.1017 | 0.0954 | 0.851 | 0.907 | 1 | 1 | 0 | false | lift vs shifted dates 0.85 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| AAPL | cycle_45_type | 14297 | 0.0883 | 0.0999 | 0.0955 | 0.884 | 0.924 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| AAPL | cycle_49_type | 14318 | 0.0953 | 0.1007 | 0.1022 | 0.947 | 0.933 | 0.89404 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| AAPL | cycle_60_type | 14304 | 0.0859 | 0.1004 | 0.0958 | 0.856 | 0.897 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| AAPL | cycle_90_type | 14468 | 0.0838 | 0.1019 | 0.0953 | 0.823 | 0.88 | 1 | 1 | 0 | false | lift vs shifted dates 0.82 < 1.15; lift vs random anchors 0.88 < 1.15 | n/a |
| AAPL | cycle_120_type | 14679 | 0.0853 | 0.1018 | 0.0956 | 0.838 | 0.892 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| AAPL | cycle_144_type | 14892 | 0.0831 | 0.1022 | 0.0956 | 0.813 | 0.87 | 1 | 1 | 0 | false | lift vs shifted dates 0.81 < 1.15; lift vs random anchors 0.87 < 1.15 | n/a |
| AAPL | cycle_180_type | 15125 | 0.0854 | 0.1024 | 0.0953 | 0.834 | 0.896 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| AAPL | cycle_225_type | 14963 | 0.0838 | 0.1022 | 0.095 | 0.82 | 0.882 | 1 | 1 | 0 | false | lift vs shifted dates 0.82 < 1.15; lift vs random anchors 0.88 < 1.15 | n/a |
| AAPL | cycle_270_type | 14387 | 0.0877 | 0.0998 | 0.0953 | 0.879 | 0.92 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| AAPL | cycle_360_type | 12501 | 0.0878 | 0.1005 | 0.0951 | 0.873 | 0.923 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| AAPL | sq9_45 | 184 | 0.375 | 0.375 | 0.3731 | 1 | 1.005 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | -0.2866 |
| AAPL | sq9_90 | 156 | 0.3718 | 0.3718 | 0.3594 | 1 | 1.034 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.03 < 1.15 | -0.4743 |
| AAPL | sq9_180 | 75 | 0.28 | 0.28 | 0.3745 | 1 | 0.748 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.75 < 1.15 | -1.3354 |
| AAPL | sq9_360 | 27 | 0.2963 | 0.2963 | 0.4283 | 1 | 0.692 | 1 | 1 | 0 | false | too few samples: 27 < 30; lift vs shifted dates 1.00 < 1.15 | -0.5793 |
| AAPL | jenkins_sqrt_45 | 219 | 0.3516 | 0.3516 | 0.3504 | 1 | 1.003 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.00 < 1.15 | -0.0743 |
| AAPL | jenkins_sqrt_90 | 184 | 0.375 | 0.375 | 0.3731 | 1 | 1.005 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | -0.2866 |
| GE | cycle_30_type | 15505 | 0.0912 | 0.1065 | 0.1044 | 0.856 | 0.874 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.87 < 1.15 | n/a |
| GE | cycle_45_type | 15721 | 0.0934 | 0.1063 | 0.1047 | 0.878 | 0.892 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| GE | cycle_49_type | 15771 | 0.1027 | 0.1052 | 0.111 | 0.976 | 0.925 | 0.95364 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| GE | cycle_60_type | 15875 | 0.0961 | 0.1069 | 0.1046 | 0.899 | 0.919 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GE | cycle_90_type | 16062 | 0.0923 | 0.1058 | 0.1043 | 0.873 | 0.885 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| GE | cycle_120_type | 16258 | 0.0963 | 0.1061 | 0.1045 | 0.907 | 0.921 | 1 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GE | cycle_144_type | 16382 | 0.0927 | 0.1057 | 0.1045 | 0.877 | 0.887 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| GE | cycle_180_type | 16574 | 0.0954 | 0.1063 | 0.1044 | 0.897 | 0.914 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| GE | cycle_225_type | 16372 | 0.0957 | 0.1046 | 0.1042 | 0.915 | 0.919 | 1 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GE | cycle_270_type | 15796 | 0.0953 | 0.1062 | 0.1033 | 0.898 | 0.923 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GE | cycle_360_type | 13868 | 0.0922 | 0.1054 | 0.1033 | 0.875 | 0.893 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| GE | sq9_45 | 261 | 0.295 | 0.295 | 0.3655 | 1 | 0.807 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.81 < 1.15 | -0.8344 |
| GE | sq9_90 | 223 | 0.3946 | 0.3946 | 0.3709 | 1 | 1.064 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.06 < 1.15 | 0.1637 |
| GE | sq9_180 | 156 | 0.3718 | 0.3718 | 0.3731 | 1 | 0.997 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.00 < 1.15 | -1.2696 |
| GE | sq9_360 | 82 | 0.3049 | 0.3049 | 0.3411 | 1 | 0.894 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.89 < 1.15 | -0.2133 |
| GE | jenkins_sqrt_45 | 259 | 0.3784 | 0.3784 | 0.3539 | 1 | 1.069 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.07 < 1.15 | -0.2476 |
| GE | jenkins_sqrt_90 | 261 | 0.295 | 0.295 | 0.3657 | 1 | 0.807 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.81 < 1.15 | -0.8344 |
| XOM | cycle_30_type | 12426 | 0.0938 | 0.1027 | 0.0994 | 0.913 | 0.943 | 0.93377 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| XOM | cycle_45_type | 12462 | 0.09 | 0.1048 | 0.0994 | 0.858 | 0.905 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| XOM | cycle_49_type | 12448 | 0.0888 | 0.1035 | 0.1057 | 0.858 | 0.84 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.84 < 1.15 | n/a |
| XOM | cycle_60_type | 12519 | 0.0914 | 0.1045 | 0.0996 | 0.874 | 0.917 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| XOM | cycle_90_type | 12636 | 0.0931 | 0.1049 | 0.0991 | 0.888 | 0.94 | 1 | 1 | 0 | false | lift vs shifted dates 0.89 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| XOM | cycle_120_type | 12854 | 0.0902 | 0.1037 | 0.0992 | 0.87 | 0.91 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| XOM | cycle_144_type | 13065 | 0.0903 | 0.1045 | 0.0999 | 0.864 | 0.904 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| XOM | cycle_180_type | 13110 | 0.0949 | 0.1028 | 0.0994 | 0.923 | 0.955 | 1 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| XOM | cycle_225_type | 12658 | 0.0918 | 0.1053 | 0.0991 | 0.872 | 0.926 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| XOM | cycle_270_type | 11917 | 0.0921 | 0.1051 | 0.0997 | 0.877 | 0.924 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| XOM | cycle_360_type | 9770 | 0.092 | 0.1042 | 0.0991 | 0.883 | 0.929 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| XOM | sq9_45 | 252 | 0.3333 | 0.3333 | 0.3675 | 1 | 0.907 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.91 < 1.15 | -0.2345 |
| XOM | sq9_90 | 186 | 0.3333 | 0.3333 | 0.3693 | 1 | 0.903 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.90 < 1.15 | -0.7967 |
| XOM | sq9_180 | 87 | 0.3793 | 0.3793 | 0.4092 | 1 | 0.927 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.93 < 1.15 | -0.5206 |
| XOM | sq9_360 | 20 | 0.5 | 0.5 | 0.4369 | 1 | 1.144 | 1 | 1 | 0.5 | false | too few samples: 20 < 30; lift vs shifted dates 1.00 < 1.15 | -0.2502 |
| XOM | jenkins_sqrt_45 | 263 | 0.4068 | 0.4068 | 0.3587 | 1 | 1.134 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.13 < 1.15 | 0.0364 |
| XOM | jenkins_sqrt_90 | 252 | 0.3333 | 0.3333 | 0.3675 | 1 | 0.907 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.91 < 1.15 | -0.2345 |
| USDJPY=X | cycle_30_type | 9480 | 0.0942 | 0.1024 | 0.0885 | 0.92 | 1.064 | 0.80795 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| USDJPY=X | cycle_45_type | 9537 | 0.0898 | 0.1036 | 0.0889 | 0.866 | 1.01 | 0.90066 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 1.01 < 1.15 | n/a |
| USDJPY=X | cycle_49_type | 9556 | 0.0952 | 0.1045 | 0.0943 | 0.911 | 1.01 | 1 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 1.01 < 1.15 | n/a |
| USDJPY=X | cycle_60_type | 9599 | 0.0921 | 0.1031 | 0.0889 | 0.893 | 1.036 | 1 | 1 | 0 | false | lift vs shifted dates 0.89 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| USDJPY=X | cycle_90_type | 9606 | 0.0954 | 0.1024 | 0.0882 | 0.931 | 1.081 | 0.80795 | 1 | 0 | false | lift vs shifted dates 0.93 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| USDJPY=X | cycle_120_type | 9593 | 0.0873 | 0.1035 | 0.0884 | 0.843 | 0.987 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.99 < 1.15 | n/a |
| USDJPY=X | cycle_144_type | 9354 | 0.0932 | 0.1056 | 0.0889 | 0.883 | 1.049 | 0.90728 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| USDJPY=X | cycle_180_type | 8725 | 0.0907 | 0.1034 | 0.0886 | 0.877 | 1.023 | 0.90066 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| USDJPY=X | cycle_225_type | 7762 | 0.0881 | 0.1015 | 0.0882 | 0.868 | 0.999 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| USDJPY=X | cycle_270_type | 6678 | 0.094 | 0.1025 | 0.0885 | 0.917 | 1.063 | 0.80795 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| USDJPY=X | cycle_360_type | 4981 | 0.0865 | 0.1044 | 0.0883 | 0.829 | 0.98 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| USDJPY=X | sq9_45 | 176 | 0.2841 | 0.2841 | 0.2993 | 1 | 0.949 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.95 < 1.15 | -0.1229 |
| USDJPY=X | sq9_90 | 58 | 0.3276 | 0.3276 | 0.2904 | 1 | 1.128 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.13 < 1.15 | -0.1451 |
| USDJPY=X | sq9_180 | 11 | 0.2727 | 0.2727 | 0.1863 | 1 | 1.464 | 1 | 1 | 0 | false | too few samples: 11 < 30; lift vs shifted dates 1.00 < 1.15 | -0.2573 |
| USDJPY=X | sq9_360 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 1 | 0 | false | too few samples: 0 < 30; no predictions resolved in the test folds | n/a |
| USDJPY=X | jenkins_sqrt_45 | 245 | 0.2816 | 0.2816 | 0.313 | 1 | 0.9 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.90 < 1.15 | -0.2866 |
| USDJPY=X | jenkins_sqrt_90 | 176 | 0.2841 | 0.2841 | 0.2993 | 1 | 0.949 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.95 < 1.15 | -0.1229 |
| GC=F | cycle_30_type | 8337 | 0.093 | 0.1035 | 0.0909 | 0.898 | 1.023 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| GC=F | cycle_45_type | 8269 | 0.0856 | 0.1037 | 0.0912 | 0.826 | 0.939 | 1 | 1 | 0 | false | lift vs shifted dates 0.83 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| GC=F | cycle_49_type | 8250 | 0.0999 | 0.1017 | 0.0976 | 0.982 | 1.023 | 0.60927 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| GC=F | cycle_60_type | 8209 | 0.0938 | 0.1037 | 0.0906 | 0.905 | 1.035 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| GC=F | cycle_90_type | 8224 | 0.0903 | 0.1051 | 0.0905 | 0.86 | 0.998 | 1 | 1 | 0 | false | lift vs shifted dates 0.86 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| GC=F | cycle_120_type | 8124 | 0.0938 | 0.1064 | 0.091 | 0.882 | 1.031 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| GC=F | cycle_144_type | 7845 | 0.0873 | 0.104 | 0.0913 | 0.84 | 0.956 | 1 | 1 | 0 | false | lift vs shifted dates 0.84 < 1.15; lift vs random anchors 0.96 < 1.15 | n/a |
| GC=F | cycle_180_type | 7184 | 0.0913 | 0.1042 | 0.0909 | 0.876 | 1.005 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| GC=F | cycle_225_type | 6225 | 0.0872 | 0.1005 | 0.0916 | 0.868 | 0.952 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| GC=F | cycle_270_type | 5178 | 0.0954 | 0.1033 | 0.0913 | 0.924 | 1.045 | 1 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| GC=F | cycle_360_type | 3844 | 0.0908 | 0.1029 | 0.0915 | 0.882 | 0.992 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.99 < 1.15 | n/a |
| GC=F | sq9_45 | 241 | 0.3651 | 0.3651 | 0.3422 | 1 | 1.067 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.07 < 1.15 | -0.0549 |
| GC=F | sq9_90 | 245 | 0.3469 | 0.3469 | 0.3302 | 1 | 1.051 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | -0.4483 |
| GC=F | sq9_180 | 216 | 0.3565 | 0.3565 | 0.3404 | 1 | 1.047 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | -0.327 |
| GC=F | sq9_360 | 152 | 0.3816 | 0.3816 | 0.3622 | 1 | 1.054 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.05 < 1.15 | 0.1352 |
| GC=F | jenkins_sqrt_45 | 232 | 0.3103 | 0.3103 | 0.3426 | 1 | 0.906 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.91 < 1.15 | -0.4266 |
| GC=F | jenkins_sqrt_90 | 241 | 0.3651 | 0.3651 | 0.3421 | 1 | 1.067 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.07 < 1.15 | -0.0549 |
| BTCUSDT | cycle_30_type | 4267 | 0.1462 | 0.1345 | 0.1243 | 1.087 | 1.176 | 0.03311 | 1 | 0 | false | lift vs shifted dates 1.09 < 1.15; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_45_type | 4111 | 0.1282 | 0.1281 | 0.1244 | 1.001 | 1.03 | 0.64901 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| BTCUSDT | cycle_49_type | 4014 | 0.1286 | 0.1299 | 0.1247 | 0.99 | 1.031 | 0.62252 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| BTCUSDT | cycle_60_type | 3723 | 0.1483 | 0.1421 | 0.1246 | 1.043 | 1.19 | 0.27152 | 1 | 0 | false | lift vs shifted dates 1.04 < 1.15; worst control p-value 0.2715 > 0.05 | n/a |
| BTCUSDT | cycle_90_type | 2713 | 0.139 | 0.1341 | 0.1246 | 1.036 | 1.115 | 0.27815 | 1 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| BTCUSDT | cycle_120_type | 2024 | 0.1482 | 0.1445 | 0.123 | 1.026 | 1.205 | 0.4106 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; worst control p-value 0.4106 > 0.05 | n/a |
| BTCUSDT | cycle_144_type | 1669 | 0.1222 | 0.1304 | 0.1253 | 0.937 | 0.975 | 0.92053 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| BTCUSDT | cycle_180_type | 1334 | 0.1417 | 0.1407 | 0.1243 | 1.007 | 1.14 | 0.56954 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| BTCUSDT | cycle_225_type | 1046 | 0.1262 | 0.1254 | 0.124 | 1.006 | 1.018 | 0.45033 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| BTCUSDT | cycle_270_type | 860 | 0.1186 | 0.1388 | 0.1249 | 0.855 | 0.95 | 1 | 1 | 0 | false | lift vs shifted dates 0.85 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| BTCUSDT | cycle_360_type | 647 | 0.1252 | 0.1444 | 0.1232 | 0.867 | 1.016 | 0.92715 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| BTCUSDT | sq9_45 | 163 | 0.3865 | 0.3865 | 0.2748 | 1 | 1.406 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.4405 |
| BTCUSDT | sq9_90 | 169 | 0.3787 | 0.3787 | 0.2722 | 1 | 1.391 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.5266 |
| BTCUSDT | sq9_180 | 163 | 0.3497 | 0.3497 | 0.279 | 1 | 1.253 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1406 |
| BTCUSDT | sq9_360 | 170 | 0.3647 | 0.3647 | 0.2607 | 1 | 1.399 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.2183 |
| BTCUSDT | jenkins_sqrt_45 | 160 | 0.3812 | 0.3813 | 0.276 | 1 | 1.381 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1448 |
| BTCUSDT | jenkins_sqrt_90 | 163 | 0.3865 | 0.3865 | 0.2748 | 1 | 1.406 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.4405 |

## Reading notes

- A time-cycle hit means a confirmed high/low pivot of the same type exists within +/-2 bars of the projected date. The base rate on real data is low, so hit rates near 8% are not automatically bad; the test is the lift over shifted dates and random anchors.
- Cost is shown for information only. No rule passed, so no cost-adjusted edge is claimed.
- This run does not create bots or desks and does not promote anything. Any future bot needs OOS proof plus forward paper validation under the programme protocol.
