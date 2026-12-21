# Gann historical proof — 1w (2026-12-21)

Status: completed. Engine gann-proof-1.0.0. Runtime 133.8s. Read-only DB run. No bot, desk or promotion.

## Protocol (pre-registered before results)

- Pre-registration: `reports/gann-proof-1w-preregistration-2026-12-21.json` (SHA-256 claim hash per rule and asset).
- Data: `data/alta.db` `candles_cache`, tf=1d, assets: ^GSPC, SPY, AAPL, GE, XOM, ^N225, GC=F, BTCUSDT.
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
| cycle_30_type | time | 0/8 | 0.0983 | 0.999 | 0.992 | 0.39735 | 1 | n/a |
| cycle_45_type | time | 0/8 | 0.0981 | 0.97 | 0.976 | 0.25828 | 1 | n/a |
| cycle_49_type | time | 0/8 | 0.1092 | 1.015 | 1.024 | 0.19868 | 1 | n/a |
| cycle_60_type | time | 0/8 | 0.1002 | 0.99 | 0.998 | 0.17881 | 1 | n/a |
| cycle_90_type | time | 0/8 | 0.0987 | 1.036 | 1.013 | 0.11921 | 1 | n/a |
| cycle_120_type | time | 0/8 | 0.0987 | 1.007 | 1.012 | 0.15894 | 1 | n/a |
| cycle_144_type | time | 0/8 | 0.0976 | 0.97 | 0.978 | 0.25166 | 1 | n/a |
| cycle_180_type | time | 0/8 | 0.1006 | 1.087 | 1.077 | 0.05298 | 1 | n/a |
| cycle_225_type | time | 0/8 | 0.1004 | 1.018 | 1.014 | 0.25828 | 1 | n/a |
| cycle_270_type | time | 0/8 | 0.1033 | 1.107 | 1.083 | 0.05298 | 1 | n/a |
| cycle_360_type | time | 0/8 | 0.1034 | 1.164 | 1.115 | 0.05298 | 1 | n/a |
| sq9_45 | price | 0/8 | 0.3388 | 1 | 1.015 | 1 | 1 | 0.0714 |
| sq9_90 | price | 0/8 | 0.3813 | 1 | 1.052 | 1 | 1 | 0.0086 |
| sq9_180 | price | 0/8 | 0.3594 | 1 | 0.981 | 1 | 1 | -0.0899 |
| sq9_360 | price | 0/8 | 0.3554 | 1 | 1.002 | 1 | 1 | 0.1184 |
| jenkins_sqrt_45 | jenkinsSqrt | 0/8 | 0.3533 | 1 | 1.071 | 1 | 1 | 0.5493 |
| jenkins_sqrt_90 | jenkinsSqrt | 0/8 | 0.3388 | 1 | 1.015 | 1 | 1 | 0.0714 |

## Tests that passed engine + BH FDR

None. Every test failed at least one pre-registered gate.

## All tests

