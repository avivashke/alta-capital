#!/bin/bash
# MT5 demo-terminal watchdog (Alta mt-bridge, ASUS).
#
# Why this exists (diagnosed 2026-12-28): in this Wine + startup-config
# setup, every terminal start (a) pops a pre-filled Login dialog that
# waits for an OK click, and (b) resets the terminal-level Algo Trading
# toggle to OFF, which makes every EA order fail with retcode 10027
# ("auto trading disabled by client") even though the account itself is
# trade-enabled and the EA-level permission is set via the startup
# config's [Experts] AllowLiveTrading=1. This watchdog closes both
# gaps deterministically: it confirms the login dialog, then reads the
# bridge EA's own flag snapshot and clicks Algo Trading ON only when
# the account is connected and the toggle is actually off.
export DISPLAY=:100
CF="$HOME/.mt5/drive_c/users/aviva/AppData/Roaming/MetaQuotes/Terminal/Common/Files"
LOG="$HOME/mt5-install/watchdog.log"
ts() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# 1) Login dialog -> Enter (OK is the default button; login + password
#    are pre-filled with "save password" on).
WID=$(xdotool search --name 'Login' 2>/dev/null | head -1)
if [ -n "$WID" ]; then
  xdotool windowactivate "$WID" 2>/dev/null
  sleep 1
  xdotool key Return
  echo "$(ts) watchdog: login dialog confirmed (OK)" >> "$LOG"
  sleep 10
fi

# 2) Ask the bridge EA for a fresh flags snapshot.
rm -f "$CF/AltaFlags.txt"
touch "$CF/AltaCmdFlags.txt"
for i in $(seq 1 10); do
  [ -f "$CF/AltaFlags.txt" ] && break
  sleep 2
done
if [ ! -f "$CF/AltaFlags.txt" ]; then
  echo "$(ts) watchdog: no flags response (terminal/EA down?)" >> "$LOG"
  exit 0
fi
FLAGS=$(cat "$CF/AltaFlags.txt")
# NOTE: flag order in the snapshot is TERMINAL, MQL, ACCOUNT, ... so the
# two conditions must be matched independently, never as an ordered pair.
if grep -q 'ACCOUNT_TRADE_ALLOWED=1' <<<"$FLAGS" && grep -q 'TERMINAL_TRADE_ALLOWED=0' <<<"$FLAGS"; then
  # Raise the terminal window first so the click lands on ITS toolbar.
  TWID=$(xdotool search --name '5060875215' 2>/dev/null | head -1)
  [ -n "$TWID" ] && xdotool windowactivate "$TWID" 2>/dev/null
  sleep 1
  xdotool mousemove 355 62 click 1
  echo "$(ts) watchdog: clicked Algo Trading ON (flags were: $FLAGS)" >> "$LOG"
  sleep 3
  rm -f "$CF/AltaFlags.txt"
  touch "$CF/AltaCmdFlags.txt"
  for i in $(seq 1 10); do
    [ -f "$CF/AltaFlags.txt" ] && break
    sleep 2
  done
  echo "$(ts) watchdog: flags after click: $(cat "$CF/AltaFlags.txt" 2>/dev/null)" >> "$LOG"
fi
exit 0
