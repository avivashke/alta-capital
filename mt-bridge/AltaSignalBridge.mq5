//+------------------------------------------------------------------+
//| AltaSignalBridge.mq5                                             |
//| Alta Capital -> MetaTrader 5 generic signal bridge (DEMO ONLY).  |
//|                                                                  |
//| Design (see reports/metatrader-bridge-architecture-2026-12-27.md)|
//| - Alta (the server, where all strategy logic + gates live) emits |
//|   a JSON signal file (schema: mt-bridge/signal.schema.json).     |
//| - This EA is a deliberately dumb, risk-guarded executor: it      |
//|   polls the Common Files folder for AltaSignals.json, executes   |
//|   each signalId at most once, and refuses: real accounts,        |
//|   expired signals, opens without SL (TP required unless the      |
//|   signal carries exitMode=METHOD_EXIT, i.e. the strategy's exit  |
//|   is its method exit delivered later as CLOSE_ALL), risk above   |
//|   the cap, and everything while the kill switch file             |
//|   (AltaKillSwitch.txt) exists.                                   |
//|                                                                  |
//| 2026-12-28 hardening (mission: live-data demo proof):            |
//| - Expiry is REALLY enforced: an expired signal is dead-lettered  |
//|   and never executed or retried (the 2026-12-27 skeleton parsed  |
//|   expiresAt but never compared it, and one expired manual test   |
//|   signal produced ~3,300 failed order attempts).                 |
//| - Permanent order failures and local refusals are dead-lettered  |
//|   (AltaDeadLetters.txt) instead of retried every poll forever.   |
//|   Transient failures retry only until the signal's expiry.      |
//| - Trade-permission diagnostics (terminal / EA / account flags)   |
//|   are printed at init and on permanent trade refusals.           |
//| - Every Alta-managed deal is appended to AltaFills.txt           |
//|   (OnTradeTransaction) as the accounting feed for the forward    |
//|   ledgers: price, volume, profit, commission, swap per deal.     |
//| - Symbol inventory on demand: drop AltaCmdDumpSymbols.txt in     |
//|   Common Files -> AltaSymbols.txt with every symbol + tradeMode. |
//+------------------------------------------------------------------+
#property strict
#property version "1.100"
#include <Trade/Trade.mqh>

input string InpSignalFile          = "AltaSignals.json";   // signal file name (Files folder)
input bool   InpUseCommonFiles      = true;                 // read from Common Files folder
input int    InpPollSeconds         = 15;                   // poll interval
input double InpMaxRiskPctPerTrade  = 1.0;                  // hard cap, whatever the signal says
input bool   InpRequireDemo         = true;                 // refuse non-demo accounts (keep true)
input string InpProcessedFile       = "AltaProcessedSignals.txt";
input string InpKillSwitchFile      = "AltaKillSwitch.txt";
input string InpDeadLetterFile      = "AltaDeadLetters.txt";
input string InpFillsFile           = "AltaFills.txt";
input string InpDumpCmdFile         = "AltaCmdDumpSymbols.txt";
input string InpDumpOutFile         = "AltaSymbols.txt";
input string InpFlagsCmdFile        = "AltaCmdFlags.txt";
input string InpFlagsOutFile        = "AltaFlags.txt";

CTrade trade;

// --- tiny JSON field extraction (reference grade; signals are ours) ---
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

// Parse an ISO-8601 UTC timestamp ("2026-12-27T12:00:15Z") to datetime (GMT).
datetime ParseIsoUtc(string iso)
{
   string s = iso;
   StringReplace(s, "T", " ");
   StringReplace(s, "Z", "");
   StringReplace(s, "-", ".");
   return StringToTime(s);
}

int CommonFlags(const int base)
{
   return InpUseCommonFiles ? (base | FILE_COMMON) : base;
}

