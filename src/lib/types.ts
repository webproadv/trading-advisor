export type Mode = "advisor" | "autopilot";
export type Side = "buy" | "sell";
export type SuggStatus = "pending" | "approved" | "rejected" | "executed" | "expired" | "failed";

export interface Settings {
  mode: Mode;                       // advisor = decidi tu; autopilot = opero io entro i limiti
  kill_switch: boolean;             // blocca ogni operazione automatica
  max_daily_invest_usd: number;     // massimo investito dall'autopilot in un giorno (USD)
  take_profit_pct: number;          // soglia di guadagno per vendere (%)
  stop_loss_pct: number;            // soglia di perdita per vendere (%)
  buy_margin_pct: number;           // margine per comprare: upside minimo stimato verso il target (%)
  max_position_usd: number;         // importo massimo per singola operazione
  max_open_positions: number;
  min_confidence: number;           // fiducia minima (0-100) per l'autopilot
  auto_follow_sell_ideas: boolean;  // l'autopilot vende anche su idee di vendita (non solo soglie)
  start_equity: number;             // capitale di partenza del conto demo (per l'utile/perdita totale)
  trend_exit_min_profit_usd: number; // con almeno questo profitto ($) chiude se il trend 1/5/10 minuti diventa ribassista
  max_overnight_usd: number;        // massimo investito in acquisti "overnight" su notizie attese (0 = disattivati)
  rotation_enabled: boolean;        // ogni N minuti compra i migliori titoli con giudizio "acquisto" dell'Analisi e li vende al guadagno indicato
  rotation_count: number;           // quanti titoli per ciclo (0 = tutti quelli con giudizio acquisto)
  rotation_interval_min: number;    // ogni quanti minuti si ripete il ciclo
  rotation_target_pct: number;      // vendita al raggiungimento di questo guadagno (%)
  entry_review: boolean;            // prima di ogni acquisto dell'autopilot, Claude fa un dibattito rialzista/ribassista e un giudizio di rischio che puo' bloccare l'ordine
  min_reward_risk: number;          // rapporto minimo tra guadagno obiettivo e perdita massima (0 = nessun vincolo)
  max_daily_loss_eur: number;       // perdita giornaliera massima (EUR, patrimonio rispetto a inizio giornata): oltre, stop ai nuovi acquisti (0 = disattivo)
  rotation_trend_filter: boolean;   // richiede anche Supertrend/EMA rialzisti su 10/15/30 minuti
  scan_interval_min: number;        // scansione automatica con Claude ogni N minuti (0 = solo orari fissi)
  scan_us_from: string;             // finestra della scansione a intervallo per i titoli USA (ora italiana)
  scan_us_to: string;
  scan_eu_from: string;             // finestra per i titoli europei (ora italiana)
  scan_eu_to: string;
  scan_times: string[];             // orari "HH:MM" (ora di New York), giorni di borsa USA
  scan_times_eu: string[];          // orari "HH:MM" (ora italiana), giorni di borsa europei
  pro_strategy: boolean;            // strategia professionale: stop/pareggio/trailing su volatilita' (ATR), chiusura a fine seduta, revisione giornaliera
  pro_stop_atr: number;             // 1R = questa frazione dell'ATR giornaliero (limitata tra 0,5% e 1,6%)
  pro_target_r: number;             // a +N R parte il trailing (si lascia correre il guadagno)
  pro_breakeven_r: number;          // a +N R lo stop sale a pareggio
  pro_trail_r: number;              // distanza del trailing dal massimo, in R
  pro_flatten_min: number;          // chiude le posizioni aperte oggi dall'autopilot N minuti prima della chiusura (0 = no)
  daily_goal_usd: number;           // obiettivo di guadagno giornaliero (USD) usato nella revisione di fine giornata
  pro_auto_tune: boolean;           // la revisione giornaliera puo' ritoccare di un passo i parametri della strategia, entro limiti fissi
  alerts_enabled: boolean;
  allow_discovery: boolean;         // Claude puo' proporre titoli fuori dalla watchlist
}

export const DEFAULT_SETTINGS: Settings = {
  mode: "advisor",
  kill_switch: false,
  max_daily_invest_usd: 300,
  take_profit_pct: 10,
  stop_loss_pct: 2,
  buy_margin_pct: 8,
  max_position_usd: 150,
  max_open_positions: 5,
  min_confidence: 70,
  auto_follow_sell_ideas: false,
  start_equity: 100000,
  trend_exit_min_profit_usd: 1,
  max_overnight_usd: 300,
  rotation_enabled: true,
  rotation_count: 5,
  rotation_interval_min: 60,
  rotation_target_pct: 4,
  entry_review: true,
  min_reward_risk: 2,
  max_daily_loss_eur: 1000,
  rotation_trend_filter: true,
  scan_interval_min: 15,
  scan_us_from: "15:30",
  scan_us_to: "22:00",
  scan_eu_from: "09:00",
  scan_eu_to: "17:30",
  scan_times: ["08:00", "10:00", "14:00"],
  scan_times_eu: ["08:30", "11:00", "15:00"],
  pro_strategy: true,
  pro_stop_atr: 0.35,
  pro_target_r: 1.2,
  pro_breakeven_r: 0.6,
  pro_trail_r: 0.5,
  pro_flatten_min: 15,
  daily_goal_usd: 50,
  pro_auto_tune: true,
  alerts_enabled: true,
  allow_discovery: true,
};

export interface WatchItem { symbol: string; instrument_id: number; name?: string | null; active: boolean }

export interface SourceRef { title: string; url: string }

export interface NewSuggestion {
  symbol: string; instrument_id: number; side: Side; units: number; amount_usd: number;
  price_ref: number; target_price: number | null; stop_price: number | null; confidence: number;
  rationale: string; sources: SourceRef[]; origin: "scan" | "monitor"; expires_at: string;
}
export interface Suggestion extends NewSuggestion {
  id: number; created_at: string; status: SuggStatus; executed_at?: string | null; result?: unknown;
}

export interface NewTrade {
  day: string; symbol: string; instrument_id: number; side: Side; amount_usd: number; units: number | null;
  price: number | null; position_id: string | null; origin: "manual" | "autopilot"; suggestion_id: number | null;
  note?: string; pnl_usd?: number | null;
}
export interface TradeRec extends NewTrade { id: number; ts: string }
export interface EventRec { id: number; ts: string; type: string; payload: unknown }

export interface Candle { t: string; o: number; h: number; l: number; c: number }
export interface Rate { bid: number; ask: number }
export interface Position {
  positionId: string; instrumentId: number; openRate: number; amount: number; units: number | null;
  isBuy: boolean; openDateTime?: string;
}
export interface Portfolio { cash: number | null; positions: Position[] }
export interface OpenResult { positionId?: string; orderId?: string; price?: number }
