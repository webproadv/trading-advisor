import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStore } from "@/lib/memoryStore";
import { dailyReview, guardPositions, proExits, snapshot, type Deps } from "@/lib/engine";
import { boundedChange, evaluateExit, overextended, riskPct, ruleBasedTuning, summarizeDay, type Plan } from "@/lib/pro";
import { DEFAULT_SETTINGS, type Portfolio, type Position, type Rate, type TradeRec } from "@/lib/types";
import { validateSettings } from "@/lib/risk";

const S = DEFAULT_SETTINGS;
const plan = (over: Partial<Plan> = {}): Plan => ({ positionId: "p1", symbol: "AAA", instrumentId: 1, entry: 100, rPct: 1, highPct: 0, day: "2026-07-16", auto: true, ...over });

describe("uscite professionali (R multipli)", () => {
  it("1R da ATR: frazione dell'ATR limitata tra 0,5% e 1,6%", () => {
    expect(riskPct(2, 0.35)).toBe(0.7);
    expect(riskPct(0.5, 0.35)).toBe(0.5);
    expect(riskPct(10, 0.35)).toBe(1.6);
    expect(riskPct(null, 0.35)).toBe(1);
  });
  it("stop a -1R", () => {
    expect(evaluateExit(plan(), 99.1, S).exit).toBeNull();
    expect(evaluateExit(plan(), 99, S).exit?.reason).toBe("stop_loss");
  });
  it("dopo +0,6R lo stop sale a pareggio e protegge", () => {
    const up = evaluateExit(plan(), 100.7, S);
    expect(up.exit).toBeNull(); expect(up.plan.highPct).toBeCloseTo(0.7);
    expect(evaluateExit(up.plan, 100.05, S).exit?.reason).toBe("breakeven");
    expect(evaluateExit(up.plan, 100.3, S).exit).toBeNull();
  });
  it("da +1,2R parte il trailing a 0,5R dal massimo: si lascia correre", () => {
    const a = evaluateExit(plan(), 101.5, S); // +1,5R
    expect(a.exit).toBeNull();
    const b = evaluateExit(a.plan, 102.2, S); // nuovo massimo +2,2R
    expect(b.exit).toBeNull();
    expect(evaluateExit(b.plan, 101.6, S).exit?.reason).toBe("trailing"); // sotto 2,2 - 0,5 = 1,7R
    expect(evaluateExit(b.plan, 101.8, S).exit).toBeNull();
  });
  it("non compra i titoli gia' tirati", () => {
    expect(overextended({ rsi14: 80, cci20: 50, willR: -30 })).toMatch(/RSI/);
    expect(overextended({ rsi14: 55, cci20: 50, willR: -30 })).toBeNull();
  });
});

describe("revisione giornaliera", () => {
  const trade = (o: Partial<TradeRec>): TradeRec => ({ id: 1, ts: "", day: "2026-07-16", symbol: "A", instrument_id: 1, side: "sell", amount_usd: 1000, units: 1, price: 1, position_id: null, origin: "autopilot", suggestion_id: null, note: "", pnl_usd: 0, ...o });
  it("riassume vincite, perdite e motivi di uscita", () => {
    const s = summarizeDay("2026-07-16", [
      trade({ pnl_usd: 12, note: "trailing: incassato dopo massimo +1%" }), trade({ pnl_usd: -7, note: "stop -0.7% (1R)" }),
      trade({ pnl_usd: 3, note: "pareggio protetto (massimo +0.5%)" }), trade({ side: "buy", pnl_usd: null }),
    ], 5);
    expect(s).toMatchObject({ pnlUsd: 8, trades: 3, wins: 2, losses: 1, winRate: 67, bought: 1, goalReached: true });
    expect(s.byReason.stop).toEqual({ n: 1, pnl: -7 });
  });
  it("i ritocchi sono di un passo al giorno e dentro i limiti", () => {
    expect(boundedChange("pro_stop_atr", 0.35, 0.9)).toEqual({ key: "pro_stop_atr", value: 0.4 });
    expect(boundedChange("pro_stop_atr", 0.8, 0.9)).toBeNull();
    expect(boundedChange("min_confidence", 50, 10)).toEqual({ key: "min_confidence", value: 45 });
    expect(boundedChange("kill_switch", 0, 1)).toBeNull();
  });
  it("regola di riserva: troppi stop = stop piu' largo", () => {
    const s = summarizeDay("d", Array.from({ length: 6 }, (_, i) => trade({ id: i, pnl_usd: -5, note: "stop -1% (1R)" })), 50);
    expect(ruleBasedTuning(s, S)[0]).toMatchObject({ key: "pro_stop_atr" });
  });
  it("le nuove impostazioni sono validate", () => {
    expect(validateSettings({ ...S, pro_stop_atr: 5 })).toHaveLength(1);
    expect(validateSettings(S)).toEqual([]);
  });
});