string ReadWholeFile(const string name)
{
   int fh = FileOpen(name, CommonFlags(FILE_READ | FILE_TXT | FILE_ANSI));
   if(fh == INVALID_HANDLE) return "";
   string out = "";
   while(!FileIsEnding(fh)) out += FileReadString(fh) + "\n";
   FileClose(fh);
   return out;
}

bool FileExistsCommon(const string name)
{
   int fh = FileOpen(name, CommonFlags(FILE_READ | FILE_TXT | FILE_ANSI));
   if(fh == INVALID_HANDLE) return false;
   FileClose(fh);
   return true;
}

void AppendLine(const string name, const string line)
{
   int fh = FileOpen(name, CommonFlags(FILE_READ | FILE_WRITE | FILE_TXT | FILE_ANSI));
   if(fh == INVALID_HANDLE) return;
   FileSeek(fh, 0, SEEK_END);
   FileWrite(fh, line);
   FileClose(fh);
}

bool AlreadyProcessed(const string signalId)
{
   string all = ReadWholeFile(InpProcessedFile);
   return StringFind(all, signalId) >= 0;
}

void MarkProcessed(const string signalId)
{
   AppendLine(InpProcessedFile, signalId);
}

// A signal that must never be attempted again, with the reason on record.
void DeadLetter(const string signalId, const string reason)
{
   AppendLine(InpDeadLetterFile,
      TimeToString(TimeGMT(), TIME_DATE | TIME_SECONDS) + "Z " + signalId + " " + reason);
   MarkProcessed(signalId);
   Print("AltaBridge: DEAD-LETTER ", signalId, " — ", reason);
}

void PrintTradeFlags(const string where)
{
   Print("AltaBridge flags[", where, "]",
         " TERMINAL_TRADE_ALLOWED=", (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED),
         " MQL_TRADE_ALLOWED=", (bool)MQLInfoInteger(MQL_TRADE_ALLOWED),
         " ACCOUNT_TRADE_ALLOWED=", (bool)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED),
         " ACCOUNT_TRADE_EXPERT=", (bool)AccountInfoInteger(ACCOUNT_TRADE_EXPERT),
         " ACCOUNT_TRADE_MODE=", (long)AccountInfoInteger(ACCOUNT_TRADE_MODE),
         " TERMINAL_CONNECTED=", (bool)TerminalInfoInteger(TERMINAL_CONNECTED));
}

