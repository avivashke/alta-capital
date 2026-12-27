#!/usr/bin/env python3
"""alta_status.py — READ-ONLY status reader for Alta Capital.

Used by the OpenClaw `alta-status` skill. Hard guarantees:
- HTTP access is GET-only, against the local Alta API on 127.0.0.1:8181.
- SQLite is opened with mode=ro (read-only URI); no writes are possible.
- Research JSON files are only read.
There is intentionally no code path in this script that mutates anything.

Usage:
  alta_status.py health
  alta_status.py books
  alta_status.py positions [book_id]
  alta_status.py pnl
  alta_status.py registry [status]
  alta_status.py nostro
  alta_status.py ledgers
  alta_status.py entities
"""
import json
import sqlite3
import sys
import urllib.request
from datetime import datetime, timezone

BASE = "http://127.0.0.1:8181"
DB = "file:/home/aviva/alta-capital/data/alta.db?mode=ro"
RESEARCH = "/home/aviva/alta-capital/data/research"


def iso(ms):
    if not ms:
        return None
    try:
        return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat()
    except Exception:
        return None


def get(path):
    req = urllib.request.Request(BASE + path, method="GET")
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8"))


def firm_state():
    con = sqlite3.connect(DB, uri=True)
    try:
        row = con.execute("SELECT state FROM firm_state WHERE id='main'").fetchone()
        return json.loads(row[0])
    finally:
        con.close()


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def cmd_health():
    h = get("/api/health")
    firm = h.get("firm", {})
    out = {
        "ok": h.get("ok"),
        "mode": h.get("mode"),
        "uptimeSec": h.get("uptimeSec"),
        "localAiOk": h.get("localAi", {}).get("ok"),
        "cronRunning": h.get("sync", {}).get("cronRunning"),
        "lastCronAt": h.get("sync", {}).get("lastCronAt"),
        "lastCronError": h.get("sync", {}).get("lastCronError"),
        "cloudSyncError": h.get("sync", {}).get("cloudApiError"),
        "portfolio": h.get("portfolio"),
        "firm": {
            "cycles": firm.get("cycles"),
            "liveDesks": firm.get("liveDesks"),
            "desks": firm.get("desks"),
            "nostroBots": firm.get("nostroBots"),
            "nostroAccounts": firm.get("nostroAccounts"),
            "activeEntities": firm.get("activeEntities"),
            "promotionBlocked": firm.get("promotionBlocked"),
            "lastTickAgeMin": firm.get("lastTickAgeMin"),
        },
        "paperOnly": True,
    }
    print(json.dumps(out, ensure_ascii=False, indent=1))


def books_map():
    st = firm_state()
    return st.get("portfolioHub", {}).get("books", {})


def cmd_books():
    out = []
    for bid, b in books_map().items():
        pf = b.get("pf", {}) or {}
        stats = b.get("stats", {}) or {}
        out.append({
            "id": bid,
            "name": b.get("name"),
            "kind": b.get("kind"),
            "initialBalance": b.get("initialBalance"),
            "cash": pf.get("cash"),
            "equity": stats.get("equity"),
            "openPositions": len(b.get("track", {}) or {}),
            "closedTrades": stats.get("closed"),
            "realisedPnlAccumulated": pf.get("realizedPnLAccumulated"),
            "feesAccumulated": pf.get("totalFeesAccumulated"),
            "taxAccumulated": pf.get("taxAccumulated"),
            "maxDdPct": stats.get("maxDdPct"),
            "updatedAt": b.get("updatedAt"),
        })
    print(json.dumps(out, ensure_ascii=False, indent=1))


def position_view(key, v):
    protection = []
    if v.get("stopLoss") is not None:
        protection.append("stopLoss")
    if v.get("takeProfit") is not None:
        protection.append("takeProfit")
    if v.get("stopDist") is not None:
        protection.append("stopDist")
    return {
        "key": key,
        "symbol": v.get("symbol"),
        "direction": "long" if (v.get("dir") or 0) >= 0 else "short",
        "entry": v.get("entry"),
        "qty": v.get("qty"),
        "openedAt": iso(v.get("at")),
        "stopLoss": v.get("stopLoss"),
        "takeProfit": v.get("takeProfit"),
        "stopDist": v.get("stopDist"),
        "protectionFields": protection,
        "WARNING": None if protection else "NO_PROTECTION_FIELDS_RECORDED",
    }


def cmd_positions(book_id=None):
    out = {}
    for bid, b in books_map().items():
        if book_id and bid != book_id:
            continue
        track = b.get("track", {}) or {}
        if track:
            out[bid] = [position_view(k, v) for k, v in track.items() if isinstance(v, dict)]
    print(json.dumps(out, ensure_ascii=False, indent=1))


def cmd_pnl():
    out = []
    for bid, b in books_map().items():
        pf = b.get("pf", {}) or {}
        stats = b.get("stats", {}) or {}
        out.append({
            "id": bid,
            "name": b.get("name"),
            "realisedPnlAccumulated": pf.get("realizedPnLAccumulated"),
            "fees": pf.get("totalFeesAccumulated"),
            "tax": pf.get("taxAccumulated"),
            "closed": stats.get("closed"),
            "wins": stats.get("wins"),
            "grossWin": stats.get("grossWin"),
            "grossLoss": stats.get("grossLoss"),
            "equity": stats.get("equity"),
            "ddPctNow": stats.get("ddPct"),
        })
    out.sort(key=lambda x: (x["realisedPnlAccumulated"] is None, x["realisedPnlAccumulated"]))
    print(json.dumps(out, ensure_ascii=False, indent=1))


