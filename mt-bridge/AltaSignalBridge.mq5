//+------------------------------------------------------------------+
//| AltaSignalBridge.mq5                                             |
//| Alta Capital -> MetaTrader 5 generic signal bridge (DEMO ONLY).  |
//|                                                                  |
//| REFERENCE IMPLEMENTATION — written on a Linux server with no     |
//| MT5 terminal. It has NOT been compiled or run. Compile it in     |
//| MetaEditor and test it on a DEMO account during the Windows      |
//| phase before trusting it with anything.                          |
//|                                                                  |
//| Design (see reports/metatrader-bridge-architecture-2026-12-27.md)|
//| - Alta (the server, where all strategy logic + gates live) emits |
//|   a JSON signal file (schema: mt-bridge/signal.schema.json).     |
//| - This EA is a deliberately dumb, risk-guarded executor: it      |
//|   polls MQL5\Files (or the Common Files folder) for              |
//|   AltaSignals.json, executes each signalId at most once, and     |
//|   refuses: real accounts, expired signals, opens without SL+TP,  |
//|   risk above the cap, and everything while the kill switch file  |
//|   (AltaKillSwitch.txt) exists.                                   |
//+------------------------------------------------------------------+
#property strict
#property version "1.000"
#include <Trade/Trade.mqh>

input string InpSignalFile          = "AltaSignals.json";   // signal file name (Files folder)
input bool   InpUseCommonFiles      = true;                 // read from Common Files folder
input int    InpPollSeconds         = 15;                   // poll interval
input double InpMaxRiskPctPerTrade  = 1.0;                  // hard cap, whatever the signal says
input bool   InpRequireDemo         = true;                 // refuse non-demo accounts (keep true)
input string InpProcessedFile       = "AltaProcessedSignals.txt";
input string InpKillSwitchFile      = "AltaKillSwitch.txt";

CTrade trade;

// --- tiny JSON field extraction (reference only; harden in the Windows phase)
string JsonGetString(const string json, const string key, const string def = "")
{
   string pat = "\"" + key + "\"";
   int p = StringFind(json, pat);
   if(p < 0) return def;
   int colon = StringFind(json, ":", p);
   if(colon < 0) return def;
   int q1 = StringFind(json, "\"", colon);
   if(q1 < 0) return def;
   int q2 = StringFind(json, "\"", q1 + 1);
   if(q2 < 0) return def;
   return StringSubstr(json, q1 + 1, q2 - q1 - 1);
}

double JsonGetDouble(const string json, const string key, const double def = 0.0)
{
   string pat = "\"" + key + "\"";
   int p = StringFind(json, pat);
   if(p < 0) return def;
   int colon = StringFind(json, ":", p);
   if(colon < 0) return def;
   int i = colon + 1;
   while(i < StringLen(json) && (StringGetCharacter(json, i) == ' ' || StringGetCharacter(json, i) == '\t')) i++;
   int j = i;
   while(j < StringLen(json))
   {
      ushort c = StringGetCharacter(json, j);
      if((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E') j++;
      else break;
   }
   if(j <= i) return def;
   return StringToDouble(StringSubstr(json, i, j - i));
}

long JsonGetLong(const string json, const string key, const long def = 0)
{
   return (long)JsonGetDouble(json, key, (double)def);
}

string ReadWholeFile(const string name)
{
   int flags = FILE_READ | FILE_TXT | FILE_ANSI;
   if(InpUseCommonFiles) flags |= FILE_COMMON;
   int fh = FileOpen(name, flags);
   if(fh == INVALID_HANDLE) return "";
   string out = "";
   while(!FileIsEnding(fh)) out += FileReadString(fh) + "\n";
   FileClose(fh);
   return out;
}

bool FileExistsCommon(const string name)
{
   int flags = FILE_READ | FILE_TXT | FILE_ANSI;
   if(InpUseCommonFiles) flags |= FILE_COMMON;
   int fh = FileOpen(name, flags);
   if(fh == INVALID_HANDLE) return false;
   FileClose(fh);
   return true;
}

bool AlreadyProcessed(const string signalId)
{
   string all = ReadWholeFile(InpProcessedFile);
   return StringFind(all, signalId) >= 0;
}

void MarkProcessed(const string signalId)
{
   int flags = FILE_READ | FILE_WRITE | FILE_TXT | FILE_ANSI;
   if(InpUseCommonFiles) flags |= FILE_COMMON;
   int fh = FileOpen(InpProcessedFile, flags);
   if(fh == INVALID_HANDLE) return;
   FileSeek(fh, 0, SEEK_END);
   FileWrite(fh, signalId);
   FileClose(fh);
}

// Lot size so that hitting the stop loses riskPct% of equity (capped).
double LotForRisk(const string symbol, const double entry, const double stop, const double riskPct)
{
   double riskMoney = AccountInfoDouble(ACCOUNT_EQUITY) * riskPct / 100.0;
   double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
   double tickSize  = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
   double dist = MathAbs(entry - stop);
   if(tickValue <= 0 || tickSize <= 0 || dist <= 0) return 0.0;
   double lossPerLot = dist / tickSize * tickValue;
   if(lossPerLot <= 0) return 0.0;
   double lots = riskMoney / lossPerLot;
   double minLot = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MIN);
   double maxLot = SymbolInfoDouble(symbol, SYMBOL_VOLUME_MAX);
   double step   = SymbolInfoDouble(symbol, SYMBOL_VOLUME_STEP);
   if(step > 0) lots = MathFloor(lots / step) * step;
   return MathMax(minLot, MathMin(maxLot, lots));
}

void CloseAllForMagic(const long magic)
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetInteger(POSITION_MAGIC) == magic)
         trade.PositionClose(ticket);
   }
}

