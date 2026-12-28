import type { Settings, TradeRec } from "./types";

/**
 * Strategia "professionale": piccoli guadagni ripetuti su molti titoli.
 * Regole prese dai manuali dei trader (Van Tharp: perdite limitate a 1R e profitti lasciati correre;
 * Turtle/ATR: stop e dimensione legati alla volatilita'; pareggio e trailing stop; Connors: comprare i ritracciamenti
 * dentro un trend rialzista; chiusura delle posizioni prima della fine della seduta per non portare rischio overnight).
 */

export interface Plan {
  positionId: string; symbol: string; instrumentId: number;
  entry: number;          // prezzo di apertura (nella valuta di quotazione)
  rPct: number;           // 1R: perdita massima in % dall'ingresso
  highPct: number;        // massimo guadagno raggiunto (%)
  day: string;            // giorno (Roma) in cui il piano e' nato
  auto: boolean;          // aperta dall'autopilot oggi: viene chiusa a fine seduta
}

export type ProExit = { reason: "stop_loss" | "breakeven" | "trailing"; label: string } | null;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 1R in % del prezzo: frazione dell'ATR giornaliero (volatilita'), limitata tra 0,5% e 1,6%. Senza dati, 1%. */
export function riskPct(atrPct: number | null | undefined, atrMult: number): number {
  if (!(typeof atrPct === "number" && Number.isFinite(atrPct) && atrPct > 0)) return 1;
  return Math.round(clamp(atrPct * atrMult, 0.5, 1.6) * 100) / 100;
}

/**
 * Aggiorna il massimo e decide l'uscita.
 *  - stop iniziale a -1R;
 *  - a +breakeven_r lo stop sale appena sopra l'ingresso (+0,1%): una posizione che e' andata bene non diventa una perdita;
 *  - a +target_r parte il trailing a trail_r dal massimo: si lascia correre il guadagno e si incassa al ritracciamento.
 */
export function evaluateExit(plan: Plan, bid: number, s: Pick<Settings, "pro_target_r" | "pro_breakeven_r" | "pro_trail_r">): { plan: Plan; exit: ProExit } {
  const chg = (bid / plan.entry - 1) * 100;
  const high = Math.max(plan.highPct, chg);
  const R = plan.rPct;
  const highR = high / R;
  let level = -R, kind: "stop_loss" | "breakeven" | "trailing" = "stop_loss";
  if (highR >= s.pro_breakeven_r) { level = 0.1; kind = "breakeven"; }
  if (highR >= s.pro_target_r) { level = Math.max(level, high - s.pro_trail_r * R); kind = "trailing"; }
  const next = { ...plan, highPct: Math.round(high * 1000) / 1000 };
  if (chg > level) return { plan: next, exit: null };
  const label = kind === "stop_loss" ? `stop -${R}% (1R)` : kind === "breakeven" ? `pareggio protetto (massimo +${high.toFixed(2)}%)` : `trailing: incassato dopo massimo +${high.toFixed(2)}%`;
  return { plan: next, exit: { reason: kind, label } };
}

/** Candidato "troppo tirato": non si compra dopo la corsa (RSI alto, ipercomprato su CCI/Williams). */
export function overextended(t: { rsi14: number | null; cci20: number | null; willR: number | null }): string | null {
  if (t.rsi14 !== null && t.rsi14 > 72) return `RSI ${t.rsi14.toFixed(0)} troppo alto`;
  if (t.cci20 !== null && t.cci20 > 180) return `CCI ${t.cci20.toFixed(0)} troppo esteso`;
  if (t.willR !== null && t.willR > -5) return "Williams %R a fondo scala";
  return null;
}

// ------------------------------------------------------------------ revisione giornaliera

export interface DaySummary {
  day: string; pnlUsd: number; trades: number; wins: number; losses: number; winRate: number | null;
  avgWinUsd: number | null; avgLossUsd: number | null; byReason: Record<string, { n: number; pnl: number }>;
  bought: number; goalUsd: number; goalReached: boolean;
}