class FakeEtoro {
  positions: Position[] = []; rateMap: Record<number, Rate> = {}; closed: string[] = [];
  async rates(ids: number[]) { const o: Record<number, Rate> = {}; for (const i of ids) if (this.rateMap[i]) o[i] = this.rateMap[i]; return o; }
  async portfolio(): Promise<Portfolio> { return { cash: 5000, positions: [...this.positions] }; }
  async close(id: string | number) { this.closed.push(String(id)); this.positions = this.positions.filter((p) => p.positionId !== String(id)); }
}
describe("guardia con strategia professionale", () => {
  let store: MemoryStore, eto: FakeEtoro, now: Date, d: Deps;
  beforeEach(() => {
    store = new MemoryStore(); eto = new FakeEtoro(); now = new Date("2026-07-16T15:00:00Z");
    store.settings = { ...store.settings, mode: "autopilot" };
    store.watch.set("AAA", { symbol: "AAA", instrument_id: 1, active: true });
    d = { store, etoro: eto as never, tg: { enabled: false, send: async () => {}, answer: async () => {}, edit: async () => {} } as never, claude: { enabled: false } as never, now: () => now };
    eto.positions = [{ positionId: "p1", instrumentId: 1, openRate: 100, amount: 1000, units: 10, isBuy: true }];
  });
  const at = (bid: number) => { eto.rateMap = { 1: { bid, ask: bid + 0.05 } }; };
  it("crea il piano e chiude allo stop di 1R (nessun ATR: 1%)", async () => {
    at(100.2); await guardPositions(d);
    expect(eto.closed).toEqual([]);
    expect((await store.kvGet<Record<string, Plan>>("pro_plans"))!.p1.rPct).toBe(1);
    at(98.9); await guardPositions(d);
    expect(eto.closed).toEqual(["p1"]);
  });
  it("chiude a fine seduta le posizioni aperte oggi dall'autopilot", async () => {
    await store.addTrade({ day: "2026-07-16", symbol: "AAA", instrument_id: 1, side: "buy", amount_usd: 1000, units: 10, price: 100, position_id: "p1", origin: "autopilot", suggestion_id: null, note: "" } as never);
    now = new Date("2026-07-16T19:50:00Z"); // 15:50 ET: mancano 10 minuti alla chiusura
    at(100.3); await guardPositions(d);
    expect(eto.closed).toEqual(["p1"]);
  });
  it("non tocca le posizioni manuali a fine seduta", async () => {
    now = new Date("2026-07-16T19:50:00Z"); at(100.3); await guardPositions(d);
    expect(eto.closed).toEqual([]);
  });
  it("la revisione giornaliera salva il riepilogo e ritocca un parametro", async () => {
    for (let i = 0; i < 6; i++) await store.addTrade({ day: "2026-07-16", symbol: "S" + i, instrument_id: i, side: "sell", amount_usd: 1000, units: 1, price: 1, position_id: null, origin: "autopilot", suggestion_id: null, note: "stop -1% (1R)", pnl_usd: -5 } as never);
    await dailyReview(d);
    const hist = (await store.kvGet<Array<{ pnlUsd: number; applied: string[] }>>("daily_reviews"))!;
    expect(hist[0].pnlUsd).toBe(-30);
    expect((await store.getSettings()).pro_stop_atr).toBe(0.4);
  });
});