def cmd_registry(status=None):
    r = read_json(RESEARCH + "/strategy-registry.json")
    strategies = r.get("strategies", {})
    items = strategies.values() if isinstance(strategies, dict) else strategies
    out = {"generatedAt": r.get("generatedAt"), "counts": r.get("counts"),
           "promotionAllowed": r.get("promotionAllowed")}
    rows = []
    for s in items:
        st_ = (s.get("forward") or {}).get("status") or (s.get("backtest") or {}).get("status")
        row = {"id": s.get("id"), "name": s.get("name"), "family": s.get("family"),
               "gateClass": s.get("gateClass"), "backtestStatus": (s.get("backtest") or {}).get("status"),
               "forwardStatus": (s.get("forward") or {}).get("status"),
               "registryStatus": s.get("status") or st_}
        if status and status not in json.dumps(row, ensure_ascii=False):
            continue
        rows.append(row)
    out["strategies"] = rows
    print(json.dumps(out, ensure_ascii=False, indent=1))


def cmd_nostro():
    n = read_json(RESEARCH + "/nostro-challenge-status.json")
    out = {"generatedAt": n.get("generatedAt"), "paperOnly": n.get("paperOnly"),
           "promotionAllowed": n.get("promotionAllowed"), "accounts": []}
    for a in n.get("accounts", []):
        out["accounts"].append({
            "accountId": a.get("accountId"), "botName": a.get("botName"),
            "firmName": a.get("firmName"), "symbol": a.get("symbol"), "tf": a.get("tf"),
            "phase": a.get("phase"), "status": a.get("status"), "equity": a.get("equity"),
            "accountSize": a.get("accountSize"),
        })
    print(json.dumps(out, ensure_ascii=False, indent=1))


def cmd_ledgers():
    import os
    r = read_json(RESEARCH + "/strategy-registry.json")
    strategies = r.get("strategies", {})
    items = strategies.values() if isinstance(strategies, dict) else strategies
    out = []
    for s in items:
        fw = s.get("forward") or {}
        if not fw:
            continue
        row = {"id": s.get("id"), "forwardStatus": fw.get("status"),
               "tradesClosed": fw.get("tradesClosed"), "netPnl": fw.get("netPnl"),
               "targetTrades": fw.get("targetTrades"),
               "promotionAllowed": fw.get("promotionAllowed"), "ref": fw.get("ref")}
        ref = fw.get("ref")
        if ref:
            p = os.path.join("/home/aviva/alta-capital", ref)
            if os.path.exists(p):
                try:
                    d = read_json(p)
                    row["ledgerFile"] = {k: d.get(k) for k in
                                         ("ledgerId", "openedAt", "paperOnly", "promotionAllowed",
                                          "queueAllowed", "noLiveOrders", "gateClass")
                                         if k in d}
                    trades = d.get("trades") or d.get("entries") or []
                    if isinstance(trades, list):
                        row["ledgerTradesListed"] = len(trades)
                except Exception as e:
                    row["ledgerFileError"] = str(e)
        out.append(row)
    extra = []
    d2 = os.path.join(RESEARCH, "a2-forward-ledgers")
    if os.path.isdir(d2):
        for fn in sorted(os.listdir(d2)):
            if fn.endswith(".json"):
                try:
                    d = read_json(os.path.join(d2, fn))
                    extra.append({"file": fn, "ledgerId": d.get("ledgerId"),
                                  "openedAt": d.get("openedAt"), "paperOnly": d.get("paperOnly"),
                                  "promotionAllowed": d.get("promotionAllowed")})
                except Exception:
                    pass
    print(json.dumps({"registryForward": out, "a2ForwardLedgers": extra},
                     ensure_ascii=False, indent=1))


def cmd_entities():
    e = get("/api/bot-entities")
    ents = e.get("entities", [])
    by_status = {}
    for x in ents:
        by_status[x.get("status")] = by_status.get(x.get("status"), 0) + 1
    top = sorted(ents, key=lambda x: x.get("equity") or 0, reverse=True)[:10]
    out = {"total": len(ents), "byStatus": by_status,
           "topByEquity": [{"name": x.get("name"), "symbol": x.get("symbol"), "tf": x.get("tf"),
                            "status": x.get("status"), "equity": x.get("equity"),
                            "returnPct": x.get("returnPct"), "trades": x.get("trades")}
                           for x in top]}
    print(json.dumps(out, ensure_ascii=False, indent=1))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    cmd = sys.argv[1]
    arg = sys.argv[2] if len(sys.argv) > 2 else None
    if cmd == "health":
        cmd_health()
    elif cmd == "books":
        cmd_books()
    elif cmd == "positions":
        cmd_positions(arg)
    elif cmd == "pnl":
        cmd_pnl()
    elif cmd == "registry":
        cmd_registry(arg)
    elif cmd == "nostro":
        cmd_nostro()
    elif cmd == "ledgers":
        cmd_ledgers()
    elif cmd == "entities":
        cmd_entities()
    else:
        print(f"unknown read-only command: {cmd}", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