const reasonOf = (note: string | null | undefined): string => {
  const n = (note ?? "").toLowerCase();
  if (n.includes("stop")) return "stop";
  if (n.includes("pareggio")) return "pareggio";
  if (n.includes("trailing")) return "trailing";
  if (n.includes("chiusura di fine")) return "fine seduta";
  if (n.includes("trend")) return "trend ribassista";
  if (n.includes("guadagno") || n.includes("obiettivo")) return "target";
  return "altro";
};

export function summarizeDay(day: string, trades: TradeRec[], goalUsd: number): DaySummary {
  const sells = trades.filter((t) => t.side === "sell" && t.origin === "autopilot" && t.pnl_usd !== null);
  const pnls = sells.map((t) => Number(t.pnl_usd));
  const wins = pnls.filter((x) => x > 0), losses = pnls.filter((x) => x < 0);
  const byReason: DaySummary["byReason"] = {};
  for (const t of sells) { const k = reasonOf(t.note); byReason[k] ??= { n: 0, pnl: 0 }; byReason[k].n++; byReason[k].pnl += Number(t.pnl_usd); }
  for (const v of Object.values(byReason)) v.pnl = Math.round(v.pnl * 100) / 100;
  const sum = pnls.reduce((a, b) => a + b, 0);
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null);
  return {
    day, pnlUsd: Math.round(sum * 100) / 100, trades: sells.length, wins: wins.length, losses: losses.length,
    winRate: sells.length ? Math.round((wins.length / sells.length) * 100) : null, avgWinUsd: avg(wins), avgLossUsd: avg(losses), byReason,
    bought: trades.filter((t) => t.side === "buy" && t.origin === "autopilot").length, goalUsd, goalReached: sum >= goalUsd,
  };
}

export type TuneKey = "pro_stop_atr" | "pro_target_r" | "pro_breakeven_r" | "pro_trail_r" | "min_confidence";
export const TUNE_BOUNDS: Record<TuneKey, [number, number, number]> = { // [min, max, passo massimo al giorno]
  pro_stop_atr: [0.2, 0.8, 0.05], pro_target_r: [0.6, 3, 0.2], pro_breakeven_r: [0.3, 1.2, 0.1], pro_trail_r: [0.25, 1.2, 0.1], min_confidence: [40, 70, 5],
};

/** Applica un suggerimento di modifica entro limiti rigidi: un passo al giorno, mai fuori dagli intervalli. */
export function boundedChange(key: string, current: number, wanted: number): { key: TuneKey; value: number } | null {
  const b = TUNE_BOUNDS[key as TuneKey];
  if (!b || !Number.isFinite(wanted) || !Number.isFinite(current)) return null;
  const step = clamp(wanted - current, -b[2], b[2]);
  const value = Math.round(clamp(current + step, b[0], b[1]) * 100) / 100;
  return value === current ? null : { key: key as TuneKey, value };
}

/** Regola semplice e prevedibile usata se Claude non e' disponibile per la diagnosi. */
export function ruleBasedTuning(s: DaySummary, cur: Pick<Settings, "pro_stop_atr" | "pro_target_r" | "pro_trail_r">): Array<{ key: string; value: number; why: string }> {
  const out: Array<{ key: string; value: number; why: string }> = [];
  const stop = s.byReason["stop"];
  if (s.trades >= 5 && stop && stop.n / s.trades > 0.6) out.push({ key: "pro_stop_atr", value: cur.pro_stop_atr + 0.05, why: `${stop.n} uscite su ${s.trades} per stop: lo stop e' dentro il rumore, lo allargo di poco` });
  else if (s.trades >= 5 && s.winRate !== null && s.winRate > 70 && s.avgWinUsd !== null && s.avgLossUsd !== null && s.avgWinUsd < Math.abs(s.avgLossUsd) * 0.5)
    out.push({ key: "pro_target_r", value: cur.pro_target_r + 0.1, why: "molte vincite ma piccole rispetto alle perdite: alzo l'obiettivo" });
  return out;
}
