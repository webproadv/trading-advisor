import { after } from "next/server";
import { makeDeps } from "@/lib/deps";
import { tick, alertIfEtoroAuth } from "@/lib/engine";
import { safeEqual } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Chiamato da Supabase (pg_cron) ogni 5 minuti. Risponde subito e lavora in background.
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("x-cron-secret") ?? "";
  if (!secret || secret.length < 16 || !(await safeEqual(given, secret))) return Response.json({ error: "non autorizzato" }, { status: 401 });
  const deps = makeDeps();
  after(async () => {
    try { await tick(deps); }
    catch (e) { await deps.store.logEvent("tick_fatal", { error: (e as Error).message }).catch(() => undefined); await alertIfEtoroAuth(deps, e).catch(() => undefined); }
  });
  return Response.json({ ok: true }, { status: 202 });
}