// Retcodes after which retrying the same signal can never succeed.
// Anything else (requote, timeout, market closed, no quotes, too-frequent,
// connection) is transient and may retry — but only until expiry.
bool IsPermanentRetcode(const uint rc)
{
   switch(rc)
   {
      case 10004: // requote
      case 10012: // timeout
      case 10018: // market closed
      case 10021: // no quotes
      case 10024: // too frequent requests
      case 10031: // no connection
         return false;
   }
   return true;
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

   // --- Expiry: enforced on EVERY path. An expired signal dies here. ---
   string expiresAt = JsonGetString(block, "expiresAt");
   datetime exp = ParseIsoUtc(expiresAt);
   if(exp > 0 && TimeGMT() > exp)
   {
      DeadLetter(signalId, "expired at " + expiresAt);
      return;
   }
   if(exp == 0)
   {
      DeadLetter(signalId, "unparseable expiresAt: " + expiresAt);
      return;
   }

   string action = JsonGetString(block, "action");
   string symbol = JsonGetString(block, "symbol");
   long   magic  = JsonGetLong(block, "magic", 0);
   double sl     = JsonGetDouble(block, "stopLoss", 0.0);
   double tp     = JsonGetDouble(block, "takeProfit", 0.0);
   string exitMode = JsonGetString(block, "exitMode", "TP_PRICE");
   bool   methodExit = (exitMode == "METHOD_EXIT");
   double risk   = MathMin(JsonGetDouble(block, "riskPct", 0.0), InpMaxRiskPctPerTrade);

   if(magic <= 0) { DeadLetter(signalId, "refused: no magic"); return; }

   if(action == "CLOSE_ALL")
   {
      CloseAllForMagic(magic);
      MarkProcessed(signalId);
      Print("AltaBridge: CLOSE_ALL executed for magic ", magic);
      return;
   }
   if(action != "OPEN_LONG" && action != "OPEN_SHORT")
   {
      DeadLetter(signalId, "refused: unknown action " + action);
      return;
   }
   if(sl <= 0) { DeadLetter(signalId, "refused: OPEN without SL"); return; }
   if(!methodExit && tp <= 0) { DeadLetter(signalId, "refused: OPEN without TP (and not METHOD_EXIT)"); return; }
   if(risk <= 0) { DeadLetter(signalId, "refused: riskPct <= 0"); return; }
   if(!SymbolSelect(symbol, true)) { DeadLetter(signalId, "refused: symbol not available: " + symbol); return; }

   double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
   double bid = SymbolInfoDouble(symbol, SYMBOL_BID);
   double entry = (action == "OPEN_LONG") ? ask : bid;
   double lots = LotForRisk(symbol, entry, sl, risk);
   if(lots <= 0) { DeadLetter(signalId, "refused: lot calc failed"); return; }

   double sendTp = methodExit ? 0.0 : tp;
   trade.SetExpertMagicNumber((ulong)magic);
   bool ok = (action == "OPEN_LONG")
      ? trade.Buy(lots, symbol, ask, sl, sendTp, "Alta " + signalId)
      : trade.Sell(lots, symbol, bid, sl, sendTp, "Alta " + signalId);
   uint rc = trade.ResultRetcode();
   Print("AltaBridge: ", action, " ", symbol, " lots=", DoubleToString(lots, 2),
         " sl=", DoubleToString(sl, 5), " tp=", DoubleToString(sendTp, 5),
         " exitMode=", exitMode,
         " -> ", ok ? "OK" : trade.ResultRetcodeDescription());
   if(ok)
   {
      MarkProcessed(signalId);
   }
   else if(IsPermanentRetcode(rc))
   {
      PrintTradeFlags("permanent-refusal rc=" + IntegerToString(rc));
      DeadLetter(signalId, "order refused rc=" + IntegerToString(rc) + " " + trade.ResultRetcodeDescription());
   }
   // transient failure: leave unprocessed; expiry bounds the retries.
}

// --- Accounting feed: every Alta-managed deal -> AltaFills.txt ---
void OnTradeTransaction(const MqlTradeTransaction &trans,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD) return;
   if(!HistoryDealSelect(trans.deal)) return;
   long magic = HistoryDealGetInteger(trans.deal, DEAL_MAGIC);
   if(magic < 770001) return; // only Alta-managed deals
   string line = StringFormat(
      "{\"tsServer\":\"%s\",\"deal\":%I64u,\"order\":%I64u,\"position\":%I64u,\"symbol\":\"%s\",\"magic\":%I64d,\"entry\":%d,\"type\":%d,\"volume\":%.2f,\"price\":%.5f,\"profit\":%.2f,\"commission\":%.2f,\"swap\":%.2f,\"comment\":\"%s\"}",
      TimeToString((datetime)HistoryDealGetInteger(trans.deal, DEAL_TIME), TIME_DATE | TIME_SECONDS),
      trans.deal, trans.order, trans.position,
      HistoryDealGetString(trans.deal, DEAL_SYMBOL), magic,
      (int)HistoryDealGetInteger(trans.deal, DEAL_ENTRY),
      (int)HistoryDealGetInteger(trans.deal, DEAL_TYPE),
      HistoryDealGetDouble(trans.deal, DEAL_VOLUME),
      HistoryDealGetDouble(trans.deal, DEAL_PRICE),
      HistoryDealGetDouble(trans.deal, DEAL_PROFIT),
      HistoryDealGetDouble(trans.deal, DEAL_COMMISSION),
      HistoryDealGetDouble(trans.deal, DEAL_SWAP),
      HistoryDealGetString(trans.deal, DEAL_COMMENT));
   AppendLine(InpFillsFile, line);
}