| Asset | Rule | Samples | Hit rate | Shifted mean | Anchor mean | Lift shift | Lift anchor | p | q | Pos. folds | Engine pass | Failure reasons (first) | Avg net % |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ^GSPC | cycle_30_type | 2881 | 0.0826 | 0.0851 | 0.0877 | 0.971 | 0.942 | 0.83444 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| ^GSPC | cycle_45_type | 2954 | 0.085 | 0.0877 | 0.088 | 0.969 | 0.966 | 0.7351 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| ^GSPC | cycle_49_type | 2949 | 0.0851 | 0.0903 | 0.0894 | 0.943 | 0.952 | 0.95364 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| ^GSPC | cycle_60_type | 2960 | 0.0804 | 0.0883 | 0.0885 | 0.911 | 0.909 | 1 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| ^GSPC | cycle_90_type | 3042 | 0.0802 | 0.091 | 0.0891 | 0.881 | 0.9 | 1 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| ^GSPC | cycle_120_type | 3057 | 0.0808 | 0.0901 | 0.0888 | 0.897 | 0.91 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| ^GSPC | cycle_144_type | 3084 | 0.084 | 0.0876 | 0.0889 | 0.959 | 0.945 | 0.70861 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| ^GSPC | cycle_180_type | 3118 | 0.0847 | 0.0934 | 0.0883 | 0.907 | 0.959 | 1 | 1 | 0 | false | lift vs shifted dates 0.91 < 1.15; lift vs random anchors 0.96 < 1.15 | n/a |
| ^GSPC | cycle_225_type | 3110 | 0.0907 | 0.0844 | 0.0881 | 1.074 | 1.029 | 0.36424 | 1 | 0 | false | lift vs shifted dates 1.07 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| ^GSPC | cycle_270_type | 3036 | 0.0853 | 0.0912 | 0.0884 | 0.935 | 0.965 | 1 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| ^GSPC | cycle_360_type | 2759 | 0.0874 | 0.0906 | 0.0892 | 0.964 | 0.979 | 0.62252 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| ^GSPC | sq9_45 | 101 | 0.3762 | 0.3762 | 0.3709 | 1 | 1.014 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | 0.2173 |
| ^GSPC | sq9_90 | 100 | 0.37 | 0.37 | 0.3722 | 1 | 0.994 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.99 < 1.15 | 0.1361 |
| ^GSPC | sq9_180 | 99 | 0.4444 | 0.4444 | 0.3759 | 1 | 1.182 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.6609 |
| ^GSPC | sq9_360 | 97 | 0.4227 | 0.4227 | 0.3661 | 1 | 1.155 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.4014 |
| ^GSPC | jenkins_sqrt_45 | 99 | 0.4646 | 0.4646 | 0.385 | 1 | 1.207 | 1 | 1 | 0.6 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.9674 |
| ^GSPC | jenkins_sqrt_90 | 101 | 0.3762 | 0.3762 | 0.3709 | 1 | 1.014 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | 0.2173 |
| SPY | cycle_30_type | 1716 | 0.081 | 0.0829 | 0.0886 | 0.977 | 0.914 | 0.89404 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 0.91 < 1.15 | n/a |
| SPY | cycle_45_type | 1748 | 0.0755 | 0.0845 | 0.0886 | 0.894 | 0.852 | 1 | 1 | 0 | false | lift vs shifted dates 0.89 < 1.15; lift vs random anchors 0.85 < 1.15 | n/a |
| SPY | cycle_49_type | 1754 | 0.0929 | 0.0917 | 0.0987 | 1.013 | 0.942 | 0.66225 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| SPY | cycle_60_type | 1767 | 0.0764 | 0.0866 | 0.089 | 0.882 | 0.858 | 0.95364 | 1 | 0 | false | lift vs shifted dates 0.88 < 1.15; lift vs random anchors 0.86 < 1.15 | n/a |
| SPY | cycle_90_type | 1843 | 0.0819 | 0.0839 | 0.0884 | 0.977 | 0.927 | 0.70199 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| SPY | cycle_120_type | 1836 | 0.0795 | 0.0869 | 0.0881 | 0.915 | 0.903 | 1 | 1 | 0 | false | lift vs shifted dates 0.92 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| SPY | cycle_144_type | 1805 | 0.082 | 0.0864 | 0.0891 | 0.949 | 0.92 | 0.7947 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| SPY | cycle_180_type | 1717 | 0.092 | 0.0872 | 0.0894 | 1.055 | 1.029 | 0.4106 | 1 | 0 | false | lift vs shifted dates 1.06 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| SPY | cycle_225_type | 1557 | 0.0848 | 0.0793 | 0.0892 | 1.069 | 0.95 | 0.6755 | 1 | 0 | false | lift vs shifted dates 1.07 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| SPY | cycle_270_type | 1376 | 0.085 | 0.0828 | 0.0882 | 1.027 | 0.964 | 0.5894 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 0.96 < 1.15 | n/a |
| SPY | cycle_360_type | 1043 | 0.0786 | 0.0886 | 0.0893 | 0.887 | 0.88 | 0.76159 | 1 | 0 | false | lift vs shifted dates 0.89 < 1.15; lift vs random anchors 0.88 < 1.15 | n/a |
| SPY | sq9_45 | 64 | 0.3125 | 0.3125 | 0.3634 | 1 | 0.86 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.86 < 1.15 | -0.9372 |
| SPY | sq9_90 | 67 | 0.2985 | 0.2985 | 0.4005 | 1 | 0.745 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.75 < 1.15 | -1.3321 |
| SPY | sq9_180 | 66 | 0.4394 | 0.4394 | 0.396 | 1 | 1.11 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.11 < 1.15 | -0.7017 |
| SPY | sq9_360 | 61 | 0.3934 | 0.3934 | 0.4041 | 1 | 0.974 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.97 < 1.15 | -0.6915 |
| SPY | jenkins_sqrt_45 | 65 | 0.3231 | 0.3231 | 0.3687 | 1 | 0.876 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.88 < 1.15 | -0.1788 |
| SPY | jenkins_sqrt_90 | 64 | 0.3125 | 0.3125 | 0.3634 | 1 | 0.86 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.86 < 1.15 | -0.9372 |
| AAPL | cycle_30_type | 2366 | 0.0854 | 0.0821 | 0.0944 | 1.04 | 0.904 | 0.78808 | 1 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| AAPL | cycle_45_type | 2417 | 0.0844 | 0.0852 | 0.0947 | 0.991 | 0.891 | 0.82119 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| AAPL | cycle_49_type | 2410 | 0.1 | 0.0892 | 0.1048 | 1.121 | 0.954 | 0.68212 | 1 | 0 | false | lift vs shifted dates 1.12 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| AAPL | cycle_60_type | 2407 | 0.0868 | 0.0858 | 0.0948 | 1.012 | 0.916 | 0.80132 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| AAPL | cycle_90_type | 2462 | 0.0812 | 0.0873 | 0.0949 | 0.931 | 0.856 | 1 | 1 | 0 | false | lift vs shifted dates 0.93 < 1.15; lift vs random anchors 0.86 < 1.15 | n/a |
| AAPL | cycle_120_type | 2493 | 0.0838 | 0.087 | 0.0952 | 0.964 | 0.881 | 0.82781 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 0.88 < 1.15 | n/a |
| AAPL | cycle_144_type | 2499 | 0.0784 | 0.0874 | 0.0964 | 0.897 | 0.814 | 0.94702 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.81 < 1.15 | n/a |
| AAPL | cycle_180_type | 2542 | 0.0846 | 0.0844 | 0.0954 | 1.002 | 0.887 | 0.82781 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.89 < 1.15 | n/a |
| AAPL | cycle_225_type | 2499 | 0.0888 | 0.0872 | 0.0953 | 1.019 | 0.932 | 0.71523 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| AAPL | cycle_270_type | 2417 | 0.0914 | 0.0901 | 0.0945 | 1.015 | 0.968 | 0.58278 | 1 | 0 | false | lift vs shifted dates 1.01 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| AAPL | cycle_360_type | 2085 | 0.094 | 0.0917 | 0.0946 | 1.025 | 0.994 | 0.5298 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 0.99 < 1.15 | n/a |
| AAPL | sq9_45 | 79 | 0.4304 | 0.4304 | 0.3956 | 1 | 1.088 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.09 < 1.15 | 1.5091 |
| AAPL | sq9_90 | 81 | 0.5062 | 0.5062 | 0.4217 | 1 | 1.2 | 1 | 1 | 0.6 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 1.2388 |
| AAPL | sq9_180 | 63 | 0.3968 | 0.3968 | 0.4201 | 1 | 0.945 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | 1.6487 |
| AAPL | sq9_360 | 35 | 0.3143 | 0.3143 | 0.4407 | 1 | 0.713 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.71 < 1.15 | 0.1369 |
| AAPL | jenkins_sqrt_45 | 87 | 0.3793 | 0.3793 | 0.3532 | 1 | 1.074 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.07 < 1.15 | 1.1802 |
| AAPL | jenkins_sqrt_90 | 79 | 0.4304 | 0.4304 | 0.3953 | 1 | 1.089 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.09 < 1.15 | 1.5091 |
| GE | cycle_30_type | 3596 | 0.104 | 0.105 | 0.1122 | 0.991 | 0.927 | 0.80132 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| GE | cycle_45_type | 3738 | 0.1049 | 0.1048 | 0.1124 | 1.001 | 0.933 | 0.77483 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.93 < 1.15 | n/a |
| GE | cycle_49_type | 3743 | 0.1042 | 0.1096 | 0.1153 | 0.951 | 0.904 | 1 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| GE | cycle_60_type | 3774 | 0.1142 | 0.1051 | 0.1123 | 1.087 | 1.017 | 0.43046 | 1 | 0 | false | lift vs shifted dates 1.09 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| GE | cycle_90_type | 3925 | 0.1011 | 0.1076 | 0.1123 | 0.94 | 0.901 | 1 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 0.90 < 1.15 | n/a |
| GE | cycle_120_type | 3948 | 0.1117 | 0.1055 | 0.1127 | 1.059 | 0.991 | 0.54305 | 1 | 0 | false | lift vs shifted dates 1.06 < 1.15; lift vs random anchors 0.99 < 1.15 | n/a |
| GE | cycle_144_type | 3957 | 0.1102 | 0.1067 | 0.1124 | 1.033 | 0.98 | 0.54305 | 1 | 0 | false | lift vs shifted dates 1.03 < 1.15; lift vs random anchors 0.98 < 1.15 | n/a |
| GE | cycle_180_type | 3970 | 0.1091 | 0.107 | 0.1124 | 1.019 | 0.97 | 0.61589 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| GE | cycle_225_type | 3985 | 0.1054 | 0.1058 | 0.1119 | 0.996 | 0.942 | 0.74834 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| GE | cycle_270_type | 3902 | 0.1035 | 0.1071 | 0.1124 | 0.967 | 0.921 | 0.78146 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GE | cycle_360_type | 3591 | 0.1067 | 0.1096 | 0.1128 | 0.973 | 0.946 | 0.70199 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 0.95 < 1.15 | n/a |
| GE | sq9_45 | 141 | 0.2979 | 0.2979 | 0.3293 | 1 | 0.905 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.90 < 1.15 | -0.7788 |
| GE | sq9_90 | 145 | 0.331 | 0.331 | 0.3448 | 1 | 0.96 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.96 < 1.15 | -0.8727 |
| GE | sq9_180 | 121 | 0.2727 | 0.2727 | 0.3407 | 1 | 0.8 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.80 < 1.15 | -1.6509 |
| GE | sq9_360 | 89 | 0.2921 | 0.2921 | 0.311 | 1 | 0.939 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | -2.1286 |
| GE | jenkins_sqrt_45 | 141 | 0.3688 | 0.3688 | 0.3346 | 1 | 1.102 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.10 < 1.15 | 0.3252 |
| GE | jenkins_sqrt_90 | 141 | 0.2979 | 0.2979 | 0.3293 | 1 | 0.905 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.90 < 1.15 | -0.7788 |
| XOM | cycle_30_type | 3660 | 0.1074 | 0.1083 | 0.1034 | 0.991 | 1.038 | 0.72185 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| XOM | cycle_45_type | 3729 | 0.111 | 0.1088 | 0.1034 | 1.02 | 1.074 | 0.25828 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| XOM | cycle_49_type | 3721 | 0.1201 | 0.1135 | 0.1062 | 1.058 | 1.131 | 0.19868 | 1 | 0 | false | lift vs shifted dates 1.06 < 1.15; lift vs random anchors 1.13 < 1.15 | n/a |
| XOM | cycle_60_type | 3703 | 0.1132 | 0.1085 | 0.1041 | 1.043 | 1.087 | 0.17881 | 1 | 0 | false | lift vs shifted dates 1.04 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| XOM | cycle_90_type | 3803 | 0.1167 | 0.1081 | 0.1041 | 1.08 | 1.122 | 0.11921 | 1 | 0 | false | lift vs shifted dates 1.08 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| XOM | cycle_120_type | 3810 | 0.1055 | 0.111 | 0.1046 | 0.951 | 1.009 | 1 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 1.01 < 1.15 | n/a |
| XOM | cycle_144_type | 3828 | 0.1089 | 0.1105 | 0.1044 | 0.986 | 1.043 | 0.68212 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.04 < 1.15 | n/a |
| XOM | cycle_180_type | 3832 | 0.108 | 0.11 | 0.1047 | 0.982 | 1.032 | 0.69536 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.03 < 1.15 | n/a |
| XOM | cycle_225_type | 3779 | 0.1119 | 0.1093 | 0.1041 | 1.024 | 1.075 | 0.25828 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| XOM | cycle_270_type | 3674 | 0.1211 | 0.1099 | 0.104 | 1.102 | 1.165 | 0.05298 | 1 | 0 | false | lift vs shifted dates 1.10 < 1.15; worst control p-value 0.0530 > 0.05 | n/a |
| XOM | cycle_360_type | 3318 | 0.1076 | 0.1098 | 0.1056 | 0.98 | 1.019 | 0.84106 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| XOM | sq9_45 | 156 | 0.2821 | 0.2821 | 0.3355 | 1 | 0.841 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.84 < 1.15 | -1.0419 |
| XOM | sq9_90 | 142 | 0.4155 | 0.4155 | 0.338 | 1 | 1.229 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1596 |
| XOM | sq9_180 | 99 | 0.2424 | 0.2424 | 0.3955 | 1 | 0.613 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.61 < 1.15 | -0.6851 |
| XOM | sq9_360 | 44 | 0.4773 | 0.4773 | 0.3794 | 1 | 1.258 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.559 |
| XOM | jenkins_sqrt_45 | 155 | 0.2516 | 0.2516 | 0.3019 | 1 | 0.833 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.83 < 1.15 | -0.5838 |
| XOM | jenkins_sqrt_90 | 156 | 0.2821 | 0.2821 | 0.3355 | 1 | 0.841 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.84 < 1.15 | -1.0419 |
| ^N225 | cycle_30_type | 3355 | 0.1058 | 0.1055 | 0.0929 | 1.003 | 1.139 | 0.44371 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| ^N225 | cycle_45_type | 3420 | 0.1035 | 0.1056 | 0.0935 | 0.98 | 1.107 | 0.64238 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| ^N225 | cycle_49_type | 3416 | 0.1268 | 0.1278 | 0.1124 | 0.992 | 1.128 | 0.51656 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.13 < 1.15 | n/a |
| ^N225 | cycle_60_type | 3408 | 0.1077 | 0.1055 | 0.0938 | 1.021 | 1.148 | 0.25166 | 1 | 0 | false | lift vs shifted dates 1.02 < 1.15; lift vs random anchors 1.15 < 1.15 | n/a |
| ^N225 | cycle_90_type | 3420 | 0.1003 | 0.108 | 0.0942 | 0.929 | 1.065 | 1 | 1 | 0 | false | lift vs shifted dates 0.93 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| ^N225 | cycle_120_type | 3347 | 0.1046 | 0.107 | 0.0941 | 0.977 | 1.111 | 0.74172 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| ^N225 | cycle_144_type | 3306 | 0.1028 | 0.1077 | 0.0945 | 0.955 | 1.088 | 0.80795 | 1 | 0 | false | lift vs shifted dates 0.95 < 1.15; lift vs random anchors 1.09 < 1.15 | n/a |
| ^N225 | cycle_180_type | 3274 | 0.1011 | 0.1077 | 0.094 | 0.939 | 1.076 | 0.92053 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| ^N225 | cycle_225_type | 3230 | 0.104 | 0.107 | 0.0938 | 0.972 | 1.109 | 0.68212 | 1 | 0 | false | lift vs shifted dates 0.97 < 1.15; lift vs random anchors 1.11 < 1.15 | n/a |
| ^N225 | cycle_270_type | 3144 | 0.1075 | 0.1072 | 0.0945 | 1.003 | 1.138 | 0.50993 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| ^N225 | cycle_360_type | 2832 | 0.1208 | 0.1088 | 0.0949 | 1.11 | 1.273 | 0.08609 | 1 | 0 | false | lift vs shifted dates 1.11 < 1.15; worst control p-value 0.0861 > 0.05 | n/a |
| ^N225 | sq9_45 | 149 | 0.3423 | 0.3423 | 0.3448 | 1 | 0.993 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.99 < 1.15 | -0.5693 |
| ^N225 | sq9_90 | 149 | 0.4094 | 0.4094 | 0.3527 | 1 | 1.161 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | -0.3442 |
| ^N225 | sq9_180 | 147 | 0.3878 | 0.3878 | 0.3569 | 1 | 1.086 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.09 < 1.15 | -0.0937 |
| ^N225 | sq9_360 | 150 | 0.36 | 0.36 | 0.3351 | 1 | 1.074 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.07 < 1.15 | 0.5017 |
| ^N225 | jenkins_sqrt_45 | 150 | 0.3533 | 0.3533 | 0.3508 | 1 | 1.007 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.01 < 1.15 | -0.3756 |
| ^N225 | jenkins_sqrt_90 | 149 | 0.3423 | 0.3423 | 0.3448 | 1 | 0.993 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.99 < 1.15 | -0.5693 |
| GC=F | cycle_30_type | 1671 | 0.1167 | 0.1212 | 0.1139 | 0.963 | 1.025 | 0.88742 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 1.02 < 1.15 | n/a |
| GC=F | cycle_45_type | 1732 | 0.1143 | 0.119 | 0.1134 | 0.961 | 1.008 | 0.93377 | 1 | 0 | false | lift vs shifted dates 0.96 < 1.15; lift vs random anchors 1.01 < 1.15 | n/a |
| GC=F | cycle_49_type | 1730 | 0.1295 | 0.1302 | 0.1226 | 0.994 | 1.056 | 0.5298 | 1 | 0 | false | lift vs shifted dates 0.99 < 1.15; lift vs random anchors 1.06 < 1.15 | n/a |
| GC=F | cycle_60_type | 1731 | 0.1046 | 0.1208 | 0.1134 | 0.866 | 0.922 | 1 | 1 | 0 | false | lift vs shifted dates 0.87 < 1.15; lift vs random anchors 0.92 < 1.15 | n/a |
| GC=F | cycle_90_type | 1767 | 0.1217 | 0.1134 | 0.1128 | 1.073 | 1.079 | 0.25828 | 1 | 0 | false | lift vs shifted dates 1.07 < 1.15; lift vs random anchors 1.08 < 1.15 | n/a |
| GC=F | cycle_120_type | 1725 | 0.113 | 0.1155 | 0.1133 | 0.979 | 0.998 | 0.61589 | 1 | 0 | false | lift vs shifted dates 0.98 < 1.15; lift vs random anchors 1.00 < 1.15 | n/a |
| GC=F | cycle_144_type | 1641 | 0.1012 | 0.1194 | 0.1151 | 0.847 | 0.879 | 1 | 1 | 0 | false | lift vs shifted dates 0.85 < 1.15; lift vs random anchors 0.88 < 1.15 | n/a |
| GC=F | cycle_180_type | 1486 | 0.1211 | 0.1131 | 0.1129 | 1.071 | 1.073 | 0.2649 | 1 | 0 | false | lift vs shifted dates 1.07 < 1.15; lift vs random anchors 1.07 < 1.15 | n/a |
| GC=F | cycle_225_type | 1260 | 0.1071 | 0.1186 | 0.1141 | 0.903 | 0.939 | 1 | 1 | 0 | false | lift vs shifted dates 0.90 < 1.15; lift vs random anchors 0.94 < 1.15 | n/a |
| GC=F | cycle_270_type | 1062 | 0.1252 | 0.1095 | 0.1138 | 1.144 | 1.1 | 0.28477 | 1 | 0 | false | lift vs shifted dates 1.14 < 1.15; lift vs random anchors 1.10 < 1.15 | n/a |
| GC=F | cycle_360_type | 788 | 0.1142 | 0.1079 | 0.1129 | 1.059 | 1.012 | 0.4702 | 1 | 0 | false | lift vs shifted dates 1.06 < 1.15; lift vs random anchors 1.01 < 1.15 | n/a |
| GC=F | sq9_45 | 73 | 0.3836 | 0.3836 | 0.3621 | 1 | 1.059 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.06 < 1.15 | -0.2665 |
| GC=F | sq9_90 | 76 | 0.3289 | 0.3289 | 0.3483 | 1 | 0.944 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.94 < 1.15 | -0.7057 |
| GC=F | sq9_180 | 76 | 0.4211 | 0.4211 | 0.3544 | 1 | 1.188 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 0.1282 |
| GC=F | sq9_360 | 65 | 0.2308 | 0.2308 | 0.3086 | 1 | 0.748 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.75 < 1.15 | -1.4069 |
| GC=F | jenkins_sqrt_45 | 70 | 0.3571 | 0.3571 | 0.3566 | 1 | 1.002 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.00 < 1.15 | 0.0257 |
| GC=F | jenkins_sqrt_90 | 73 | 0.3836 | 0.3836 | 0.3621 | 1 | 1.059 | 1 | 1 | 0 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 1.06 < 1.15 | -0.2665 |
| BTCUSDT | cycle_30_type | 563 | 0.0924 | 0.0874 | 0.088 | 1.057 | 1.05 | 0.39735 | 1 | 0 | false | lift vs shifted dates 1.06 < 1.15; lift vs random anchors 1.05 < 1.15 | n/a |
| BTCUSDT | cycle_45_type | 571 | 0.0841 | 0.0893 | 0.0864 | 0.941 | 0.973 | 0.70861 | 1 | 0 | false | lift vs shifted dates 0.94 < 1.15; lift vs random anchors 0.97 < 1.15 | n/a |
| BTCUSDT | cycle_49_type | 572 | 0.1171 | 0.112 | 0.1044 | 1.046 | 1.122 | 0.27815 | 1 | 0 | false | lift vs shifted dates 1.05 < 1.15; lift vs random anchors 1.12 < 1.15 | n/a |
| BTCUSDT | cycle_60_type | 555 | 0.0991 | 0.0904 | 0.0878 | 1.096 | 1.129 | 0.4106 | 1 | 0 | false | lift vs shifted dates 1.10 < 1.15; lift vs random anchors 1.13 < 1.15 | n/a |
| BTCUSDT | cycle_90_type | 486 | 0.1111 | 0.0752 | 0.0883 | 1.478 | 1.258 | 0.15232 | 1 | 0 | false | worst control p-value 0.1523 > 0.05; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_120_type | 393 | 0.1145 | 0.0872 | 0.0884 | 1.313 | 1.295 | 0.15894 | 1 | 0 | false | worst control p-value 0.1589 > 0.05; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_144_type | 332 | 0.1054 | 0.0931 | 0.0913 | 1.132 | 1.155 | 0.25166 | 1 | 0 | false | lift vs shifted dates 1.13 < 1.15; worst control p-value 0.2517 > 0.05 | n/a |
| BTCUSDT | cycle_180_type | 259 | 0.139 | 0.0806 | 0.0876 | 1.725 | 1.587 | 0.05298 | 1 | 0 | false | worst control p-value 0.0530 > 0.05; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_225_type | 203 | 0.0985 | 0.0903 | 0.0864 | 1.091 | 1.14 | 0.3245 | 1 | 0 | false | lift vs shifted dates 1.09 < 1.15; lift vs random anchors 1.14 < 1.15 | n/a |
| BTCUSDT | cycle_270_type | 178 | 0.1292 | 0.0776 | 0.0896 | 1.665 | 1.442 | 0.08609 | 1 | 0 | false | worst control p-value 0.0861 > 0.05; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | cycle_360_type | 124 | 0.1613 | 0.0696 | 0.0886 | 2.317 | 1.82 | 0.05298 | 1 | 0 | false | worst control p-value 0.0530 > 0.05; positive fold share 0.00 < 0.6 | n/a |
| BTCUSDT | sq9_45 | 34 | 0.3824 | 0.3824 | 0.2815 | 1 | 1.358 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 10.3623 |
| BTCUSDT | sq9_90 | 32 | 0.3438 | 0.3438 | 0.2911 | 1 | 1.181 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 5.966 |
| BTCUSDT | sq9_180 | 33 | 0.2727 | 0.2727 | 0.2941 | 1 | 0.927 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; lift vs random anchors 0.93 < 1.15 | 2.585 |
| BTCUSDT | sq9_360 | 33 | 0.3636 | 0.3636 | 0.3145 | 1 | 1.156 | 1 | 1 | 0.4 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 8.9901 |
| BTCUSDT | jenkins_sqrt_45 | 34 | 0.4118 | 0.4118 | 0.2804 | 1 | 1.468 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 10.3623 |
| BTCUSDT | jenkins_sqrt_90 | 34 | 0.3824 | 0.3824 | 0.2815 | 1 | 1.358 | 1 | 1 | 0.2 | false | lift vs shifted dates 1.00 < 1.15; worst control p-value 1.0000 > 0.05 | 10.3623 |

## Reading notes

- A time-cycle hit means a confirmed high/low pivot of the same type exists within +/-2 bars of the projected date. The base rate on real data is low, so hit rates near 8% are not automatically bad; the test is the lift over shifted dates and random anchors.
- Cost is shown for information only. No rule passed, so no cost-adjusted edge is claimed.
- This run does not create bots or desks and does not promote anything. Any future bot needs OOS proof plus forward paper validation under the programme protocol.