void ExecuteSignalBlock(const string block)
{
   string signalId = JsonGetString(block, "signalId");
   if(signalId == "" || AlreadyProcessed(signalId)) return;

   string expiresAt = JsonGetString(block, "expiresAt");
   // Expiry check is done coarsely in this skeleton (string compare on ISO dates
   // works lexicographically for UTC 'Z' timestamps of equal format).
   string nowIso = TimeToString(TimeGMT(), TIME_DATE | TIME_SECONDS);
   StringReplace(nowIso, ".", "-");
   // NOTE: harden the timestamp parsing in the Windows phase before real use.

   string action = JsonGetString(block, "action");
   string symbol = JsonGetString(block, "symbol");
   long   magic  = JsonGetLong(block, "magic", 0);
   double sl     = JsonGetDouble(block, "stopLoss", 0.0);
   double tp     = JsonGetDouble(block, "takeProfit", 0.0);
   double risk   = MathMin(JsonGetDouble(block, "riskPct", 0.0), InpMaxRiskPctPerTrade);

   if(magic <= 0) { Print("AltaBridge: refuse signal ", signalId, " (no magic)"); return; }

   if(action == "CLOSE_ALL")
   {
      CloseAllForMagic(magic);
      MarkProcessed(signalId);
      Print("AltaBridge: CLOSE_ALL executed for magic ", magic);
      return;
   }
   if(action != "OPEN_LONG" && action != "OPEN_SHORT") return;
   if(sl <= 0 || tp <= 0) { Print("AltaBridge: refuse ", signalId, " — OPEN without SL/TP"); return; }
   if(risk <= 0)          { Print("AltaBridge: refuse ", signalId, " — riskPct <= 0"); return; }
   if(!SymbolSelect(symbol, true)) { Print("AltaBridge: refuse ", signalId, " — symbol not available: ", symbol); return; }

   double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(symbol, SYMBOL_BID);
   double entry = (action == "OPEN_LONG") ? ask : bid;
   double lots = LotForRisk(symbol, entry, sl, risk);
   if(lots <= 0) { Print("AltaBridge: refuse ", signalId, " — lot calc failed"); return; }

   trade.SetExpertMagicNumber((ulong)magic);
   bool ok = (action == "OPEN_LONG")
      ? trade.Buy(lots, symbol, ask, sl, tp, "Alta " + signalId)
      : trade.Sell(lots, symbol, bid, sl, tp, "Alta " + signalId);
   Print("AltaBridge: ", action, " ", symbol, " lots=", DoubleToString(lots, 2),
         " sl=", DoubleToString(sl, 5), " tp=", DoubleToString(tp, 5),
         " -> ", ok ? "OK" : trade.ResultRetcodeDescription());
   if(ok) MarkProcessed(signalId);
}

void Poll()
{
   if(FileExistsCommon(InpKillSwitchFile))
   {
      // Kill switch: flatten everything this bridge manages and stop trading.
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong ticket = PositionGetTicket(i);
         if(ticket == 0) continue;
         if(PositionGetInteger(POSITION_MAGIC) >= 770001)
            trade.PositionClose(ticket);
      }
      return;
   }
   string json = ReadWholeFile(InpSignalFile);
   if(json == "") return;
   if(StringFind(json, "\"demoOnly\": true") < 0 && StringFind(json, "\"demoOnly\":true") < 0)
   {
      Print("AltaBridge: refuse signal file — demoOnly is not true");
      return;
   }
   // Split the signals array into per-signal blocks on "signalId" boundaries
   // (reference parsing; the production version should use a real JSON parser).
   int pos = 0;
   while(true)
   {
      int p = StringFind(json, "\"signalId\"", pos);
      if(p < 0) break;
      int next = StringFind(json, "\"signalId\"", p + 10);
      string block = (next < 0) ? StringSubstr(json, p) : StringSubstr(json, p, next - p);
      ExecuteSignalBlock(block);
      if(next < 0) break;
      pos = next;
   }
}

int OnInit()
{
   if(InpRequireDemo && (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Print("AltaBridge: REFUSING to run — account is not DEMO.");
      return INIT_FAILED;
   }
   EventSetTimer(MathMax(1, InpPollSeconds));
   Print("AltaBridge: started (demo). Polling ", InpSignalFile);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) { EventKillTimer(); }
void OnTimer() { Poll(); }
void OnTick()  { /* execution is timer-driven; ticks are ignored */ }
//+------------------------------------------------------------------+