// --- Symbol inventory on demand (drop the cmd file, get the dump) ---
void MaybeDumpSymbols()
{
   if(!FileExistsCommon(InpDumpCmdFile)) return;
   int fh = FileOpen(InpDumpOutFile, CommonFlags(FILE_WRITE | FILE_TXT | FILE_ANSI));
   if(fh == INVALID_HANDLE) return;
   FileWrite(fh, "# AltaSymbols dump " + TimeToString(TimeGMT(), TIME_DATE | TIME_SECONDS) + "Z");
   FileWrite(fh, "# TERMINAL_TRADE_ALLOWED=" + IntegerToString((long)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      + " MQL_TRADE_ALLOWED=" + IntegerToString((long)MQLInfoInteger(MQL_TRADE_ALLOWED))
      + " ACCOUNT_TRADE_ALLOWED=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED))
      + " ACCOUNT_TRADE_EXPERT=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
      + " ACCOUNT_TRADE_MODE=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_MODE)));
   int total = SymbolsTotal(false);
   FileWrite(fh, "# symbols_total=" + IntegerToString(total));
   for(int i = 0; i < total; i++)
   {
      string name = SymbolName(i, false);
      long tm = SymbolInfoInteger(name, SYMBOL_TRADE_MODE);
      long dg = SymbolInfoInteger(name, SYMBOL_DIGITS);
      double vmin = SymbolInfoDouble(name, SYMBOL_VOLUME_MIN);
      double tval = SymbolInfoDouble(name, SYMBOL_TRADE_TICK_VALUE);
      FileWrite(fh, name + ";tradeMode=" + IntegerToString(tm)
         + ";digits=" + IntegerToString(dg)
         + ";volMin=" + DoubleToString(vmin, 2)
         + ";tickValue=" + DoubleToString(tval, 5));
   }
   FileClose(fh);
   if(InpUseCommonFiles) FileDelete(InpDumpCmdFile, FILE_COMMON);
   else FileDelete(InpDumpCmdFile);
   Print("AltaBridge: symbol dump written to ", InpDumpOutFile, " (", total, " symbols)");
}

// --- Lightweight flags snapshot on demand (for the ASUS watchdog) ---
void MaybeWriteFlags()
{
   if(!FileExistsCommon(InpFlagsCmdFile)) return;
   int fh = FileOpen(InpFlagsOutFile, CommonFlags(FILE_WRITE | FILE_TXT | FILE_ANSI));
   if(fh == INVALID_HANDLE) return;
   FileWrite(fh, "TERMINAL_TRADE_ALLOWED=" + IntegerToString((long)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED))
      + " MQL_TRADE_ALLOWED=" + IntegerToString((long)MQLInfoInteger(MQL_TRADE_ALLOWED))
      + " ACCOUNT_TRADE_ALLOWED=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED))
      + " ACCOUNT_TRADE_EXPERT=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_EXPERT))
      + " ACCOUNT_TRADE_MODE=" + IntegerToString((long)AccountInfoInteger(ACCOUNT_TRADE_MODE))
      + " TERMINAL_CONNECTED=" + IntegerToString((long)TerminalInfoInteger(TERMINAL_CONNECTED)));
   FileClose(fh);
   if(InpUseCommonFiles) FileDelete(InpFlagsCmdFile, FILE_COMMON);
   else FileDelete(InpFlagsCmdFile);
}

void Poll()
{
   MaybeWriteFlags();
   MaybeDumpSymbols();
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
   // Split the signals array into per-signal blocks on "signalId" boundaries.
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
   PrintTradeFlags("init");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) { EventKillTimer(); }
void OnTimer() { Poll(); }
void OnTick()  { /* execution is timer-driven; ticks are ignored */ }
//+------------------------------------------------------------------+
